import { z } from "zod";
import type { CodeMap } from "./site-links.ts";

export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** What a finding is about: the project's own code, a secret in a file, a package it uses, or a place that causes a problem on the website. Lists show them in this order. */
export const FINDING_KINDS = ["code", "secret", "package", "website"] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

/** Workflows and Dockerfiles. The AI does not change them, and the sandbox could not test such a change. */
export const isSetupFile = (file: string): boolean => /(^|\/)\.github\//.test(file) || /(^|\/)([^/]*\.)?dockerfile(\.(?![cm]?[jt]sx?$|pyi?$)[^/]*)?$/i.test(file);
/** The AI proposes changes only for the project's own code. */
export const canProposeFix = (finding: { kind: FindingKind; file: string }): boolean => (finding.kind === "code" || finding.kind === "website") && !isSetupFile(finding.file);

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
  /** Only for secrets: a keyed hash, to recognize the same secret on the website. */
  secretHash?: string;
  /** Nearby source lines, starting at `snippetStart`. */
  snippet: string;
  snippetStart: number;
}

export interface ScanResult {
  /** Where the code decides what its website sends. Only when it was asked for. */
  codeMap?: CodeMap;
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

/** Whether the tests ran the lines that a fix changed. "unknown" when this could not be measured. */
export const COVERAGE = ["all", "some", "none", "unknown"] as const;
export type Coverage = (typeof COVERAGE)[number];
/** Shown next to a verification result when tests ran. */
export const COVERAGE_TEXT: Record<Coverage, string> = {
  all: "The tests ran every changed line. They may still not check that the result is right.",
  some: "The tests ran only some of the changed lines. Try the change yourself before you use it.",
  none: "No test ran the changed lines, so the tests say nothing about this change. Try it yourself before you use it.",
  unknown: "Abhay could not measure whether the tests ran the changed lines. Try the change yourself before you use it.",
};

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
