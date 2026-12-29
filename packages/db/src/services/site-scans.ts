import { AbhayError, DEFAULT_SITE_SCAN_LIMITS, LOCAL_USER, type ScanLevel, type SiteScanResult, siteScanStatusesBefore } from "@abhay/core";
import { type Database, isDuplicate } from "../client.ts";
import type { SiteScan } from "../generated/client.ts";
import type { JobQueue } from "../queue.ts";
import { audit, WORKER } from "./audit.ts";
import { notFound } from "./projects.ts";
import { linkSiteScan } from "./site-links.ts";
import { activeSite, assertScannable, currentConsent, giveConsent } from "./sites.ts";

/**
 * Queues a scan. `confirmed` is the user's own statement that they may test this site, and `changesConfirmed` that data may be lost.
 * The statement for safe checks stays valid. Those for active tests are saved together with the one scan that they allow.
 */
export async function requestSiteScan(db: Database, queue: JobQueue, siteId: string, input: { level: ScanLevel; confirmed: boolean; changesConfirmed?: boolean; followRobots?: boolean; recheckOfId?: string }): Promise<SiteScan> {
  const site = await activeSite(db, siteId);
  if (input.level === "safe") {
    if (input.confirmed && !(await currentConsent(db, siteId, "safe"))) await db.$transaction((tx) => giveConsent(tx, siteId, { person: LOCAL_USER, level: "safe" }));
    await assertScannable(db, siteId, "safe");
  }
  let scan: SiteScan;
  try {
    scan = await db.$transaction(async (tx) => {
      const created = await tx.siteScan.create({ data: { siteId, host: site.host, level: input.level, followRobots: input.followRobots ?? true, recheckOfId: input.recheckOfId ?? null, limits: { ...DEFAULT_SITE_SCAN_LIMITS } } });
      if (input.level !== "safe") {
        if (input.confirmed) await giveConsent(tx, siteId, { person: LOCAL_USER, level: "active", scanId: created.id });
        if (input.changesConfirmed) await giveConsent(tx, siteId, { person: LOCAL_USER, level: "active_changes", scanId: created.id });
        // A refusal undoes the scan and its confirmations together.
        await assertScannable(tx, siteId, input.level, created.id);
      }
      await audit(tx, site.projectId, input.recheckOfId ? "site_recheck_requested" : "site_scan_requested", { detail: site.host, related: { type: "site", id: siteId } });
      return created;
    });
  } catch (error) {
    if (isDuplicate(error)) throw new AbhayError("conflict", "A scan of this website is already running.");
    throw error;
  }
  await queue.send("site-scan", scan.id);
  return scan;
}

/** Stops a waiting scan at once. The worker stops a running one within a few seconds. */
export async function stopSiteScan(db: Database, id: string): Promise<void> {
  if (await endSiteScan(db, id, "stopped", { reason: "You stopped the scan." }, { person: LOCAL_USER, from: "queued" })) return;
  const { count } = await db.siteScan.updateMany({ where: { id, status: "running" }, data: { stopRequestedAt: new Date() } });
  if (count > 0) return;
  if (!(await db.siteScan.findUnique({ where: { id } }))) throw notFound("scan");
  throw new AbhayError("conflict", "This scan has already ended.");
}

/** Saves how a scan ended, once. Returns false when it had already ended or no longer exists. */
export async function endSiteScan(
  db: Database,
  id: string,
  status: "completed" | "stopped" | "failed",
  data: { reason?: string; result?: SiteScanResult },
  options: { person?: string; from?: "queued" } = {},
): Promise<boolean> {
  const { reason, result } = data;
  return db.$transaction(async (tx) => {
    const { count } = await tx.siteScan.updateMany({
      where: { id, status: options.from ?? { in: siteScanStatusesBefore(status) } },
      data: {
        status,
        progress: null,
        endedAt: new Date(),
        ...(reason ? { reason } : {}),
        ...(result
          ? { requests: result.requests, pagesChecked: result.pagesChecked, pagesSkipped: result.pagesSkipped, skipped: result.skipped.map((entry) => ({ ...entry })), tools: result.tools, ...(result.normalMs === undefined ? {} : { responseMs: result.normalMs }) }
          : {}),
      },
    });
    if (count === 0) return false;
    if (result) {
      // The same finding may have been dismissed in the latest earlier scan of this site that reported it.
      const { siteId, recheckOfId } = await tx.siteScan.findUniqueOrThrow({ where: { id }, select: { siteId: true, recheckOfId: true } });
      const earlier = await tx.siteFinding.findMany({
        where: { scan: { siteId }, scanId: { not: id }, fingerprint: { in: result.findings.map((finding) => finding.fingerprint) } },
        orderBy: { scan: { createdAt: "asc" } },
        select: { fingerprint: true, status: true, dismissReason: true },
      });
      const latest = new Map(earlier.map((finding) => [finding.fingerprint, finding]));
      await tx.siteCheck.createMany({ data: result.checks.map((check) => ({ ...check, scanId: id })) });
      await tx.siteFinding.createMany({ data: result.findings.map(({ evidence, ...finding }, position) => {
          const before = latest.get(finding.fingerprint);
          const dismissed = before?.status === "dismissed" ? { status: before.status, dismissReason: before.dismissReason } : {};
          return { ...finding, ...dismissed, evidence: JSON.parse(JSON.stringify(evidence)) as object, scanId: id, position };
        }),
      });
      if (!recheckOfId) await linkSiteScan(tx, id);
      else if (status === "completed") {
        // Only a check that really ran on the live website can say that a problem is gone.
        const original = await tx.siteFinding.findUniqueOrThrow({ where: { id: recheckOfId } });
        const tested = result.checks.some((check) => check.check === original.check && check.state !== "could_not_test");
        const found = result.findings.some((finding) => finding.fingerprint === original.fingerprint);
        if (tested || found) await tx.siteFinding.update({ where: { id: recheckOfId }, data: { goneAt: found ? null : new Date() } });
      }
    }
    const { site } = await tx.siteScan.findUniqueOrThrow({ where: { id }, include: { site: true } });
    await audit(tx, site.projectId, `site_scan_${status}`, { person: options.person ?? WORKER, detail: reason ?? site.host, related: { type: "site", id: site.id } });
    return true;
  });
}
