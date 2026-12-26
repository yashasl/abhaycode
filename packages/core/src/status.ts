import { AbhayError } from "./errors.ts";

export const FIX_STATUSES = [
  "proposed",
  "approved",
  "verifying",
  "verified",
  "failed",
  "inconclusive",
  "rejected",
  "replaced",
  "pr_opened",
] as const;
export type FixStatus = (typeof FIX_STATUSES)[number];

/** The only place where allowed fix status changes are defined. */
export const FIX_TRANSITIONS: Readonly<Record<FixStatus, readonly FixStatus[]>> = {
  proposed: ["approved", "rejected", "replaced"],
  approved: ["verifying", "replaced"],
  verifying: ["verified", "failed", "inconclusive"],
  verified: ["pr_opened"],
  failed: ["replaced"],
  inconclusive: ["verifying", "replaced"],
  rejected: [],
  replaced: [],
  pr_opened: [],
};

export function canChangeFixStatus(from: FixStatus, to: FixStatus): boolean {
  return FIX_TRANSITIONS[from].includes(to);
}

export function assertFixStatusChange(from: FixStatus, to: FixStatus): void {
  if (!canChangeFixStatus(from, to)) {
    throw new AbhayError("invalid_status_change", `A fix that is "${from}" cannot become "${to}".`);
  }
}

/** Every status from which `to` can be reached. Used for conditional database updates. */
export function statusesThatCanBecome(to: FixStatus): FixStatus[] {
  return FIX_STATUSES.filter((from) => canChangeFixStatus(from, to));
}

export const FINDING_STATUSES = ["open", "dismissed"] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export const JOB_STATUSES = ["queued", "running", "completed", "failed"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const VERIFICATION_RESULTS = ["verified", "failed", "inconclusive"] as const;
export type VerificationResult = (typeof VERIFICATION_RESULTS)[number];

export const DECISION_ACTIONS = ["approve", "reject", "request_changes"] as const;
export type DecisionAction = (typeof DECISION_ACTIONS)[number];

export const DECISION_TARGET: Readonly<Record<DecisionAction, FixStatus>> = {
  approve: "approved",
  reject: "rejected",
  request_changes: "replaced",
};
