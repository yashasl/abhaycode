import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { sampleProjectProvider } from "@abhay/ai/testing";
import { loadLimits } from "@abhay/core";
import { createDatabase, type Database } from "@abhay/db";
import { listOwnerResources } from "@abhay/sandbox";
import { startWorker } from "@abhay/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../../../tests/support/database.ts";
import { api, type ApiResult } from "./api.ts";

const owner = "test-worker";
const provider = sampleProjectProvider();
const logs: string[] = [];
let db: Database;
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let worker: Awaited<ReturnType<typeof startWorker>>;
let dataFolder: string;

beforeAll(async () => {
  database = await createTestDatabase("abhay_test_workflow");
  process.env.DATABASE_URL = database.url;
  db = createDatabase(database.url);
  dataFolder = await mkdtemp(path.join(tmpdir(), "abhay-data-"));
  worker = await startWorker({ db, limits: loadLimits(), checkPackages: false, dataFolder, owner, aiProvider: () => provider, githubToken: () => "test-token", log: (line) => logs.push(line) }, database.url);
});
afterAll(async () => {
  await worker.stop();
  await db.$disconnect();
  await database.drop();
  await rm(dataFolder, { recursive: true, force: true });
});

async function waitFor(check: () => Promise<ApiResult>, ready: (body: ApiResult["body"]) => boolean): Promise<ApiResult["body"]> {
  for (const end = Date.now() + 90_000; Date.now() < end; ) {
    const { body } = await check();
    if (ready(body)) return body;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out. Worker log:\n${logs.join("\n")}`);
}
const settled = (status: string) => status === "completed" || status === "failed";

it("refuses a second worker for the same database", async () => {
  await expect(startWorker({ db, limits: loadLimits(), checkPackages: false, dataFolder, owner: "test-second", aiProvider: () => provider, githubToken: () => "", log: () => undefined }, database.url)).rejects.toThrow("Another worker");
});

describe("from import to a verified fix, through the API", () => {
  let projectId: string;
  let scanId: string;
  let finding: ApiResult["body"];
  let firstFix: ApiResult["body"];
  let fix: ApiResult["body"];
  const loadFinding = async (rule: string) => (await api("GET", `/api/scans/${scanId}/findings`)).body.findings.find((f: { rule: string }) => f.rule === rule);
  const waitForFix = async (rule: string) => {
    await waitFor(() => api("GET", `/api/scans/${scanId}/findings`), (body) => settled(body.findings.find((f: { rule: string }) => f.rule === rule).fixRequests[0]?.status));
    return loadFinding(rule);
  };

  it("imports and scans the sample project", async () => {
    const added = await api("POST", "/api/projects", { sample: true });
    expect(added.status).toBe(201);
    projectId = added.body.project.id;
    expect(await api("POST", "/api/projects", { sample: true })).toMatchObject({ status: 200, body: { project: { id: projectId } } });

    const [one, two] = await Promise.all([api("POST", `/api/projects/${projectId}/scans`), api("POST", `/api/projects/${projectId}/scans`)]);
    expect([one.status, two.status].sort()).toEqual([202, 409]);
    scanId = (one.status === 202 ? one : two).body.scan.id;
    const { scan } = await waitFor(() => api("GET", `/api/scans/${scanId}`), (body) => settled(body.scan.status));
    expect(scan).toMatchObject({ status: "completed", error: null, _count: { findings: 8 } });

    const all = (await api("GET", `/api/scans/${scanId}/findings`)).body.findings;
    expect(all.map((f: { severity: string }) => f.severity)).toEqual([...Array(3).fill("critical"), ...Array(3).fill("high"), ...Array(2).fill("medium")]);
    expect((await api("GET", `/api/scans/${scanId}/findings?severity=medium&status=open`)).body.findings).toHaveLength(2);
    finding = await loadFinding("sql-injection");
  });

  it("asks for agreement before any code is sent", async () => {
    const refused = await api("POST", `/api/findings/${finding.id}/fixes`, {});
    expect(refused).toMatchObject({ status: 409, body: { error: { code: "ai_consent_required" } } });
    expect(provider.requests).toHaveLength(0);

    const [one, two] = await Promise.all([1, 2].map(() => api("POST", `/api/findings/${finding.id}/fixes`, { consent: true })));
    expect([one?.status, two?.status].sort()).toEqual([202, 409]);
    finding = await waitForFix("sql-injection");
    [firstFix] = finding.fixes;
    expect(firstFix).toMatchObject({ status: "proposed", revision: 1 });
    expect(finding.explanations[0]).toMatchObject({ model: "fake-model", promptVersion: "fix-3" });
    expect(await db.fixRequest.findFirst()).toMatchObject({ attempts: [{ model: "fake-model", inputTokens: 100, outputTokens: 50 }] });
  });

  it("asks again when another company would receive the code, and the worker checks it too", async () => {
    const sent = provider.requests.length;
    const other = await loadFinding("path-traversal");
    process.env.AI_MODEL = "gemini-test";
    try {
      const refused = await api("POST", `/api/findings/${other.id}/fixes`, {});
      expect(refused).toMatchObject({ status: 409, body: { error: { code: "ai_consent_required", message: expect.stringContaining("Google Gemini") } } });
      // The worker of this test still uses the first company, as after a change in .env without a restart.
      expect((await api("POST", `/api/findings/${other.id}/fixes`, { consent: true })).status).toBe(202);
      expect((await waitForFix("path-traversal")).fixRequests[0]).toMatchObject({ status: "failed", message: expect.stringContaining("Nothing was sent") });
      expect(provider.requests).toHaveLength(sent);
    } finally {
      delete process.env.AI_MODEL;
      await db.project.update({ where: { id: projectId }, data: { aiConsentTo: "Anthropic" } });
    }
  });

  it("does not verify a fix without approval, or with another diff", async () => {
    expect(await api("POST", `/api/fixes/${firstFix.id}/verifications`)).toMatchObject({ status: 409, body: { error: { code: "invalid_status_change" } } });
    expect(await api("POST", `/api/fixes/${firstFix.id}/decisions`, { action: "approve", diffHash: "0".repeat(64) })).toMatchObject({ status: 409, body: { error: { code: "diff_mismatch" } } });
    expect((await api("POST", `/api/fixes/${firstFix.id}/decisions`, { action: "approve" })).status).toBe(400);
    expect(await db.decision.count()).toBe(0);
  });

  it("replaces a fix when changes are requested, even after approval", async () => {
    const { diffHash } = firstFix;
    expect((await api("POST", `/api/fixes/${firstFix.id}/decisions`, { action: "approve", diffHash })).status).toBe(200);
    expect((await api("POST", `/api/fixes/${firstFix.id}/decisions`, { action: "request_changes", diffHash })).status).toBe(400);
    expect((await api("POST", `/api/fixes/${firstFix.id}/decisions`, { action: "request_changes", diffHash, comment: "Prepare the query once." })).status).toBe(202);
    finding = await waitForFix("sql-injection");
    [fix] = finding.fixes;
    expect(fix).toMatchObject({ revision: 2, status: "proposed" });
    expect(fix.diffHash).not.toBe(diffHash);

    // The old approval counts for neither the old fix nor the new one.
    expect((await api("POST", `/api/fixes/${firstFix.id}/verifications`)).status).toBe(409);
    expect((await api("POST", `/api/fixes/${firstFix.id}/decisions`, { action: "approve", diffHash })).status).toBe(409);
    expect((await api("POST", `/api/fixes/${fix.id}/verifications`)).status).toBe(409);
    expect((await api("POST", `/api/fixes/${fix.id}/decisions`, { action: "approve", diffHash })).status).toBe(409);
  });

  it("does not verify a fix that was changed after approval", async () => {
    expect((await api("POST", `/api/fixes/${fix.id}/decisions`, { action: "approve", diffHash: fix.diffHash })).status).toBe(200);
    await db.fix.update({ where: { id: fix.id }, data: { diffHash: "f".repeat(64) } });
    expect(await api("POST", `/api/fixes/${fix.id}/verifications`)).toMatchObject({ status: 409, body: { error: { code: "diff_mismatch" } } });
    await db.fix.update({ where: { id: fix.id }, data: { diffHash: fix.diffHash, baseCommit: "other" } });
    expect((await api("POST", `/api/fixes/${fix.id}/verifications`)).status).toBe(409);
    await db.fix.update({ where: { id: fix.id }, data: { baseCommit: fix.baseCommit } });
    expect((await loadFinding("sql-injection")).fixes[0].status).toBe("approved");
  });

  it("verifies the approved fix once", async () => {
    const [one, two] = await Promise.all([1, 2].map(() => api("POST", `/api/fixes/${fix.id}/verifications`)));
    expect([one?.status, two?.status].sort()).toEqual([202, 409]);
    const id = (one?.status === 202 ? one : two)?.body.verification.id;
    const { verification } = await waitFor(() => api("GET", `/api/verifications/${id}`), (body) => settled(body.verification.status));
    expect(verification.reason).toContain("Every check that could run passed");
    expect(verification).toMatchObject({ result: "verified", noTests: false, coverage: "all", fix: { status: "verified" } });
    expect(verification.checks).toHaveLength(6);
    expect(verification.notRun).toHaveLength(2);
    // A verified fix is final.
    expect((await api("POST", `/api/findings/${finding.id}/fixes`, {})).status).toBe(409);
    expect((await api("POST", `/api/fixes/${fix.id}/verifications`)).status).toBe(409);
  });

  it("dismisses a finding with a reason and remembers it in the next scan", async () => {
    const redirect = await loadFinding("open-redirect");
    expect((await api("POST", `/api/findings/${redirect.id}/dismiss`, { reason: "" })).status).toBe(400);
    expect((await api("POST", `/api/findings/${redirect.id}/dismiss`, { reason: "Only used internally" })).status).toBe(200);
    expect((await api("POST", `/api/findings/${redirect.id}/dismiss`, { reason: "Again" })).status).toBe(409);
    expect((await api("POST", `/api/findings/${redirect.id}/fixes`, {})).status).toBe(409);

    scanId = (await api("POST", `/api/projects/${projectId}/scans`)).body.scan.id;
    await waitFor(() => api("GET", `/api/scans/${scanId}`), (body) => settled(body.scan.status));
    expect(await loadFinding("open-redirect")).toMatchObject({ status: "dismissed", dismissReason: "Only used internally" });
  });

  it("shows a finding without a fix when the AI has none", async () => {
    const { id } = await loadFinding("path-traversal");
    await api("POST", `/api/findings/${id}/fixes`, {});
    const result = await waitForFix("path-traversal");
    expect(result.fixes).toEqual([]);
    expect(result.explanations).toHaveLength(1);
    expect(result.fixRequests[0].message).toContain("could not propose");
  });

  it("never sends findings about secrets or packages to the AI", async () => {
    const sent = provider.requests.length;
    for (const kind of ["secret", "package"] as const) {
      const { id } = await db.finding.create({
        data: { scanId, kind, rule: "r", title: "T", severity: "low", message: "m", file: "a.js", startLine: 1, endLine: 1, fingerprint: kind, matchHash: kind, snippet: "", snippetStart: 1 },
      });
      expect(await api("POST", `/api/findings/${id}/fixes`, { consent: true })).toMatchObject({ status: 409, body: { error: { code: "conflict" } } });
      expect((await api("GET", `/api/scans/${scanId}/findings?kind=${kind}`)).body.findings).toHaveLength(1);
    }
    expect(provider.requests).toHaveLength(sent);
  });

  it("prepares a package update without the AI", async () => {
    const sent = provider.requests.length;
    const lock = JSON.parse(await readFile(path.join(import.meta.dirname, "../../../fixtures/express-sample/package-lock.json"), "utf8")) as { packages: Record<string, { version: string }> };
    const version = lock.packages["node_modules/qs"]?.version;
    const { id } = await db.finding.create({
      data: { scanId, kind: "package", rule: "vulnerable-package", title: `Vulnerable package: qs ${version}`, severity: "low", message: "Update it to version 999.0.0 or later.", file: "package-lock.json", startLine: 1, endLine: 1, fingerprint: "update", matchHash: "update", snippet: "", snippetStart: 1 },
    });
    expect((await api("POST", `/api/findings/${id}/fixes`, {})).status).toBe(202);
    await waitFor(async () => ({ status: 200, body: await db.fixRequest.findFirst({ where: { findingId: id } }) }), (body) => settled(body.status));
    expect(await db.fixRequest.findFirst({ where: { findingId: id } })).toMatchObject({ status: "completed", model: "npm", message: expect.stringContaining("does not allow version 999.0.0") });
    expect(provider.requests).toHaveLength(sent);
  });

  it("records every step", async () => {
    const actions = (await db.auditEvent.findMany({ where: { projectId } })).map((event) => event.action);
    for (const action of ["project_added", "scan_completed", "ai_consent_given", "fix_proposed", "fix_approve", "fix_request_changes", "verification_completed", "finding_dismissed"]) {
      expect(actions).toContain(action);
    }
  });

  it("deletes everything, even while a scan is running", async () => {
    await api("POST", `/api/projects/${projectId}/scans`);
    await waitFor(async () => ({ status: 200, body: await listOwnerResources(owner) }), (left) => left.length > 0);
    expect((await api("DELETE", `/api/projects/${projectId}`)).status).toBe(202);
    expect((await api("POST", `/api/projects/${projectId}/scans`)).status).toBe(409);
    await waitFor(() => api("GET", `/api/projects/${projectId}`), (body) => body.error?.code === "not_found");

    const counts = await Promise.all([db.project.count(), db.scan.count(), db.finding.count(), db.fixRequest.count(), db.explanation.count(), db.fix.count(), db.decision.count(), db.verification.count(), db.checkResult.count(), db.auditEvent.count()]);
    expect(counts.every((count) => count === 0), counts.join()).toBe(true);
    expect(existsSync(path.join(dataFolder, "projects", projectId))).toBe(false);
    expect(await readdir(path.join(dataFolder, "projects"))).toEqual([]);
    expect(await listOwnerResources(owner)).toEqual([]);
  });

  it("writes no source code to the log", () => {
    expect(logs.join("\n")).not.toMatch(/SELECT|req\.query|src\//);
  });
});
