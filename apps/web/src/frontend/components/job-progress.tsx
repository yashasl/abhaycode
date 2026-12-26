import type { JobStatus } from "@abhay/core";
import { AutoRefresh } from "./auto-refresh.tsx";
import { Notice } from "./ui.tsx";

const SLOW_START_MS = 15_000;

/** Shows that work is going on and keeps the page up to date until it ends. */
export function JobProgress({ status, since, title, children }: { status: JobStatus; since: Date; title: string; children?: React.ReactNode }) {
  if (status !== "queued" && status !== "running") return null;
  const slow = status === "queued" && Date.now() - since.getTime() > SLOW_START_MS;
  return (
    <div role="status">
      <AutoRefresh />
      <Notice tone="low" title={status === "queued" ? `${title}: waiting to start` : `${title}: running`}>
        {children}
        <p>{slow ? "This is taking longer than usual to start. Check that the worker is running, or that it is not busy with another job." : "This page updates by itself."}</p>
      </Notice>
    </div>
  );
}
