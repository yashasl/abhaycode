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
} as const;
export type AuditAction = keyof typeof AUDIT_ACTIONS;

export async function audit(
  db: Database | Transaction,
  projectId: string,
  action: AuditAction,
  options: { person?: string; detail?: string; related?: { type: "scan" | "finding" | "fix" | "verification"; id: string } } = {},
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
