import {
  AbhayError,
  activeTestsRefusal,
  CONSENTS_FOR,
  type ProofMethod,
  PROOF_TOKEN_DAYS,
  type ScanLevel,
  SCAN_LEVELS,
  SITE_CONSENT_TEXTS,
  SITE_CONSENT_VERSION,
  type SiteEnvironment,
  STAGING_TEXT,
} from "@abhay/core";
import { createToken, parseTarget, proofMethodsFor } from "@abhay/website";
import { type Database, isDuplicate, type Transaction } from "../client.ts";
import type { Site, SiteConsent, SiteProof } from "../generated/client.ts";
import type { JobQueue } from "../queue.ts";
import { audit, WORKER } from "./audit.ts";
import { activeProject, notFound } from "./projects.ts";

export interface SiteInput {
  projectId: string;
  address: string;
  environment?: SiteEnvironment;
}

/** Finds a site that is not being deleted. */
export async function activeSite(db: Database | Transaction, id: string): Promise<Site> {
  const site = await db.site.findUnique({ where: { id } });
  if (!site) throw notFound("site");
  if (site.deletingAt) throw new AbhayError("conflict", "The site is being deleted.");
  return site;
}

/** Adds a website to a project, after text-only checks of its address. Nothing is scanned yet. */
export async function addSite(db: Database, input: SiteInput): Promise<{ site: Site; added: boolean; methods: ProofMethod[] }> {
  const target = parseTarget(input.address);
  // Refuses a bare public suffix, and tells us which proofs this host allows.
  const methods = proofMethodsFor(target.host);
  const data = { scheme: target.scheme, host: target.host, port: target.port, environment: input.environment ?? "production" };
  try {
    const site = await db.$transaction(async (tx) => {
      await activeProject(tx, input.projectId);
      const created = await tx.site.create({ data: { projectId: input.projectId, ...data } });
      await audit(tx, input.projectId, "site_added", { detail: created.host, related: { type: "site", id: created.id } });
      return created;
    });
    return { site, added: true, methods };
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    const site = await db.site.findFirstOrThrow({ where: { projectId: input.projectId, ...data } });
    if (site.deletingAt) throw new AbhayError("conflict", "This site is being deleted. Try again in a moment.");
    return { site, added: false, methods };
  }
}

/**
 * Marks a site as a staging copy, or as a live site again. Staging needs the person's own statement about its data.
 * Marking it as live takes the statement back, and stops active tests that wait or run.
 */
export async function setEnvironment(db: Database, siteId: string, choice: { environment: "staging"; confirmed: boolean } | { environment: "production" }): Promise<Site> {
  const staging = choice.environment === "staging";
  if (staging && !choice.confirmed) throw new AbhayError("invalid_input", "Confirm that this is a test copy without real customer data.");
  return db.$transaction(async (tx) => {
    const site = await activeSite(tx, siteId);
    const updated = await tx.site.update({ where: { id: siteId }, data: { environment: choice.environment, stagingConfirmedAt: staging ? new Date() : null } });
    if (!staging) await tx.siteScan.updateMany({ where: { siteId, level: { not: "safe" }, status: { in: ["queued", "running"] } }, data: { stopRequestedAt: new Date() } });
    await audit(tx, site.projectId, staging ? "site_marked_staging" : "site_marked_live", { detail: staging ? `${site.host}: ${STAGING_TEXT}` : site.host, related: { type: "site", id: siteId } });
    return updated;
  });
}

/** Deletes a site and everything stored for it. */
export async function deleteSite(db: Database, id: string): Promise<void> {
  const site = await activeSite(db, id);
  await db.$transaction(async (tx) => {
    await tx.site.delete({ where: { id } });
    await audit(tx, site.projectId, "site_deleted", { detail: site.host });
  });
}

/** Creates a fresh token for a method, after checking the method is allowed for this host. */
export async function createProof(db: Database, siteId: string, method: ProofMethod): Promise<SiteProof> {
  const site = await activeSite(db, siteId);
  if (!proofMethodsFor(site.host).includes(method)) {
    throw new AbhayError("invalid_input", "This proof method cannot be used for this host. Use the file method.");
  }
  const expiresAt = new Date(Date.now() + PROOF_TOKEN_DAYS * 24 * 60 * 60 * 1000);
  return db.siteProof.create({ data: { siteId, method, token: createToken(), expiresAt } });
}

/** Queues a check of a proof. Safe to repeat. */
export async function requestProofCheck(db: Database, queue: JobQueue, proofId: string): Promise<SiteProof> {
  const proof = await db.siteProof.findUnique({ where: { id: proofId }, include: { site: true } });
  if (!proof) throw notFound("proof");
  if (proof.site.deletingAt) throw new AbhayError("conflict", "The site is being deleted.");
  if (proof.status === "lost") throw new AbhayError("conflict", "This proof was lost. Create a new token and try again.");
  if (proof.status === "expired" || (proof.status === "waiting" && proof.expiresAt < new Date())) {
    throw new AbhayError("conflict", "This token has expired. Create a new one and try again.");
  }
  await queue.send("site-proof", proofId);
  return proof;
}

/** Saves the result of a check. Called by the worker. */
export async function recordProofResult(db: Database, proofId: string, result: { verified: boolean; detail: string }): Promise<void> {
  await db.$transaction(async (tx) => {
    const proof = await tx.siteProof.findUnique({ where: { id: proofId }, include: { site: true } });
    if (!proof || proof.status === "expired" || proof.status === "lost") return;
    const now = new Date();
    const status = result.verified ? "verified" : proof.status === "verified" ? "lost" : "waiting";
    await tx.siteProof.update({
      where: { id: proofId },
      data: { status, detail: result.detail, lastCheckedAt: now, ...(result.verified && !proof.verifiedAt ? { verifiedAt: now } : {}) },
    });
    if (result.verified && proof.status !== "verified") {
      await audit(tx, proof.site.projectId, "site_verified", { person: WORKER, detail: proof.site.host, related: { type: "site", id: proof.siteId } });
    }
  });
}

/** The newest verified proof. The worker looks it up again on the site before every scan. */
export const currentProof = (db: Database | Transaction, siteId: string): Promise<SiteProof | null> =>
  db.siteProof.findFirst({ where: { siteId, status: "verified" }, orderBy: { verifiedAt: "desc" } });

/** Records that a person confirmed they may test this site at a level. Consent for active tests belongs to one scan. */
export async function giveConsent(db: Transaction, siteId: string, input: { person: string; level: ScanLevel; scanId?: string }): Promise<SiteConsent> {
  if (!SCAN_LEVELS.includes(input.level)) throw new AbhayError("invalid_input", "Unknown scan level.");
  if (input.level !== "safe" && !input.scanId) throw new AbhayError("invalid_input", "Active tests need a new confirmation for each scan.");
  const site = await activeSite(db, siteId);
  const consent = await db.siteConsent.create({
    data: { siteId, person: input.person, level: input.level, scanId: input.level === "safe" ? null : (input.scanId ?? null), textVersion: SITE_CONSENT_VERSION, text: SITE_CONSENT_TEXTS[input.level] },
  });
  await audit(db, site.projectId, "site_consent_given", { person: input.person, detail: input.level, related: { type: "site", id: siteId } });
  return consent;
}

/** The newest consent for a level, if the text version still matches. An active level counts only for its own scan. */
export async function currentConsent(db: Database | Transaction, siteId: string, level: ScanLevel, scanId?: string): Promise<SiteConsent | null> {
  if (level !== "safe" && !scanId) return null;
  const consent = await db.siteConsent.findFirst({ where: { siteId, level, ...(level === "safe" ? {} : { scanId: scanId ?? null }) }, orderBy: { createdAt: "desc" } });
  return consent && consent.textVersion === SITE_CONSENT_VERSION && consent.text === SITE_CONSENT_TEXTS[level] ? consent : null;
}

/** Refuses a scan without a current proof and consent, or a level that the site does not allow. The server and the worker both call this. */
export async function assertScannable(db: Database | Transaction, siteId: string, level: ScanLevel, scanId?: string): Promise<void> {
  const site = await activeSite(db, siteId);
  if (level !== "safe") {
    if (site.environment !== "staging") throw new AbhayError("invalid_input", "Active tests are allowed only on a staging copy, never on a live site.");
    if (!site.stagingConfirmedAt) throw new AbhayError("conflict", "First confirm that this staging copy holds no real customer data.");
    const refusal = activeTestsRefusal(site.host);
    if (refusal) throw new AbhayError("invalid_input", refusal);
  }
  if (!(await currentProof(db, siteId))) {
    throw new AbhayError("conflict", "This site has no current proof of ownership. Prove it is yours and try again.");
  }
  for (const needed of CONSENTS_FOR[level]) {
    if (await currentConsent(db, siteId, needed, scanId)) continue;
    if (needed === "safe") throw new AbhayError("conflict", "Confirm that you may test this site before a scan can start.");
    throw new AbhayError("conflict", needed === "active" ? "Active tests need a new confirmation for each scan." : "Tests that may change data need a second confirmation for each scan.");
  }
}
