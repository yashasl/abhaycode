import { AbhayError } from "./errors.ts";

/** How a user proves they control a website. */
export const PROOF_METHODS = ["dns", "file"] as const;
export type ProofMethod = (typeof PROOF_METHODS)[number];

/** Where a site runs. Active tests are allowed only on a staging copy. */
export const SITE_ENVIRONMENTS = ["production", "staging"] as const;
export type SiteEnvironment = (typeof SITE_ENVIRONMENTS)[number];

/** How hard a scan pushes. See the master prompt, section 6. */
export const SCAN_LEVELS = ["safe", "active", "active_changes"] as const;
export type ScanLevel = (typeof SCAN_LEVELS)[number];

export const SCAN_LEVEL_LABELS: Record<ScanLevel, string> = {
  safe: "Safe checks only",
  active: "Active tests (staging only)",
  active_changes: "Active tests that may change data (staging only)",
};

export const PROOF_STATUSES = ["waiting", "verified", "lost", "expired"] as const;
export type ProofStatus = (typeof PROOF_STATUSES)[number];

/** The only place where allowed proof status changes are defined. */
export const PROOF_TRANSITIONS: Readonly<Record<ProofStatus, readonly ProofStatus[]>> = {
  waiting: ["verified", "expired"],
  verified: ["lost"],
  lost: [],
  expired: [],
};

export function canChangeProofStatus(from: ProofStatus, to: ProofStatus): boolean {
  return PROOF_TRANSITIONS[from].includes(to);
}

export function assertProofStatusChange(from: ProofStatus, to: ProofStatus): void {
  if (!canChangeProofStatus(from, to)) {
    throw new AbhayError("invalid_status_change", `A proof that is "${from}" cannot become "${to}".`);
  }
}

export const SITE_SCAN_STATUSES = ["queued", "running", "completed", "stopped", "failed"] as const;
export type SiteScanStatus = (typeof SITE_SCAN_STATUSES)[number];

/** The only place where allowed website scan status changes are defined. */
export const SITE_SCAN_TRANSITIONS: Readonly<Record<SiteScanStatus, readonly SiteScanStatus[]>> = {
  queued: ["running", "stopped", "failed"],
  running: ["completed", "stopped", "failed"],
  completed: [],
  stopped: [],
  failed: [],
};

export const siteScanStatusesBefore = (to: SiteScanStatus): SiteScanStatus[] => SITE_SCAN_STATUSES.filter((from) => SITE_SCAN_TRANSITIONS[from].includes(to));

/** A token that was never used lives this long. A verified one stays, and is looked up again before every scan. */
export const PROOF_TOKEN_DAYS = 7;

/** Gentle starting limits for a live scan. A verified owner may only lower these. */
export interface SiteScanLimits {
  requestsPerSecond: number;
  connections: number;
  scanMs: number;
  pages: number;
  /** Most bytes the gate will pass in one scan, across every connection. */
  maxBytes: number;
}

export const DEFAULT_SITE_SCAN_LIMITS: SiteScanLimits = {
  requestsPerSecond: 2,
  connections: 2,
  scanMs: 30 * 60_000,
  pages: 50,
  maxBytes: 50 * 1024 * 1024,
};

/** How long the evidence of a website scan can be kept, in days. The first is the default. */
export const KEEP_DAYS = [90, 30, 7] as const;

/** Limits for AI explanations in one website scan. */
export const SITE_AI_LIMITS = { requests: 30, tokens: 150_000 };

/** The exact words a user confirms before any scan. Raise the version when a text changes. */
export const SITE_CONSENT_VERSION = "site-consent-1";
export const SITE_CONSENT_TEXT =
  "I own this site or have the owner's written permission, and my hosting provider allows this test.";
/** What a user confirms for each level. Active levels need a new confirmation for every scan. */
export const SITE_CONSENT_TEXTS: Readonly<Record<ScanLevel, string>> = {
  safe: SITE_CONSENT_TEXT,
  active: `${SITE_CONSENT_TEXT} Abhay may send test inputs to this staging copy, which can cause errors and fill its logs.`,
  active_changes: "Abhay may also send forms and requests that create, change or delete data on this staging copy, and may cause it to send emails. Everything on it may be lost.",
};
/** The confirmations that one scan needs. Tests that may change data need the second one as well. */
export const CONSENTS_FOR: Readonly<Record<ScanLevel, readonly ScanLevel[]>> = { safe: ["safe"], active: ["active"], active_changes: ["active", "active_changes"] };

/** What a user confirms to mark a site as a staging copy. */
export const STAGING_TEXT = "This is a test copy. It holds no real customer data, and nobody depends on it. I know that Abhay cannot check this.";

/** Hosts whose provider does not allow active tests on every plan. Abhay cannot see the plan, so it refuses them all. */
export function activeTestsRefusal(host: string): string | undefined {
  return /(?:^|\.)vercel\.app$/i.test(host) ? "Vercel does not allow such tests on its free plan, and Abhay cannot see your plan. Use a staging copy with another provider." : undefined;
}

/** The rules for active tests exist, the tests themselves do not. The web API and the worker both refuse them with this. */
export const ACTIVE_TESTS_MISSING = "Active tests are not available yet. Abhay can make only the safe checks.";
