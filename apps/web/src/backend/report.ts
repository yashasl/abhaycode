import { CONFIDENCE_LABELS, type Confidence, type FindingStatus, type Report, type ReportItem, type Severity, siteCheckInfo, type SiteChanges, type SiteEvidence, siteResultNotice } from "@abhay/core";
import { CHANGE_GROUPS } from "#frontend/lib/format.ts";
import { placeOf } from "./results.ts";

interface CodeScan {
  endedAt: Date | null;
  /** Checks that could not run, in words for the user. */
  warnings: string[];
  findings: { title: string; message: string; file: string; startLine: number; severity: Severity; status: FindingStatus }[];
}
interface Site {
  host: string;
  /** Compared with the scan before, when there is one. */
  changes?: (SiteChanges<{ title: string }> & { previous: { endedAt: Date | null; createdAt: Date } }) | null;
  scans: {
    endedAt: Date | null;
    createdAt: Date;
    pagesChecked: number;
    pagesSkipped: number;
    reason: string | null;
    checks: { check: string; note: string | null }[];
    findings: { check: string; title: string; detail: string; severity: Severity | null; confidence: Confidence; status: FindingStatus; evidence: unknown; goneAt: Date | null }[];
  }[];
}

const number = (count: number, one: string): string => `${count} ${one}${count === 1 ? "" : "s"}`;

/** One line with the numbers, then the names of what is new and what is gone. */
function changeLines({ host, changes }: Site, format: (time: Date) => string): string[] {
  if (!changes) return [];
  const numbers = CHANGE_GROUPS.flatMap(({ key, label }) => (changes[key].length > 0 ? [`${label}: ${changes[key].length}`] : []));
  const names = CHANGE_GROUPS.filter(({ key }) => key === "added" || key === "gone").flatMap(({ key, label }) => changes[key].map(({ title }) => `${label} on ${host}: ${title}`));
  return [`${host}, compared with ${format(changes.previous.endedAt ?? changes.previous.createdAt)}. ${numbers.join(", ") || "No open problems in both scans"}.`, ...names];
}

/** Collects the open results of the newest scans. Code, snippets and evidence are left out, because a report is made to be shared. */
export function buildReport(name: string, now: Date, codeScan: CodeScan | null, sites: Site[], format: (time: Date) => string): Report {
  const scanned = sites.flatMap(({ host, scans: [scan] }) => (scan ? [{ host, scan }] : []));
  const website = scanned.flatMap(({ host, scan }) =>
    scan.findings.filter((finding) => finding.status === "open" && !finding.goneAt).map((finding): ReportItem => {
      const info = siteCheckInfo(finding.check);
      return { title: finding.title, source: "website", where: placeOf(host, finding.evidence as SiteEvidence), ...(finding.severity ? { severity: finding.severity } : {}), detail: finding.detail, ...(info ? { why: info.why, fix: info.fix } : {}), confidence: CONFIDENCE_LABELS[finding.confidence] };
    }),
  );
  const code = (codeScan?.findings ?? []).filter((finding) => finding.status === "open").map((finding): ReportItem => ({ title: finding.title, source: "code", where: `${finding.file}:${finding.startLine}`, severity: finding.severity, detail: finding.message }));
  const all = [...(codeScan?.findings ?? []), ...scanned.flatMap(({ scan }) => scan.findings)];
  const dismissed = all.filter((finding) => finding.status === "dismissed").length;
  const gone = scanned.flatMap(({ scan }) => scan.findings).filter((finding) => finding.status === "open" && finding.goneAt).length;
  return {
    name,
    date: format(now),
    items: [...website, ...code],
    sources: [
      codeScan ? `Code: scanned on ${format(codeScan.endedAt ?? now)}.` : "Code: not scanned yet.",
      ...sites.map(({ host, scans: [scan] }) => (scan ? `${host}: ${siteResultNotice(format(scan.endedAt ?? scan.createdAt), scan.pagesChecked, scan.pagesSkipped)}${scan.reason ? ` The scan did not finish: ${scan.reason}` : ""}` : `${host}: not scanned yet.`)),
    ],
    changes: sites.flatMap((site) => changeLines(site, format)),
    notTested: [
      ...(codeScan?.warnings ?? []),
      ...scanned.flatMap(({ host, scan }) => scan.checks.map(({ check, note }) => `${siteCheckInfo(check)?.title ?? check} (${host})${note ? `: ${note}` : ""}`)),
    ],
    leftOut: [
      ...(dismissed > 0 ? [`${number(dismissed, "finding")} that you dismissed.`] : []),
      ...(gone > 0 ? [`${number(gone, "website problem")} that a later live check no longer found.`] : []),
    ],
  };
}
