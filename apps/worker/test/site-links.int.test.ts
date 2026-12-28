import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFixDiff, writeOverlay } from "@abhay/ai";
import { FakeProvider } from "@abhay/ai/testing";
import { loadLimits } from "@abhay/core";
import { REPOSITORY_ROOT, sha256 } from "@abhay/core/node";
import { addSite, chooseLink, completeScan, connectQueue, createDatabase, createProof, type Database, decideFix, openCodeFinding, type QueueConnection, recordProofResult, requestFix, requestRecheck, requestSiteScan, requestVerification } from "@abhay/db";
import { listOwnerResources } from "@abhay/sandbox";
import { scanProject } from "@abhay/scanners";
import { dnsRecordValue, type Probe } from "@abhay/website";
import { startWorker, type WorkerContext } from "@abhay/worker";
import { afterAll, beforeAll, expect, it } from "vitest";
import { copyShop, goodDns, PRACTICE_KEY, type PracticeSite, startPracticeSite } from "../../../packages/sandbox/test/practice-site.ts";
import { createTestDatabase } from "../../../tests/support/database.ts";
import { secretKey } from "../src/files.ts";

const owner = "test-site-links";
const COMMIT = "a".repeat(40);
const START = "  const app = express();\n";
/** What an AI would answer for a missing header. */
const answer = {
  summary: "S", impact: "I", uncertainty: "U", changeReason: "Every page gets the header.",
  edits: [{ file: "src/app.js", find: `${START}\n`, replace: `${START}  app.use((_request, response, next) => {\n    response.setHeader("X-Frame-Options", "SAMEORIGIN");\n    next();\n  });\n\n` }],
};
const provider = new FakeProvider([answer]);

let db: Database;
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let worker: Awaited<ReturnType<typeof startWorker>>;
let queue: QueueConnection;
let folder: string;
let root: string;
let projectId: string;
let siteId: string;
let context: WorkerContext;
let practice: PracticeSite | undefined;
let txt: string[] = [];
const probe: Probe = { lookup: async () => [practice?.address ?? ""], resolveTxt: async () => txt, fetch: async () => ({ status: 404, body: "", truncated: false }) };

async function deploy(app: string): Promise<void> {
  await practice?.stop();
  practice = await startPracticeSite({ app }, "test-site-links-practice");
  context.testOnlySiteAddress = practice.address;
}
async function scanCode(): Promise<string> {
  const scan = await db.scan.create({ data: { projectId, status: "running" } });
  await completeScan(db, scan, { commit: COMMIT }, await scanProject({ root, packages: false, limits: loadLimits(), owner, website: { secretKey: await secretKey(context) } }));
  return scan.id;
}
async function ended<T extends { endedAt: Date | null }>(read: () => Promise<T>): Promise<T> {
  for (const end = Date.now() + 250_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 200))) {
    const record = await read();
    if (record.endedAt) return record;
  }
  throw new Error("It took too long.");
}
const siteScan = (id: string) => ended(() => db.siteScan.findUniqueOrThrow({ where: { id }, include: { checks: true, findings: { include: { link: true }, orderBy: { position: "asc" } } } }));
const findingOf = async (scanId: string, check: string) => db.siteFinding.findFirstOrThrow({ where: { scanId, check }, include: { link: true } });

beforeAll(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "abhay-links-"));
  database = await createTestDatabase("abhay_test_site_links");
  db = createDatabase(database.url);
  context = { db, limits: loadLimits(), checkPackages: false, dataFolder: path.join(folder, "data"), owner, aiProvider: () => provider, githubToken: () => "t", siteProbe: () => probe, siteDns: () => goodDns, testOnlySiteSpeed: 10, log: () => undefined };
  projectId = (await db.project.create({ data: { kind: "github", name: "Shop", sourceKey: "https://github.com/owner/shop" } })).id;
  // The project as the worker downloads it.
  root = path.join(context.dataFolder, "projects", projectId, COMMIT);
  await mkdir(path.dirname(root), { recursive: true });
  await copyShop(root);
  await deploy(root);
  worker = await startWorker(context, database.url);
  queue = await connectQueue(database.url, { worker: false, onError: () => undefined });
  siteId = (await addSite(db, { projectId, address: "https://linked.example.com" })).site.id;
  const proof = await createProof(db, siteId, "dns");
  await recordProofResult(db, proof.id, { verified: true, detail: "" });
  txt = [dnsRecordValue(proof.token)];
});
afterAll(async () => {
  await queue.close();
  await worker.stop();
  await practice?.stop();
  await db.$disconnect();
  await database.drop();
  await rm(folder, { recursive: true, force: true });
});

let scanId: string;

it("links the planted problems of the live website to their lines", async () => {
  await scanCode();
  scanId = (await requestSiteScan(db, queue, siteId, { level: "safe", confirmed: true })).id;
  const scan = await siteScan(scanId);
  expect(scan).toMatchObject({ status: "completed" });
  const planted = JSON.parse(await readFile(path.join(REPOSITORY_ROOT, "fixtures/websites/shop-app/planted-links.json"), "utf8")) as { check: string; file: string; line?: number; name?: string }[];
  const lockfile = (await readFile(path.join(root, "package-lock.json"), "utf8")).split("\n");
  const results = planted.map(({ check, file, line, name }) => {
    const link = scan.findings.find((finding) => finding.check === check)?.link;
    const wanted = line ?? lockfile.findIndex((text) => text.includes(`"node_modules/${name}"`)) + 1;
    const result = !link?.file ? "missing" : link.file === file && link.startLine === wanted ? "right" : "wrong";
    return { check, result, strength: link?.strength, place: `${link?.file}:${link?.startLine}`, reason: link?.reason };
  });
  const count = (wanted: string) => results.filter(({ result }) => result === wanted).length;
  console.info(`planted links: ${count("right")} right, ${count("wrong")} wrong, ${count("missing")} missing`);
  expect(results.filter(({ result }) => result !== "right")).toEqual([]);
  // Nothing outside the code gets a place in it.
  const elsewhere = scan.findings.filter((finding) => ["https", "certificate", "tls"].includes(finding.check));
  expect(elsewhere.length).toBeGreaterThan(0);
  for (const { link } of elsewhere) expect(link).toMatchObject({ strength: "no_match", file: null });
  // The key is compared by a keyed hash. It is nowhere in the database.
  expect(scan.findings.find((finding) => finding.check === "secrets")?.link).toMatchObject({ strength: "confirmed", findingId: expect.any(String) });
  const saved = JSON.stringify([await db.scan.findMany(), await db.finding.findMany(), scan]);
  expect(saved).not.toContain(PRACTICE_KEY);
  expect(saved).not.toContain(sha256(PRACTICE_KEY));
});

it("takes a missing header from the live website to a verified fix and a passed live check", async () => {
  const website = await findingOf(scanId, "framing");
  expect(website.link).toMatchObject({ strength: "likely", file: "src/app.js", startLine: 7 });
  const finding = await openCodeFinding(db, website.id);
  expect(finding).toMatchObject({ kind: "website", rule: "site-framing", file: "src/app.js", startLine: 7, siteFindingId: website.id });
  expect((await openCodeFinding(db, website.id)).id).toBe(finding.id);

  const request = await requestFix(db, queue, finding.id, { consent: true, provider: provider.name });
  await ended(() => db.fixRequest.findUniqueOrThrow({ where: { id: request.id } }));
  const fix = await db.fix.findFirstOrThrow({ where: { findingId: finding.id } });
  await expect(requestVerification(db, queue, fix.id)).rejects.toThrow();
  await decideFix(db, queue, fix.id, { action: "approve", diffHash: fix.diffHash });
  const { id } = await requestVerification(db, queue, fix.id);
  const verification = await ended(() => db.verification.findUniqueOrThrow({ where: { id }, include: { checks: { orderBy: { createdAt: "asc" } } } }));
  expect(verification.reason).toContain("gone when the fixed app runs in the sandbox");
  expect(verification.result).toBe("verified");
  expect(verification.checks.filter((check) => check.name === "website").map((check) => `${check.code} ${check.result}`)).toEqual(["original passed", "fixed passed"]);
  // The sandbox never says that the problem is gone on the website.
  expect((await db.siteFinding.findUniqueOrThrow({ where: { id: website.id } })).goneAt).toBeNull();

  // Not deployed yet, so the problem is still there.
  const early = await siteScan((await requestRecheck(db, queue, website.id)).id);
  expect(early).toMatchObject({ status: "completed", recheckOfId: website.id });
  expect(early.checks.map((check) => check.check)).toEqual(["framing"]);
  expect(early.findings).toHaveLength(1);
  expect((await db.siteFinding.findUniqueOrThrow({ where: { id: website.id } })).goneAt).toBeNull();

  const fixed = path.join(folder, "fixed");
  await cp(root, fixed, { recursive: true });
  await rm(path.join(fixed, "src/app.js"));
  await writeOverlay(fixed, (await createFixDiff(root, answer.edits, ["src/app.js"])).files);
  await deploy(fixed);
  practice?.log();
  const late = await siteScan((await requestRecheck(db, queue, website.id)).id);
  expect(late).toMatchObject({ status: "completed", findings: [], checks: [{ check: "framing", state: "passed" }] });
  expect(new Set(practice?.log().map((entry) => entry.method))).toEqual(new Set(["GET"]));
  expect((await db.siteFinding.findUniqueOrThrow({ where: { id: website.id } })).goneAt).not.toBeNull();
  expect(await listOwnerResources(owner)).toEqual([]);
});

it("keeps the place that a person chose, and does not take a site that is down for a fixed one", async () => {
  const website = await findingOf(scanId, "csp");
  await expect(chooseLink(db, website.id, { file: "../secret.js", line: 1 })).rejects.toThrow(/no such file/);
  await expect(chooseLink(db, website.id, { file: "src/server.js", line: 999 })).rejects.toThrow(/only 4 lines/);
  await chooseLink(db, website.id, { file: "src/server.js", line: 3 });
  const cookie = await findingOf(scanId, "cookies");
  await chooseLink(db, cookie.id, { none: true });
  await expect(openCodeFinding(db, cookie.id)).rejects.toThrow(/linked to a line/);
  const newest = await scanCode();
  expect((await findingOf(scanId, "csp")).link).toMatchObject({ scanId: newest, file: "src/server.js", startLine: 3, chosenBy: "local-user" });
  expect((await findingOf(scanId, "cookies")).link).toMatchObject({ strength: "no_match", chosenBy: "local-user" });
  expect((await findingOf(scanId, "referrer")).link).toMatchObject({ scanId: newest, strength: "confirmed", startLine: 10 });

  await practice?.stop();
  practice = undefined;
  context.testOnlySiteAddress = "172.17.255.254";
  probe.lookup = async () => ["172.17.255.254"];
  const down = await siteScan((await requestRecheck(db, queue, website.id)).id);
  expect(down.status).toBe("failed");
  expect((await db.siteFinding.findUniqueOrThrow({ where: { id: website.id } })).goneAt).toBeNull();
});
