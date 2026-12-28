"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

/** Calls the API and returns the answer, or throws an error with a message for the user. */
export async function callApi<T>(method: "POST" | "PATCH" | "DELETE", path: string, body: object = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("Abhay could not be reached. Check that it is still running.");
  }
  const answer = (await response.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!response.ok) throw new Error(answer.error?.message ?? "The request failed.");
  return answer;
}

/** Runs one action at a time, keeps its error and reloads the page data afterwards. */
export function useAction() {
  const router = useRouter();
  const [error, setError] = useState<string>();
  const [working, setWorking] = useState(false);
  const [refreshing, startRefresh] = useTransition();

  const run = async (action: () => Promise<string | undefined>): Promise<void> => {
    setWorking(true);
    setError(undefined);
    try {
      const nextPage = await action();
      if (nextPage) router.push(nextPage);
      else startRefresh(() => router.refresh());
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "The request failed.");
    } finally {
      setWorking(false);
    }
  };
  return { run, error, busy: working || refreshing };
}
