import { z } from "zod";

export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** What a finding is about: the project's own code, a secret in a file, or a package it uses. Lists show them in this order. */
export const FINDING_KINDS = ["code", "secret", "package"] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

/** One scanner finding in the platform's own format. */
export interface Finding {
  kind: FindingKind;
  rule: string;
  title: string;
  severity: Severity;
  message: string;
  file: string;
  startLine: number;
  endLine: number;
  /** Recognizes the finding in later scans, even when line numbers change. */
  fingerprint: string;
  /** Hash of the rule, file and matched code only. Used to compare two scans of nearly identical code. */
  matchHash: string;
  /** Nearby source lines, starting at `snippetStart`. */
  snippet: string;
  snippetStart: number;
}

export interface ScanResult {
  scannerVersion: string;
  rulesVersion: string;
  findings: Finding[];
  /** Files the scanner could not fully read. */
  unparsedFiles: string[];
  filesScanned: number;
  /** Checks that could not run, in words for the user. */
  warnings: string[];
}

export const editSchema = z.strictObject({
  file: z.string().min(1).max(1000),
  find: z.string().min(1).max(20_000),
  replace: z.string().max(20_000),
});
export type Edit = z.infer<typeof editSchema>;

export const LOCAL_USER = "local-user";

/** The companies that can receive code. A project agrees to one of them by name, so a name must not change. */
export const AI_PROVIDERS = {
  anthropic: { id: "anthropic", name: "Anthropic", notice: "" },
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    notice: "With a free Gemini key, Google may use what you send to improve its products, and people may read it. Use a free key only for public or test projects.",
  },
} as const;
export type AiProviderInfo = (typeof AI_PROVIDERS)[keyof typeof AI_PROVIDERS];

/** The company that offers a model. */
export const aiProviderFor = (model: string | undefined): AiProviderInfo => (/^gemini-/i.test(model?.trim() ?? "") ? AI_PROVIDERS.gemini : AI_PROVIDERS.anthropic);

/** Shown wherever a verification result appears. */
export const VERIFIED_NOTICE =
  "Verified means the listed checks passed for this one fix. It does not mean the project is free of security problems.";
