import Link from "next/link";
import { loadRecord } from "#backend/page-data.ts";
import { getProject } from "#backend/queries.ts";
import { AutoRefresh } from "#frontend/components/auto-refresh.tsx";
import { DeleteProject, ScanButton } from "#frontend/components/project-actions.tsx";
import { Badge, Empty, Facts, Notice, PageHeader } from "#frontend/components/ui.tsx";
import { count, formatTime, JOB_STATUS, shortCommit } from "#frontend/lib/format.ts";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const project = await loadRecord(params, getProject);
  if (project.deletingAt) {
    return (
      <>
        <AutoRefresh />
        <PageHeader title={project.name} trail={[{ href: "/", label: "Projects" }]} />
        <Notice title="This project is being deleted">Its files, containers and records are being removed.</Notice>
      </>
    );
  }
  const scanning = project.scans.some((scan) => scan.status === "queued" || scan.status === "running");
  return (
    <>
      <PageHeader title={project.name} trail={[{ href: "/", label: "Projects" }]} />
      {scanning && <AutoRefresh />}
      <section className="panel mb-8 flex flex-wrap items-start justify-between gap-4">
        <Facts
          items={[
            ["Source", project.repositoryUrl ? <a key="url" href={project.repositoryUrl} rel="noreferrer">{project.repositoryUrl}</a> : "Included sample project"],
            ["Main branch", project.defaultBranch ?? "Not known"],
            ["Sends code to an AI", project.aiConsentAt ? `Yes, to ${project.aiConsentTo}. You agreed on ${formatTime(project.aiConsentAt)}` : "No, you have not agreed to this"],
          ]}
        />
        <ScanButton projectId={project.id} busy={scanning} />
      </section>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2>Scans</h2>
        <Link href={`/projects/${project.id}/history`}>History of decisions and results</Link>
      </div>
      {project.scans.length === 0 ? (
        <Empty title="No scans yet">Choose “Scan now” to look for security problems.</Empty>
      ) : (
        <ul className="grid gap-3">
          {project.scans.map((scan) => (
            <li key={scan.id} className="panel flex flex-wrap items-center justify-between gap-3">
              <div>
                <Link href={`/scans/${scan.id}`} className="font-semibold">Scan of {formatTime(scan.createdAt)}</Link>
                <p className="text-sm text-soft">Version: <span className="font-mono">{shortCommit(scan.commit)}</span></p>
              </div>
              {scan.status === "completed" ? <Badge tone="neutral">{count(scan._count.findings, "finding")}</Badge> : <Badge tone={JOB_STATUS[scan.status].tone}>{JOB_STATUS[scan.status].label}</Badge>}
            </li>
          ))}
        </ul>
      )}
      <section className="mt-10" aria-label="Delete">
        <DeleteProject projectId={project.id} name={project.name} />
      </section>
    </>
  );
}
