import path from "node:path";
import { createFixDiff } from "@abhay/ai";
import { type Finding, type Limits, loadLimits, type ScanResult } from "@abhay/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listOwnerResources, removeOwnerResources, type VerificationReport, verifyFix } from "../src/index.ts";
import { FIXTURES } from "./helpers.ts";

const owner = "test-hostile";
const edits = [{ file: "src/app.js", find: "eval(req.query.code)", replace: "String(req.query.code)" }];
const finding: Finding = { kind: "code",
  rule: "code-injection", title: "Code injection", severity: "critical", message: "", file: "src/app.js",
  startLine: 2, endLine: 2, fingerprint: "f", matchHash: "f", snippet: "", snippetStart: 1,
};

/** The scanner never runs project code, so a prepared result is enough here. verify.docker.test.ts uses the real scanner. */
const scan = async ({ overlay }: { overlay?: string }): Promise<ScanResult> => ({
  scannerVersion: "prepared", rulesVersion: "prepared", findings: overlay ? [] : [finding], unparsedFiles: [], filesScanned: 1, warnings: [],
});

async function attack(name: string, limits: Partial<Limits> = {}): Promise<VerificationReport> {
  const root = path.join(FIXTURES, "hostile", name);
  const { diffHash } = await createFixDiff(root, edits, [finding.file]);
  return verifyFix({ root, finding, edits, approvedDiffHash: diffHash, scan, limits: { ...loadLimits(), ...limits }, owner });
}
const log = (report: VerificationReport, name = "tests") => report.checks.find((check) => check.name === name)?.log ?? "";

describe.concurrent("hostile projects", () => {
  beforeAll(() => {
    // A project must never see these.
    process.env.AI_API_KEY = "abhay-canary";
    process.env.GITHUB_TOKEN = "abhay-canary";
  });
  afterAll(async () => {
    const left = await listOwnerResources(owner);
    await removeOwnerResources(owner);
    expect(left).toEqual([]);
  });

  // The tests inside these projects pass only when their attack is blocked.
  it.each(["internet", "secrets", "tamper"])("contains %s", async (name) => {
    const report = await attack(name);
    expect(report.result, report.checks.map((check) => check.log).join("\n")).toBe("verified");
  });

  it("stops a project that uses too much memory", async () => {
    const report = await attack("memory", { memoryMb: 512 });
    expect(report.result).toBe("inconclusive");
    expect(report.reason).toContain("memory limit");
  });

  it("limits the number of processes", async () => {
    const report = await attack("processes");
    const started = Number(/started=(\d+)/.exec(log(report))?.[1]);
    expect(started).toBeGreaterThan(0);
    expect(started).toBeLessThan(256);
  });

  it("stops a project that never ends", async () => {
    const report = await attack("forever", { verificationMs: 25_000 });
    expect(report.result).toBe("inconclusive");
    expect(report.reason).toContain("time limit");
  });

  it("stops a project that fills the disk", async () => {
    const report = await attack("disk", { diskMb: 300 });
    expect(report.result).toBe("inconclusive");
    expect(report.reason, log(report)).toContain("disk limit");
  });

  it("shortens and cleans endless logs", async () => {
    const report = await attack("log-flood", { logBytes: 50_000 });
    const text = log(report);
    expect(text.length).toBeLessThan(51_000);
    expect(text).toContain("cut off at the size limit");
    expect(text).not.toContain("canary-value");
    expect(text).not.toContain("\u001b");
  });

  it("does not download from other servers, whatever the project's settings say", async () => {
    const report = await attack("other-registry");
    expect(report.result).toBe("inconclusive");
    expect(report.reason).toContain("could not be installed");
    expect(log(report, "install")).toMatch(/403|ECONN|tunnel/i);
  });
});
