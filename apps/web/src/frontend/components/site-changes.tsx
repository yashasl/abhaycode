import type { Severity, SiteChanges as Changes } from "@abhay/core";
import Link from "next/link";
import { Badge } from "./ui.tsx";
import { CHANGE_GROUPS, formatTime, SEVERITY_LABELS } from "#frontend/lib/format.ts";

interface Problem {
  id: string;
  title: string;
  severity: Severity | null;
}

/** What is different from the scan before. Each problem leads to its own page, and the earlier scan is one click away. */
export function SiteChanges({ changes, previous }: { changes: Changes<Problem>; previous: { id: string; time: Date } }) {
  const groups = CHANGE_GROUPS.map((group) => ({ ...group, items: changes[group.key] }));
  const filled = groups.filter(({ items }) => items.length > 0);
  return (
    <section className="panel mb-8" aria-labelledby="changes-title">
      <h2 id="changes-title">Since the last scan</h2>
      <p className="mt-1 text-soft">Compared with the <Link href={`/site-scans/${previous.id}`}>scan of {formatTime(previous.time)}</Link>.</p>
      {filled.length === 0 && <p className="mt-3">Both scans found no open problems.</p>}
      <ul className="mt-3 flex flex-wrap gap-2" aria-label="Changes">
        {filled.map(({ key, label, tone, items }) => <li key={key}><Badge tone={tone}>{label}: {items.length}</Badge></li>)}
      </ul>
      {filled.map(({ key, label, hint, items }) => (
        <details key={key} className="mt-3" open={key === "added" || key === "gone"}>
          <summary className="cursor-pointer font-medium">{label}</summary>
          {hint && <p className="mt-1 text-soft">{hint}</p>}
          <ul className="mt-2 grid list-disc gap-1 pl-6" aria-label={label}>
            {items.map((item) => <li key={item.id} className="wrap-anywhere"><Link href={`/site-findings/${item.id}`}>{item.title}</Link>{item.severity && <span className="text-soft"> ({SEVERITY_LABELS[item.severity]})</span>}</li>)}
          </ul>
        </details>
      ))}
    </section>
  );
}
