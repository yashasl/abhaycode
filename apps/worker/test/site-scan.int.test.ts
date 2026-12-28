import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { sampleProjectProvider } from "@abhay/ai/testing";
import { loadLimits, SITE_CHECK_IDS } from "@abhay/core";
import { addSite, connectQueue, createDatabase, createProof, type Database, deleteSite, type QueueConnection, recordProofResult, requestSiteScan, type SiteScan, stopSiteScan } from "@abhay/db";
import { DockerSession, ensureImage, listOwnerResources, NODE_IMAGE } from "@abhay/sandbox";
import { dnsRecordValue, type Probe } from "@abhay/website";
import { goodDns, type PracticeSite, startPracticeSite } from "../../../packages/sandbox/test/practice-site.ts";
import { startWorker, type WorkerContext } from "@abhay/worker";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestDatabase } from "../../../tests/support/database.ts";

const owner = "test-site-scan";
/** Answers "/" and prints each request, so the test can read what the site really saw. "slow" never answers. */
const SITE = `
const fs = require("node:fs");
require("node:http").createServer((request, response) => {
  fs.appendFileSync("/tmp/log", JSON.stringify({ at: Date.now(), method: request.method, url: request.url, host: request.headers.host, agent: request.headers["user-agent"] }) + "\\n");
  if (request.headers.host.startsWith("slow")) return;
  if (request.headers.host.startsWith("busy")) response.writeHead(503, { "retry-after": "1" });
  response.end("hello");
}).listen(80, () => fs.writeFileSync("/tmp/ready", ""));
`;
const site = new DockerSession({ owner: "test-site-scan-site", limits: loadLimits() });
let siteContainer: string;
let siteIp: string;
let txt: string[] = [];
const probe: Probe = { lookup: async () => [siteIp], resolveTxt: async () => txt, fetch: async () => ({ status: 404, body: "", truncated: false }) };

let db: Database;
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let worker: Awaited<ReturnType<typeof startWorker>>;
let queue: QueueConnection;
let dataFolder: string;
let projectId: string;
let context: WorkerContext;
const printed: string[] = [];

beforeAll(async () => {
  await ensureImage(NODE_IMAGE);
  siteContainer = await site.startBackground({ image: NODE_IMAGE, command: ["node", "-e", SITE], network: "bridge" });
  await site.waitForFile(siteContainer, "/tmp/ready");
  siteIp = execFileSync("docker", ["inspect", "--format", "{{.NetworkSettings.Networks.bridge.IPAddress}}", siteContainer], { encoding: "utf8" }).trim();
  database = await createTestDatabase("abhay_test_site_scan");
  db = createDatabase(database.url);
  dataFolder = await mkdtemp(path.join(tmpdir(), "abhay-data-"));
  context = { db, limits: loadLimits(), checkPackages: false, dataFolder, owner, aiProvider: () => sampleProjectProvider(), githubToken: () => "t", siteProbe: () => probe, siteDns: () => goodDns, testOnlySiteAddress: siteIp, log: (message) => printed.push(message) };
  worker = await startWorker(context, database.url);
  queue = await connectQueue(database.url, { worker: false, onError: () => undefined });
  projectId = (await db.project.create({ data: { kind: "github", name: "Example", sourceKey: "https://github.com/owner/example" } })).id;
});
afterAll(async () => {
  await queue.close();
  await worker.stop();
  await db.$disconnect();
  await database.drop();
  await site.cleanup();
  await rm(dataFolder, { recursive: true, force: true });
});

const siteLog = () => execFileSync("docker", ["exec", siteContainer, "sh", "-c", "mv /tmp/log /tmp/read 2>/dev/null && cat /tmp/read; true"], { encoding: "utf8" }).split("\n").filter(Boolean).map((line) => JSON.parse(line) as { at: number; method: string; url: string; host: string; agent: string });

async function provenSite(host: string): Promise<{ id: string; proofId: string }> {
  const { site: added } = await addSite(db, { projectId, address: `http://${host}` });
  const proof = await createProof(db, added.id, "dns");
  await recordProofResult(db, proof.id, { verified: true, detail: "" });
  txt = [dnsRecordValue(proof.token)];
  return { id: added.id, proofId: proof.id };
}
async function until(id: string, ready: (scan: SiteScan) => boolean): Promise<SiteScan> {
  for (const end = Date.now() + 200_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) {
    const scan = await db.siteScan.findUniqueOrThrow({ where: { id } });
    if (ready(scan)) return scan;
  }
  throw new Error("The scan took too long.");
}
const ended = (scan: SiteScan) => scan.endedAt !== null;

it("needs the confirmation, then reads the site gently and leaves nothing behind", async () => {
  siteLog();
  const { id } = await provenSite("good.example.com");
  await expect(requestSiteScan(db, queue, id, { level: "safe", confirmed: false })).rejects.toThrow(/Confirm/);
  const { id: scanId } = await requestSiteScan(db, queue, id, { level: "safe", confirmed: true });
  await expect(requestSiteScan(db, queue, id, { level: "safe", confirmed: true })).rejects.toThrow(/already running/);
  // This scan has the normal speed. The first requests are enough to see it, and the last test has a whole scan.
  const seen: ReturnType<typeof siteLog> = [];
  for (const end = Date.now() + 40_000; seen.length < 5 && Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 200))) seen.push(...siteLog());
  await stopSiteScan(db, scanId);
  expect(await until(scanId, ended)).toMatchObject({ status: "stopped", address: siteIp });
  siteLog();
  // robots.txt, three times the start page to learn its normal speed, https, and one question as a made-up website.
  expect(seen.slice(0, 5).map(({ method, url, host }) => `${method} ${host}${url}`)).toEqual(["GET good.example.com/robots.txt", ...Array(4).fill("GET good.example.com/")]);
  expect(seen[0]?.agent).toMatch(/^Abhay\/2\.0 \(\+https:\S+; scan [0-9a-f]{12}\)$/);
  for (const [index, request] of seen.entries()) if (index > 0) expect(request.at - (seen[index - 1]?.at ?? 0)).toBeGreaterThanOrEqual(450);
  expect(await listOwnerResources(owner)).toEqual([]);
});

it("does not contact the site when the proof is gone", async () => {
  const { id, proofId } = await provenSite("moved.example.com");
  txt = [];
  const scan = await requestSiteScan(db, queue, id, { level: "safe", confirmed: true });
  expect(await until(scan.id, ended)).toMatchObject({ status: "failed", requests: 0, reason: expect.stringContaining("proof of ownership is gone") });
  expect((await db.siteProof.findUniqueOrThrow({ where: { id: proofId } })).status).toBe("lost");
  expect(siteLog()).toEqual([]);
});

it("stops when the site says it is too busy", async () => {
  const { id } = await provenSite("busy.example.com");
  const scan = await requestSiteScan(db, queue, id, { level: "safe", confirmed: true });
  expect(await until(scan.id, ended)).toMatchObject({ status: "failed", requests: 3, reason: expect.stringContaining("too busy") });
  siteLog();
});

it("stops within seconds, by the button and when the site is removed", async () => {
  const { id } = await provenSite("slow.example.com");
  const scan = await requestSiteScan(db, queue, id, { level: "safe", confirmed: true });
  const waitForRequest = async () => {
    for (const end = Date.now() + 20_000; siteLog().length === 0; await new Promise((resolve) => setTimeout(resolve, 200))) if (Date.now() > end) throw new Error("No request");
  };
  await waitForRequest();
  const asked = Date.now();
  await stopSiteScan(db, scan.id);
  expect(await until(scan.id, ended)).toMatchObject({ status: "stopped" });
  expect(Date.now() - asked).toBeLessThan(8000);
  await expect(stopSiteScan(db, scan.id)).rejects.toThrow(/already ended/);

  await requestSiteScan(db, queue, id, { level: "safe", confirmed: true });
  await waitForRequest();
  await deleteSite(db, id);
  for (const end = Date.now() + 15_000; (await listOwnerResources(owner)).length > 0; ) {
    if (Date.now() > end) throw new Error("Containers were left behind.");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
});

it("saves the results without any secret", async () => {
  const { id } = await provenSite("shop.example.com");
  const practice: PracticeSite = await startPracticeSite("vulnerable", "test-site-scan-practice");
  const before = siteIp;
  siteIp = practice.address;
  context.testOnlySiteAddress = practice.address;
  context.testOnlySiteSpeed = 10;
  try {
    const { id: scanId } = await requestSiteScan(db, queue, id, { level: "safe", confirmed: true, followRobots: false });
    await until(scanId, ended);
    const saved = await db.siteScan.findUniqueOrThrow({ where: { id: scanId }, include: { checks: true, findings: { orderBy: { position: "asc" } } } });
    expect(saved).toMatchObject({ status: "completed", followRobots: false, address: practice.address, reason: null });
    expect(saved.checks).toHaveLength(SITE_CHECK_IDS.length);
    expect(saved.findings[0]).toMatchObject({ state: "must_fix", severity: "high" });
    expect(saved.findings.some((finding) => finding.check === "secrets")).toBe(true);
    expect(saved.tools).toContain("Retire.js 6.1.3");
    const log = practice.log();
    expect(log.some((request) => request.url === "/private/report")).toBe(true);
    expect(saved.requests).toBeGreaterThanOrEqual(log.length);
    expect(saved.requests - log.length).toBeLessThanOrEqual(7);
    expect(saved.findings.filter((finding) => finding.check === "exposed_files")).toHaveLength(2);
    expect(saved.pagesChecked).toBeGreaterThan(3);
    // The whole database and everything the worker printed, not only the scan.
    const tables = await db.$queryRaw<{ name: string }[]>`SELECT quote_ident(table_schema) || '.' || quote_ident(table_name) AS name FROM information_schema.tables WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')`;
    let dump = "";
    for (const { name } of tables) dump += (await db.$queryRawUnsafe<{ row: string }[]>(`SELECT t::text AS row FROM ${name} t`)).map(({ row }) => row).join("\n");
    expect(dump).toContain("secrets");
    expect(dump + printed.join("\n")).not.toContain("9aQ2xT7bLm4VnR8kWc3ZpY6d");
    await deleteSite(db, id);
    expect(await db.siteFinding.count({ where: { scanId } })).toBe(0);
  } finally {
    siteIp = before;
    context.testOnlySiteAddress = before;
    delete context.testOnlySiteSpeed;
    await practice.stop();
  }
});
