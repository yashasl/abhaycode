import { AbhayError, ACTIVE_TESTS_MISSING, DEFAULT_SITE_SCAN_LIMITS, publicErrorMessage, SCAN_LEVELS, SITE_CHECK_IDS, type SiteEvidence } from "@abhay/core";
import { assertScannable, currentProof, endSiteScan, recordProofResult } from "@abhay/db";
import { scanSite } from "@abhay/sandbox";
import { createDnsReader, createProbe, resolveTarget, targetFromParts, verifyProof } from "@abhay/website";
import type { ActiveJobs, WorkerContext } from "../context.ts";
import { secretKey } from "../files.ts";

const STOP_CHECK_MS = 1000;

export async function runSiteScan(context: WorkerContext, active: ActiveJobs, id: string): Promise<void> {
  const { db, limits, owner } = context;
  const scan = await db.siteScan.findUnique({ where: { id }, include: { recheckOf: true, site: { include: { project: true } } } });
  if (!scan || scan.site.deletingAt || scan.site.project.deletingAt || (scan.status !== "queued" && scan.status !== "running")) return;
  const { site } = scan;
  await active.run(site.projectId, async (projectSignal) => {
    // The Stop button and the removal of the site both reach a running scan through its record.
    const stop = new AbortController();
    const watch = setInterval(() => {
      db.siteScan.findUnique({ where: { id }, select: { stopRequestedAt: true } }).then(
        (record) => (!record || record.stopRequestedAt) && stop.abort(),
        () => undefined, // The next check tries again.
      );
    }, STOP_CHECK_MS);
    const signal = AbortSignal.any([projectSignal, stop.signal]);
    const testOnly = context.testOnlySiteAddress ? { allowedAddress: context.testOnlySiteAddress, ...(context.testOnlySiteSpeed ? { requestsPerSecond: context.testOnlySiteSpeed } : {}) } : {};
    try {
      const { count } = await db.siteScan.updateMany({ where: { id, status: { in: ["queued", "running"] }, stopRequestedAt: null }, data: { status: "running", startedAt: new Date() } });
      if (count === 0) {
        await endSiteScan(db, id, "stopped", { reason: "You stopped the scan." });
        return;
      }
      const level = SCAN_LEVELS.find((known) => known === scan.level);
      if (!level) throw new AbhayError("invalid_input", "Unknown scan level.");
      await assertScannable(db, site.id, level, id);
      // Without this, a scan that only made the safe checks would look like an active one.
      if (level !== "safe") throw new AbhayError("conflict", ACTIVE_TESTS_MISSING);

      // Look the proof up again on the site itself. A site can change hands at any time.
      const proof = await currentProof(db, site.id);
      if (!proof) throw new AbhayError("conflict", "This site has no current proof of ownership.");
      const probe = (context.siteProbe ?? createProbe)();
      const target = targetFromParts({ scheme: site.scheme === "http" ? "http" : "https", host: site.host, port: site.port });
      const proven = await verifyProof({ method: proof.method, target, token: proof.token, probe });
      await recordProofResult(db, proof.id, proven);
      if (!proven.verified) throw new AbhayError("conflict", `The proof of ownership is gone, so nothing was scanned. ${proven.detail}`);

      const resolved = await resolveTarget(target, probe, testOnly);
      await db.siteScan.updateMany({ where: { id }, data: { address: resolved.address } });
      signal.throwIfAborted();
      const onProgress = (progress: string, pages?: number) => {
        // Only information for the page, so a failed update does not matter.
        db.siteScan.updateMany({ where: { id, status: "running" }, data: { progress, ...(pages === undefined ? {} : { pagesChecked: pages }) } }).catch(() => undefined);
      };
      const again = scan.recheckOf;
      const check = SITE_CHECK_IDS.find((known) => known === again?.check);
      const address = (again?.evidence as SiteEvidence | undefined)?.address;
      const only = check && { check, ...(address ? { address } : {}) };
      const result = await scanSite({ target: resolved, limits, siteLimits: DEFAULT_SITE_SCAN_LIMITS, followRobots: scan.followRobots, dns: (context.siteDns ?? createDnsReader)(), owner, project: site.projectId, signal, testOnly, onProgress, secretKey: await secretKey(context), ...(only ? { only } : {}) });
      // A scan that had to stop early still shows what it found until then.
      await endSiteScan(db, id, result.stopReason ? "failed" : "completed", { result, ...(result.stopReason ? { reason: result.stopReason } : {}) });
    } catch (error) {
      if (stop.signal.aborted) await endSiteScan(db, id, "stopped", { reason: "You stopped the scan." });
      if (signal.aborted) return;
      await endSiteScan(db, id, "failed", { reason: publicErrorMessage(error) });
      throw error;
    } finally {
      clearInterval(watch);
    }
  });
}
