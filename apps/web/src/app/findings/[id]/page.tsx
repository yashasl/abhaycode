import { canChangeFixStatus, canProposeFix, DECISION_ACTIONS, DECISION_TARGET, type DecisionAction, packageUpdate } from "@abhay/core";
import Link from "next/link";
import { getAiProvider } from "#backend/connections.ts";
import { loadRecord } from "#backend/page-data.ts";
import { getFinding } from "#backend/queries.ts";
import { Advice } from "#frontend/components/advice.tsx";
import { CodeView } from "#frontend/components/code-view.tsx";
import { DiffView } from "#frontend/components/diff-view.tsx";
import { DecisionForm, DismissForm, OpenPullRequest, PrepareUpdate, RequestFix, VerifyButton } from "#frontend/components/finding-actions.tsx";
import { JobProgress } from "#frontend/components/job-progress.tsx";
import { Badge, Facts, Notice, PageHeader } from "#frontend/components/ui.tsx";
import { FIX_STATUS, formatTime, KIND_LABELS, SEVERITY_LABELS, VERIFICATION_RESULT } from "#frontend/lib/format.ts";

export const metadata = { title: "Finding" };

const DECISION_LABELS: Record<DecisionAction, string> = { approve: "Approved", reject: "Rejected", request_changes: "Different change requested" };

export default async function FindingPage({ params }: { params: Promise<{ id: string }> }) {
  const finding = await loadRecord(params, getFinding);
  const { scan } = finding;
  const [explanation] = finding.explanations;
  const [request] = finding.fixRequests;
  const [fix, ...olderFixes] = finding.fixes;
  const open = finding.status === "open";
  const update = packageUpdate(finding);
  const preparing = request?.status === "queued" || request?.status === "running";
  const allowed = fix && open && !preparing ? DECISION_ACTIONS.filter((action) => !(update && action === "request_changes") && canChangeFixStatus(fix.status, DECISION_TARGET[action])) : [];
  const canAsk = open && !preparing && (!fix || ["rejected", "replaced", "failed", "inconclusive"].includes(fix.status));
  const canVerify = fix && open && !preparing && canChangeFixStatus(fix.status, "verifying");
  const [verification] = fix?.verifications ?? [];
  const pullRequest = fix?.pullRequest;

  return (
    <>
      <PageHeader title={finding.title} trail={[{ href: "/", label: "Projects" }, { href: `/projects/${scan.projectId}`, label: scan.project.name }, { href: `/scans/${scan.id}`, label: "Findings" }]}>
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={finding.severity}>{SEVERITY_LABELS[finding.severity]} severity</Badge>
          <Badge tone="neutral">{KIND_LABELS[finding.kind]}</Badge>
          <Badge tone="neutral">{open ? "Open" : "Dismissed"}</Badge>
        </span>
      </PageHeader>
      <div className="grid gap-6">
        {!open && <Notice title="You dismissed this finding">Reason: {finding.dismissReason}</Notice>}

        {finding.siteFinding && (
          <Notice tone={finding.siteFinding.goneAt ? "good" : "low"} title={finding.siteFinding.goneAt ? "No longer found on the site" : "This causes a problem on your website"}>
            <Link href={`/site-findings/${finding.siteFinding.id}`}>{finding.siteFinding.title}</Link> on {finding.siteFinding.scan.host}. {!finding.siteFinding.goneAt && "After the fix is online, open that page and choose “Check again”."}
          </Notice>
        )}

        <div className="grid items-start gap-6 lg:grid-cols-2">
          <section className="panel min-w-0" aria-labelledby="evidence">
            <h2 id="evidence">{finding.kind === "website" ? "What has to change" : "What the scanner found"}</h2>
            <p className="mt-1 mb-3 whitespace-pre-wrap wrap-anywhere">{finding.message}</p>
            {finding.snippet && <CodeView code={finding.snippet} firstLine={finding.snippetStart} markFrom={finding.startLine} markTo={finding.endLine} label={`Code in ${finding.file}`} />}
            <div className="mt-4 text-sm">
              <Facts
                items={[
                  ["File", <span key="f" className="font-mono">{finding.file}:{finding.startLine}</span>],
                  ["Rule", finding.rule],
                  ["Scanner", finding.kind === "website" ? "Abhay's website check" : scan.scannerVersion],
                  ["Version", <span key="c" className="font-mono">{scan.commit}</span>],
                ]}
              />
            </div>
          </section>

          {!canProposeFix(finding) && (
            <div className="grid min-w-0 gap-6">
              {update && (
                <section className="panel min-w-0" aria-labelledby="update">
                  <h2 id="update">Update the package</h2>
                  <p className="mt-1 mb-3 wrap-anywhere">Abhay can ask npm to change the lockfile, and package.json if needed, so that {update.name} has version {update.target} or later. You see the change before it is tested. No AI is used.</p>
                  <div className="grid gap-3">
                    {request && <JobProgress status={request.status} since={request.createdAt} title="Package update" />}
                    {request?.status === "failed" && <Notice tone="critical" title="The update could not be prepared">{request.message}</Notice>}
                    {request?.status === "completed" && request.message && <Notice tone="medium" title="No update found">{request.message}</Notice>}
                    {canAsk && <PrepareUpdate findingId={finding.id} again={Boolean(request)} />}
                  </div>
                </section>
              )}
              <Advice kind={finding.kind} />
            </div>
          )}
          {canProposeFix(finding) && <section className="panel min-w-0" aria-labelledby="explanation">
            <h2 id="explanation">Explanation</h2>
            {explanation ? (
              <div className="mt-2 grid gap-3">
                <p className="text-sm text-soft">AI-generated by {explanation.model}. It can be wrong. Compare it with the code.</p>
                <div><h3>What is wrong</h3><p className="whitespace-pre-wrap wrap-anywhere">{explanation.summary}</p></div>
                <div><h3>What could happen</h3><p className="whitespace-pre-wrap wrap-anywhere">{explanation.impact}</p></div>
                <div><h3>What the AI is not sure about</h3><p className="whitespace-pre-wrap wrap-anywhere">{explanation.uncertainty}</p></div>
              </div>
            ) : (
              <p className="mt-2 text-soft">There is no explanation yet.{open && !preparing ? " Ask the AI to explain the problem in plain language and propose a fix." : ""}</p>
            )}
            <div className="mt-4 grid gap-3">
              {request && <JobProgress status={request.status} since={request.createdAt} title="Explanation and fix" />}
              {request?.status === "failed" && <Notice tone="critical" title="The AI request failed">{request.message}</Notice>}
              {request?.status === "completed" && request.message && <Notice tone="medium" title="No proposed fix">{request.message}</Notice>}
              {canAsk && <RequestFix findingId={finding.id} needsConsent={!scan.project.aiConsentAt || scan.project.aiConsentTo !== getAiProvider().name} provider={getAiProvider()} again={Boolean(request)} />}
            </div>
          </section>}
        </div>

        {fix && (
          <section className="panel" aria-labelledby="fix">
            <div className="flex flex-wrap items-center gap-3">
              <h2 id="fix">Proposed fix{fix.revision > 1 ? `, version ${fix.revision}` : ""}</h2>
              <Badge tone={FIX_STATUS[fix.status].tone}>{FIX_STATUS[fix.status].label}</Badge>
            </div>
            <p className="mt-1 mb-4 text-soft">{FIX_STATUS[fix.status].meaning} Your project does not change.</p>
            <h3>Why this change {!update && <span className="text-sm font-normal text-soft">(AI-generated)</span>}</h3>
            <p className="mb-4 whitespace-pre-wrap wrap-anywhere">{fix.reason}</p>
            <DiffView diff={fix.diff} />
            {verification && (
              <p className="mt-4">
                <Link href={`/verifications/${verification.id}`}>Check results</Link>
                {verification.result && <> <Badge tone={VERIFICATION_RESULT[verification.result].tone}>{VERIFICATION_RESULT[verification.result].label}</Badge></>}
              </p>
            )}
            {canVerify && (
              <div className="mt-5 border-t border-line pt-4">
                <h3>Test the change</h3>
                <p className="mb-3">Abhay copies the project into a sandbox, applies this exact change, runs the build, type check and tests, and scans again. {finding.kind === "website" && "It also starts your app without internet, with and without the change, and repeats the website check on both. "}This can take up to 10 minutes.</p>
                <VerifyButton fixId={fix.id} again={Boolean(verification)} />
              </div>
            )}
            {fix.status === "verified" && (
              <div className="mt-5 grid gap-3 border-t border-line pt-4">
                <h3>Send the change to GitHub</h3>
                {scan.project.repositoryUrl ? (
                  <>
                    {pullRequest && <JobProgress status={pullRequest.status} since={pullRequest.updatedAt} title="Pull request" />}
                    {pullRequest?.status === "failed" && <Notice tone="critical" title="The pull request was not opened">{pullRequest.error}</Notice>}
                    {(!pullRequest || pullRequest.status === "failed") && <OpenPullRequest fixId={fix.id} repositoryUrl={scan.project.repositoryUrl} again={Boolean(pullRequest)} />}
                  </>
                ) : (
                  <p>The sample project is not on GitHub, so this is the last step. For your own repository, you could open a pull request here.</p>
                )}
              </div>
            )}
            {pullRequest?.url && (
              <div className="mt-5 border-t border-line pt-4">
                <h3>Pull request</h3>
                <p><a href={pullRequest.url} rel="noreferrer" className="wrap-anywhere">{pullRequest.url}</a></p>
                <p>Review and merge it on GitHub. Abhay never merges.{finding.siteFinding && " When the new version is online, check the website again."}</p>
              </div>
            )}
            {allowed.length > 0 && (
              <div className="mt-5 border-t border-line pt-4">
                <h3 className="mb-2">{fix.status === "proposed" ? "Your decision" : "Changed your mind?"}</h3>
                <DecisionForm key={fix.id} fixId={fix.id} diffHash={fix.diffHash} allowed={allowed} />
              </div>
            )}
          </section>
        )}

        {finding.fixes.some((item) => item.decisions.length > 0) && (
          <section className="panel" aria-labelledby="decisions">
            <h2 id="decisions">Your decisions</h2>
            <ul className="mt-2 divide-y divide-line">
              {finding.fixes.flatMap((item) => item.decisions.map((decision) => (
                <li key={decision.id} className="py-2 wrap-anywhere">
                  <strong>{DECISION_LABELS[decision.action]}</strong>, version {item.revision}, {formatTime(decision.createdAt)}
                  {decision.comment && <p>{decision.comment}</p>}
                </li>
              )))}
            </ul>
          </section>
        )}

        {olderFixes.length > 0 && (
          <details className="panel">
            <summary className="cursor-pointer font-semibold">Earlier versions of the fix ({olderFixes.length})</summary>
            {olderFixes.map((older) => (
              <div key={older.id} className="mt-4">
                <p className="mb-2">Version {older.revision}: {FIX_STATUS[older.status].label}</p>
                <DiffView diff={older.diff} />
              </div>
            ))}
          </details>
        )}

        {open && !preparing && (!fix || !["verifying", "verified", "pr_opened"].includes(fix.status)) && <DismissForm findingId={finding.id} />}
      </div>
    </>
  );
}
