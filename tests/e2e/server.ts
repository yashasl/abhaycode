import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { sampleProjectProvider } from "@abhay/ai/testing";
import { loadLimits } from "@abhay/core";
import { REPOSITORY_ROOT } from "@abhay/core/node";
import { createDatabase } from "@abhay/db";
import { type Probe } from "@abhay/website";
import { startWorker } from "@abhay/worker";
import { goodDns, startPracticeSite } from "../../packages/sandbox/test/practice-site.ts";
import { createTestDatabase } from "../support/database.ts";

/** The real web app, worker, database, scanner and sandbox. Only the AI answers are prepared. */
const port = process.env.PORT ?? "3123";
const database = await createTestDatabase("abhay_test_e2e");
const db = createDatabase(database.url);
const provider = sampleProjectProvider();
const dataFolder = await mkdtemp(path.join(tmpdir(), "abhay-e2e-"));
/** Every DNS proof is found, and every website is the practice site with planted problems. */
const practice = await startPracticeSite("vulnerable", "test-e2e-practice");
const probe: Probe = {
  lookup: async () => [practice.address],
  resolveTxt: async () => (await db.siteProof.findMany()).map((proof) => `abhay-verify=${proof.token}`),
  fetch: async () => ({ status: 404, body: "", truncated: false }),
};
const worker = await startWorker({ db, limits: loadLimits(), checkPackages: false, dataFolder, owner: "test-e2e", aiProvider: () => provider, githubToken: () => "test-token", log: console.log, siteProbe: () => probe, siteDns: () => goodDns, testOnlySiteAddress: practice.address, testOnlySiteSpeed: 10 }, database.url);
const web = spawn(process.execPath, [path.join(REPOSITORY_ROOT, "node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", port], {
  cwd: path.join(REPOSITORY_ROOT, "apps/web"),
  env: { ...process.env, DATABASE_URL: database.url, AI_MODEL: "claude-test", NEXT_TELEMETRY_DISABLED: "1" },
  stdio: "inherit",
});

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  web.kill("SIGTERM");
  await worker.stop();
  await practice.stop();
  await db.$disconnect();
  await database.drop();
  await rm(dataFolder, { recursive: true, force: true });
  process.exit(0);
}
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
