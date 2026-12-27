import { COVERAGE, COVERAGE_TEXT, VERIFIED_NOTICE } from "@abhay/core";
import Link from "next/link";
import { z } from "zod";
import { loadRecord } from "#backend/page-data.ts";
import { getVerification } from "#backend/queries.ts";
import { JobProgress } from "#frontend/components/job-progress.tsx";
import { Badge, Notice, PageHeader } from "#frontend/components/ui.tsx";
import { formatDuration, formatTime, type Tone, VERIFICATION_RESULT } from "#frontend/lib/format.ts";

export const metadata = { title: "Check results" };

const LABELS: Record<string, string> = { names: "Missing names", install: "Install packages", apply: "Apply the change", build: "Build", typecheck: "Type check", tests: "Tests", rescan: "Security rescan" };
const RESULTS: Record<string, { label: string; tone: Tone }> = { passed: { label: "Passed", tone: "good" }, failed: { label: "Failed", tone: "critical" }, stopped: { label: "Stopped", tone: "medium" } };
const coverageSchema = z.enum(COVERAGE).catch("unknown");
const notRunSchema = z.array(z.object({ name: z.string(), reason: z.string() }));

export default async function VerificationPage({ params }: { params: Promise<{ id: string }> }) {
  const verification = await loadRecord(params, getVerification);
  const { finding } = verification.fix;
  const notRun = notRunSchema.parse(verification.notRun);
  const { result } = verification;
  const coverage = coverageSchema.parse(verification.coverage);
  const tested = !verification.noTests && verification.checks.some((check) => check.name === "tests" && check.code === "fixed" && check.result === "passed");
  return (
    <>
      <PageHeader
        title="Check results"
        trail={[{ href: "/", label: "Projects" }, { href: `/projects/${finding.scan.projectId}`, label: finding.scan.project.name }, { href: `/findings/${finding.id}`, label: finding.title }]}
      >
        Change to {finding.file}, version {verification.fix.revision}. Started {formatTime(verification.startedAt ?? verification.createdAt)}
      </PageHeader>
      <div className="grid gap-6">
        <JobProgress status={verification.status} since={verification.createdAt} title="Checks">
          <p>Finished checks appear below. This can take up to 10 minutes.</p>
        </JobProgress>
        {result && (
          <Notice tone={VERIFICATION_RESULT[result].tone} title={`Result: ${VERIFICATION_RESULT[result].label}`}>
            <p>{verification.reason}</p>
            {verification.noTests && <p className="mt-2 font-semibold">No tests found. Whether the project still works as before was not tested.</p>}
            {tested && finding.kind === "package" && <p className="mt-2">The tests of the project ran with the updated packages.</p>}
            {tested && finding.kind !== "package" && <p className={coverage === "all" ? "mt-2" : "mt-2 font-semibold"}>{COVERAGE_TEXT[coverage]}</p>}
            {result === "verified" && <p className="mt-2">{VERIFIED_NOTICE}</p>}
            <p className="mt-2"><Link href={`/findings/${finding.id}`}>{result === "verified" ? "Back to the finding" : "Back to the finding to choose the next step"}</Link></p>
          </Notice>
        )}
        <section aria-labelledby="checks">
          <h2 id="checks" className="mb-1">Checks</h2>
          <p className="mb-3 text-soft">Checks run first on the original code and then on the changed code. This shows whether a problem is new.</p>
          {verification.checks.length === 0 ? (
            <p>No check has finished{verification.status === "completed" ? "." : " yet."}</p>
          ) : (
            <ul className="grid gap-3">
              {verification.checks.map((check) => (
                <li key={check.id} className="panel">
                  <div className="flex flex-wrap items-center gap-3">
                    <Badge tone={RESULTS[check.result]?.tone ?? "neutral"}>{RESULTS[check.result]?.label ?? check.result}</Badge>
                    <h3>{LABELS[check.name] ?? check.name}</h3>
                    <span className="text-soft">{check.code === "original" ? "Original code" : "Changed code"}, {formatDuration(check.durationMs)}</span>
                  </div>
                  <details className="mt-2" open={check.result !== "passed"}>
                    <summary className="cursor-pointer">Log</summary>
                    <pre className="code mt-2 max-h-96 overflow-auto p-3 whitespace-pre-wrap wrap-anywhere" tabIndex={0}>{check.log.trim() || "The check printed nothing."}</pre>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </section>
        {verification.status === "completed" && (
          <section className="panel" aria-labelledby="not-run">
            <h2 id="not-run">Not checked</h2>
            <ul className="mt-2 list-disc pl-6">
              {notRun.map((check) => <li key={check.name}><strong>{LABELS[check.name] ?? check.name}:</strong> {check.reason}</li>)}
              <li>Security problems that the rules do not describe, and behaviour that the tests do not cover.</li>
            </ul>
          </section>
        )}
      </div>
    </>
  );
}
