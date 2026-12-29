import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { sampleProjectProvider } from "@abhay/ai/testing";
import { loadLimits } from "@abhay/core";
import { addSite, assertScannable, connectQueue, createProof, createDatabase, currentProof, type Database, giveConsent, type QueueConnection, requestProofCheck } from "@abhay/db";
import { dnsRecordValue, type FetchResult, PROOF_FILE_PATH, type Probe } from "@abhay/website";
import { startWorker } from "@abhay/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../../../tests/support/database.ts";

/** A probe the tests steer, so the worker never touches the network. */
const state: { txt: string[]; file: Partial<FetchResult>; anyPath: boolean; addresses: string[] } = {
  txt: [],
  file: { status: 404, body: "", truncated: false },
  anyPath: false,
  addresses: ["93.184.216.34"],
};
const probe: Probe = {
  lookup: async () => state.addresses,
  resolveTxt: async () => {
    if (state.txt.length === 0) throw new Error("no record");
    return state.txt;
  },
  fetch: async (_target, requested) => {
    if (requested === PROOF_FILE_PATH || state.anyPath) return { status: 404, body: "", truncated: false, ...state.file };
    return { status: 404, body: "", truncated: false };
  },
};

const owner = "test-site-proof";
let db: Database;
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let worker: Awaited<ReturnType<typeof startWorker>>;
let dataFolder: string;
let projectId: string;
let queue: QueueConnection;

beforeAll(async () => {
  database = await createTestDatabase("abhay_test_site_proof");
  db = createDatabase(database.url);
  dataFolder = await mkdtemp(path.join(tmpdir(), "abhay-data-"));
  worker = await startWorker(
    { db, limits: loadLimits(), checkPackages: false, dataFolder, owner, aiProvider: () => sampleProjectProvider(), githubToken: () => "t", siteProbe: () => probe, log: () => undefined },
    database.url,
  );
  // The worker created the queues at startup; this connection only enqueues jobs.
  queue = await connectQueue(database.url, { worker: false, onError: () => undefined });
  const project = await db.project.create({ data: { kind: "github", name: "Example", sourceKey: "https://github.com/owner/example" } });
  projectId = project.id;
});
afterAll(async () => {
  await queue.close();
  await worker.stop();
  await db.$disconnect();
  await database.drop();
  await rm(dataFolder, { recursive: true, force: true });
});

/** Asks the worker to check a proof, then waits until it has. */
async function checkAndWait(proofId: string): Promise<{ status: string; detail: string | null }> {
  await db.siteProof.update({ where: { id: proofId }, data: { lastCheckedAt: null } });
  await requestProofCheck(db, queue, proofId);
  for (const end = Date.now() + 30_000; Date.now() < end; ) {
    const proof = await db.siteProof.findUniqueOrThrow({ where: { id: proofId } });
    if (proof.lastCheckedAt) return { status: proof.status, detail: proof.detail };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The proof was never checked.");
}

describe("proving ownership of a website", () => {
  it("allows both methods for an owned domain and verifies a correct file", async () => {
    const { site, methods } = await addSite(db, { projectId, address: "https://example.com" });
    expect(methods).toEqual(["dns", "file"]);
    const proof = await createProof(db, site.id, "file");
    state.file = { status: 200, body: `${proof.token}\n` };
    state.anyPath = false;
    expect(await checkAndWait(proof.id)).toMatchObject({ status: "verified" });
    expect(await currentProof(db, site.id)).not.toBeNull();
  });

  it("verifies a correct DNS record", async () => {
    const { site } = await addSite(db, { projectId, address: "https://dns.example.com" });
    const proof = await createProof(db, site.id, "dns");
    state.txt = [dnsRecordValue(proof.token)];
    expect(await checkAndWait(proof.id)).toMatchObject({ status: "verified" });
  });

  it("stays unverified for a wrong token, a catch-all site and a missing record", async () => {
    const { site } = await addSite(db, { projectId, address: "https://wrong.example.com" });
    const bad = await createProof(db, site.id, "file");
    state.file = { status: 200, body: "not-the-token" };
    expect(await checkAndWait(bad.id)).toMatchObject({ status: "waiting" });

    const catchAll = await createProof(db, site.id, "file");
    state.file = { status: 200, body: `${catchAll.token}\n` };
    state.anyPath = true; // the site answers the token for any path
    expect((await checkAndWait(catchAll.id)).status).toBe("waiting");
    state.anyPath = false;

    const noRecord = await createProof(db, site.id, "dns");
    state.txt = [];
    expect(await checkAndWait(noRecord.id)).toMatchObject({ status: "waiting" });
  });

  it("refuses the DNS method for shared hosting and refuses an expired token", async () => {
    const { site, methods } = await addSite(db, { projectId, address: "https://myapp.github.io" });
    expect(methods).toEqual(["file"]);
    await expect(createProof(db, site.id, "dns")).rejects.toThrow(/file method/);

    const proof = await createProof(db, site.id, "file");
    await db.siteProof.update({ where: { id: proof.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(requestProofCheck(db, queue, proof.id)).rejects.toThrow(/expired/);
  });

  it("will not let a scan start without both a current proof and consent", async () => {
    const { site } = await addSite(db, { projectId, address: "https://gated.example.com" });
    await expect(assertScannable(db, site.id, "safe")).rejects.toThrow(/proof of ownership/);

    const proof = await createProof(db, site.id, "file");
    state.file = { status: 200, body: proof.token };
    state.anyPath = false;
    await checkAndWait(proof.id);
    await expect(assertScannable(db, site.id, "safe")).rejects.toThrow(/Confirm that you may test/);

    await giveConsent(db, site.id, { person: "tester", level: "safe" });
    await expect(assertScannable(db, site.id, "safe")).resolves.toBeUndefined();
    // A verified proof does not run out, because every scan looks it up again. Active tests never touch a live site.
    await db.siteProof.update({ where: { id: proof.id }, data: { expiresAt: new Date(0) } });
    await expect(assertScannable(db, site.id, "safe")).resolves.toBeUndefined();
    await expect(giveConsent(db, site.id, { person: "tester", level: "active" })).rejects.toThrow(/new confirmation for each scan/);
    await expect(assertScannable(db, site.id, "active")).rejects.toThrow(/staging/);
  });

  it("notices a removed token and closes the site for scans again", async () => {
    const { site } = await addSite(db, { projectId, address: "https://removed.example.com" });
    const proof = await createProof(db, site.id, "file");
    state.file = { status: 200, body: proof.token };
    expect(await checkAndWait(proof.id)).toMatchObject({ status: "verified" });
    await giveConsent(db, site.id, { person: "tester", level: "safe" });
    await assertScannable(db, site.id, "safe");

    state.file = { status: 404, body: "" };
    expect(await checkAndWait(proof.id)).toMatchObject({ status: "lost" });
    await expect(assertScannable(db, site.id, "safe")).rejects.toThrow(/proof of ownership/);
  });

  it("reopens the same site instead of adding it twice", async () => {
    const first = await addSite(db, { projectId, address: "https://twice.example.com" });
    const again = await addSite(db, { projectId, address: "https://twice.example.com" });
    expect(again.added).toBe(false);
    expect(again.site.id).toBe(first.site.id);
  });
});
