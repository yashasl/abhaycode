import { AbhayError, type ScanResult } from "@abhay/core";
import { type Database, isDuplicate } from "../client.ts";
import type { Scan } from "../generated/client.ts";
import type { JobQueue } from "../queue.ts";
import { audit, WORKER } from "./audit.ts";
import { activeProject } from "./projects.ts";
import { linkProject } from "./site-links.ts";

export async function requestScan(db: Database, queue: JobQueue, projectId: string): Promise<Scan> {
  await activeProject(db, projectId);
  let scan: Scan;
  try {
    scan = await db.$transaction(async (tx) => {
      const created = await tx.scan.create({ data: { projectId } });
      await audit(tx, projectId, "scan_requested", { related: { type: "scan", id: created.id } });
      return created;
    });
  } catch (error) {
    if (isDuplicate(error)) throw new AbhayError("conflict", "A scan of this project is already running.");
    throw error;
  }
  await queue.send("scan", scan.id);
  return scan;
}

/** Saves the result once. A repeated job replaces what an interrupted one saved. */
export async function completeScan(db: Database, scan: Pick<Scan, "id" | "projectId">, source: { commit: string; defaultBranch?: string }, result: ScanResult): Promise<void> {
  await db.$transaction(async (tx) => {
    // The same finding may have been dismissed in the latest earlier scan that reported it.
    const earlier = await tx.finding.findMany({
      where: { scan: { projectId: scan.projectId }, scanId: { not: scan.id }, fingerprint: { in: result.findings.map((finding) => finding.fingerprint) } },
      orderBy: { scan: { createdAt: "asc" } },
      select: { fingerprint: true, status: true, dismissReason: true },
    });
    const latest = new Map(earlier.map((finding) => [finding.fingerprint, finding]));

    await tx.finding.deleteMany({ where: { scanId: scan.id } });
    await tx.finding.createMany({
      data: result.findings.map((finding) => {
        const before = latest.get(finding.fingerprint);
        return { ...finding, scanId: scan.id, ...(before?.status === "dismissed" ? { status: before.status, dismissReason: before.dismissReason } : {}) };
      }),
    });
    await tx.scan.update({
      where: { id: scan.id },
      data: {
        status: "completed",
        commit: source.commit,
        scannerVersion: result.scannerVersion,
        rulesVersion: result.rulesVersion,
        filesScanned: result.filesScanned,
        unparsedFiles: result.unparsedFiles,
        warnings: result.warnings,
        ...(result.codeMap ? { codeMap: result.codeMap } : {}),
        endedAt: new Date(),
      },
    });
    await linkProject(tx, scan.projectId);
    if (source.defaultBranch) await tx.project.update({ where: { id: scan.projectId }, data: { defaultBranch: source.defaultBranch } });
    await audit(tx, scan.projectId, "scan_completed", { person: WORKER, detail: `${result.findings.length} findings`, related: { type: "scan", id: scan.id } });
  });
}

export async function failScan(db: Database, scan: Pick<Scan, "id" | "projectId">, message: string): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.scan.update({ where: { id: scan.id }, data: { status: "failed", error: message, endedAt: new Date() } });
    await audit(tx, scan.projectId, "scan_failed", { person: WORKER, detail: message, related: { type: "scan", id: scan.id } });
  });
}
