import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFixDiff, fixScope } from "@abhay/ai";
import { loadLimits, packageUpdate } from "@abhay/core";
import { scanProject } from "@abhay/scanners";
import { afterAll, describe, expect, it } from "vitest";
import { listOwnerResources, proposePackageUpdate, verifyFix } from "../src/index.ts";

const owner = "test-update";
const limits = loadLimits();
const json = (value: object) => `${JSON.stringify(value, null, 2)}\n`;

/** The lockfiles are made here, so none with known problems is in the repository. */
async function withPackages<T>(dependencies: Record<string, string>, packages: Record<string, object>, use: (root: string) => Promise<T>, test = "true"): Promise<T> {
  const root = await mkdtemp(path.join(tmpdir(), "abhay-update-"));
  try {
    await writeFile(path.join(root, "package.json"), json({ name: "p", version: "1.0.0", type: "module", scripts: { test: "node --test" }, dependencies }));
    await writeFile(path.join(root, "package-lock.json"), json({ name: "p", version: "1.0.0", lockfileVersion: 3, requires: true, packages: { "": { name: "p", version: "1.0.0", dependencies }, ...packages } }));
    await writeFile(path.join(root, ".npmrc"), "registry=https://example.com/\nignore-scripts=false\n");
    await mkdir(path.join(root, "test"));
    await writeFile(path.join(root, "test/a.test.js"), `import assert from "node:assert";\nimport test from "node:test";\nimport minimist from "minimist";\ntest("reads options", () => assert.ok(${test}));\n`);
    return await use(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
const propose = (root: string, version: string, target: string) => proposePackageUpdate({ root, finding: { kind: "package", file: "package-lock.json" }, update: { name: "minimist", version, target }, limits, owner });

afterAll(async () => expect(await listOwnerResources(owner)).toEqual([]));

describe.concurrent("updating packages", () => {
  it.each([
    ["minimist(['--a']).a === true", "verified"],
    // Stands for a project that needs the old version.
    ["process.env.npm_config_user_agent && (await import('node:fs')).readFileSync('package.json', 'utf8').includes('1.2.0')", "failed"],
  ])("tests an update of a package with known problems: %s", async (test, expected) => {
    await withPackages({ minimist: "1.2.0" }, { "node_modules/minimist": { version: "1.2.0" } }, async (root) => {
      const scan = (options: { overlay?: string; signal?: AbortSignal } = {}) => scanProject({ root, packages: true, limits, owner, ...options });
      const finding = (await scan()).findings.find((item) => item.kind === "package");
      const update = finding && packageUpdate(finding);
      if (!finding || !update) throw new Error("No finding with an update");
      const result = await proposePackageUpdate({ root, finding: { kind: "package", file: finding.file }, update, limits, owner });
      if (!("proposal" in result)) throw new Error(result.noFixReason);
      const { edits, diff, diffHash, reason } = result.proposal;
      expect(reason).toContain("npm updates minimist from 1.2.0 to 1.");
      // The exact version in package.json stays exact.
      expect(diff).toMatch(/^\+ {4}"minimist": "1\.\d+\.\d+"$/m);
      expect((await createFixDiff(root, edits, ...fixScope(finding))).diffHash).toBe(diffHash);
      const report = await verifyFix({ root, finding, edits, approvedDiffHash: diffHash, limits, owner, scan });
      expect(report).toMatchObject({ result: expected });
      expect(report.checks.filter((check) => check.name === "install").map((check) => check.code)).toEqual(["original", "fixed"]);
    }, test.replace("(await import('node:fs'))", "process.getBuiltinModule('node:fs')"));
  });

  const old = { "node_modules/minimist": { version: "0.0.8" }, "node_modules/mkdirp": { version: "0.5.1", dependencies: { minimist: "0.0.8" } } };

  it("updates the package that brings in another one", async () => {
    const result = await withPackages({ mkdirp: "^0.5.1" }, old, (root) => propose(root, "0.0.8", "0.2.4"));
    expect(result).toMatchObject({ proposal: { reason: expect.stringContaining("Packages that need it are updated too") } });
  });

  it("explains when no update is possible", async () => {
    const result = await withPackages({ mkdirp: "0.5.1" }, old, (root) => propose(root, "0.0.8", "0.2.4"));
    expect(result).toEqual({ noFixReason: expect.stringContaining("Another package brings in minimist") });
  });
});
