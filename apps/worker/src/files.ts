import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { AbhayError } from "@abhay/core";
import { REPOSITORY_ROOT } from "@abhay/core/node";
import type { Project } from "@abhay/db";
import { cloneRepository, copyLocalProject, type HistoryFolder, parseRepositoryUrl, tryHistory } from "@abhay/github";
import type { WorkerContext } from "./context.ts";

const SAMPLE_PROJECT = path.join(REPOSITORY_ROOT, "fixtures/express-sample");

/** The key for hashes of secrets. It stays in this folder and never goes into the database, so the hashes alone reveal nothing. */
export async function secretKey(context: Pick<WorkerContext, "dataFolder">): Promise<string> {
  const file = path.join(context.dataFolder, "secret-hash.key");
  await mkdir(context.dataFolder, { recursive: true });
  await writeFile(file, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  const key = (await readFile(file, "utf8")).trim();
  if (!/^[0-9a-f]{64}$/.test(key)) throw new AbhayError("internal_error", "The file secret-hash.key in Abhay's data folder is damaged. Delete it, then scan again.");
  return key;
}

export const projectFolder = (context: WorkerContext, projectId: string): string => path.join(context.dataFolder, "projects", projectId);

export interface ProjectFiles {
  root: string;
  commit: string;
  defaultBranch?: string;
}

/** Downloads the newest commit, or the given one, into a folder named after the commit. */
export async function downloadProject(context: WorkerContext, project: Project, signal: AbortSignal, commit?: string): Promise<ProjectFiles> {
  const folder = projectFolder(context, project.id);
  const exists = (root: string) => stat(root).then((info) => info.isDirectory(), () => false);
  if (commit) {
    const root = path.join(folder, commit);
    if (await exists(root)) return { root, commit };
  }
  const temporary = path.join(folder, `incomplete-${crypto.randomUUID()}`);
  await mkdir(folder, { recursive: true });
  try {
    const maxBytes = context.limits.repositoryBytes;
    let source: { commit: string; defaultBranch?: string };
    if (project.kind === "sample") source = await copyLocalProject(SAMPLE_PROJECT, temporary, maxBytes);
    else source = await cloneRepository(parseRepositoryUrl(project.repositoryUrl ?? ""), { destination: temporary, maxBytes, signal, ...(commit ? { commit } : {}) });
    if (commit && source.commit !== commit) throw new AbhayError("conflict", "The scanned files are no longer available. Scan the project again.");

    const root = path.join(folder, source.commit);
    // A finished folder never changes, and another job may be reading it.
    if (!(await exists(root))) await rename(temporary, root);
    return { root, ...source };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/** Downloads the Git history next to the project. The caller deletes it after the scan. */
export async function downloadOldVersions(context: WorkerContext, project: Project, commit: string, signal: AbortSignal): Promise<HistoryFolder> {
  if (project.kind === "sample") return { warnings: [] };
  const destination = path.join(projectFolder(context, project.id), `history-${crypto.randomUUID()}`);
  return tryHistory(parseRepositoryUrl(project.repositoryUrl ?? ""), { destination, commit, maxBytes: context.limits.repositoryBytes, signal });
}
