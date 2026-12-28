import { isAppCheck, type LinkStrength } from "@abhay/core";
import Link from "next/link";
import { AutoRefresh } from "./auto-refresh.tsx";
import { CodeView } from "./code-view.tsx";
import { CheckAgain, ChooseLink, PrepareSiteFix } from "./site-actions.tsx";
import { Badge, Notice } from "./ui.tsx";
import { count, formatTime, type Tone } from "#frontend/lib/format.ts";

const STRENGTH: Record<LinkStrength, { label: string; tone: Tone }> = {
  confirmed: { label: "Confirmed", tone: "good" },
  likely: { label: "Likely", tone: "medium" },
  no_match: { label: "Not found in the code", tone: "neutral" },
};

interface CodeLink {
  strength: LinkStrength;
  reason: string;
  file: string | null;
  startLine: number | null;
  endLine: number | null;
  snippet: string;
  snippetStart: number | null;
  chosenBy: string | null;
  finding: { id: string; title: string } | null;
}

export function CodePlaceSection({ findingId, check, link, projectId, open }: { findingId: string; check: string; link: CodeLink | null; projectId: string; open: boolean }) {
  return (
    <section className="panel min-w-0" aria-labelledby="place">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="place">Where this is in your code</h2>
        {link && (link.chosenBy ? <Badge tone="neutral">Chosen by you</Badge> : <Badge tone={STRENGTH[link.strength].tone}>{STRENGTH[link.strength].label}</Badge>)}
      </div>
      {!link ? (
        <p className="mt-2">Abhay has not compared this with your code yet. <Link href={`/projects/${projectId}`}>Scan the code</Link> of this project, then the place appears here.</p>
      ) : (
        <>
          {link.file && link.startLine && <p className="mt-2 font-mono wrap-anywhere">{link.file}:{link.startLine}</p>}
          <p className="mt-1 wrap-anywhere">{link.reason}</p>
          {link.file && link.startLine && link.snippet && link.snippetStart && (
            <div className="mt-3"><CodeView code={link.snippet} firstLine={link.snippetStart} markFrom={link.startLine} markTo={link.endLine ?? link.startLine} label={`Code in ${link.file}`} /></div>
          )}
          {open && link.finding && <p className="mt-3">The scan of the code found the same problem: <Link href={`/findings/${link.finding.id}`}>{link.finding.title}</Link></p>}
          {open && !link.finding && link.file && isAppCheck(check) && (
            <div className="mt-4">
              <p className="mb-3">Abhay can prepare a change for this place. You read and approve it first. Then Abhay starts your app without internet, with and without the change, and repeats this check on both.</p>
              <PrepareSiteFix findingId={findingId} />
            </div>
          )}
          {open && !link.finding && link.file && !isAppCheck(check) && <p className="mt-3">Change this yourself with the advice above. Abhay cannot test such a change by itself.</p>}
          {open && <ChooseLink findingId={findingId} file={link.file ?? ""} line={link.startLine} />}
        </>
      )}
    </section>
  );
}

interface Recheck {
  id: string;
  status: "queued" | "running" | "completed" | "stopped" | "failed";
  reason: string | null;
  endedAt: Date | null;
  checks: { state: string; note: string | null }[];
  findings: unknown[];
}

/** Only a check of the live website says here that a problem is gone. */
export function CheckAgainSection({ findingId, recheck, goneAt, possible }: { findingId: string; recheck: Recheck | undefined; goneAt: Date | null; possible: boolean }) {
  const active = recheck?.status === "queued" || recheck?.status === "running";
  const [check] = recheck?.checks ?? [];
  const other = goneAt ? (recheck?.findings.length ?? 0) : 0;
  return (
    <section className="panel" aria-labelledby="again">
      <h2 id="again">Check the website again</h2>
      <p className="mt-1 mb-3 text-soft">Do this after you put the fix online. Abhay repeats only this check on the live website, as gently as in a normal scan.</p>
      <div className="grid gap-3">
        {active && recheck && (
          <div role="status">
            <AutoRefresh />
            <Notice tone="low" title="Checking the website again">This page updates by itself. <Link href={`/site-scans/${recheck.id}`}>Show or stop the check</Link></Notice>
          </div>
        )}
        {recheck && !active && (recheck.status === "failed" || recheck.status === "stopped") && <Notice tone="medium" title="The check did not finish">{recheck.reason} This does not say whether the problem is gone.</Notice>}
        {recheck?.status === "completed" && check?.state === "could_not_test" && <Notice tone="medium" title="The website could not be checked">{check.note} This does not say whether the problem is gone.</Notice>}
        {recheck?.status === "completed" && check && check.state !== "could_not_test" && !goneAt && <Notice tone="critical" title="Still found on the site">Checked on {formatTime(recheck.endedAt ?? new Date())}. If you fixed it, look whether the new version is online and whether a cache still shows the old one.</Notice>}
        {goneAt && !active && (
          <Notice tone="good" title="No longer found on the site">
            Checked on {formatTime(goneAt)}. This is about this one problem only.
            {recheck && other > 0 && <> The same check found {count(other, "other problem")}. <Link href={`/site-scans/${recheck.id}`}>Show what it found</Link></>}
          </Notice>
        )}
        {possible && !active && <CheckAgain findingId={findingId} />}
      </div>
    </section>
  );
}
