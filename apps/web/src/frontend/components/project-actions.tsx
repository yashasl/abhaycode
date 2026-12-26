"use client";

import { useState } from "react";
import { callApi, useAction } from "#frontend/lib/api-client.ts";
import { Button, ErrorText } from "./ui.tsx";

type Created = { project: { id: string } };

async function addAndScan(body: object): Promise<string> {
  const { project } = await callApi<Created>("POST", "/api/projects", body);
  const { scan } = await callApi<{ scan: { id: string } }>("POST", `/api/projects/${project.id}/scans`);
  return `/scans/${scan.id}`;
}

export function AddProject({ sampleId }: { sampleId?: string | undefined }) {
  const { run, error, busy } = useAction();
  return (
    <section className="panel mb-8" aria-labelledby="add-title">
      <h2 id="add-title">Add a project</h2>
      <form
        className="mt-3"
        onSubmit={(event) => {
          event.preventDefault();
          const repositoryUrl = String(new FormData(event.currentTarget).get("url") ?? "");
          void run(() => addAndScan({ repositoryUrl }));
        }}
      >
        <label htmlFor="url" className="font-medium">Address of a public GitHub repository</label>
        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          <input id="url" name="url" type="url" required placeholder="https://github.com/owner/repository" className="field" autoComplete="off" spellCheck={false} />
          <Button type="submit" look="primary" disabled={busy} className="shrink-0">{busy ? "Adding..." : "Add and scan"}</Button>
        </div>
        <p className="mt-2 text-sm text-soft">Scan only projects that you own or have permission to review. Scanning does not run their code or send it to an AI.</p>
      </form>
      <ErrorText>{error}</ErrorText>
      {!sampleId && (
        <div className="mt-4 border-t border-line pt-4">
          <p className="mb-2">New here? Try the sample project. It is a small web app with security problems made on purpose.</p>
          <Button disabled={busy} onClick={() => void run(() => addAndScan({ sample: true }))}>Open the sample project</Button>
        </div>
      )}
    </section>
  );
}

export function ScanButton({ projectId, busy: scanning }: { projectId: string; busy: boolean }) {
  const { run, error, busy } = useAction();
  return (
    <div>
      <Button look="primary" disabled={busy || scanning} onClick={() => void run(async () => `/scans/${(await callApi<{ scan: { id: string } }>("POST", `/api/projects/${projectId}/scans`)).scan.id}`)}>
        {scanning ? "A scan is running" : "Scan now"}
      </Button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function DeleteProject({ projectId, name }: { projectId: string; name: string }) {
  const { run, error, busy } = useAction();
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button look="danger" onClick={() => setAsking(true)}>Delete project</Button>;
  return (
    <div role="group" aria-label="Confirm deletion" className="rounded-md border border-critical p-4">
      <p className="mb-3 wrap-anywhere">
        Delete <strong>{name}</strong> with all its scans, fixes, decisions, results and downloaded files? This cannot be undone. Nothing on GitHub changes.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          look="danger"
          autoFocus
          disabled={busy}
          onClick={() => void run(async () => { await callApi("DELETE", `/api/projects/${projectId}`); return "/"; })}
        >
          {busy ? "Deleting..." : "Yes, delete everything"}
        </Button>
        <Button disabled={busy} onClick={() => setAsking(false)}>Keep the project</Button>
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
