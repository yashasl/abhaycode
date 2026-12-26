import { cp, mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFixDiff } from "@abhay/ai";
import { AbhayError, loadLimits } from "@abhay/core";
import { REPOSITORY_ROOT } from "@abhay/core/node";
import { createDatabase, type Database } from "@abhay/db";
import { startWorker } from "@abhay/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../../../tests/support/database.ts";
import { FakeGitHub } from "../../../tests/support/fake-github.ts";
import { api } from "./api.ts";

const sample = path.join(REPOSITORY_ROOT, "fixtures/express-sample");
const commit = "b".repeat(40);
const file = "src/users.js";
const edits = [{ file, find: "db.prepare(sql).all()", replace: "db.prepare(sql).all(1)" }];
const github = new FakeGitHub(commit, { [file]: readFileSync(path.join(sample, file), "utf8") });
let token = "";
let db: Database;
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let worker: Awaited<ReturnType<typeof startWorker>>;
let dataFolder: string;
let fixId: string;

beforeAll(async () => {
  database = await createTestDatabase("abhay_test_pull_request");
  process.env.DATABASE_URL = database.url;
  db = createDatabase(database.url);
  dataFolder = await mkdtemp(path.join(tmpdir(), "abhay-data-"));

  const project = await db.project.create({ data: { kind: "github", name: "o/r", sourceKey: "https://github.com/o/r", repositoryUrl: "https://github.com/o/r" } });
  await cp(sample, path.join(dataFolder, "projects", project.id, commit), { recursive: true });
  const scan = await db.scan.create({ data: { projectId: project.id, status: "completed", commit } });
  const finding = await db.finding.create({
    data: { scanId: scan.id, rule: "sql-injection", title: "SQL injection", severity: "critical", message: "m", file, startLine: 9, endLine: 9, fingerprint: "f", matchHash: "f", snippet: "", snippetStart: 1 },
  });
  const request = await db.fixRequest.create({ data: { findingId: finding.id, status: "completed" } });
  const { diff, diffHash } = await createFixDiff(sample, edits, [file]);
  const fix = await db.fix.create({ data: { findingId: finding.id, fixRequestId: request.id, revision: 1, baseCommit: commit, edits, diff, diffHash, reason: "r", status: "approved" } });
  fixId = fix.id;
  await db.decision.create({ data: { fixId, action: "approve", diffHash, baseCommit: commit, person: "local-user" } });

  worker = await startWorker(
    {
      db, limits: loadLimits(), checkPackages: false, dataFolder, owner: "test-pull-request", fetch: github.fetch, log: () => undefined,
      aiProvider: () => { throw new Error("not used"); },
      githubToken: () => { if (!token) throw new AbhayError("not_configured", "The setting GITHUB_TOKEN is missing."); return token; },
    },
    database.url,
  );
});
afterAll(async () => {
  await worker.stop();
  await db.$disconnect();
  await database.drop();
  await rm(dataFolder, { recursive: true, force: true });
});

const request = (body: object = { confirmed: true }) => api("POST", `/api/fixes/${fixId}/pull-request`, body);
async function settled() {
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) {
    const record = await db.pullRequest.findUnique({ where: { fixId } });
    if (record?.status === "completed" || record?.status === "failed") return record;
  }
  throw new Error("Timed out");
}

describe("pull requests through the API", () => {
  it("needs a verified fix and a confirmation", async () => {
    expect(await request()).toMatchObject({ status: 409, body: { error: { code: "invalid_status_change" } } });
    await db.fix.update({ where: { id: fixId }, data: { status: "verified" } });
    await db.verification.create({ data: { fixId, status: "completed", result: "verified", checks: { create: { name: "tests", code: "fixed", result: "passed", durationMs: 1, log: "" } } } });
    expect((await request({})).status).toBe(400);
    expect((await request({ confirmed: false })).status).toBe(400);
    expect(await db.pullRequest.count()).toBe(0);
  });

  it("reports a missing token and can be tried again", async () => {
    expect((await request()).status).toBe(202);
    expect(await settled()).toMatchObject({ status: "failed", error: "The setting GITHUB_TOKEN is missing." });
    expect((await db.fix.findUniqueOrThrow({ where: { id: fixId } })).status).toBe("verified");
    expect(github.calls).toEqual([]);
  });

  it("opens exactly one pull request with neutral text", async () => {
    token = "test-token";
    const answers = await Promise.all([request(), request()]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([202, 409]);
    expect(await settled()).toMatchObject({ status: "completed", url: "https://github.com/o/r/pull/1" });
    expect((await db.fix.findUniqueOrThrow({ where: { id: fixId } })).status).toBe("pr_opened");
    expect((await request()).status).toBe(409);
    expect(github.pulls).toHaveLength(1);
    expect(github.trees[0]?.[0]).toMatchObject({ path: file, mode: "100644" });
    const text = JSON.stringify(github.pulls[0]);
    expect(text).toContain("Update users.js");
    expect(text).not.toMatch(/secur|vulnerab|inject|attack|exploit|abhay finding/i);
  });
});
