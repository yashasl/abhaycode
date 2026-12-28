import path from "node:path";
import { AbhayError, type Finding, showHiddenCharacters } from "@abhay/core";
import { hashParts, hashSecret, isSafeRelativePath } from "@abhay/core/node";
import { z } from "zod";
import { CONTEXT_LINES, parseOutput } from "./convert.ts";

const outputSchema = z.array(
  z.object({ RuleID: z.string().min(1), StartLine: z.number().int().positive(), EndLine: z.number().int().positive(), File: z.string(), Secret: z.string().min(1) }),
);

const HIDDEN = "[SECRET HIDDEN]";
/** Shorter parts are ordinary text, such as the closing bracket of a file with a key. */
const SHORTEST_PART = 4;

export interface SecretScan {
  findings: Finding[];
  /** Removes every found secret from a text. */
  hide: (text: string) => string;
  /** The values themselves, only to leave them out of the results for older versions. */
  values: ReadonlySet<string>;
}

/**
 * Turns Gitleaks' JSON into findings. The secrets themselves are used only in memory:
 * no finding, message or error contains them.
 */
export async function convertGitleaksOutput(text: string, options: { folder: string; read: (file: string) => Promise<string>; secretKey?: string }): Promise<SecretScan> {
  const results = parseOutput(text, outputSchema, "secret scanner");
  // A long secret can contain a shorter one, so the longest goes first.
  const parts = [...new Set(results.flatMap((result) => result.Secret.split(/\r?\n/).map((line) => line.trim())))].filter((part) => part.length >= SHORTEST_PART).sort((a, b) => b.length - a.length);
  const hide = (value: string) => parts.reduce((current, part) => current.replaceAll(part, HIDDEN), value);

  const findings: Finding[] = [];
  const seen = new Set<string>();
  for (const { RuleID: rule, StartLine: startLine, EndLine: endLine, File, Secret } of results) {
    const file = path.posix.relative(options.folder, File);
    if (!isSafeRelativePath(file) || endLine < startLine) throw new AbhayError("scanner_failed", "The secret scanner returned an invalid file location.");
    // Several rules can recognize the same secret. The first one is enough.
    const key = JSON.stringify([file, startLine, Secret]);
    if (seen.has(key)) continue;
    seen.add(key);

    const snippetStart = Math.max(1, startLine - CONTEXT_LINES);
    const lines = (await options.read(file)).split("\n").slice(snippetStart - 1, endLine + CONTEXT_LINES);
    // An encoded secret does not appear as such in the file. Then the whole line is hidden.
    const visible = lines.map((line, index) => {
      const number = snippetStart + index;
      const flagged = number >= startLine && number <= endLine;
      const hidden = hide(line);
      return flagged && hidden === line && line.trim().length >= SHORTEST_PART ? HIDDEN : hidden;
    });
    const hash = hashParts("secret", rule, file, Secret);
    const unsure = rule === "generic-api-key";
    findings.push({
      kind: "secret",
      rule,
      title: "Secret in the code",
      severity: unsure ? "medium" : "high",
      message: [
        unsure ? "This looks like a password, key or token. The rule is general, so it can be wrong." : `This looks like a real secret (${rule}).`,
        "Anyone who can read the code, or its older versions, can use it. First replace it at the service that issued it, because deleting the line does not remove it from the Git history.",
        "Then load the new value from an environment variable or a secret store.",
      ].join(" "),
      file,
      startLine,
      endLine,
      fingerprint: hash,
      matchHash: hash,
      ...(options.secretKey ? { secretHash: hashSecret(options.secretKey, Secret) } : {}),
      snippet: showHiddenCharacters(visible.join("\n")),
      snippetStart,
    });
  }
  return { findings, hide, values: new Set(results.map((result) => result.Secret)) };
}

const historySchema = z.array(z.object({ RuleID: z.string().min(1), StartLine: z.number().int().positive(), File: z.string().min(1), Secret: z.string().min(1), Commit: z.string().regex(/^[0-9a-f]{40,64}$/) }));

/** Findings for secrets that are only in older versions. Each secret is listed once, at the newest place where it was added. */
export function convertHistoryOutput(text: string, current: ReadonlySet<string>): Finding[] {
  const findings: Finding[] = [];
  const seen = new Set(current);
  for (const { RuleID: rule, StartLine: startLine, File: file, Secret, Commit } of parseOutput(text, historySchema, "secret scanner")) {
    if (seen.has(Secret)) continue;
    seen.add(Secret);
    if (!isSafeRelativePath(file)) throw new AbhayError("scanner_failed", "The secret scanner returned an invalid file location.");
    const hash = hashParts("old-secret", rule, file, Secret);
    const unsure = rule === "generic-api-key";
    findings.push({
      kind: "secret",
      rule,
      title: "Secret in the Git history",
      severity: unsure ? "low" : "high",
      message: [
        unsure ? "An older version of this file contains something that looks like a password, key or token. The rule is general, so it can be wrong." : `An older version of this file contains what looks like a real secret (${rule}).`,
        `It was added in commit ${Commit.slice(0, 10)}. It is no longer in the newest version, but everyone who can download the repository can still read it.`,
        "Replace it at the service that issued it. Then the old value is useless, and you do not have to rewrite the Git history.",
      ].join(" "),
      file,
      startLine,
      endLine: startLine,
      fingerprint: hash,
      matchHash: hash,
      snippet: HIDDEN,
      snippetStart: startLine,
    });
  }
  return findings;
}
