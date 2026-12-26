import path from "node:path";
import { AbhayError, type Limits, type ScanResult } from "@abhay/core";
import { DockerSession, ensureImage, NODE_IMAGE, SEMGREP_IMAGE } from "@abhay/sandbox/docker";
import { convertSemgrepOutput, hashRules, projectReader } from "./convert.ts";

const RULES_FOLDER = path.join(import.meta.dirname, "..", "rules");

export interface ScanOptions {
  /** Folder with the project. Nothing in it is executed. */
  root: string;
  /** Folder with changed files that replace those in `root`. */
  overlay?: string;
  limits: Limits;
  owner: string;
  project?: string;
  signal?: AbortSignal;
}

export async function scanProject(options: ScanOptions): Promise<ScanResult> {
  const { root, overlay, limits, signal } = options;
  await Promise.all([ensureImage(NODE_IMAGE), ensureImage(SEMGREP_IMAGE)]);
  const session = new DockerSession(options);
  try {
    const volume = await session.createVolume();
    await session.copyIn(volume, root, "project");
    if (overlay) await session.copyIn(volume, overlay, "project");
    await session.copyIn(volume, RULES_FOLDER, "rules");
    const step = await session.runStep({
      image: SEMGREP_IMAGE,
      command: [
        "semgrep", "scan",
        "--config", "/scan/rules",
        "--json", "--quiet",
        "--metrics=off", "--disable-version-check",
        // The project must not be able to hide findings.
        "--disable-nosem", "--no-git-ignore", "--x-ignore-semgrepignore-files",
        "--exclude", "node_modules", "--exclude", "*.min.js",
        "--jobs", String(Math.max(1, Math.floor(limits.cpus))),
        ".",
      ],
      volumes: [{ name: volume, path: "/scan", readOnly: true }],
      workdir: "/scan/project",
      timeoutMs: limits.scanMs,
      maxOutputBytes: 64 * 1024 * 1024,
    });
    if (step.stopped === "aborted" || signal?.aborted) throw new AbhayError("scanner_failed", "The scan was cancelled.");
    if (step.stopped === "timeout") throw new AbhayError("limit_reached", "The scan took longer than the time limit.");
    if (step.stopped === "memory") throw new AbhayError("limit_reached", "The scan needed more memory than the limit.");
    if (step.truncated) throw new AbhayError("limit_reached", "The scan produced too many results.");
    return await convertSemgrepOutput(step.stdout, { rulesVersion: await hashRules(RULES_FOLDER), read: projectReader(root, overlay) });
  } finally {
    await session.cleanup();
  }
}
