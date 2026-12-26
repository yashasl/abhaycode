import type { Finding, ScanResult } from "@abhay/core";

/**
 * Project content is untrusted. Control characters could change what the terminal shows,
 * so they are replaced before printing.
 */
export function plain(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "\uFFFD");
}

export const indent = (text: string, prefix = "    "): string => text.split("\n").map((line) => prefix + line).join("\n");

export function formatFinding(finding: Finding, number: number): string {
  const lines = finding.snippet.split("\n").map((line, index) => {
    const current = finding.snippetStart + index;
    const marker = current >= finding.startLine && current <= finding.endLine ? ">" : " ";
    return `${marker} ${String(current).padStart(4)} | ${line}`;
  });
  return plain(
    [
      `${number}. [${finding.severity.toUpperCase()}] ${finding.title}`,
      `   ${finding.file}:${finding.startLine}  rule: ${finding.rule}  id: ${finding.fingerprint.slice(0, 12)}`,
      indent(finding.message, "   "),
      "",
      indent(lines.join("\n"), "   "),
      "",
    ].join("\n"),
  );
}

export function formatScanSummary(scan: ScanResult, project: { label: string; commit: string }): string {
  const lines = [
    `Project: ${project.label}`,
    `Commit:  ${project.commit}`,
    `Scanner: ${scan.scannerVersion} with ${scan.rulesVersion}`,
    `Files read by the scanner: ${scan.filesScanned}`,
    `Findings: ${scan.findings.length}`,
  ];
  if (scan.unparsedFiles.length > 0) lines.push(`Files the scanner could not fully read: ${scan.unparsedFiles.join(", ")}`);
  for (const warning of scan.warnings) lines.push(`Warning: ${warning}`);
  lines.push("", "This list covers only the rules that ran. Problems outside them are not reported.");
  return plain(lines.join("\n"));
}
