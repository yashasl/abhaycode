import type { CheckState, FindingKind, FixStatus, JobStatus, ProofStatus, Severity, SiteChanges, SiteScanStatus, VerificationResult } from "@abhay/core";

export const formatTime = (time: Date): string => time.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium" });

export const formatDuration = (milliseconds: number): string =>
  milliseconds < 1000 ? "less than 1 s" : milliseconds < 60_000 ? `${Math.round(milliseconds / 1000)} s` : `${Math.floor(milliseconds / 60_000)} min ${Math.round((milliseconds % 60_000) / 1000)} s`;

export const shortCommit = (commit: string | null): string => (commit ? commit.replace(/^local-/, "").slice(0, 10) : "not known yet");

export const count = (number: number, one: string, many = `${one}s`): string => `${number} ${number === 1 ? one : many}`;

export type Tone = "critical" | "high" | "medium" | "low" | "good" | "neutral";

export const SEVERITY_LABELS: Record<Severity, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };

export const KIND_LABELS: Record<FindingKind, string> = { code: "Code", package: "Package", secret: "Secret", website: "Website" };

export const FIX_STATUS: Record<FixStatus, { label: string; tone: Tone; meaning: string }> = {
  proposed: { label: "Waiting for your decision", tone: "medium", meaning: "Read the change and decide what to do." },
  approved: { label: "Approved", tone: "low", meaning: "You approved this exact change. Test it next." },
  verifying: { label: "Checks are running", tone: "low", meaning: "The change is being tested in a sandbox." },
  verified: { label: "Verified", tone: "good", meaning: "All checks that could run have passed." },
  failed: { label: "Checks failed", tone: "critical", meaning: "The change broke something or did not remove the finding." },
  inconclusive: { label: "No clear result", tone: "medium", meaning: "The checks could not show whether the change works." },
  rejected: { label: "Rejected", tone: "neutral", meaning: "You rejected this change." },
  replaced: { label: "Replaced", tone: "neutral", meaning: "You asked for another change, or a newer one exists." },
  pr_opened: { label: "Pull request opened", tone: "good", meaning: "Review and merge it on GitHub." },
};

export const JOB_STATUS: Record<JobStatus, { label: string; tone: Tone }> = {
  queued: { label: "Waiting to start", tone: "neutral" },
  running: { label: "Running", tone: "low" },
  completed: { label: "Finished", tone: "good" },
  failed: { label: "Failed", tone: "critical" },
};

export const VERIFICATION_RESULT: Record<VerificationResult, { label: string; tone: Tone }> = {
  verified: { label: "Verified", tone: "good" },
  failed: { label: "Failed", tone: "critical" },
  inconclusive: { label: "Inconclusive", tone: "medium" },
};

export const CHECK_STATE: Record<CheckState, { label: string; tone: Tone }> = {
  must_fix: { label: "Must fix", tone: "critical" },
  recommended: { label: "Recommended", tone: "medium" },
  information: { label: "Information", tone: "low" },
  passed: { label: "Passed", tone: "good" },
  could_not_test: { label: "Could not test", tone: "neutral" },
};

export const PROOF_STATUS: Record<ProofStatus, { label: string; tone: Tone }> = {
  waiting: { label: "Not verified yet", tone: "medium" },
  verified: { label: "Verified", tone: "good" },
  lost: { label: "Verification lost", tone: "critical" },
  expired: { label: "Token expired", tone: "neutral" },
};

export const SITE_SCAN_STATUS: Record<SiteScanStatus, { label: string; tone: Tone }> = {
  ...JOB_STATUS,
  stopped: { label: "Stopped", tone: "neutral" },
};

/** Groups of the comparison with the scan before, in the order of the page. */
export const CHANGE_GROUPS: { key: keyof SiteChanges<unknown>; label: string; tone: Tone; hint?: string }[] = [
  { key: "added", label: "New", tone: "critical" },
  { key: "gone", label: "No longer found", tone: "good" },
  { key: "still", label: "Still there", tone: "medium" },
  { key: "notCheckedBefore", label: "Not checked last time", tone: "neutral", hint: "The last scan could not find these, so they may be older." },
  { key: "notCheckedAgain", label: "Not checked again", tone: "neutral", hint: "This scan could not check these well enough, so they may still be there." },
];
