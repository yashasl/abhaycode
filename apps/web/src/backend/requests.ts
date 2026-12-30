import { ACTIVE_TESTS_MISSING, DECISION_ACTIONS, FINDING_KINDS, FINDING_STATUSES, KEEP_DAYS, PROOF_METHODS, REPORT_FORMATS, SEVERITIES, SITE_ENVIRONMENTS, showHiddenCharacters } from "@abhay/core";
import { z } from "zod";

export const newSiteSchema = z.strictObject({
  address: z.string().trim().min(1, "Enter the address of your website.").max(300),
  environment: z.enum(SITE_ENVIRONMENTS).optional(),
});

export const proofSchema = z.strictObject({ method: z.enum(PROOF_METHODS) });

export const siteScanSchema = z.strictObject({ level: z.literal("safe", ACTIVE_TESTS_MISSING), confirmed: z.boolean().default(false), followRobots: z.boolean().default(true) });

export const newProjectSchema = z.union([z.strictObject({ repositoryUrl: z.string().max(300) }), z.strictObject({ sample: z.literal(true) })]);

export const dismissSchema = z.strictObject({ reason: z.string().trim().min(3, "Give a reason of at least 3 characters.").max(1000).transform(showHiddenCharacters) });

export const siteSettingsSchema = z.union([
  z.strictObject({ keepDays: z.literal(KEEP_DAYS) }),
  z.strictObject({ environment: z.literal("production") }),
  z.strictObject({ environment: z.literal("staging"), confirmed: z.boolean().default(false) }),
]);

export const siteExplanationSchema = z.strictObject({ consent: z.boolean().default(false) });

export const linkSchema = z.union([
  z.strictObject({ none: z.literal(true) }),
  z.strictObject({ file: z.string().trim().min(1, "Enter a file.").max(1000), line: z.number().int().min(1, "Enter a line number.").max(10_000_000) }),
]);

export const fixRequestSchema = z.strictObject({ consent: z.boolean().default(false) });

export const decisionSchema = z.strictObject({
  action: z.enum(DECISION_ACTIONS),
  diffHash: z.string().regex(/^[0-9a-f]{64}$/, "The hash of the diff is missing."),
  comment: z.string().trim().max(2000).transform(showHiddenCharacters).optional(),
});

export const findingFilterSchema = z.object({
  kind: z.enum(FINDING_KINDS).optional().catch(undefined),
  severity: z.enum(SEVERITIES).optional().catch(undefined),
  status: z.enum(FINDING_STATUSES).optional().catch(undefined),
});
export type FindingFilter = z.infer<typeof findingFilterSchema>;

export const reportFormatSchema = z.enum(REPORT_FORMATS, "Choose the format html or md.");

/** A pull request is visible to others, so the user must confirm it each time. */
export const pullRequestSchema = z.strictObject({ confirmed: z.literal(true, "Confirm that you want to open a pull request.") });
