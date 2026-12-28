"use client";

import type { SiteMessage } from "@abhay/ai/site-message";
import type { AiProviderInfo } from "@abhay/core";
import { useState } from "react";
import { callApi, useAction } from "#frontend/lib/api-client.ts";
import { Button, ErrorText } from "./ui.tsx";

type Created = { site: { id: string } };

export function AddSite({ projectId }: { projectId: string }) {
  const { run, error, busy } = useAction();
  return (
    <section className="panel mb-8" aria-labelledby="add-site-title">
      <h2 id="add-site-title">Add a website</h2>
      <form
        className="mt-3"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const address = String(form.get("address") ?? "");
          const environment = String(form.get("environment") ?? "production");
          void run(async () => {
            const { site } = await callApi<Created>("POST", `/api/projects/${projectId}/sites`, { address, environment });
            return `/sites/${site.id}`;
          });
        }}
      >
        <label htmlFor="address" className="font-medium">Address of a website you own</label>
        <div className="mt-1 flex flex-col gap-2 sm:flex-row">
          <input id="address" name="address" type="url" required placeholder="https://example.com" className="field" autoComplete="off" spellCheck={false} />
          <select name="environment" aria-label="Which copy of the site" className="field sm:w-48" defaultValue="production">
            <option value="production">Live site</option>
            <option value="staging">Staging copy</option>
          </select>
          <Button type="submit" look="primary" disabled={busy} className="shrink-0">{busy ? "Adding..." : "Add website"}</Button>
        </div>
        <p className="mt-2 text-sm text-soft">
          Add only a site that you own or have written permission to test. Next you prove it is yours. Abhay only looks for and reports problems; it never breaks in, floods, or changes anything.
        </p>
      </form>
      <ErrorText>{error}</ErrorText>
    </section>
  );
}

export function CreateProof({ siteId, method, label }: { siteId: string; method: "dns" | "file"; label: string }) {
  const { run, error, busy } = useAction();
  return (
    <>
      <Button disabled={busy} onClick={() => void run(async () => { await callApi("POST", `/api/sites/${siteId}/proofs`, { method }); return undefined; })}>
        {busy ? "Preparing..." : label}
      </Button>
      <ErrorText>{error}</ErrorText>
    </>
  );
}

export function CheckProof({ proofId }: { proofId: string }) {
  const { run, error, busy } = useAction();
  return (
    <div>
      <Button look="primary" disabled={busy} onClick={() => void run(async () => { await callApi("POST", `/api/proofs/${proofId}/check`); return undefined; })}>
        {busy ? "Checking..." : "Check now"}
      </Button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function DeleteSite({ siteId, projectId, host }: { siteId: string; projectId: string; host: string }) {
  const { run, error, busy } = useAction();
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button look="danger" onClick={() => setAsking(true)}>Remove this website</Button>;
  return (
    <div role="group" aria-label="Confirm removal" className="rounded-md border border-critical p-4">
      <p className="mb-3 wrap-anywhere">Remove <strong>{host}</strong> and everything stored for it? Nothing on the live site changes.</p>
      <div className="flex flex-wrap gap-2">
        <Button look="danger" autoFocus disabled={busy} onClick={() => void run(async () => { await callApi("DELETE", `/api/sites/${siteId}`); return `/projects/${projectId}`; })}>
          {busy ? "Removing..." : "Yes, remove it"}
        </Button>
        <Button disabled={busy} onClick={() => setAsking(false)}>Keep it</Button>
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function StartSiteScan({ siteId, statement }: { siteId: string; statement: string }) {
  const { run, error, busy } = useAction();
  const [confirmed, setConfirmed] = useState(false);
  const [ignoreRobots, setIgnoreRobots] = useState(false);
  return (
    <div>
      <label className="my-3 flex items-start gap-2 font-medium">
        <input type="checkbox" className="mt-1 size-4 shrink-0" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        {statement}
      </label>
      <label className="my-3 flex items-start gap-2">
        <input type="checkbox" className="mt-1 size-4 shrink-0" checked={ignoreRobots} onChange={(event) => setIgnoreRobots(event.target.checked)} />
        <span>Also read pages that robots.txt asks robots to leave out (optional)</span>
      </label>
      <Button
        look="primary"
        disabled={busy || !confirmed}
        onClick={() => void run(async () => `/site-scans/${(await callApi<{ scan: { id: string } }>("POST", `/api/sites/${siteId}/scans`, { level: "safe", confirmed, followRobots: !ignoreRobots })).scan.id}`)}
      >
        {busy ? "Starting..." : "Start the scan"}
      </Button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function StopSiteScan({ scanId }: { scanId: string }) {
  const { run, error, busy } = useAction();
  return (
    <div>
      <Button look="danger" disabled={busy} onClick={() => void run(async () => { await callApi("POST", `/api/site-scans/${scanId}/stop`); return undefined; })}>
        {busy ? "Stopping..." : "Stop now"}
      </Button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function KeepEvidence({ siteId, days, choices }: { siteId: string; days: number; choices: readonly number[] }) {
  const { run, error, busy } = useAction();
  const [saved, setSaved] = useState(false);
  return (
    <div className="mt-4 border-t border-line pt-4">
      <label htmlFor="keep-days" className="font-medium">Delete evidence of a scan after</label>
      <select
        id="keep-days"
        className="field ml-0 sm:ml-3 sm:inline-block sm:w-40"
        defaultValue={days}
        disabled={busy}
        onChange={(event) => { const keepDays = Number(event.target.value); setSaved(false); void run(async () => { await callApi("PATCH", `/api/sites/${siteId}`, { keepDays }); setSaved(true); return undefined; }); }}
      >
        {choices.map((choice) => <option key={choice} value={choice}>{choice} days</option>)}
      </select>
      <span role="status" className="ml-3 font-medium text-good">{busy ? "Saving..." : saved ? "Saved" : ""}</span>
      <p className="mt-1 text-sm text-soft">Evidence is what Abhay saw, such as addresses and headers. The list of results stays.</p>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** Shows exactly what would be sent, and asks for agreement before the first finding of a website goes to the AI provider. */
export function ExplainSiteFinding({ findingId, needsConsent, provider: { name: provider, notice }, message, again }: { findingId: string; needsConsent: boolean; provider: AiProviderInfo; message: SiteMessage; again: boolean }) {
  const { run, error, busy } = useAction();
  const [agreed, setAgreed] = useState(false);
  return (
    <div>
      <details className="mb-3">
        <summary className="cursor-pointer font-medium">Show exactly what is sent</summary>
        <p className="mt-2 text-sm text-soft">Abhay&apos;s own description of this check, and this result:</p>
        <dl className="mt-2 grid gap-1 rounded-md bg-inset p-3 text-sm">
          {Object.entries(message.finding).map(([name, value]) => <div key={name} className="wrap-anywhere"><dt className="inline font-medium">{name}: </dt><dd className="inline font-mono">{value}</dd></div>)}
        </dl>
      </details>
      {needsConsent && (
        <div className="mb-4 rounded-md border border-line p-4">
          <h3>Before a finding is sent to {provider}</h3>
          <p className="mt-1">For every finding of this website that you ask about, Abhay sends the result shown above to {provider}, an outside company. It does not send the name of your website, whole pages, cookies or other findings.</p>
          <p className="mt-2">Keys, email addresses and long numbers that Abhay recognizes are removed first. It may miss some. {provider} may charge your account.</p>
          {notice && <p className="mt-2 font-medium">{notice}</p>}
          <label className="mt-3 flex items-start gap-2 font-medium">
            <input type="checkbox" className="mt-1 size-4 shrink-0" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
            I agree to send findings of this website to {provider}.
          </label>
        </div>
      )}
      <Button look={again ? "plain" : "primary"} disabled={busy || (needsConsent && !agreed)} onClick={() => void run(async () => { await callApi("POST", `/api/site-findings/${findingId}/explanations`, { consent: agreed }); return undefined; })}>
        {busy ? "Sending..." : again ? "Ask the AI again" : "Ask the AI to explain this"}
      </Button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
