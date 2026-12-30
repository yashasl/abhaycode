import { NO_SITE_PROBLEMS, siteResultNotice } from "@abhay/core";
import Link from "next/link";
import { getDatabase } from "#backend/connections.ts";
import { loadRecord } from "#backend/page-data.ts";
import { getProject, getProjectResults } from "#backend/queries.ts";
import { Badge, DownloadLink, Empty, Notice, PageHeader } from "#frontend/components/ui.tsx";
import { count, formatTime, SEVERITY_LABELS } from "#frontend/lib/format.ts";

export const metadata = { title: "All results" };

const SOURCES = { code: "Code", website: "Website" } as const;

export default async function ResultsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const project = await loadRecord(params, getProject);
  const { source: wanted } = await searchParams;
  const source = wanted === "code" || wanted === "website" ? wanted : undefined;
  const { rows, codeScan, sites } = await getProjectResults(getDatabase(), project.id);
  const open = rows.filter((row) => row.status === "open" && !row.gone);
  const gone = rows.filter((row) => row.status === "open" && row.gone);
  const shown = open.filter((row) => !source || row.source === source);
  const dismissed = rows.length - open.length - gone.length;
  const scannedSites = sites.flatMap((site) => (site.scan ? [{ ...site, scan: site.scan }] : []));
  const noScan = !codeScan && scannedSites.length === 0;
  const tab = (value: keyof typeof SOURCES | undefined, label: string) => (
    <Link href={`/projects/${project.id}/results${value ? `?source=${value}` : ""}`} aria-current={source === value ? "page" : undefined} className={source === value ? "font-semibold" : ""}>{label}</Link>
  );
  return (
    <>
      <PageHeader title="All results" trail={[{ href: "/", label: "Projects" }, { href: `/projects/${project.id}`, label: project.name }]}>Problems in your code and on your websites, the most severe first. Only the newest scans count.</PageHeader>
      {noScan ? (
        <Empty title="No results yet">Scan the code or a website of this project first.</Empty>
      ) : (
        <>
          <div className="mb-6 flex flex-wrap items-center gap-3">
            <DownloadLink look="primary" href={`/api/projects/${project.id}/report?format=html`}>Save the report</DownloadLink>
            <DownloadLink href={`/api/projects/${project.id}/report?format=md`}>Save as Markdown</DownloadLink>
            <p className="text-sm text-soft">One file with every open result and how to fix it. Open it in a browser to read it or to print it as a PDF.</p>
          </div>
          <nav aria-label="Show results from" className="mb-4 flex flex-wrap gap-4">
            {tab(undefined, `Everything (${open.length})`)}
            {(["website", "code"] as const).map((value) => <span key={value}>{tab(value, `${SOURCES[value]} (${open.filter((row) => row.source === value).length})`)}</span>)}
          </nav>
          {shown.length === 0 ? (
            <Empty title="Nothing to show here">{source === "code" ? "The checks of the code found no open problems. This does not mean the code is secure." : NO_SITE_PROBLEMS}</Empty>
          ) : (
            <ul className="grid gap-2" aria-label="Results">
              {shown.map((row) => (
                <li key={row.id} className="panel flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Badge tone={row.severity ?? "neutral"}>{row.severity ? SEVERITY_LABELS[row.severity] : "Information"}</Badge>
                  <div className="min-w-0 grow basis-60">
                    <Link href={row.href} className="font-semibold wrap-anywhere">{row.title}</Link>
                    <p className="font-mono text-sm wrap-anywhere text-soft">{row.where}</p>
                  </div>
                  <Badge tone="neutral">{SOURCES[row.source]}</Badge>
                </li>
              ))}
            </ul>
          )}
          {gone.length > 0 && (
            <section className="mt-6" aria-labelledby="gone-title">
              <h2 id="gone-title">No longer found on the site</h2>
              <ul className="mt-2 grid gap-1">{gone.map((row) => <li key={row.id} className="wrap-anywhere"><Link href={row.href}>{row.title}</Link> <span className="text-soft">{row.where}</span></li>)}</ul>
            </section>
          )}
          {dismissed > 0 && <p className="mt-3 text-soft">{count(dismissed, "finding")} that you dismissed {dismissed === 1 ? "is" : "are"} not in this list.</p>}
          <section className="mt-8 grid gap-3" aria-labelledby="scans-title">
            <h2 id="scans-title">Where these results come from</h2>
            <p>{codeScan ? <><Link href={`/scans/${codeScan.id}`}>Scan of the code</Link>{codeScan.endedAt ? `, ${formatTime(codeScan.endedAt)}` : ""}</> : "The code was not scanned yet."}</p>
            {sites.length === 0 && <p>No website was added yet.</p>}
            {sites.map(({ id, host, scan }) => scan ? (
              <Notice key={id}>
                <p><Link href={`/site-scans/${scan.id}`}>Scan of {host}</Link></p>
                <p>{siteResultNotice(formatTime(scan.endedAt ?? scan.createdAt), scan.pagesChecked, scan.pagesSkipped)}</p>
                {scan.notTested > 0 && <p>{count(scan.notTested, "check")} could not be done. <Link href={`/site-scans/${scan.id}`}>See why</Link></p>}
              </Notice>
            ) : <p key={id}><Link href={`/sites/${id}`}>{host}</Link> was not scanned yet.</p>)}
          </section>
        </>
      )}
    </>
  );
}
