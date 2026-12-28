import { AbhayError, KEEP_DAYS, SITE_AI_LIMITS } from "@abhay/core";
import { type Database, isDuplicate, type Transaction } from "../client.ts";
import type { SiteExplanation, SiteFinding } from "../generated/client.ts";
import type { JobQueue } from "../queue.ts";
import { audit, WORKER } from "./audit.ts";
import { notFound } from "./projects.ts";
import { activeSite } from "./sites.ts";

const DAY_MS = 24 * 60 * 60_000;

export async function findingWithSite(db: Database | Transaction, id: string) {
  const finding = await db.siteFinding.findUnique({ where: { id }, include: { scan: true } });
  if (!finding) throw notFound("finding");
  return { finding, site: await activeSite(db, finding.scan.siteId) };
}

export async function dismissSiteFinding(db: Database, id: string, reason: string): Promise<SiteFinding> {
  return db.$transaction(async (tx) => {
    const { site } = await findingWithSite(tx, id);
    const { count } = await tx.siteFinding.updateMany({ where: { id, status: "open" }, data: { status: "dismissed", dismissReason: reason } });
    if (count === 0) throw new AbhayError("invalid_status_change", "The finding was already dismissed.");
    await audit(tx, site.projectId, "site_finding_dismissed", { detail: reason, related: { type: "site-finding", id } });
    return tx.siteFinding.findUniqueOrThrow({ where: { id } });
  });
}

/** Queues an explanation. The first request of a website needs the user's agreement, also when the project already sends code. */
export async function requestSiteExplanation(db: Database, queue: JobQueue, findingId: string, options: { consent: boolean; provider: string }): Promise<SiteExplanation> {
  let explanation: SiteExplanation;
  try {
    explanation = await db.$transaction(async (tx) => {
      const { finding, site } = await findingWithSite(tx, findingId);
      if (finding.status !== "open") throw new AbhayError("conflict", "The finding was dismissed.");
      if (finding.scan.evidenceDeletedAt) throw new AbhayError("conflict", "The evidence of this scan was deleted. Scan the website again first.");
      // Two requests at the same time must not pass the limit together.
      await tx.$queryRaw`SELECT "id" FROM "SiteScan" WHERE "id" = ${finding.scanId}::uuid FOR UPDATE`;
      const used = await tx.siteExplanation.aggregate({ where: { finding: { scanId: finding.scanId } }, _count: true, _sum: { inputTokens: true, outputTokens: true } });
      if (used._count >= SITE_AI_LIMITS.requests || (used._sum.inputTokens ?? 0) + (used._sum.outputTokens ?? 0) >= SITE_AI_LIMITS.tokens) {
        throw new AbhayError("limit_reached", "This scan has reached its limit of AI explanations. Every result still has Abhay's own explanation.");
      }
      if (!site.aiConsentAt || site.aiConsentTo !== options.provider) {
        if (!options.consent) throw new AbhayError("ai_consent_required", `First agree to send findings of this website to ${options.provider}.`);
        await tx.site.update({ where: { id: site.id }, data: { aiConsentAt: new Date(), aiConsentTo: options.provider } });
        await audit(tx, site.projectId, "site_ai_consent_given", { detail: `${site.host}, to ${options.provider}`, related: { type: "site", id: site.id } });
      }
      const created = await tx.siteExplanation.create({ data: { findingId } });
      await audit(tx, site.projectId, "site_explanation_requested", { related: { type: "site-finding", id: findingId } });
      return created;
    });
  } catch (error) {
    if (isDuplicate(error)) throw new AbhayError("conflict", "An explanation for this finding is already being prepared.");
    throw error;
  }
  await queue.send("site-explanation", explanation.id);
  return explanation;
}

/** Chooses how long the evidence of a website is kept. */
export async function setKeepDays(db: Database, siteId: string, days: number): Promise<void> {
  if (!KEEP_DAYS.some((allowed) => allowed === days)) throw new AbhayError("invalid_input", "Choose one of the listed times.");
  await activeSite(db, siteId);
  await db.site.update({ where: { id: siteId }, data: { keepDays: days } });
}

/**
 * Deletes evidence, skipped addresses and AI texts that are older than the owner chose.
 * The title and the result stay, so a dismissed finding stays dismissed in later scans.
 */
export async function deleteOldEvidence(db: Database, now: Date): Promise<number> {
  const sites = await db.site.findMany({ where: { deletingAt: null }, select: { id: true, keepDays: true, projectId: true, host: true } });
  let deleted = 0;
  for (const site of sites) {
    const scans = await db.siteScan.findMany({ where: { siteId: site.id, evidenceDeletedAt: null, endedAt: { lt: new Date(now.getTime() - site.keepDays * DAY_MS) } }, select: { id: true } });
    if (scans.length === 0) continue;
    const scanId = { in: scans.map((scan) => scan.id) };
    await db.$transaction(async (tx) => {
      await tx.siteExplanation.deleteMany({ where: { finding: { scanId } } });
      await tx.siteFinding.updateMany({ where: { scanId }, data: { evidence: {}, detail: "" } });
      await tx.siteScan.updateMany({ where: { id: scanId }, data: { evidenceDeletedAt: now, skipped: [] } });
      await audit(tx, site.projectId, "site_evidence_deleted", { person: WORKER, detail: `${site.host}, older than ${site.keepDays} days`, related: { type: "site", id: site.id } });
    });
    deleted += scans.length;
  }
  return deleted;
}
