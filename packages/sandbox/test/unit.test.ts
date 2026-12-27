import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Finding, ScanResult } from "@abhay/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanLog, compareScans, planVerification } from "../src/index.ts";

const finding = (matchHash: string, startLine = 1): Finding => ({ kind: "code",
  rule: "r", title: "T", severity: "high", message: "", file: "a.js", startLine, endLine: startLine, fingerprint: matchHash, matchHash, snippet: "", snippetStart: 1,
});
const scan = (hashes: string[], unparsedFiles: string[] = []): ScanResult => ({ scannerVersion: "s", rulesVersion: "r", findings: hashes.map((hash, i) => finding(hash, i + 1)), unparsedFiles, filesScanned: 1, warnings: [] });
const target = { rule: "r", file: "a.js", matchHash: "x" };

describe("comparing scans", () => {
  it.each([
    ["the finding is gone", scan(["x", "y"]), scan(["y"]), "passed"],
    ["one of two copies is gone", scan(["x", "x"]), scan(["x"]), "passed"],
    ["the finding remains", scan(["x"]), scan(["x"]), "failed"],
    ["a new finding appears", scan(["x"]), scan(["z"]), "failed"],
    ["another copy of an old finding appears", scan(["x", "y"]), scan(["y", "y"]), "failed"],
    ["the changed file cannot be read", scan(["x"]), scan([], ["a.js"]), "failed"],
    ["the finding was never there", scan(["y"]), scan(["y"]), "inconclusive"],
  ])("when %s", (_name, before, after, result) => {
    expect(compareScans(before, after, target).result).toBe(result);
  });
});

describe("comparing scans by different scanners", () => {
  it("does not count a scanner that could not run as a fix", () => {
    const scan = (scannerVersion: string, findings: Finding[] = []): ScanResult => ({ scannerVersion, rulesVersion: "r", findings, unparsedFiles: [], filesScanned: 1, warnings: [] });
    const finding = { rule: "vulnerable-package", file: "package-lock.json", matchHash: "m" } as Finding;
    expect(compareScans(scan("Semgrep, OSV", [finding]), scan("Semgrep"), finding)).toMatchObject({ result: "inconclusive" });
  });
});

describe("planning checks", () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "abhay-plan-")); });
  afterEach(() => rm(root, { recursive: true, force: true }));
  const write = (manifest: object, lock = "package-lock.json") =>
    Promise.all([writeFile(path.join(root, "package.json"), JSON.stringify(manifest)), writeFile(path.join(root, lock), "{}")]);

  it("finds build, type check and tests", async () => {
    await write({ scripts: { build: "x", test: "x" }, devDependencies: { typescript: "6" } });
    await writeFile(path.join(root, "tsconfig.json"), "{}");
    expect((await planVerification(root)).checks.map((check) => check.name)).toEqual(["build", "typecheck", "tests"]);
  });

  it("says what is missing", async () => {
    await write({ scripts: { test: 'echo "Error: no test specified" && exit 1' } });
    const plan = await planVerification(root);
    expect(plan.checks).toEqual([]);
    expect(plan.skipped.map((check) => check.reason)).toContain("No tests found.");
  });

  it("does not judge Python code with npm checks", async () => {
    await write({ scripts: { test: "x" } });
    const plan = await planVerification(root, "server/app.py");
    expect(plan.unsupported).toContain("Python");
    expect(plan.checks).toEqual([]);
    expect((await planVerification(root, "src/app.js")).unsupported).toBeUndefined();
  });

  it("does not support other package managers or broken settings", async () => {
    expect((await planVerification(root)).unsupported).toContain("no package.json");
    await write({}, "yarn.lock");
    expect((await planVerification(root)).unsupported).toContain("package-lock.json");
    await write({});
    await writeFile(path.join(root, "package.json"), "{");
    expect((await planVerification(root)).unsupported).toContain("could not be read");
  });
});

describe("logs", () => {
  it("removes terminal codes and secrets and marks shortened logs", () => {
    const log = cleanLog("\u001b[31mred\u001b[0m\u0000 password = 'hunter2'\r\nnext", true);
    expect(log).toBe("red password = '[REDACTED_1]'\nnext\n[The log was cut off at the size limit.]");
  });
});
