import { AbhayError } from "@abhay/core";
import { connectQueue, deleteOldEvidence, isMissing, type JobName, lockWorker } from "@abhay/db";
import { removeOwnerResources } from "@abhay/sandbox";
import { ActiveJobs, type WorkerContext } from "./context.ts";
import { deleteProject } from "./jobs/delete-project.ts";
import { runFix } from "./jobs/fix.ts";
import { runPullRequest } from "./jobs/pull-request.ts";
import { runScan } from "./jobs/scan.ts";
import { runSiteExplanation } from "./jobs/site-explanation.ts";
import { runSiteProof } from "./jobs/site-proof.ts";
import { runSiteScan } from "./jobs/site-scan.ts";
import { runVerification } from "./jobs/verification.ts";

export type { WorkerContext } from "./context.ts";

const EVIDENCE_CHECK_MS = 6 * 60 * 60_000;

/** Starts all job handlers. Run only one worker for each database. */
export async function startWorker(context: WorkerContext, databaseUrl: string): Promise<{ stop: () => Promise<void> }> {
  const { db, log } = context;
  const lock = await lockWorker(databaseUrl, () => {
    log("The connection to the database was lost.");
    context.onFatal?.();
  });
  const active = new ActiveJobs();
  const running = new Set<string>();
  const queue = await connectQueue(databaseUrl, { worker: true, onError: (error) => log(`Queue error: ${error.name}`) });

  const handlers: Record<JobName, (id: string) => Promise<void>> = {
    scan: (id) => runScan(context, active, id),
    fix: (id) => runFix(context, active, id),
    verification: (id) => runVerification(context, active, id),
    "pull-request": (id) => runPullRequest(context, active, id),
    "delete-project": (id) => deleteProject(context, active, id),
    "site-proof": (id) => runSiteProof(context, active, id),
    "site-scan": (id) => runSiteScan(context, active, id),
    "site-explanation": (id) => runSiteExplanation(context, active, id),
  };

  await removeOwnerResources(context.owner);
  for (const [name, handler] of Object.entries(handlers) as [JobName, (id: string) => Promise<void>][]) {
    await queue.work(name, async (id) => {
      if (running.has(id)) return;
      running.add(id);
      try {
        log(`${name} ${id}: started`);
        await handler(id);
        log(`${name} ${id}: finished`);
      } catch (error) {
        // Only the kind of error is logged. Messages could contain source code.
        const kind = error instanceof AbhayError ? error.code : error instanceof Error ? error.name : "unknown";
        log(`${name} ${id}: failed (${kind})`);
        // The handlers save their own failures. Repeat a job only when that was not possible.
        const repeat = name === "delete-project" || (!isMissing(error) && !(await isSettled(name, id)));
        // The queue stores this error, so the original one is left out on purpose.
        // eslint-disable-next-line preserve-caught-error
        if (repeat) throw new Error(kind);
      } finally {
        running.delete(id);
      }
    });
  }

  async function isSettled(name: JobName, id: string): Promise<boolean> {
    const select = { status: true } as const;
    const record =
      name === "scan" ? await db.scan.findUnique({ where: { id }, select })
      : name === "fix" ? await db.fixRequest.findUnique({ where: { id }, select })
      : name === "verification" ? await db.verification.findUnique({ where: { id }, select })
      : name === "pull-request" ? await db.pullRequest.findUnique({ where: { id }, select })
      : name === "site-explanation" ? await db.siteExplanation.findUnique({ where: { id }, select })
      : name === "site-scan" ? await db.siteScan.findUnique({ where: { id }, select })
      : null;
    return !record || record.status === "completed" || record.status === "failed" || record.status === "stopped";
  }

  // Continue what an earlier worker left unfinished. Handlers skip work that is already done.
  const unfinished = { where: { status: { in: ["queued" as const, "running" as const] } }, select: { id: true } };
  const [scans, fixes, verifications, pullRequests, siteScans, siteExplanations, deletions] = await Promise.all([
    db.scan.findMany(unfinished),
    db.fixRequest.findMany(unfinished),
    db.verification.findMany(unfinished),
    db.pullRequest.findMany(unfinished),
    db.siteScan.findMany(unfinished),
    db.siteExplanation.findMany(unfinished),
    db.project.findMany({ where: { deletingAt: { not: null } }, select: { id: true } }),
  ]);
  for (const { id } of scans) await queue.send("scan", id);
  for (const { id } of fixes) await queue.send("fix", id);
  for (const { id } of verifications) await queue.send("verification", id);
  for (const { id } of pullRequests) await queue.send("pull-request", id);
  for (const { id } of siteScans) await queue.send("site-scan", id);
  for (const { id } of siteExplanations) await queue.send("site-explanation", id);
  for (const { id } of deletions) await queue.send("delete-project", id);

  const cleanUp = () => deleteOldEvidence(db, new Date()).catch((error: unknown) => log(`Old evidence could not be deleted: ${error instanceof Error ? error.name : "unknown"}`));
  await cleanUp();
  const cleaning = setInterval(() => void cleanUp(), EVIDENCE_CHECK_MS);

  return {
    async stop() {
      clearInterval(cleaning);
      await active.stopAll();
      await queue.close();
      await lock.release();
    },
  };
}
