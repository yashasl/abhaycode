import { type CheckState, type FindingStatus, SEVERITIES, type Severity, type SiteEvidence } from "@abhay/core";

/** One line in the list of all results. Code and website findings stay apart in the database. */
export interface ResultRow {
  id: string;
  source: "code" | "website";
  href: string;
  title: string;
  where: string;
  /** Not set for information. */
  severity: Severity | null;
  /** Only for websites. */
  state?: CheckState;
  status: FindingStatus;
  /** A later live check no longer found it. */
  gone?: boolean;
}
export interface ProjectResults {
  rows: ResultRow[];
  codeScan: { id: string; endedAt: Date | null } | null;
  sites: { id: string; host: string; scan: { id: string; endedAt: Date | null; createdAt: Date; pagesChecked: number; pagesSkipped: number; notTested: number } | null }[];
}

interface CodeScan {
  id: string;
  endedAt: Date | null;
  findings: { id: string; title: string; file: string; startLine: number; severity: Severity; status: FindingStatus }[];
}
interface SiteWithScan {
  id: string;
  host: string;
  scans: { id: string; endedAt: Date | null; createdAt: Date; pagesChecked: number; pagesSkipped: number; checks: unknown[]; findings: { id: string; title: string; severity: Severity | null; state: CheckState; status: FindingStatus; evidence: unknown; goneAt?: Date | null }[] }[];
}

const rank = (row: ResultRow): number => (row.severity ? SEVERITIES.indexOf(row.severity) : SEVERITIES.length);

/** Puts the most severe results first. With the same severity, what the public can reach on the website comes before the code. */
export function mergeResults(codeScan: CodeScan | null, sites: SiteWithScan[]): ProjectResults {
  const code = (codeScan?.findings ?? []).map((finding): ResultRow => ({ id: finding.id, source: "code", href: `/findings/${finding.id}`, title: finding.title, where: `${finding.file}:${finding.startLine}`, severity: finding.severity, status: finding.status }));
  const website = sites.flatMap((site) => (site.scans[0]?.findings ?? []).map((finding): ResultRow => ({ id: finding.id, source: "website", href: `/site-findings/${finding.id}`, title: finding.title, where: placeOf(site.host, finding.evidence as SiteEvidence), severity: finding.severity, state: finding.state, status: finding.status, ...(finding.goneAt ? { gone: true } : {}) })));
  return {
    rows: [...website, ...code].sort((a, b) => rank(a) - rank(b)),
    codeScan: codeScan && { id: codeScan.id, endedAt: codeScan.endedAt },
    sites: sites.map(({ id, host, scans: [scan] }) => ({ id, host, scan: scan ? { id: scan.id, endedAt: scan.endedAt, createdAt: scan.createdAt, pagesChecked: scan.pagesChecked, pagesSkipped: scan.pagesSkipped, notTested: scan.checks.length } : null })),
  };
}

/** Most addresses are only a path. A full address already has the name of the site. */
export const placeOf = (host: string, { address = "" }: SiteEvidence): string => (address === "" || address.startsWith("/") ? `${host}${address}` : /^https?:\/\//.test(address) ? address : `${host}, ${address}`);
