import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Limits } from "@abhay/core";
import { cloneRepository, copyLocalProject, parseRepositoryUrl } from "@abhay/github";

export interface OpenedProject {
  root: string;
  commit: string;
  label: string;
}

/** Downloads or copies a project into a temporary folder and always removes it afterwards. */
export async function withProject<T>(target: string, limits: Limits, signal: AbortSignal, use: (project: OpenedProject) => Promise<T>): Promise<T> {
  const temporary = await mkdtemp(path.join(tmpdir(), "abhay-"));
  try {
    const root = path.join(temporary, "project");
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("git@")) {
      const repository = parseRepositoryUrl(target);
      const { commit } = await cloneRepository(repository, { destination: root, maxBytes: limits.repositoryBytes, signal });
      return await use({ root, commit, label: repository.url });
    }
    const { commit } = await copyLocalProject(target, root, limits.repositoryBytes);
    return await use({ root, commit, label: path.resolve(target) });
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
