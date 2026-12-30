#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { generateFix, providerFromSettings } from "@abhay/ai";
import { AbhayError, canProposeFix, loadLimits, publicErrorMessage } from "@abhay/core";
import { loadEnvFile } from "@abhay/core/node";
import { scanProject } from "@abhay/scanners";
import { confirmSending, formatFix } from "./ai.ts";
import { checkSite } from "./check-site.ts";
import { evaluate } from "./eval.ts";
import { formatFinding, formatScanSummary, plain } from "./print.ts";
import { withProject } from "./project.ts";
import { type SavedReview, verify } from "./verify.ts";

const USAGE = `Abhay finds security problems in JavaScript, TypeScript and Python projects,
explains them and proposes fixes. It never changes your project.

Usage:
  abhay scan <url-or-path> [--json]
      List problems in the code, secrets and packages with known problems.
      For a URL, older versions in the Git history are searched for secrets too.
      Sends the names and versions of the packages to osv.dev.
  abhay review <url-or-path> [--finding <id>] [--save <file>] [--send-code]
      Explain each finding and propose a fix. Asks before code is sent to the AI.
  abhay verify <url-or-path> --fixes <file> [--finding <id>] [--approve <diff hash>]
      Show a fix saved by "review", ask for approval and test it in a sandbox.
  abhay check-site <address> [--proof dns|file] [--confirm] [--ignore-robots] [--json]
                             [--report <file>]
      Check your own live website for security problems. It only reads pages.
      First add --proof to see how to prove that the site is yours.
      --confirm states that you own the site or have the owner's written permission,
      and that your hosting provider allows this test.
      --report saves the results in a new file that ends in .html or .md.
  abhay eval [--list] [--send-code]
      Create a scoring sheet from known findings. --list shows them without using AI.

A URL must look like https://github.com/owner/repository.
Scan only projects that you own or have permission to review.`;

interface Context {
  limits: ReturnType<typeof loadLimits>;
  signal: AbortSignal;
}

async function scan(target: string, json: boolean, { limits, signal }: Context): Promise<void> {
  await withProject(target, limits, signal, async (project) => {
    console.error("Scanning in an isolated container...");
    const history = await project.history();
    const result = await scanProject({ root: project.root, packages: true, limits, owner: "cli", signal, ...(history.folder ? { history: history.folder } : {}) });
    result.warnings.push(...history.warnings);
    if (json) {
      console.log(JSON.stringify({ commit: project.commit, ...result }, null, 2));
      return;
    }
    console.log(`\n${formatScanSummary(result, project)}\n`);
    result.findings.forEach((finding, index) => console.log(formatFinding(finding, index + 1)));
  });
}

async function review(target: string, options: { finding?: string; save?: string; sendCode: boolean }, { limits, signal }: Context): Promise<void> {
  const provider = providerFromSettings();
  await withProject(target, limits, signal, async (project) => {
    console.error("Scanning in an isolated container...");
    const result = await scanProject({ root: project.root, packages: false, limits, owner: "cli", signal });
    console.log(`\n${formatScanSummary(result, project)}\n`);
    const { finding: id } = options;
    // Secrets are never sent to the AI. The advice in the finding is enough for them.
    const findings = result.findings.filter((finding) => canProposeFix(finding) && finding.fingerprint.startsWith(id ?? ""));
    if (findings.length === 0) {
      console.log("There is nothing to review.");
      return;
    }
    await confirmSending(findings.length, options.sendCode, signal);

    const saved: SavedReview = { commit: project.commit, fixes: [] };
    for (const [index, finding] of findings.entries()) {
      console.log(formatFinding(finding, index + 1));
      const fix = await generateFix({ root: project.root, finding, provider, signal });
      console.log(formatFix(fix));
      if (fix.proposal) saved.fixes.push({ finding, edits: fix.proposal.edits, diffHash: fix.proposal.diffHash });
    }
    if (options.save) {
      await writeFile(options.save, JSON.stringify(saved, null, 2), { mode: 0o600 });
      console.log(plain(`Saved ${saved.fixes.length} proposed fixes to ${options.save}`));
    }
  });
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      json: { type: "boolean", default: false },
      proof: { type: "string" },
      confirm: { type: "boolean", default: false },
      "ignore-robots": { type: "boolean", default: false },
      list: { type: "boolean", default: false },
      finding: { type: "string" },
      save: { type: "string" },
      report: { type: "string" },
      fixes: { type: "string" },
      approve: { type: "string" },
      "send-code": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, target, ...rest] = positionals;
  if (values.help || !command) {
    console.log(USAGE);
    return;
  }
  loadEnvFile();
  // Ctrl+C stops the running container and removes temporary files.
  const stop = new AbortController();
  process.once("SIGINT", () => stop.abort());
  process.once("SIGTERM", () => stop.abort());
  const context: Context = { limits: loadLimits(process.env), signal: stop.signal };
  const sendCode = values["send-code"];

  if (command === "eval" && !target) await evaluate({ list: values.list, sendCode, ...context });
  else if (!target || rest.length > 0) throw new AbhayError("invalid_input", USAGE);
  else if (command === "scan") await scan(target, values.json, context);
  else if (command === "check-site") {
    await checkSite(target, { confirmed: values.confirm, followRobots: !values["ignore-robots"], json: values.json, ...(values.proof === undefined ? {} : { proof: values.proof }), ...(values.report === undefined ? {} : { report: values.report }) }, context);
  } else if (command === "review") {
    await review(target, { sendCode, ...(values.finding ? { finding: values.finding } : {}), ...(values.save ? { save: values.save } : {}) }, context);
  } else if (command === "verify" && values.fixes) {
    const { fixes, finding, approve } = values;
    await verify(target, { fixes, ...(finding ? { finding } : {}), ...(approve ? { approve } : {}) }, context);
  } else throw new AbhayError("invalid_input", USAGE);
}

main().catch((error: unknown) => {
  const usage = error instanceof Error && "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS");
  console.error(usage ? error.message : publicErrorMessage(error));
  if (process.env.ABHAY_DEBUG) console.error(error);
  process.exitCode = 1;
});
