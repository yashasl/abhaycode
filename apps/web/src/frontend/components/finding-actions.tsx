"use client";

import type { AiProviderInfo, DecisionAction } from "@abhay/core";
import { useState } from "react";
import { callApi, useAction } from "#frontend/lib/api-client.ts";
import { Button, ErrorText } from "./ui.tsx";

/** Asks for agreement before the first code of a project is sent to the AI provider. */
export function RequestFix({ findingId, needsConsent, provider: { name: provider, notice }, again }: { findingId: string; needsConsent: boolean; provider: AiProviderInfo; again: boolean }) {
  const { run, error, busy } = useAction();
  const [agreed, setAgreed] = useState(false);
  const label = again ? "Ask the AI again" : "Explain and propose a fix";
  return (
    <div>
      {needsConsent && (
        <div className="mb-4 rounded-md border border-line p-4">
          <h3>Before code is sent to {provider}</h3>
          <p className="mt-1">For every finding in this project that you ask about, Abhay sends these to {provider}, an outside company:</p>
          <ul className="my-2 list-disc pl-6">
            <li>the scanner rule and its message</li>
            <li>the file name, its imports and up to 40 lines of code before and after the finding</li>
            <li>the name and version of the web framework</li>
            <li>your comment and the earlier change, when you ask for a different one</li>
          </ul>
          <p>Passwords, keys and tokens that Abhay recognizes are removed first. It may miss some. {provider} may charge your account.</p>
          {notice && <p className="mt-2 font-medium">{notice}</p>}
          <label className="mt-3 flex items-start gap-2 font-medium">
            <input type="checkbox" className="mt-1 size-4 shrink-0" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
            I agree to send this code to {provider}.
          </label>
        </div>
      )}
      <Button look={again ? "plain" : "primary"} disabled={busy || (needsConsent && !agreed)} onClick={() => void run(async () => { await callApi("POST", `/api/findings/${findingId}/fixes`, { consent: agreed }); return undefined; })}>
        {busy ? "Sending..." : label}
      </Button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function PrepareUpdate({ findingId, again }: { findingId: string; again: boolean }) {
  const { run, error, busy } = useAction();
  return (
    <div>
      <Button look={again ? "plain" : "primary"} disabled={busy} onClick={() => void run(async () => { await callApi("POST", `/api/findings/${findingId}/fixes`); return undefined; })}>
        {busy ? "Starting..." : again ? "Prepare the update again" : "Prepare the update"}
      </Button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function DecisionForm({ fixId, diffHash, allowed }: { fixId: string; diffHash: string; allowed: DecisionAction[] }) {
  const { run, error, busy } = useAction();
  const [comment, setComment] = useState("");
  const [missing, setMissing] = useState(false);
  const decide = (action: DecisionAction) => {
    const needsComment = action === "request_changes" && !comment.trim();
    setMissing(needsComment);
    if (needsComment) return;
    void run(async () => {
      await callApi("POST", `/api/fixes/${fixId}/decisions`, { action, diffHash, ...(comment.trim() ? { comment: comment.trim() } : {}) });
      setComment("");
      return undefined;
    });
  };
  return (
    <div>
      <label htmlFor="comment" className="font-medium">Comment</label>
      <p id="comment-help" className="text-sm text-soft">{allowed.includes("request_changes") ? "Optional, but needed when you ask for a different change. That comment is sent to the AI." : "Optional."}</p>
      <textarea id="comment" rows={2} maxLength={2000} className="field mt-1" value={comment} aria-describedby="comment-help" aria-invalid={missing} onChange={(event) => setComment(event.target.value)} />
      <div className="mt-3 flex flex-wrap gap-2">
        {allowed.includes("approve") && <Button look="primary" disabled={busy} onClick={() => decide("approve")}>Approve this change</Button>}
        {allowed.includes("request_changes") && <Button disabled={busy} onClick={() => decide("request_changes")}>Ask for a different change</Button>}
        {allowed.includes("reject") && <Button look="danger" disabled={busy} onClick={() => decide("reject")}>Reject</Button>}
      </div>
      <ErrorText>{missing ? "Describe the change you want in the comment." : error}</ErrorText>
    </div>
  );
}

export function VerifyButton({ fixId, again }: { fixId: string; again: boolean }) {
  const { run, error, busy } = useAction();
  return (
    <div>
      <Button look="primary" disabled={busy} onClick={() => void run(async () => `/verifications/${(await callApi<{ verification: { id: string } }>("POST", `/api/fixes/${fixId}/verifications`)).verification.id}`)}>
        {busy ? "Starting..." : again ? "Test the change again" : "Test the change"}
      </Button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function DismissForm({ findingId, website = false }: { findingId: string; website?: boolean }) {
  const { run, error, busy } = useAction();
  return (
    <details className="panel">
      <summary className="cursor-pointer font-semibold">This is not a problem? Dismiss the finding</summary>
      <form
        className="mt-3"
        onSubmit={(event) => {
          event.preventDefault();
          const reason = String(new FormData(event.currentTarget).get("reason") ?? "");
          void run(async () => { await callApi("POST", `/api/${website ? "site-findings" : "findings"}/${findingId}/dismiss`, { reason }); return undefined; });
        }}
      >
        <label htmlFor="reason" className="font-medium">Reason</label>
        <p id="reason-help" className="text-sm text-soft">For example: {website ? "this file is meant to be public" : "this code runs only in tests"}. Later scans remember your answer.</p>
        <input id="reason" name="reason" required minLength={3} maxLength={1000} className="field mt-1" aria-describedby="reason-help" />
        <Button type="submit" className="mt-3" disabled={busy}>Dismiss</Button>
      </form>
      <ErrorText>{error}</ErrorText>
    </details>
  );
}

export function OpenPullRequest({ fixId, repositoryUrl, again }: { fixId: string; repositoryUrl: string; again: boolean }) {
  const { run, error, busy } = useAction();
  const [confirmed, setConfirmed] = useState(false);
  return (
    <div>
      <p className="wrap-anywhere">
        Abhay creates a new branch in {repositoryUrl} and opens a pull request with this change. It does not merge it. You need write access to the repository.
      </p>
      <p className="mt-2 font-medium">
        If the repository is public, everyone can see the pull request. The change can show others where the problem is while it is still in your live app. The title and text do not mention a security problem.
      </p>
      <label className="my-3 flex items-start gap-2 font-medium">
        <input type="checkbox" className="mt-1 size-4 shrink-0" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        I understand, and I want to open this pull request.
      </label>
      <Button look="primary" disabled={busy || !confirmed} onClick={() => void run(async () => { await callApi("POST", `/api/fixes/${fixId}/pull-request`, { confirmed }); return undefined; })}>
        {busy ? "Sending..." : again ? "Try again" : "Open a pull request"}
      </Button>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
