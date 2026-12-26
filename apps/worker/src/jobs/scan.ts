import { publicErrorMessage } from "@abhay/core";
import { completeScan, failScan } from "@abhay/db";
import { scanProject } from "@abhay/scanners";
import type { ActiveJobs, WorkerContext } from "../context.ts";
import { downloadProject } from "../files.ts";

export async function runScan(context: WorkerContext, active: ActiveJobs, id: string): Promise<void> {
  const { db, limits, owner } = context;
  const scan = await db.scan.findUnique({ where: { id }, include: { project: true } });
  if (!scan || scan.project.deletingAt || scan.status === "completed" || scan.status === "failed") return;
  await active.run(scan.projectId, async (signal) => {
    try {
      await db.scan.update({ where: { id }, data: { status: "running", startedAt: new Date() } });
      const files = await downloadProject(context, scan.project, signal);
      const result = await scanProject({ root: files.root, packages: context.checkPackages, limits, owner, project: scan.projectId, signal });
      await completeScan(db, scan, files, result);
    } catch (error) {
      if (signal.aborted) return;
      await failScan(db, scan, publicErrorMessage(error));
      throw error;
    }
  });
}
