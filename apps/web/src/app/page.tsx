import Link from "next/link";
import { getDatabase } from "#backend/connections.ts";
import { listProjects } from "#backend/queries.ts";
import { AutoRefresh } from "#frontend/components/auto-refresh.tsx";
import { AddProject } from "#frontend/components/project-actions.tsx";
import { Badge, Empty, PageHeader } from "#frontend/components/ui.tsx";
import { count, formatTime, JOB_STATUS } from "#frontend/lib/format.ts";

export default async function ProjectsPage() {
  const projects = await listProjects(getDatabase());
  return (
    <>
      <PageHeader title="Projects">Add a project, look at what the scan finds, and decide which fixes to use.</PageHeader>
      <AddProject sampleId={projects.find((project) => project.kind === "sample")?.id} />
      <h2 className="mb-3">Your projects</h2>
      {projects.some((project) => project.deletingAt) && <AutoRefresh />}
      {projects.length === 0 ? (
        <Empty title="No projects yet">Add a repository above, or open the sample project to see how it works.</Empty>
      ) : (
        <ul className="grid gap-3">
          {projects.map((project) => {
            const [scan] = project.scans;
            return (
              <li key={project.id} className="panel flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  {project.deletingAt ? <span className="font-semibold">{project.name}</span> : <Link href={`/projects/${project.id}`} className="font-semibold wrap-anywhere">{project.name}</Link>}
                  <p className="text-sm text-soft">{scan ? `Last scan: ${formatTime(scan.createdAt)}` : "Not scanned yet"}</p>
                </div>
                {project.deletingAt ? (
                  <Badge tone="neutral">Deleting...</Badge>
                ) : scan?.status === "completed" ? (
                  <Badge tone={scan._count.findings > 0 ? "medium" : "neutral"}>{count(scan._count.findings, "open finding")}</Badge>
                ) : (
                  scan && <Badge tone={JOB_STATUS[scan.status].tone}>Scan: {JOB_STATUS[scan.status].label.toLowerCase()}</Badge>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
