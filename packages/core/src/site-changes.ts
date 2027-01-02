import type { CheckState } from "./site-checks.ts";
import type { FindingStatus } from "./status.ts";

interface ComparedFinding {
  check: string;
  state: CheckState;
  status: FindingStatus;
  fingerprint: string;
  /** When a later live check no longer found it. */
  goneAt: Date | null;
}
export interface ComparedScan<F extends ComparedFinding> {
  /** False when the scan stopped early, so a missing problem says nothing. */
  finished: boolean;
  pagesChecked: number;
  checks: readonly { check: string; state: CheckState }[];
  findings: readonly F[];
}

/** What changed between two scans of one website. Dismissed problems and information are left out. */
export interface SiteChanges<F> {
  added: F[];
  /** In the newer scan only, but the older scan could not have found it. */
  notCheckedBefore: F[];
  still: F[];
  gone: F[];
  /** In the older scan only, but the newer scan did not check it well enough to say that it is gone. */
  notCheckedAgain: F[];
}

/** A missing problem counts only when the same check ran to its end, on at least as many pages. */
const couldFind = <F extends ComparedFinding>(scan: ComparedScan<F>, other: ComparedScan<F>, check: string): boolean =>
  scan.finished && scan.pagesChecked >= other.pagesChecked && scan.checks.some((entry) => entry.check === check && entry.state !== "could_not_test");

export function compareSiteScans<F extends ComparedFinding>(older: ComparedScan<F>, newer: ComparedScan<F>): SiteChanges<F> {
  const problems = (scan: ComparedScan<F>) => new Map(scan.findings.filter((finding) => finding.state !== "information").map((finding) => [finding.fingerprint, finding]));
  const before = problems(older);
  const now = problems(newer);
  const changes: SiteChanges<F> = { added: [], notCheckedBefore: [], still: [], gone: [], notCheckedAgain: [] };
  for (const finding of now.values()) {
    if (finding.status === "dismissed") continue;
    const earlier = before.get(finding.fingerprint);
    if (finding.goneAt) {
      if (earlier) changes.gone.push(finding);
    } else if (earlier && !earlier.goneAt) changes.still.push(finding);
    // A problem that was gone and came back is new again.
    else if (earlier || couldFind(older, newer, finding.check)) changes.added.push(finding);
    else changes.notCheckedBefore.push(finding);
  }
  for (const finding of before.values()) {
    if (finding.status === "dismissed" || now.has(finding.fingerprint)) continue;
    (finding.goneAt || couldFind(newer, older, finding.check) ? changes.gone : changes.notCheckedAgain).push(finding);
  }
  return changes;
}
