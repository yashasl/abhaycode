import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { AbhayError, publicErrorMessage } from "@abhay/core";
import { run } from "@abhay/core/node";
import type { Repository } from "./url.ts";

/** Adds up file sizes. Stops early once `stopAt` is passed. Does not follow symbolic links. */
export async function folderSize(folder: string, options: { stopAt?: number; skip?: readonly string[] } = {}): Promise<number> {
  const stopAt = options.stopAt ?? Number.POSITIVE_INFINITY;
  let total = 0;
  const pending = [folder];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    // Files can disappear while Git is working.
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (current === folder && options.skip?.includes(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else total += (await lstat(full).catch(() => undefined))?.size ?? 0;
      if (total > stopAt) return total;
    }
  }
  return total;
}

export interface CloneOptions {
  destination: string;
  maxBytes: number;
  /** Check out this commit instead of the newest one. */
  commit?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface CloneResult {
  commit: string;
  defaultBranch: string;
}

export const cloneRepository = (repository: Repository, options: CloneOptions): Promise<CloneResult> =>
  cloneFromRemote(`${repository.url}.git`, options);

type Remote = CloneOptions & { protocol?: "https" | "file" };

/** Runs Git in one folder, with a time and size limit and without the user's own settings. */
function limitedGit(options: Omit<Remote, "commit">) {
  const { destination, maxBytes } = options;
  // Start from a small environment, so the user's own Git settings and credentials are not used.
  const env: Record<string, string | undefined> = {
    PATH: process.env.PATH,
    HOME: destination,
    LANG: "C",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "true",
    GIT_LFS_SKIP_SMUDGE: "1",
    GIT_ALLOW_PROTOCOL: options.protocol ?? "https",
  };
  const settings = ["core.hooksPath=/dev/null", "core.fsmonitor=false", "credential.helper=", "submodule.recurse=false"].flatMap((s) => ["-c", s]);

  const deadline = Date.now() + (options.timeoutMs ?? 5 * 60_000);
  const tooLarge = () =>
    new AbhayError("repository_too_large", `The repository is larger than the limit of ${Math.round(maxBytes / 1024 / 1024)} MB.`);

  const git = async (args: string[], sizeLimit: number) => {
    const size = new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, size.signal]) : size.signal;
    let done = false;
    const watch = (async () => {
      while (!done) {
        if ((await folderSize(destination, { stopAt: sizeLimit })) > sizeLimit) size.abort();
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    })();
    const result = await run("git", [...settings, ...args], { cwd: destination, env, signal, timeoutMs: Math.max(1, deadline - Date.now()) }).finally(() => {
      done = true;
    });
    await watch;
    if (size.signal.aborted) throw tooLarge();
    if (result.aborted) throw new AbhayError("repository_unavailable", "The download was cancelled.");
    if (result.timedOut) throw new AbhayError("limit_reached", "Downloading the repository took too long.");
    return result;
  };
  const required = async (args: string[], sizeLimit: number, message: string) => {
    const result = await git(args, sizeLimit);
    if (result.code !== 0) throw new AbhayError("repository_unavailable", message, { cause: new Error(result.stderr.slice(0, 2000)) });
    return result.stdout;
  };
  return { required, tooLarge };
}

/** Separate from `cloneRepository` only so that tests can use a local repository. */
export async function cloneFromRemote(remote: string, options: Remote): Promise<CloneResult> {
  const { destination, maxBytes, commit } = options;
  if (commit !== undefined && !/^[0-9a-f]{40}$/.test(commit)) throw new AbhayError("invalid_input", "The commit is not valid.");
  const { required, tooLarge } = limitedGit(options);

  await mkdir(destination, { recursive: true });
  try {
    const unavailable = "The repository could not be downloaded. Check that it exists and is public.";
    const head = await required(["ls-remote", "--symref", "--", remote, "HEAD"], maxBytes, unavailable);
    const defaultBranch = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(head)?.[1];
    if (!defaultBranch) throw new AbhayError("repository_unavailable", "The repository is empty.");

    await required(["init", "--quiet", "--template="], maxBytes, "Git could not prepare a folder.");
    await required(["fetch", "--quiet", "--depth=1", "--no-tags", "--no-recurse-submodules", "--", remote, commit ?? "HEAD"], maxBytes, unavailable);
    // Files are larger than the compressed download, so allow both together here and check exactly below.
    await required(["checkout", "--quiet", "--detach", "FETCH_HEAD"], maxBytes * 2, "The files of the repository could not be written.");
    const sha = (await required(["rev-parse", "HEAD"], maxBytes * 2, "The commit could not be read.")).trim();
    if ((await folderSize(destination, { stopAt: maxBytes, skip: [".git"] })) > maxBytes) throw tooLarge();

    // Only the files are needed. Without the .git folder there are no hooks or settings to worry about.
    await rm(path.join(destination, ".git"), { recursive: true, force: true });
    return { commit: sha, defaultBranch };
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}

/** Older commits are not downloaded. */
const HISTORY_COMMITS = 5000;

export interface HistoryOptions {
  /** A new folder, outside the project. It becomes a Git repository without files. */
  destination: string;
  commit: string;
  maxBytes: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** Downloads the earlier versions that lead to a commit, only to search them for secrets. */
export const downloadHistory = (repository: Repository, options: HistoryOptions): Promise<{ complete: boolean }> =>
  downloadHistoryFromRemote(`${repository.url}.git`, options);

/** Separate from `downloadHistory` only so that tests can use a local repository. */
export async function downloadHistoryFromRemote(remote: string, options: HistoryOptions & { protocol?: "https" | "file"; commits?: number }): Promise<{ complete: boolean }> {
  const { destination, maxBytes, commit } = options;
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new AbhayError("invalid_input", "The commit is not valid.");
  const { required } = limitedGit(options);
  await mkdir(destination, { recursive: true });
  try {
    await required(["init", "--quiet", "--bare", "--template="], maxBytes, "Git could not prepare a folder.");
    await required(["fetch", "--quiet", `--depth=${options.commits ?? HISTORY_COMMITS}`, "--no-tags", "--no-recurse-submodules", "--", remote, `${commit}:refs/heads/history`], maxBytes, "The Git history could not be downloaded.");
    // Git writes this file when it left out older commits.
    const complete = await lstat(path.join(destination, "shallow")).then(() => false, () => true);
    return { complete };
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}

export interface HistoryFolder {
  folder?: string;
  warnings: string[];
}

/** The other results are useful without the history, so a problem here becomes a warning. */
export async function tryHistory(repository: Repository, options: HistoryOptions): Promise<HistoryFolder> {
  try {
    const { complete } = await downloadHistory(repository, options);
    return { folder: options.destination, warnings: complete ? [] : [`The Git history is long, so only its newest part (${HISTORY_COMMITS} commits deep) was searched for secrets.`] };
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return { warnings: [`Older versions in the Git history were not searched for secrets. ${publicErrorMessage(error)}`] };
  }
}
