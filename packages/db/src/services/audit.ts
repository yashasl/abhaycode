import { LOCAL_USER } from "@abhay/core";
import type { Database, Transaction } from "../client.ts";

export const AUDIT_ACTIONS = {
  project_added: "Project added",
  scan_requested: "Scan requested",
  scan_completed: "Scan completed",
  scan_failed: "Scan failed",
  finding_dismissed: "Finding dismissed",
  ai_consent_given: "Agreed to send code to the AI provider",
  fix_requested: "Explanation and fix requested",
  fix_proposed: "Fix proposed",
  fix_not_proposed: "No fix proposed",
  fix_approve: "Fix approved",
  fix_reject: "Fix rejected",
  fix_request_changes: "Changes requested",
  verification_requested: "Verification requested",
  verification_completed: "Verification finished",
  pull_request_requested: "Pull request requested",
  pull_request_opened: "Pull request opened",
  pull_request_failed: "Pull request not opened",
  site_added: "Website added",
  site_deleted: "Website removed",
  site_verified: "Website ownership verified",
  site_marked_staging: "Website marked as a staging copy",
  site_marked_live: "Website marked as a live site",
  site_scan_requested: "Website scan requested",
  site_scan_completed: "Website scan finished",
  site_scan_stopped: "Website scan stopped",
  site_scan_failed: "Website scan failed",
  site_consent_given: "Agreed that the site may be tested",
  site_ai_consent_given: "Agreed to send website findings to the AI provider",
  site_finding_dismissed: "Website finding dismissed",
  site_explanation_requested: "Explanation of a website finding requested",
  site_recheck_requested: "Website finding checked again",
  site_link_chosen: "Place in the code chosen for a website finding",
  site_fix_started: "Fix for a website finding started",
  site_evidence_deleted: "Old website evidence deleted",
} as const;
export type AuditAction = keyof typeof AUDIT_ACTIONS;

export async function audit(
  db: Database | Transaction,
  projectId: string,
  action: AuditAction,
  options: { person?: string; detail?: string; related?: { type: "scan" | "finding" | "fix" | "verification" | "site" | "site-finding"; id: string } } = {},
): Promise<void> {
  await db.auditEvent.create({
    data: {
      projectId,
      action,
      person: options.person ?? LOCAL_USER,
      detail: options.detail ?? null,
      relatedType: options.related?.type ?? null,
      relatedId: options.related?.id ?? null,
    },
  });
}

/** Name used for events that the worker creates. */
export const WORKER = "worker";
