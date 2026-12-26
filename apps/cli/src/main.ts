#!/usr/bin/env node
import { parseArgs } from "node:util";
import { AbhayError, loadLimits, publicErrorMessage } from "@abhay/core";
import { scanProject } from "@abhay/scanners";
import { formatFinding, formatScanSummary } from "./print.ts";
import { withProject } from "./project.ts";

const USAGE = `Abhay finds security problems in JavaScript and TypeScript projects.

Usage:
  abhay scan <url-or-path> [--json]     List security findings

A URL must look like https://github.com/owner/repository.
Scan only projects that you own or have permission to review.`;

async function scan(target: string, json: boolean, signal: AbortSignal): Promise<void> {
  const limits = loadLimits(process.env);
  await withProject(target, limits, signal, async (project) => {
    console.error("Scanning in an isolated container...");
    const result = await scanProject({ root: project.root, limits, owner: "cli", signal });
    if (json) {
      console.log(JSON.stringify({ commit: project.commit, ...result }, null, 2));
      return;
    }
    console.log(`\n${formatScanSummary(result, project)}\n`);
    result.findings.forEach((finding, index) => console.log(formatFinding(finding, index + 1)));
  });
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { json: { type: "boolean", default: false }, help: { type: "boolean", short: "h", default: false } },
  });
  const [command, target, ...rest] = positionals;
  if (values.help || !command) {
    console.log(USAGE);
    return;
  }
  // Ctrl+C stops the running container and removes temporary files.
  const stop = new AbortController();
  process.once("SIGINT", () => stop.abort());
  process.once("SIGTERM", () => stop.abort());

  if (!target || rest.length > 0) throw new AbhayError("invalid_input", USAGE);
  if (command === "scan") await scan(target, values.json, stop.signal);
  else throw new AbhayError("invalid_input", USAGE);
}

main().catch((error: unknown) => {
  const known = error instanceof AbhayError || (error instanceof Error && "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS"));
  console.error(known ? (error as Error).message : publicErrorMessage(error));
  if (process.env.ABHAY_DEBUG) console.error(error);
  process.exitCode = 1;
});
