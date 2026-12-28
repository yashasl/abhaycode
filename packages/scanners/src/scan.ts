import path from "node:path";
import { AbhayError, type Finding, type Limits, publicErrorMessage, type ScanResult, showHiddenCharacters } from "@abhay/core";
import { readProjectFile } from "@abhay/core/node";
import { startProxy } from "@abhay/sandbox/proxy";
import { DockerSession, ensureImage, GITLEAKS_IMAGE, GITLEAKS_VERSION, NODE_IMAGE, OSV_IMAGE, OSV_VERSION, SEMGREP_IMAGE, type StepOptions } from "@abhay/sandbox/docker";
import { readCodeMap } from "./code-map.ts";
import { convertSemgrepOutput, hashRules, orderFindings, projectReader } from "./convert.ts";
import { convertOsvOutput, findLockfiles, findUnpinned } from "./packages.ts";
import { convertGitleaksOutput, convertHistoryOutput } from "./secrets.ts";

const RULES_FOLDER = path.join(import.meta.dirname, "..", "rules");
const OSV_HOST = "api.osv.dev";
const MAX_LOCKFILE_BYTES = 50 * 1024 * 1024;
/**
 * The project is one level below the folder that is scanned for secrets.
 * Gitleaks reads its settings from the scanned folder, so the project cannot hide a secret with its own.
 */
const CODE = "/scan/code";
const PROJECT = `${CODE}/project`;

/** Without an exact version, nobody can know from the file what is installed. */
const unpinnedWarning = (file: string, names: string[]): string =>
  showHiddenCharacters(
    `Some packages in ${file} have no exact version, so they could not be checked well: ${names.slice(0, 5).map((name) => name.slice(0, 100)).join(", ")}${names.length > 5 ? ` and ${names.length - 5} more` : ""}. ` +
      `If one of them is in the results, the lowest allowed version was checked. Write exact versions, such as "flask==3.1.3", or add a lockfile.`,
  );

export interface ScanOptions {
  /** Folder with the project. Nothing in it is executed. */
  root: string;
  /** Folder with changed files that replace those in `root`. */
  overlay?: string;
  /**
   * Also look for packages with known problems. This sends the names and versions of the packages to osv.dev.
   * A fix cannot change a lockfile, so verification does not need it.
   */
  packages: boolean;
  /** Git repository with older versions, from `downloadHistory`. They are searched for secrets only. */
  history?: string;
  /** Also note where the code decides what its website sends. The key makes hashes of secrets, see `hashSecret`. */
  website?: { secretKey: string };
  limits: Limits;
  owner: string;
  project?: string;
  signal?: AbortSignal;
}

/** Runs all scanners next to each other. Only the package scanner can use a network, and only to reach osv.dev. */
export async function scanProject(options: ScanOptions): Promise<ScanResult> {
  const { root, overlay, limits, signal } = options;
  await Promise.all([NODE_IMAGE, SEMGREP_IMAGE, GITLEAKS_IMAGE].map(ensureImage));
  const session = new DockerSession(options);
  const read = projectReader(root, overlay);
  try {
    const volume = await session.createVolume();
    await session.copyIn(volume, root, "code/project");
    if (overlay) await session.copyIn(volume, overlay, "code/project");
    await session.copyIn(volume, RULES_FOLDER, "rules");

    const runScanner = async (name: string, step: Pick<StepOptions, "image" | "command" | "workdir" | "network" | "env">, source = volume) => {
      const result = await session.runStep({
        ...step,
        volumes: [{ name: source, path: "/scan", readOnly: true }],
        timeoutMs: limits.scanMs,
        maxOutputBytes: 64 * 1024 * 1024,
      });
      if (result.stopped === "aborted" || signal?.aborted) throw new AbhayError("scanner_failed", "The scan was cancelled.");
      if (result.stopped === "timeout") throw new AbhayError("limit_reached", `The ${name} took longer than the time limit.`);
      if (result.stopped === "memory") throw new AbhayError("limit_reached", `The ${name} needed more memory than the limit.`);
      if (result.truncated) throw new AbhayError("limit_reached", `The ${name} produced too many results.`);
      return result;
    };

    const scanCode = async () => {
      const { stdout } = await runScanner("code scanner", {
        image: SEMGREP_IMAGE,
        command: [
          "semgrep", "scan",
          "--config", "/scan/rules",
          "--json", "--quiet",
          "--metrics=off", "--disable-version-check",
          // The project must not be able to hide findings.
          "--disable-nosem", "--no-git-ignore", "--x-ignore-semgrepignore-files",
          "--exclude", "node_modules", "--exclude", "site-packages", "--exclude", "*.min.js",
          "--jobs", String(Math.max(1, Math.floor(limits.cpus))),
          ".",
        ],
        workdir: PROJECT,
      });
      return convertSemgrepOutput(stdout, { rulesVersion: await hashRules(RULES_FOLDER), read });
    };

    const scanSecrets = async () => {
      const { stdout, exitCode } = await runScanner("secret scanner", {
        image: GITLEAKS_IMAGE,
        command: ["dir", CODE, "--no-banner", "--log-level", "error", "--ignore-gitleaks-allow", "--exit-code", "0", "--report-format", "json", "--report-path", "-"],
      });
      if (exitCode !== 0) throw new AbhayError("scanner_failed", "The secret scanner did not finish.");
      return convertGitleaksOutput(stdout, { folder: PROJECT, read, ...(options.website ? { secretKey: options.website.secretKey } : {}) });
    };

    const scanHistory = async (): Promise<{ output?: string; warnings: string[] }> => {
      if (!options.history) return { warnings: [] };
      try {
        const folder = await session.createVolume();
        await session.copyIn(folder, options.history, "history");
        const { stdout, output, exitCode } = await runScanner(
          "secret scanner",
          {
            image: GITLEAKS_IMAGE,
            command: ["git", "/scan/history", "--log-opts=refs/heads/history", "--no-banner", "--log-level", "error", "--ignore-gitleaks-allow", "--exit-code", "0", "--report-format", "json", "--report-path", "-"],
          },
          folder,
        );
        // The scanner ends normally even when Git could not read a commit. Then it only prints an error next to the results.
        if (exitCode !== 0 || output.length > stdout.length) throw new AbhayError("scanner_failed", "The secret scanner did not finish.");
        return { output: stdout, warnings: [] };
      } catch (error) {
        if (signal?.aborted) throw error;
        return { warnings: [`Older versions in the Git history were not searched for secrets. ${publicErrorMessage(error)}`] };
      }
    };

    /** The database of known problems is an outside service. When it is not available, the other results are still useful. */
    const scanPackages = async (): Promise<{ findings: Finding[]; warnings: string[]; ran: boolean }> => {
      const skipped = (reason: string) => ({ findings: [], warnings: [`Packages were not checked for known problems. ${reason}`], ran: false });
      if (!options.packages) return { findings: [], warnings: [], ran: false };
      const lockfiles = await findLockfiles(root);
      if (lockfiles.length === 0) return skipped("The project has no package-lock.json, yarn.lock, pnpm-lock.yaml, requirements.txt, poetry.lock, Pipfile.lock or uv.lock.");
      const readLockfile = (file: string) => readProjectFile(root, file, MAX_LOCKFILE_BYTES);
      try {
        const warnings: string[] = [];
        for (const { file } of lockfiles.filter((lockfile) => lockfile.format === "requirements.txt")) {
          const unpinned = [...new Set(await findUnpinned(file, readLockfile))];
          if (unpinned.length > 0) warnings.push(unpinnedWarning(file, unpinned));
        }
        await ensureImage(OSV_IMAGE);
        const proxy = await startProxy(session, OSV_HOST);
        const { stdout, exitCode } = await runScanner("package scanner", {
          image: OSV_IMAGE,
          command: [
            "scan", "source", "--format", "json", "--verbosity", "error", "--no-resolve",
            // Replaces settings from the project, which could hide problems.
            "--config", "/dev/null",
            ...lockfiles.flatMap(({ file, format }) => ["--lockfile", `${format}:${PROJECT}/${file}`]),
          ],
          network: proxy.network,
          env: { HTTPS_PROXY: proxy.url, https_proxy: proxy.url },
        });
        // 0: no problems, 1: problems found, 128: the lockfiles list no packages.
        if (exitCode === 128) return { findings: [], warnings, ran: true };
        if (exitCode !== 0 && exitCode !== 1) return skipped("osv.dev could not be reached, or a lockfile could not be read.");
        return { findings: await convertOsvOutput(stdout, { folder: PROJECT, read: readLockfile }), warnings, ran: true };
      } catch (error) {
        if (signal?.aborted) throw error;
        return skipped(publicErrorMessage(error));
      }
    };

    const [code, secrets, packages, history] = await Promise.all([scanCode(), scanSecrets(), scanPackages(), scanHistory()]);
    const oldSecrets = history.output === undefined ? [] : convertHistoryOutput(history.output, secrets.values);
    const codeMap = options.website ? await readCodeMap(root, secrets.hide) : undefined;
    return {
      ...code,
      ...(codeMap ? { codeMap } : {}),
      scannerVersion: [code.scannerVersion, `Gitleaks ${GITLEAKS_VERSION}`, ...(packages.ran ? [`OSV-Scanner ${OSV_VERSION}`] : [])].join(", "),
      // The other scanners can show the same lines, so secrets are hidden there too.
      findings: orderFindings([...code.findings, ...secrets.findings, ...oldSecrets, ...packages.findings].map((finding) => ({ ...finding, snippet: secrets.hide(finding.snippet) }))),
      warnings: [...packages.warnings, ...history.warnings],
    };
  } finally {
    await session.cleanup();
  }
}
