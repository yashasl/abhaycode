import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { canCheckNames, createFixDiff, findNewNameProblems, fixScope, Redactor, writeOverlay } from "@abhay/ai";
import { AbhayError, type Coverage, type Edit, type FindingKind, type Limits, publicErrorMessage, type ScanResult, type VerificationResult } from "@abhay/core";
import { type AppResult, checkApp, compareApps, prepareVisitor } from "./app-check.ts";
import { compareScans } from "./compare.ts";
import { COVERAGE_FOLDER, measureCoverage } from "./coverage.ts";
import { DockerSession, ensureImage, NODE_IMAGE, type StepResult, type StopReason } from "./docker.ts";
import { CHECK_LABELS, type CheckName, planVerification, type SkippedCheck } from "./plan.ts";
import { npmOptions, REGISTRY_HOST, startProxy } from "./proxy.ts";

export interface CheckOutcome {
  name: CheckName;
  /** "original" is the baseline: the same check on unchanged code. */
  code: "original" | "fixed";
  result: "passed" | "failed" | "stopped";
  durationMs: number;
  log: string;
}

export interface VerificationReport {
  result: VerificationResult;
  reason: string;
  checks: CheckOutcome[];
  notRun: SkippedCheck[];
  noTests: boolean;
  /** Whether the tests ran the changed lines. */
  coverage: Coverage;
}

export interface VerifyOptions {
  /** Unchanged project files at the scanned commit. */
  root: string;
  finding: { kind?: FindingKind; rule: string; file: string; matchHash: string; siteCheck?: string | null; siteFingerprint?: string | null };
  edits: readonly Edit[];
  /** Hash of the diff that the developer approved. */
  approvedDiffHash: string;
  scan: (options: { overlay?: string; signal: AbortSignal }) => Promise<ScanResult>;
  limits: Limits;
  owner: string;
  project?: string;
  signal?: AbortSignal;
  onCheck?: (check: CheckOutcome) => Promise<void> | void;
}

const WORKSPACE = "/home/node/project";
const STOP_TEXT: Record<StopReason, string> = {
  timeout: "the time limit was reached",
  memory: "the memory limit was reached",
  disk: "the disk limit was reached",
  aborted: "the run was cancelled",
};

/** Logs come from untrusted code. Terminal codes and likely secrets are removed. */
export function cleanLog(text: string, truncated: boolean): string {
  // eslint-disable-next-line no-control-regex
  const visible = stripVTControlCharacters(text).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "");
  return new Redactor().redact(visible).text + (truncated ? "\n[The log was cut off at the size limit.]" : "");
}

/** Ends a verification early with a result. */
class Stop extends Error {
  readonly result: VerificationResult;
  constructor(result: VerificationResult, reason: string) {
    super(reason);
    this.result = result;
  }
}

export async function verifyFix(options: VerifyOptions): Promise<VerificationReport> {
  const { root, limits, finding } = options;

  // The diff is created again from the original files and must be the one that was approved.
  const fix = await createFixDiff(root, options.edits, ...fixScope(finding));
  const updatesPackages = finding.kind === "package";
  const website = finding.kind === "website" && finding.siteCheck && finding.siteFingerprint ? { check: finding.siteCheck, fingerprint: finding.siteFingerprint } : undefined;
  if (fix.diffHash !== options.approvedDiffHash) {
    throw new AbhayError("diff_mismatch", "The diff is not the one that was approved, so nothing was run.");
  }

  const deadline = Date.now() + limits.verificationMs;
  const remaining = () => Math.max(1, deadline - Date.now());
  const cancel = new AbortController();
  const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(limits.verificationMs), ...(options.signal ? [options.signal] : [])]);

  const plan = await planVerification(root, finding.file);
  const checks: CheckOutcome[] = [];
  const record = async (check: CheckOutcome) => {
    checks.push(check);
    await options.onCheck?.(check);
  };
  const overlay = await mkdtemp(path.join(tmpdir(), "abhay-fix-"));
  const session = new DockerSession(options);
  let noTests = plan.skipped.some((check) => check.name === "tests" && check.reason === "No tests found.");
  let coverage: Coverage = "unknown";

  const runCheck = async (name: CheckName, code: CheckOutcome["code"], step: Promise<StepResult>): Promise<CheckOutcome> => {
    const { exitCode, output, truncated, durationMs, stopped } = await step;
    const result = stopped ? "stopped" : exitCode === 0 ? "passed" : "failed";
    const note = stopped ? `\n[Stopped because ${STOP_TEXT[stopped]}.]` : "";
    const check: CheckOutcome = { name, code, result, durationMs, log: cleanLog(output, truncated) + note };
    await record(check);
    if (stopped) throw new Stop("inconclusive", `${CHECK_LABELS[name]} on the ${code} code was stopped because ${STOP_TEXT[stopped]}.`);
    return check;
  };

  /** The rescan never runs project code, so it can run next to the other checks. */
  const rescan = async () => {
    const started = performance.now();
    const [before, after] = await Promise.all([options.scan({ signal }), options.scan({ overlay, signal })]);
    const outcome = compareScans(before, after, finding, finding.kind !== "website");
    await record({
      name: "rescan",
      code: "fixed",
      result: outcome.result === "passed" ? "passed" : outcome.result === "failed" ? "failed" : "stopped",
      durationMs: Math.round(performance.now() - started),
      log: outcome.message,
    });
    return outcome;
  };

  /** Starts the original and the fixed app without internet, and runs the same website check on both. */
  const checkWebsite = async (original: string, fixed: string, target: { check: string; fingerprint: string }): Promise<void> => {
    if (/(^|\/)(vercel\.json|netlify\.toml|_headers)$/.test(finding.file)) throw new Stop("inconclusive", "Only your hosting provider reads this file, so the change cannot be tested here. Test it on a preview of your website.");
    if (!plan.canStart) throw new Stop("inconclusive", "The project has no start script, so the website check could not run.");
    const visitor = await prepareVisitor(session);
    const results: AppResult[] = [];
    for (const [code, app] of [["original", original], ["fixed", fixed]] as const) {
      const started = performance.now();
      try {
        const result = await checkApp(session, { app, visitor, workdir: WORKSPACE, timeoutMs: remaining() });
        results.push(result);
        const outcome = code === "fixed" && results[0] ? compareApps(results[0], result, target) : undefined;
        const failed = outcome ? outcome.result !== "passed" : false;
        const log = outcome?.message ?? `The app started. ${result.pages.length} pages were read.`;
        await record({ name: "website", code, result: failed ? "failed" : "passed", durationMs: Math.round(performance.now() - started), log: cleanLog(log, false) });
        if (outcome && failed) throw new Stop(outcome.result === "failed" ? "failed" : "inconclusive", outcome.message);
      } catch (error) {
        if (error instanceof Stop || signal.aborted) throw error;
        const reason = publicErrorMessage(error);
        await record({ name: "website", code, result: "stopped", durationMs: Math.round(performance.now() - started), log: reason });
        // When only the fixed app does not start, the change is the reason.
        throw new Stop(code === "fixed" ? "failed" : "inconclusive", `${code === "fixed" ? "The website check works on the original app, but not with the fix." : "The website check could not run."} ${reason}`);
      }
    }
  };

  const projectChecks = async (): Promise<Stop | undefined> => {
    try {
      if (fix.files.some((file) => canCheckNames(file.path))) {
        const started = performance.now();
        const broken = fix.files.flatMap((file) => findNewNameProblems(file.path, file.before, file.after));
        await record({ name: "names", code: "fixed", result: broken.length > 0 ? "failed" : "passed", durationMs: Math.round(performance.now() - started), log: broken.join("\n") || "Every name that the change uses is declared or imported." });
        if (broken.length > 0) throw new Stop("failed", `The changed code would not run: ${broken.join("; ")}.`);
      }
      if (plan.unsupported) throw new Stop("inconclusive", plan.unsupported);
      await ensureImage(NODE_IMAGE);
      const [original, fixed] = await Promise.all([session.createVolume(), session.createVolume()]);
      await session.copyIn(original, root, "project");
      await session.watchDisk([original, fixed]);

      const proxy = await startProxy(session, REGISTRY_HOST);
      const installPackages = (code: CheckOutcome["code"]) =>
        runCheck(
          "install",
          code,
          session.runStep({
            image: NODE_IMAGE,
            command: ["sh", "-c", 'npm ci "$@"; code=$?; rm -rf /home/node/.npm; exit $code', "sh", ...npmOptions(proxy.url)],
            volumes: [{ name: code === "original" ? original : fixed, path: "/home/node" }],
            workdir: WORKSPACE,
            env: { HTTPS_PROXY: proxy.url, https_proxy: proxy.url },
            network: proxy.network,
            timeoutMs: remaining(),
          }),
        );
      const install = await installPackages("original");
      if (install.result === "failed") throw new Stop("inconclusive", "The packages could not be installed. Only packages from the npm registry are allowed, and install scripts are off.");

      // Copy before any project code runs, so the original code cannot tamper with the fixed copy.
      // Other packages have to be installed again, so then the fixed copy starts from the plain files.
      if (updatesPackages) await session.copyIn(fixed, root, "project");
      else await session.copyVolume(original, fixed);
      const applied = performance.now();
      await session.copyIn(fixed, overlay, "project");
      await record({ name: "apply", code: "fixed", result: "passed", durationMs: Math.round(performance.now() - applied), log: `Approved diff ${fix.diffHash} applied.` });
      if (updatesPackages && (await installPackages("fixed")).result === "failed") throw new Stop("failed", "The packages can no longer be installed after the update.");

      for (const code of ["original", "fixed"] as const) {
        for (const { name, command } of plan.checks) {
          const check = await runCheck(
            name,
            code,
            session.runStep({
              image: NODE_IMAGE,
              command,
              volumes: [{ name: code === "original" ? original : fixed, path: "/home/node" }],
              workdir: WORKSPACE,
              env: { CI: "1", npm_config_cache: "/tmp/npm", npm_config_logs_max: "0", npm_config_update_notifier: "false", ...(name === "tests" ? { NODE_V8_COVERAGE: COVERAGE_FOLDER } : {}) },
              timeoutMs: remaining(),
            }),
          );
          if (name === "tests" && /^(ℹ|#) tests 0$/m.test(check.log)) noTests = true;
          if (check.result === "failed") {
            throw code === "original"
              ? new Stop("inconclusive", `${CHECK_LABELS[name]} already fails on the original code, so the fix cannot be judged.`)
              : new Stop("failed", `${CHECK_LABELS[name]} passes on the original code but fails with the fix.`);
          }
          if (name === "tests" && code === "fixed" && !noTests && !updatesPackages) {
            coverage = await measureCoverage(session, { volume: fixed, workspace: WORKSPACE, files: fix.files, directTests: plan.directTests ?? false, timeoutMs: remaining() });
          }
        }
      }
      if (website) await checkWebsite(original, fixed, website);
      return undefined;
    } catch (error) {
      if (error instanceof Stop) return error;
      if (signal.aborted) return new Stop("inconclusive", "The run was stopped because the time limit was reached or it was cancelled.");
      return new Stop("inconclusive", publicErrorMessage(error));
    }
  };

  try {
    await writeOverlay(overlay, fix.files);
    const [stop, scan] = await Promise.all([
      projectChecks(),
      rescan().catch((error: unknown) => ({ result: "inconclusive" as const, message: `The rescan did not finish. ${publicErrorMessage(error)}` })),
    ]);

    let result: VerificationResult = "verified";
    let reason = website ? "Every check that could run passed, and the problem is gone when the fixed app runs in the sandbox. Only a check of the live website can show that it is gone there." : "Every check that could run passed, and the finding is no longer reported.";
    if (stop) ({ result, message: reason } = stop);
    else if (scan.result !== "passed") {
      result = scan.result;
      reason = scan.message;
    }
    if (stop && scan.result === "failed") reason += ` The rescan also failed: ${scan.message}`;

    const notRun = [...plan.skipped];
    for (const name of ["install", "apply", ...plan.checks.map((check) => check.name), ...(website ? ["website"] : []), "rescan"] as CheckName[]) {
      if (notRun.some((check) => check.name === name)) continue;
      if (!checks.some((check) => check.name === name && (check.code === "fixed" || name === "install"))) {
        notRun.push({ name, reason: name === "rescan" ? scan.message : "The run stopped before this check." });
      }
    }
    return { result, reason, checks, notRun, noTests, coverage };
  } finally {
    cancel.abort();
    await Promise.all([session.cleanup(), rm(overlay, { recursive: true, force: true })]);
  }
}
