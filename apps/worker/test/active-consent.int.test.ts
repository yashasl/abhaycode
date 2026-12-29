import { loadLimits } from "@abhay/core";
import { addSite, connectQueue, createDatabase, createProof, type Database, giveConsent, type QueueConnection, recordProofResult, requestSiteScan, setEnvironment } from "@abhay/db";
import { listOwnerResources } from "@abhay/sandbox";
import type { Probe } from "@abhay/website";
import { startWorker } from "@abhay/worker";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createTestDatabase } from "../../../tests/support/database.ts";

/** Any use of this counts as contact with the website. */
let contacts = 0;
const contact = async (): Promise<never> => { contacts += 1; throw new Error("The website must not be contacted."); };
const probe: Probe = { lookup: contact, resolveTxt: contact, fetch: contact };
const owner = "test-active-consent";
const active = { level: "active", confirmed: true } as const;
const changing = { level: "active_changes", confirmed: true, changesConfirmed: true } as const;

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Database;
let worker: Awaited<ReturnType<typeof startWorker>>;
let queue: QueueConnection;
let projectId: string;
let siteId: string;
let number = 0;

/** Keeps jobs away from the worker, so a test decides when they run. */
const waiting = { send: async () => undefined } as unknown as QueueConnection;

async function provenSite(address: string): Promise<string> {
  const { site } = await addSite(db, { projectId, address });
  const proof = await createProof(db, site.id, "file");
  await recordProofResult(db, proof.id, { verified: true, detail: "" });
  return site.id;
}
const nothingSaved = async () => {
  expect(await db.siteScan.count({ where: { siteId } })).toBe(0);
  expect(await db.siteConsent.count({ where: { siteId } })).toBe(0);
};
async function runInWorker(id: string) {
  await queue.send("site-scan", id);
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 50))) {
    const scan = await db.siteScan.findUniqueOrThrow({ where: { id }, include: { checks: true } });
    if (scan.endedAt) return scan;
  }
  throw new Error("The scan did not end.");
}

beforeAll(async () => {
  database = await createTestDatabase("abhay_test_active_consent");
  db = createDatabase(database.url);
  worker = await startWorker({ db, limits: loadLimits(), checkPackages: false, dataFolder: "/nonexistent", owner, aiProvider: () => { throw new Error("No AI"); }, githubToken: () => "t", siteProbe: () => probe, log: () => undefined }, database.url);
  queue = await connectQueue(database.url, { worker: false, onError: () => undefined });
  projectId = (await db.project.create({ data: { kind: "github", name: "Example", sourceKey: "https://github.com/owner/example" } })).id;
});
afterAll(async () => {
  await queue.close();
  await worker.stop();
  await db.$disconnect();
  await database.drop();
});
beforeEach(async () => {
  contacts = 0;
  siteId = await provenSite(`https://copy${(number += 1)}.example.com`);
});

it("refuses active tests on a live site, whatever is confirmed", async () => {
  for (const input of [active, changing]) await expect(requestSiteScan(db, waiting, siteId, input)).rejects.toThrow(/never on a live site/);
  await nothingSaved();
});

it("needs the statement about customer data, also for a site that was added as a staging copy", async () => {
  await db.site.update({ where: { id: siteId }, data: { environment: "staging" } });
  await expect(requestSiteScan(db, waiting, siteId, active)).rejects.toThrow(/no real customer data/);
  await expect(setEnvironment(db, siteId, { environment: "staging", confirmed: false })).rejects.toThrow(/Confirm/);
  await nothingSaved();
  await setEnvironment(db, siteId, { environment: "staging", confirmed: true });
  await requestSiteScan(db, waiting, siteId, active);
  expect(await db.auditEvent.findFirst({ where: { action: "site_marked_staging", relatedId: siteId } })).toMatchObject({ detail: expect.stringContaining("no real customer data") });
});

it("needs a proof of ownership", async () => {
  await setEnvironment(db, siteId, { environment: "staging", confirmed: true });
  await db.siteProof.updateMany({ where: { siteId }, data: { status: "lost" } });
  await expect(requestSiteScan(db, waiting, siteId, active)).rejects.toThrow(/proof of ownership/);
  await nothingSaved();
});

it("needs a new confirmation for every scan, and a second one for tests that may change data", async () => {
  await setEnvironment(db, siteId, { environment: "staging", confirmed: true });
  await expect(requestSiteScan(db, waiting, siteId, { ...active, confirmed: false })).rejects.toThrow(/new confirmation/);
  await expect(requestSiteScan(db, waiting, siteId, { ...changing, changesConfirmed: false })).rejects.toThrow(/second confirmation/);
  await expect(requestSiteScan(db, waiting, siteId, { ...changing, confirmed: false })).rejects.toThrow(/new confirmation/);
  await nothingSaved();

  const first = await requestSiteScan(db, waiting, siteId, changing);
  const consents = await db.siteConsent.findMany({ where: { siteId }, orderBy: { level: "asc" } });
  expect(consents).toMatchObject([{ level: "active", scanId: first.id }, { level: "active_changes", scanId: first.id, text: expect.stringContaining("change or delete data") }]);
  await db.siteScan.update({ where: { id: first.id }, data: { status: "completed", endedAt: new Date() } });
  // The confirmations of the first scan do not count for a second one, or for safe checks.
  await expect(requestSiteScan(db, waiting, siteId, { ...active, confirmed: false })).rejects.toThrow(/new confirmation/);
  await expect(requestSiteScan(db, waiting, siteId, { level: "safe", confirmed: false })).rejects.toThrow(/Confirm that you may test/);
});

it("does not save consent for active tests without its scan, not even directly in the database", async () => {
  await expect(giveConsent(db, siteId, { person: "tester", level: "active" })).rejects.toThrow(/each scan/);
  await expect(db.siteConsent.create({ data: { siteId, person: "tester", level: "active", textVersion: "1", text: "x" } })).rejects.toThrow();
});

it("refuses hosts whose provider does not allow such tests", async () => {
  const id = await provenSite("https://shop.vercel.app");
  await setEnvironment(db, id, { environment: "staging", confirmed: true });
  await expect(requestSiteScan(db, waiting, id, active)).rejects.toThrow(/Vercel/);
});

it("checks everything again in the worker, before any contact with the website", async () => {
  // Jobs that were put in the database without the server's checks.
  const planted = (level: string) => db.siteScan.create({ data: { siteId, host: `copy${number}.example.com`, level, limits: {} } });
  expect(await runInWorker((await planted("active")).id)).toMatchObject({ status: "failed", reason: expect.stringContaining("never on a live site") });
  await setEnvironment(db, siteId, { environment: "staging", confirmed: true });
  expect(await runInWorker((await planted("active")).id)).toMatchObject({ status: "failed", reason: expect.stringContaining("new confirmation") });
  const { id } = await planted("active_changes");
  await giveConsent(db, siteId, { person: "tester", level: "active", scanId: id });
  expect(await runInWorker(id)).toMatchObject({ status: "failed", reason: expect.stringContaining("second confirmation") });
  expect(await runInWorker((await planted("everything")).id)).toMatchObject({ status: "failed", reason: "Unknown scan level." });
  expect(contacts).toBe(0);
});

it("stops a waiting scan when the site is marked as live", async () => {
  await setEnvironment(db, siteId, { environment: "staging", confirmed: true });
  const { id } = await requestSiteScan(db, waiting, siteId, active);
  await setEnvironment(db, siteId, { environment: "production" });
  expect(await db.site.findUniqueOrThrow({ where: { id: siteId } })).toMatchObject({ environment: "production", stagingConfirmedAt: null });
  expect(await runInWorker(id)).toMatchObject({ status: "stopped", requests: 0 });
  expect(contacts).toBe(0);
});

it("says that active tests are missing, and never shows safe checks as active ones", async () => {
  await setEnvironment(db, siteId, { environment: "staging", confirmed: true });
  const { id } = await requestSiteScan(db, waiting, siteId, active);
  expect(await runInWorker(id)).toMatchObject({ status: "failed", reason: expect.stringContaining("not available yet"), requests: 0, checks: [] });
  expect(contacts).toBe(0);
  expect(await listOwnerResources(owner)).toEqual([]);
});
