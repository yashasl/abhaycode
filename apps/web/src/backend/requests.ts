import { DECISION_ACTIONS, FINDING_STATUSES, SEVERITIES } from "@abhay/core";
import { z } from "zod";

export const newProjectSchema = z.union([z.strictObject({ repositoryUrl: z.string().max(300) }), z.strictObject({ sample: z.literal(true) })]);

export const dismissSchema = z.strictObject({ reason: z.string().trim().min(3, "Give a reason of at least 3 characters.").max(1000) });

export const fixRequestSchema = z.strictObject({ consent: z.boolean().default(false) });

export const decisionSchema = z.strictObject({
  action: z.enum(DECISION_ACTIONS),
  diffHash: z.string().regex(/^[0-9a-f]{64}$/, "The hash of the diff is missing."),
  comment: z.string().trim().max(2000).optional(),
});

export const findingFilterSchema = z.object({
  severity: z.enum(SEVERITIES).optional().catch(undefined),
  status: z.enum(FINDING_STATUSES).optional().catch(undefined),
});
export type FindingFilter = z.infer<typeof findingFilterSchema>;
