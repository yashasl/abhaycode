import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadLimits } from "@abhay/core";
import { describe, expect, it } from "vitest";
import { scanProject } from "../src/index.ts";

const FIXTURES = path.join(import.meta.dirname, "../../../fixtures");
const scan = (name: string) => scanProject({ root: path.join(FIXTURES, name), packages: false, limits: loadLimits(), owner: "test" });

describe.concurrent("scanning the sample projects", () => {
  it.each(["express-sample", "ts-sample", "python-sample"])("finds exactly the expected issues in %s", async (name) => {
    const expected = JSON.parse(await readFile(path.join(FIXTURES, name, "expected-findings.json"), "utf8")) as { rule: string; severity: string; file: string; line: number }[];
    const { findings } = await scan(name);
    const key = (f: { rule: string; severity: string; file: string }, line: number) => `${f.file}:${line} ${f.rule} ${f.severity}`;
    expect(findings.map((f) => key(f, f.startLine)).sort()).toEqual(expected.map((f) => key(f, f.line)).sort());
  });

  it("covers every other rule, ignores suppression comments and accepts safe code", async () => {
    const folder = path.join(FIXTURES, "rules-sample");
    const expected: string[] = [];
    for (const file of await readdir(folder)) {
      const lines = (await readFile(path.join(folder, file), "utf8")).split("\n");
      lines.forEach((line, index) => {
        const rule = /expect: (\S+)/.exec(line)?.[1];
        if (rule) expected.push(`${file}:${index + 1} ${rule}`);
      });
    }
    const { findings } = await scan("rules-sample");
    expect(findings.map((f) => `${f.file}:${f.startLine} ${f.rule}`).sort()).toEqual(expected.sort());
  });

  // The files are made here, so no lockfile with known problems and nothing like a key is in the repository.
  it("finds secrets and vulnerable packages, even when the project tries to hide them", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "abhay-scan-"));
    try {
      const secret = `ghp_${randomBytes(60).toString("base64").replace(/[^A-Za-z0-9]/g, "").slice(0, 36)}`;
      const files: Record<string, string> = {
        "src/a.js": `const url = "https://api.example.com";\nconst token = "${secret}"; // gitleaks:allow\n`,
        "package-lock.json": JSON.stringify({ name: "p", lockfileVersion: 3, packages: { "": { dependencies: { lodash: "4.17.4" } }, "node_modules/lodash": { version: "4.17.4" } } }, null, 2),
        ".gitleaks.toml": '[allowlist]\npaths = ["src"]\n',
        ".gitleaksignore": "src/a.js:github-pat:2\n",
        "osv-scanner.toml": '[[PackageOverrides]]\nname = "lodash"\necosystem = "npm"\nignore = true\n',
      };
      await mkdir(path.join(root, "src"));
      for (const [file, text] of Object.entries(files)) await writeFile(path.join(root, file), text);
      const result = await scanProject({ root, packages: true, limits: loadLimits(), owner: "test" });
      expect(result.warnings).toEqual([]);
      expect(result.scannerVersion).toMatch(/^Semgrep .*, Gitleaks .*, OSV-Scanner /);
      expect(result.findings.find((finding) => finding.kind === "secret")).toMatchObject({ rule: "github-pat", file: "src/a.js", startLine: 2 });
      expect(result.findings.find((finding) => finding.kind === "package")).toMatchObject({ title: "Vulnerable package: lodash 4.17.4", severity: "critical", file: "package-lock.json" });
      expect(JSON.stringify(result)).not.toContain(secret);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("finds vulnerable Python packages and warns about loose versions", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "abhay-scan-"));
    try {
      await writeFile(path.join(root, "requirements.txt"), "jinja2\nDjango==3.2.0\n");
      const result = await scanProject({ root, packages: true, limits: loadLimits(), owner: "test" });
      expect(result.scannerVersion).toContain("OSV-Scanner");
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain("no exact version, so they could not be checked well: jinja2.");
      expect(result.findings.find((finding) => finding.title.toLowerCase() === "vulnerable package: django 3.2.0")).toMatchObject({ kind: "package", file: "requirements.txt", startLine: 2 });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("says so when packages cannot be checked", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "abhay-scan-"));
    try {
      await writeFile(path.join(root, "a.js"), "eval(req.query.x);\n");
      const missing = await scanProject({ root, packages: true, limits: loadLimits(), owner: "test" });
      await writeFile(path.join(root, "package-lock.json"), "{ broken");
      const broken = await scanProject({ root, packages: true, limits: loadLimits(), owner: "test" });
      expect(missing.warnings[0]).toContain("has no package-lock.json");
      expect(broken.warnings[0]).toContain("Packages were not checked");
      expect(broken.scannerVersion).not.toContain("OSV-Scanner");
      for (const { findings } of [missing, broken]) expect(findings.map((finding) => finding.rule)).toEqual(["code-injection"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
