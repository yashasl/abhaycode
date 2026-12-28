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

/** The exact words a user confirms before any scan. Raise the version when the text changes. */
export const SITE_CONSENT_VERSION = "site-consent-1";
export const SITE_CONSENT_TEXT =
  "I own this site or have the owner's written permission, and my hosting provider allows this test.";
