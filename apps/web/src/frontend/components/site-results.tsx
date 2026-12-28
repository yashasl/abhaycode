import { type CheckState, type Confidence, CONFIDENCE_LABELS, type FindingStatus, NO_SITE_PROBLEMS, type Severity, SITE_CHECK_IDS, siteCheckInfo, type SiteEvidence, type SkippedAddress } from "@abhay/core";
import Link from "next/link";
import { Badge, Facts, Notice } from "./ui.tsx";
import { CHECK_STATE, count, SEVERITY_LABELS } from "#frontend/lib/format.ts";

interface Check {
  check: string;
  state: CheckState;
  tool: string;
  note: string | null;
}
interface SiteFinding {
  id: string;
  check: string;
  state: CheckState;
  severity: Severity | null;
  confidence: Confidence;
  title: string;
  detail: string;
  evidence: SiteEvidence;
  tools: string[];
  status: FindingStatus;
}

/** Text from the website is always shown as plain text. Addresses are not links, so nobody opens one by accident. */
export function EvidenceFacts({ finding }: { finding: Pick<SiteFinding, "check" | "evidence" | "confidence" | "tools"> }) {
  const info = siteCheckInfo(finding.check);
  const { address, method, status, headers = [], extract, pages } = finding.evidence;
  return (
    <Facts
      items={[
        ...(address ? [["Where", <code key="a" className="wrap-anywhere">{address}</code>] as [string, React.ReactNode]] : []),
        ...(method && status ? [["Answer", `${method}, status ${status}`] as [string, React.ReactNode]] : []),
        ...(pages ? [["Seen on", count(pages, "page")] as [string, React.ReactNode]] : []),
        ...headers.map(({ name, value }): [string, React.ReactNode] => [name, <code key={name} className="wrap-anywhere">{value}</code>]),
        ...(extract ? [["Details", <code key="e" className="wrap-anywhere">{extract}</code>] as [string, React.ReactNode]] : []),
        ["How sure", CONFIDENCE_LABELS[finding.confidence]],
        ["Found by", finding.tools.join(", ")],
        ...(info ? [["Related to", `${info.cwe}, OWASP ${info.owasp}`] as [string, React.ReactNode]] : []),
      ]}
    />
  );
}

function FindingItem({ finding }: { finding: SiteFinding }) {
  const info = siteCheckInfo(finding.check);
  return (
    <li className="panel">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto wrap-anywhere"><Link href={`/site-findings/${finding.id}`}>{finding.title}</Link></h3>
        {finding.status === "dismissed" && <Badge tone="neutral">Dismissed</Badge>}
        {finding.severity && <Badge tone={finding.severity}>{SEVERITY_LABELS[finding.severity]}</Badge>}
      </div>
      <p className="mt-2 wrap-anywhere">{finding.detail}</p>
      {info && (
        <>
          <p className="mt-3"><strong>Why it matters:</strong> {info.why}</p>
          <p className="mt-2 wrap-anywhere"><strong>How to fix it:</strong> {info.fix}</p>
        </>
      )}
      <details className="mt-3">
        <summary className="cursor-pointer font-medium">Show what Abhay saw</summary>
        <div className="mt-2"><EvidenceFacts finding={finding} /></div>
      </details>
    </li>
  );
}

function CheckList({ checks }: { checks: Check[] }) {
  return (
    <ul className="grid gap-2">
      {checks.map(({ check, tool, note }) => {
        const info = siteCheckInfo(check);
        return (
          <li key={check} className="panel">
            <p className="font-semibold">{info?.title ?? check}</p>
            <p className="text-soft">{info?.what}</p>
            {note && <p className="mt-1 wrap-anywhere">{note}</p>}
            <p className="mt-1 text-sm text-soft">Checked with {tool}</p>
          </li>
        );
      })}
    </ul>
  );
}

export function SiteResults({ checks, findings, skipped, notice }: { checks: Check[]; findings: SiteFinding[]; skipped: SkippedAddress[]; notice: string }) {
  const ordered = checks.toSorted((a, b) => SITE_CHECK_IDS.findIndex((id) => id === a.check) - SITE_CHECK_IDS.findIndex((id) => id === b.check));
  const open = findings.filter((finding) => finding.status === "open");
  const dismissed = findings.filter((finding) => finding.status === "dismissed");
  const groups = (["must_fix", "recommended", "information"] as const).map((state) => ({ state, items: open.filter((finding) => finding.state === state) }));
  const lists = (["passed", "could_not_test"] as const).map((state) => ({ state, items: ordered.filter((check) => check.state === state) }));
  const problems = findings.some((finding) => finding.state !== "information");
  return (
    <>
      <div className="mb-6"><Notice title={problems ? undefined : NO_SITE_PROBLEMS}>{notice}</Notice></div>
      <ul className="mb-8 flex flex-wrap gap-2" aria-label="Summary">
        {[...groups, ...lists].map(({ state, items }) => (
          <li key={state}><Badge tone={items.length > 0 ? CHECK_STATE[state].tone : "neutral"}>{CHECK_STATE[state].label}: {items.length}</Badge></li>
        ))}
      </ul>
      {groups.map(({ state, items }) => items.length > 0 && (
        <section key={state} className="mb-8" aria-labelledby={`${state}-title`}>
          <h2 id={`${state}-title`} className="mb-3">{CHECK_STATE[state].label}</h2>
          <ul className="grid gap-3">{items.map((finding) => <FindingItem key={finding.id} finding={finding} />)}</ul>
        </section>
      ))}
      {dismissed.length > 0 && (
        <section className="mb-8" aria-labelledby="dismissed-title">
          <h2 id="dismissed-title" className="mb-3">Dismissed by you</h2>
          <ul className="grid gap-3">{dismissed.map((finding) => <FindingItem key={finding.id} finding={finding} />)}</ul>
        </section>
      )}
      {lists.map(({ state, items }) => items.length > 0 && (
        <section key={state} className="mb-8" aria-labelledby={`${state}-title`}>
          <h2 id={`${state}-title`} className="mb-3">{CHECK_STATE[state].label}</h2>
          <CheckList checks={items} />
        </section>
      ))}
      <section className="mb-8" aria-labelledby="not-checked-title">
        <h2 id="not-checked-title" className="mb-3">Not checked</h2>
        <p>Abhay did not sign in, send forms or test the server behind the pages. It looked for private files only at known addresses.</p>
        {skipped.length > 0 && (
          <details className="mt-3">
            <summary className="cursor-pointer font-medium">Show skipped addresses</summary>
            <ul className="mt-2 grid gap-2">
              {skipped.map(({ address, reason }) => (
                <li key={`${address} ${reason}`} className="wrap-anywhere"><code>{address}</code><br /><span className="text-soft">{reason}.</span></li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </>
  );
}
