import { rm } from "node:fs/promises";
import { publicErrorMessage } from "@abhay/core";
import { completeScan, failScan } from "@abhay/db";
import { scanProject } from "@abhay/scanners";
import type { ActiveJobs, WorkerContext } from "../context.ts";
import { downloadOldVersions, downloadProject, secretKey } from "../files.ts";

export async function runScan(context: WorkerContext, active: ActiveJobs, id: string): Promise<void> {
  const { db, limits, owner } = context;
  const scan = await db.scan.findUnique({ where: { id }, include: { project: true } });
  if (!scan || scan.project.deletingAt || scan.status === "completed" || scan.status === "failed") return;
  await active.run(scan.projectId, async (signal) => {
    try {
      await db.scan.update({ where: { id }, data: { status: "running", startedAt: new Date() } });
      const files = await downloadProject(context, scan.project, signal);
      const older = await downloadOldVersions(context, scan.project, files.commit, signal);
      try {
        const result = await scanProject({ root: files.root, packages: context.checkPackages, limits, owner, project: scan.projectId, signal, website: { secretKey: await secretKey(context) }, ...(older.folder ? { history: older.folder } : {}) });
        await completeScan(db, scan, files, { ...result, warnings: [...result.warnings, ...older.warnings] });
      } finally {
        if (older.folder) await rm(older.folder, { recursive: true, force: true });
      }
    } catch (error) {
      if (signal.aborted) return;
      await failScan(db, scan, publicErrorMessage(error));
      throw error;
    }
  });
}
