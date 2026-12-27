import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AbhayError, type Limits } from "@abhay/core";
import { cloneRepository, copyLocalProject, type HistoryFolder, parseRepositoryUrl, tryHistory } from "@abhay/github";

export interface OpenedProject {
  root: string;
  commit: string;
  label: string;
  history: () => Promise<HistoryFolder>;
}

/** Downloads or copies a project into a temporary folder and always removes it afterwards. */
export async function withProject<T>(target: string, limits: Limits, signal: AbortSignal, use: (project: OpenedProject) => Promise<T>, commit?: string): Promise<T> {
  const temporary = await mkdtemp(path.join(tmpdir(), "abhay-"));
  try {
    const root = path.join(temporary, "project");
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("git@")) {
      const repository = parseRepositoryUrl(target);
      const clone = await cloneRepository(repository, { destination: root, maxBytes: limits.repositoryBytes, signal, ...(commit ? { commit } : {}) });
      return await use({ root, commit: clone.commit, label: repository.url, history: () => tryHistory(repository, { destination: path.join(temporary, "history"), commit: clone.commit, maxBytes: limits.repositoryBytes, signal }) });
    }
    const copy = await copyLocalProject(target, root, limits.repositoryBytes);
    if (commit && copy.commit !== commit) throw new AbhayError("conflict", "The project changed after the review. Run the review again.");
    return await use({ root, commit: copy.commit, label: path.resolve(target), history: async () => ({ warnings: [] }) });
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
