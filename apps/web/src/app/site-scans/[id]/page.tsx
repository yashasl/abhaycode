import { type SiteEvidence, siteResultNotice, type SkippedAddress } from "@abhay/core";
import { getDatabase } from "#backend/connections.ts";
import { loadRecord } from "#backend/page-data.ts";
import { getSiteChanges, getSiteScan } from "#backend/queries.ts";
import { AutoRefresh } from "#frontend/components/auto-refresh.tsx";
import { StopSiteScan } from "#frontend/components/site-actions.tsx";
import { SiteChanges } from "#frontend/components/site-changes.tsx";
import { SiteResults } from "#frontend/components/site-results.tsx";
import { Badge, Facts, Notice, PageHeader } from "#frontend/components/ui.tsx";
import { count, formatDuration, formatTime, SITE_SCAN_STATUS } from "#frontend/lib/format.ts";

const runningFor = (start: Date): number => Math.max(0, Date.now() - start.getTime());

export default async function SiteScanPage({ params }: { params: Promise<{ id: string }> }) {
  const scan = await loadRecord(params, getSiteScan);
  const { site } = scan;
  const active = scan.status === "queued" || scan.status === "running";
  const status = SITE_SCAN_STATUS[scan.status];
  const changes = active ? null : await getSiteChanges(getDatabase(), scan.id);
  return (
    <>
      <PageHeader
        title={scan.recheckOf ? `Check again: ${scan.recheckOf.title}` : `Scan of ${site.host}`}
        trail={[{ href: "/", label: "Projects" }, { href: `/projects/${site.projectId}`, label: site.project.name }, { href: `/sites/${site.id}`, label: site.host }, ...(scan.recheckOf ? [{ href: `/site-findings/${scan.recheckOf.id}`, label: "Finding" }] : [])]}
      />
      {active && (
        <div role="status" className="mb-6">
          <AutoRefresh />
          <Notice tone="low" title={scan.stopRequestedAt ? "Stopping the scan" : scan.status === "queued" ? "Waiting to start" : "The scan is running"}>
            {scan.progress && <p className="font-medium">{scan.progress}...</p>}
            {scan.startedAt && <p>Running for {formatDuration(runningFor(scan.startedAt))}{scan.pagesChecked > 0 ? `, ${count(scan.pagesChecked, "page")} read` : ""}. This page updates by itself.</p>}
            {!scan.startedAt && <p>This page updates by itself.</p>}
          </Notice>
          {!scan.stopRequestedAt && <div className="mt-4"><StopSiteScan scanId={scan.id} /></div>}
        </div>
      )}
      {scan.status === "failed" && <div className="mb-6"><Notice tone="critical" title="The scan did not finish">{scan.reason}</Notice></div>}
      {scan.status === "stopped" && <div className="mb-6"><Notice title="The scan was stopped">{scan.reason}</Notice></div>}
      {scan.evidenceDeletedAt && <div className="mb-6"><Notice title="The evidence was deleted">It was older than you chose to keep it. Scan the website again to see current details.</Notice></div>}
      {changes && <SiteChanges changes={changes} previous={{ id: changes.previous.id, time: changes.previous.endedAt ?? changes.previous.createdAt }} />}
      {scan.checks.length > 0 && (
        <SiteResults
          checks={scan.checks}
          findings={scan.findings.map((finding) => ({ ...finding, evidence: finding.evidence as SiteEvidence }))}
          skipped={scan.skipped as unknown as SkippedAddress[]}
          notice={siteResultNotice(formatTime(scan.endedAt ?? scan.createdAt), scan.pagesChecked, scan.pagesSkipped)}
        />
      )}
      <section className="panel" aria-label="About this scan">
        <Facts
          items={[
            ["Status", <Badge key="status" tone={status.tone}>{status.label}</Badge>],
            ["Started", scan.startedAt ? formatTime(scan.startedAt) : "Not yet"],
            ["Ended", scan.endedAt ? formatTime(scan.endedAt) : "Not yet"],
            ["Checked address", scan.address ?? "Not known yet"],
            ["Requests sent", String(scan.requests)],
            ["robots.txt", scan.followRobots ? "Followed" : "Not followed, as you chose"],
            ["Tools", scan.tools.length > 0 ? scan.tools.join(", ") : "Not known yet"],
            ["Normal answer time", scan.responseMs === null ? "Not measured" : `${scan.responseMs} ms`],
          ]}
        />
      </section>
    </>
  );
}
