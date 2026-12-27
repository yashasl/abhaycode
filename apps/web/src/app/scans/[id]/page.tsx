import { FINDING_KINDS, FINDING_STATUSES, SEVERITIES } from "@abhay/core";
import Link from "next/link";
import { getDatabase } from "#backend/connections.ts";
import { loadRecord } from "#backend/page-data.ts";
import { getScan, listFindings } from "#backend/queries.ts";
import { findingFilterSchema } from "#backend/requests.ts";
import { JobProgress } from "#frontend/components/job-progress.tsx";
import { Badge, Button, Empty, Facts, Notice, PageHeader } from "#frontend/components/ui.tsx";
import { FIX_STATUS, formatDuration, formatTime, KIND_LABELS, SEVERITY_LABELS, shortCommit } from "#frontend/lib/format.ts";

export const metadata = { title: "Findings" };

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function ScanPage({ params, searchParams }: Props) {
  const scan = await loadRecord(params, getScan);
  const filter = findingFilterSchema.parse(await searchParams);
  const findings = await listFindings(getDatabase(), scan.id, filter);
  const filtered = Boolean(filter.kind ?? filter.severity ?? filter.status);
  return (
    <>
      <PageHeader title="Findings" trail={[{ href: "/", label: "Projects" }, { href: `/projects/${scan.projectId}`, label: scan.project.name }]}>Scan of {formatTime(scan.createdAt)}</PageHeader>
      <JobProgress status={scan.status} since={scan.createdAt} title="Scan">
        <p>The project is downloaded and read in an isolated container. Its code is not run. The names and versions of its packages are sent to osv.dev to look up known problems. The first scan also downloads the scanners, which can take a few minutes.</p>
      </JobProgress>
      {scan.status === "failed" && <Notice tone="critical" title="The scan did not finish">{scan.error}</Notice>}
      {scan.status === "completed" && (
        <>
          {scan.warnings.map((warning) => <div key={warning} className="mb-6"><Notice tone="medium" title="Not everything was checked">{warning}</Notice></div>)}
          <details className="panel mb-6">
            <summary className="cursor-pointer font-semibold">What was checked</summary>
            <div className="mt-3">
              <Facts
                items={[
                  ["Version", <span key="c" className="font-mono">{scan.commit}</span>],
                  ["Scanner", `${scan.scannerVersion} with ${scan.rulesVersion}`],
                  ["Files read", String(scan.filesScanned)],
                  ["Files not fully read", scan.unparsedFiles.length > 0 ? scan.unparsedFiles.join(", ") : "None"],
                  ["Time", scan.startedAt && scan.endedAt ? formatDuration(scan.endedAt.getTime() - scan.startedAt.getTime()) : "Not known"],
                  ["Not checked", "Code in languages other than JavaScript, TypeScript and Python, older versions in the Git history, and problems that the rules do not describe"],
                ]}
              />
            </div>
          </details>
          {scan._count.findings === 0 ? (
            <Empty title="The rules found nothing in this scan">This does not show that the project has no security problems. Only the patterns in the rules were checked.</Empty>
          ) : (
            <>
              <form className="mb-4 flex flex-wrap items-end gap-3" aria-label="Filter findings">
                <label className="text-sm font-medium">
                  Type
                  <select name="kind" defaultValue={filter.kind ?? ""} className="field mt-1 block text-base">
                    <option value="">All</option>
                    {FINDING_KINDS.map((kind) => <option key={kind} value={kind}>{KIND_LABELS[kind]}</option>)}
                  </select>
                </label>
                <label className="text-sm font-medium">
                  Severity
                  <select name="severity" defaultValue={filter.severity ?? ""} className="field mt-1 block text-base">
                    <option value="">All</option>
                    {SEVERITIES.map((severity) => <option key={severity} value={severity}>{SEVERITY_LABELS[severity]}</option>)}
                  </select>
                </label>
                <label className="text-sm font-medium">
                  Status
                  <select name="status" defaultValue={filter.status ?? ""} className="field mt-1 block text-base">
                    <option value="">All</option>
                    {FINDING_STATUSES.map((status) => <option key={status} value={status}>{status === "open" ? "Open" : "Dismissed"}</option>)}
                  </select>
                </label>
                <Button type="submit">Filter</Button>
                {filtered && <Link href={`/scans/${scan.id}`} className="py-2">Show all</Link>}
              </form>
              <p className="mb-3 text-soft" role="status">Showing {findings.length} of {scan._count.findings}, most severe first.</p>
              {findings.length === 0 ? (
                <Empty title="No findings match this filter">Choose “Show all” to remove the filter.</Empty>
              ) : (
                <ul className="grid gap-3">
                  {findings.map((finding) => {
                    const [fix] = finding.fixes;
                    return (
                      <li key={finding.id} className="panel">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                          <Badge tone={finding.severity}>{SEVERITY_LABELS[finding.severity]}</Badge>
                          <Badge tone="neutral">{KIND_LABELS[finding.kind]}</Badge>
                          <Link href={`/findings/${finding.id}`} className="text-lg font-semibold wrap-anywhere">{finding.title}</Link>
                          <span className="ml-auto">
                            {finding.status === "dismissed" ? <Badge tone="neutral">Dismissed</Badge> : fix ? <Badge tone={FIX_STATUS[fix.status].tone}>Fix: {FIX_STATUS[fix.status].label}</Badge> : <Badge tone="neutral">Open</Badge>}
                          </span>
                        </div>
                        <p className="mt-2 font-mono text-sm wrap-anywhere">{finding.file}:{finding.startLine}</p>
                        <p className="text-sm text-soft">Rule: {finding.rule}. Version: <span className="font-mono">{shortCommit(scan.commit)}</span></p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
