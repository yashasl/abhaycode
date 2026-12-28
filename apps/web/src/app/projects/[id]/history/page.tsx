import { AUDIT_ACTIONS } from "@abhay/db";
import Link from "next/link";
import { getDatabase } from "#backend/connections.ts";
import { loadRecord } from "#backend/page-data.ts";
import { getProject, listHistory } from "#backend/queries.ts";
import { Empty, PageHeader } from "#frontend/components/ui.tsx";
import { formatTime } from "#frontend/lib/format.ts";

const PAGES: Record<string, string> = { scan: "scans", finding: "findings", verification: "verifications", site: "sites", "site-finding": "site-findings" };

export const metadata = { title: "History" };

export default async function HistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const project = await loadRecord(params, getProject);
  const events = await listHistory(getDatabase(), project.id);
  // Fixes are shown on the page of their finding.
  const fixIds = events.flatMap((event) => (event.relatedType === "fix" && event.relatedId ? [event.relatedId] : []));
  const fixes = await getDatabase().fix.findMany({ where: { id: { in: fixIds } }, select: { id: true, findingId: true } });
  const findingOf = new Map(fixes.map((fix) => [fix.id, fix.findingId]));
  const linkOf = (type: string | null, id: string | null) => {
    if (type === "fix" && id) return findingOf.has(id) ? `/findings/${findingOf.get(id)}` : undefined;
    return type && id && PAGES[type] ? `/${PAGES[type]}/${id}` : undefined;
  };
  return (
    <>
      <PageHeader title="History" trail={[{ href: "/", label: "Projects" }, { href: `/projects/${project.id}`, label: project.name }]}>Everything that happened in this project, newest first.</PageHeader>
      {events.length === 0 ? (
        <Empty title="Nothing yet">Scans, decisions and results will appear here.</Empty>
      ) : (
        <ol className="panel divide-y divide-line py-0 sm:py-0">
          {events.map((event) => {
            const href = linkOf(event.relatedType, event.relatedId);
            const label = AUDIT_ACTIONS[event.action as keyof typeof AUDIT_ACTIONS] ?? event.action;
            return (
              <li key={event.id} className="grid gap-x-6 py-3 sm:grid-cols-[13rem_1fr]">
                <time dateTime={event.createdAt.toISOString()} className="text-sm text-soft">{formatTime(event.createdAt)}</time>
                <div className="wrap-anywhere">
                  {href ? <Link href={href} className="font-medium">{label}</Link> : <span className="font-medium">{label}</span>}
                  <span className="text-sm text-soft"> by {event.person === "worker" ? "Abhay" : "you"}</span>
                  {event.detail && <p>{event.detail}</p>}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
