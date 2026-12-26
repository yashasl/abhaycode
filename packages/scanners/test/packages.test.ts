import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compareVersions, convertOsvOutput, findLockfiles, findPackageLine } from "../src/index.ts";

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
    expect(findings[0]?.message.indexOf("GHSA-2")).toBeLessThan(findings[0]?.message.indexOf("GHSA-1") ?? 0);
  });

  it("says when no fixed version is known and uses the named severity without a score", async () => {
    const [finding] = await convert([problem("GHSA-3", [{ introduced: "0" }], { database_specific: { severity: "MODERATE" } })]);
    expect(finding).toMatchObject({ severity: "medium" });
    expect(finding?.message).toContain("No fixed version is known for GHSA-3");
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

  it("finds lockfiles but not those of installed packages or behind links", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "abhay-locks-"));
    try {
      await mkdir(path.join(root, "web"));
      await mkdir(path.join(root, "node_modules/x"), { recursive: true });
      for (const file of ["package-lock.json", "web/yarn.lock", "node_modules/x/package-lock.json"]) await writeFile(path.join(root, file), "{}");
      await symlink("/etc/passwd", path.join(root, "web/package-lock.json"));
      expect((await findLockfiles(root)).map((lockfile) => lockfile.file)).toEqual(["package-lock.json", "web/yarn.lock"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
