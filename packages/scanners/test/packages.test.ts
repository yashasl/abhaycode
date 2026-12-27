import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareVersions, packageUpdate } from "@abhay/core";
import { convertOsvOutput, findLockfiles, findPackageLine, findPythonPackageLine, findUnpinned } from "../src/index.ts";

const folder = "/scan/code/project";
const lock = ["{", '  "packages": {', '    "node_modules/demo-extra": {', '      "version": "1.2.0"', "    },", '    "node_modules/demo": {', '      "version": "1.2.0"', "    }", "  }", "}"].join("\n");
const problem = (id: string, events: object[], extra: object = {}) => ({ id, summary: `Summary of ${id}`, affected: [{ package: { name: "demo", ecosystem: "npm" }, ranges: [{ events }] }], ...extra });
const convert = (vulnerabilities: { id: string }[], scores: string[] = []) =>
  convertOsvOutput(
    JSON.stringify({
      results: [{ source: { path: `${folder}/package-lock.json` }, packages: [{ package: { name: "demo", version: "1.2.0", ecosystem: "npm" }, vulnerabilities, groups: vulnerabilities.map(({ id }, index) => ({ ids: [id], max_severity: scores[index] ?? "" })) }] }],
    }),
    { folder, read: async () => lock },
  );

describe("OSV-Scanner conversion", () => {
  it("makes one finding for each package, with the version that fixes everything", async () => {
    const findings = await convert(
      [problem("GHSA-1", [{ introduced: "0" }, { fixed: "1.2.10" }]), problem("GHSA-2", [{ introduced: "1.0.0" }, { fixed: "1.3.0" }, { introduced: "2.0.0" }, { fixed: "2.1.0" }])],
      ["5.3", "9.8"],
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ kind: "package", rule: "vulnerable-package", title: "Vulnerable package: demo 1.2.0", severity: "critical", file: "package-lock.json", startLine: 6 });
    expect(findings[0]?.message).toContain("Update it to version 1.3.0 or later.");
    expect(findings[0] && packageUpdate(findings[0])).toEqual({ name: "demo", version: "1.2.0", target: "1.3.0" });
    expect(findings[0] && packageUpdate({ ...findings[0], file: "web/package-lock.json" })).toBeUndefined();
    expect(findings[0] && packageUpdate({ ...findings[0], title: "Vulnerable package: --global 1.2.0" })).toBeUndefined();
    expect(findings[0]?.message.indexOf("GHSA-2")).toBeLessThan(findings[0]?.message.indexOf("GHSA-1") ?? 0);
  });

  it("says when no fixed version is known and uses the named severity without a score", async () => {
    const [finding] = await convert([problem("GHSA-3", [{ introduced: "0" }], { database_specific: { severity: "MODERATE" } })]);
    expect(finding).toMatchObject({ severity: "medium" });
    expect(finding?.message).toContain("No fixed version is known for GHSA-3");
    expect(finding && packageUpdate(finding)).toBeUndefined();
  });

  it("treats malicious packages as critical", async () => {
    const [finding] = await convert([problem("MAL-2026-1", [{ introduced: "0" }])]);
    expect(finding).toMatchObject({ rule: "malicious-package", severity: "critical" });
    expect(finding?.message).toContain("Remove it");
  });

  it("gives a new fingerprint when a new problem becomes known", async () => {
    const one = problem("GHSA-1", [{ fixed: "1.3.0" }]);
    const [before] = await convert([one]);
    const [after] = await convert([one, problem("GHSA-2", [{ fixed: "1.3.0" }])]);
    expect(after?.fingerprint).not.toBe(before?.fingerprint);
  });

  it("accepts an empty result and refuses other output", async () => {
    const read = async () => "";
    expect(await convertOsvOutput('{"results": null}', { folder, read })).toEqual([]);
    await expect(convertOsvOutput("", { folder, read })).rejects.toMatchObject({ code: "scanner_failed" });
    await expect(convertOsvOutput(JSON.stringify({ results: [{ source: { path: "/etc/passwd" }, packages: [] }] }), { folder, read })).rejects.toMatchObject({ code: "scanner_failed" });
  });

  it("compares versions by number", () => {
    expect(["1.10.0", "1.9.9", "1.9.10"].sort(compareVersions)).toEqual(["1.9.9", "1.9.10", "1.10.0"]);
  });

  it("finds the package in other lockfile formats", () => {
    expect(findPackageLine(['"@a/demo@^1.0.0":', '  version "1.2.0"', "", "demo@^1.0.0:", '  version "1.2.0"'], "demo", "1.2.0")).toBe(4);
    expect(findPackageLine(["packages:", "  demo@1.2.0:"], "demo", "1.2.0")).toBe(2);
    expect(findPackageLine(['"demo": "^1.2.0"', '"node_modules/demo": {', '"version": "1.2.0"'], "demo", "1.2.0")).toBe(2);
    expect(findPackageLine(["nothing"], "demo", "1.2.0")).toBe(1);
  });

  it("uses Python names, advice and links for Python packages", async () => {
    const vulnerability = { id: "GHSA-1", summary: "S", affected: [{ package: { name: "flask-cors", ecosystem: "PyPI" }, ranges: [{ events: [{ introduced: "0" }, { fixed: "4.0.2" }] }] }] };
    const [finding] = await convertOsvOutput(
      JSON.stringify({ results: [{ source: { path: `${folder}/requirements.txt` }, packages: [{ package: { name: "Flask_Cors", version: "3.0.0", ecosystem: "PyPI" }, vulnerabilities: [vulnerability], groups: [{ ids: ["GHSA-1"], max_severity: "7.5" }] }] }] }),
      { folder, read: async () => "flask==3.1.3\nFlask.Cors==3.0.0" },
    );
    expect(finding).toMatchObject({ severity: "high", file: "requirements.txt", startLine: 2 });
    expect(finding?.message).toContain("Update it to version 4.0.2 or later.");
    expect(finding?.message).toContain('"pip show Flask_Cors"');
    expect(finding?.message).toContain("ecosystem=PyPI&q=Flask_Cors");
    expect(finding?.message).not.toContain("npm");
  });

  it("finds the package in Python lockfiles", () => {
    expect(findPythonPackageLine(["django-extra==3.2.0", "Django==3.2.0"], "django", "3.2.0")).toBe(2);
    expect(findPythonPackageLine(["[package.dependencies]", 'django = ">=3.2.0"', "[[package]]", 'name = "django"', 'version = "3.2.0"'], "django", "3.2.0")).toBe(4);
    expect(findPythonPackageLine(['"default": {', '  "django": {', '    "hashes": [', '      "sha256:a"', "    ],", '    "index": "pypi",', '    "version": "==3.2.0"'], "django", "3.2.0")).toBe(2);
    expect(findPythonPackageLine(["nothing"], "django", "3.2.0")).toBe(1);
  });

  it("finds Python packages without an exact version, also in included files", async () => {
    const files: Record<string, string> = {
      "requirements.txt": [
        "# comment", "", "--index-url https://pypi.org/simple", "Flask==3.1.3  # web", 'requests[socks]==2.32.0 ; python_version > "3"', "hashed==1.0 \\", "    --hash=sha256:abc",
        "django>=4.2", "jinja2", "numpy==2.*", "tool @ https://example.com/tool.zip", "-e ./local", "-r more/base.txt", "-r ../outside.txt",
      ].join("\n"),
      "more/base.txt": "-r ../requirements.txt\nurllib3~=2.0\n",
    };
    const read = async (file: string) => files[file] ?? Promise.reject(new Error("missing"));
    expect(await findUnpinned("requirements.txt", read)).toEqual(["django", "jinja2", "numpy", "tool", "-e ./local", "urllib3", "../outside.txt"]);
  });

  it("finds lockfiles but not those of installed packages or behind links", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "abhay-locks-"));
    try {
      await mkdir(path.join(root, "web"));
      await mkdir(path.join(root, "node_modules/x"), { recursive: true });
      await mkdir(path.join(root, "venv/site-packages/x"), { recursive: true });
      for (const file of ["package-lock.json", "web/yarn.lock", "node_modules/x/package-lock.json", "requirements.txt", "uv.lock", "poetry.lock", "Pipfile.lock", "venv/site-packages/x/requirements.txt"]) await writeFile(path.join(root, file), "{}");
      await symlink("/etc/passwd", path.join(root, "web/package-lock.json"));
      expect((await findLockfiles(root)).map((lockfile) => lockfile.file)).toEqual(["package-lock.json", "Pipfile.lock", "poetry.lock", "requirements.txt", "uv.lock", "web/yarn.lock"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
