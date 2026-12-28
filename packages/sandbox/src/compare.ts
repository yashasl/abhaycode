import type { ScanResult } from "@abhay/core";

export type RescanOutcome = { result: "passed" | "failed" | "inconclusive"; message: string };

const describe = (finding: { title: string; file: string; startLine: number }) => `${finding.title} in ${finding.file}:${finding.startLine}`;

/**
 * Compares scans of the original and the fixed code, both made with the same rules.
 * Findings are matched by rule, file and flagged code, so unrelated findings may move to other lines.
 * A problem of the website is not in these scans. Then `reported` is false, and only new findings count.
 */
export function compareScans(before: ScanResult, after: ScanResult, target: { rule: string; file: string; matchHash: string }, reported = true): RescanOutcome {
  // A scanner that could not run reports nothing, and that must never count as a fix.
  if (before.scannerVersion !== after.scannerVersion) return { result: "inconclusive", message: "Not every scanner could run on both versions. Try again later." };

  const count = (scan: ScanResult, hash: string) => scan.findings.filter((finding) => finding.matchHash === hash).length;

  const originally = count(before, target.matchHash);
  if (reported && originally === 0) return { result: "inconclusive", message: "The original finding no longer appears in a scan of the original code. Scan the project again." };

  // The scanner reports nothing for code it cannot read, so that must never count as a fix.
  const unreadable = after.unparsedFiles.filter((file) => !before.unparsedFiles.includes(file) || file === target.file);
  if (unreadable.length > 0) return { result: "failed", message: `The scanner cannot fully read this file after the change: ${unreadable.join(", ")}` };

  if (reported && count(after, target.matchHash) >= originally) return { result: "failed", message: "The original finding is still reported." };

  const allowed = new Map<string, number>();
  for (const { matchHash } of before.findings) allowed.set(matchHash, (allowed.get(matchHash) ?? 0) + 1);
  const added = after.findings.filter(({ matchHash }) => {
    const left = allowed.get(matchHash) ?? 0;
    allowed.set(matchHash, left - 1);
    return left <= 0;
  });
  if (added.length > 0) return { result: "failed", message: `The change adds a finding: ${added.map(describe).join("; ")}` };
  return {
    result: "passed",
    message: `${reported ? "The finding is no longer reported and there are no new findings." : "There are no new findings in the code."} Rules: ${after.rulesVersion}. Other findings that remain: ${after.findings.length}.`,
  };
}
