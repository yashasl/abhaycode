import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AbhayError, type Limits, publicErrorMessage, type SiteCheckId, type SiteScanLimits, type SiteScanResult } from "@abhay/core";
import { type DnsReader, libraryReportSchema, MADE_UP_ORIGIN, readDnsFacts, readSiteSecrets, type SiteReport, siteReportSchema } from "@abhay/website";
import { checkDns, checkLibraries, checkPages, checkSecrets, CSP_TOOL, joinOutcomes, loadSupportData, notTested, OWN_TOOL } from "@abhay/website/checks";
import type { z } from "zod";
import { DockerSession, ensureImage, GITLEAKS_IMAGE, GITLEAKS_VERSION, NODE_IMAGE, type StepOptions } from "./docker.ts";
import { openSiteGate } from "./site-gate.ts";
import type { VisitConfig } from "./site-visit.ts";

const RETIRE_TOOL = "Retire.js 6.1.3";
const GITLEAKS_TOOL = `Gitleaks ${GITLEAKS_VERSION}`;
const DOWNLOADS = "/files/site";
const REPORT_BYTES = 32 * 1024 * 1024;
const LIBRARY_MS = 2 * 60_000;
/** Time for the last request and the report, after the downloader stops by itself. */
const CLOSING_MS = 60_000;

export interface SiteScanOptions {
  target: { origin: string; host: string; address: string };
  limits: Limits;
  siteLimits: SiteScanLimits;
  /** Whether to leave out what robots.txt asks robots not to read. */
  followRobots: boolean;
  dns: DnsReader;
  owner: string;
  project?: string;
  signal?: AbortSignal;
  testOnly?: { allowedAddress?: string };
}

/** Reads a tool's output, which a website can influence. Errors never contain it. */
function readOutput<T>(text: string, schema: z.ZodType<T>, tool: string): T {
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    throw new AbhayError("scanner_failed", `${tool} returned output that could not be read.`);
  }
}

/**
 * Runs the safe checks of one website. Only the downloader can reach the site, and only through the gate.
 * The other tools read the downloaded files without a network. Everything downloaded is deleted at the end.
 */
export async function scanSite(options: SiteScanOptions): Promise<SiteScanResult> {
  const { target, limits, siteLimits, owner, project, signal } = options;
  const session = new DockerSession({ owner, limits, ...(project ? { project } : {}), ...(signal ? { signal } : {}) });
  try {
    await ensureImage(GITLEAKS_IMAGE);
    const gate = await openSiteGate(session, { siteIp: target.address, siteHost: target.host }, siteLimits, options.testOnly);
    const downloads = await session.createVolume();
    // The first copy gives the new volume to the user of the scan containers.
    const empty = await mkdtemp(path.join(tmpdir(), "abhay-empty-"));
    try {
      await session.copyIn(downloads, empty, "site");
    } finally {
      await rm(empty, { recursive: true, force: true });
    }

    const run = async (tool: string, step: Omit<StepOptions, "maxOutputBytes">): Promise<string> => {
      const result = await session.runStep({ ...step, maxOutputBytes: REPORT_BYTES });
      if (signal?.aborted || result.stopped === "aborted") throw new AbhayError("scanner_failed", "The scan was stopped.");
      if (result.stopped === "timeout") throw new AbhayError("limit_reached", `${tool} took longer than its time limit.`);
      if (result.stopped === "memory") throw new AbhayError("limit_reached", `${tool} needed more memory than the limit.`);
      if (result.truncated) throw new AbhayError("limit_reached", `${tool} produced too many results.`);
      if (result.exitCode !== 0) throw new AbhayError("scanner_failed", `${tool} did not finish.`);
      return result.stdout;
    };

    const config: VisitConfig = {
      origin: target.origin,
      host: target.host,
      userAgent: `Abhay/2.0 (+https://github.com/yashasl/abhaycode; scan ${randomBytes(6).toString("hex")})`,
      requestsPerSecond: siteLimits.requestsPerSecond,
      maxPages: siteLimits.pages,
      totalMs: Math.max(1000, siteLimits.scanMs - CLOSING_MS),
      followRobots: options.followRobots,
      madeUpOrigin: MADE_UP_ORIGIN,
      folder: DOWNLOADS,
    };
    const report: SiteReport = readOutput(
      await run("The page downloader", {
        image: NODE_IMAGE,
        command: ["node", `${gate.tools.folder}/site-visit.ts`],
        volumes: [gate.tools.volume, { name: downloads, path: "/files" }],
        env: { VISIT_CONFIG: JSON.stringify(config) },
        network: gate.network,
        timeoutMs: siteLimits.scanMs,
      }),
      siteReportSchema,
      "The page downloader",
    );
    // Nothing after this contacts the website.
    await gate.stop();

    /** When one tool fails, its check is listed as not completed and the others continue. */
    const attempt = async (checks: readonly SiteCheckId[], tool: string, work: () => Promise<ReturnType<typeof notTested>>) => {
      try {
        return await work();
      } catch (error) {
        if (signal?.aborted) throw error;
        return joinOutcomes(checks.map((check) => notTested(check, publicErrorMessage(error), tool)));
      }
    };
    const files = { name: downloads, path: "/files", readOnly: true };
    let hide = (text: string): string => text;
    let secretsKnown = false;
    const [libraries, secrets, dns] = await Promise.all([
      attempt(["libraries"], RETIRE_TOOL, async () => {
        const addresses = [...new Set(report.pages.flatMap((page) => page.outsideScripts.map((script) => script.address)))].slice(0, 200);
        const output = await run("The library check", {
          image: NODE_IMAGE,
          command: ["node", `${gate.tools.folder}/site-libraries.ts`],
          volumes: [gate.tools.volume, files],
          env: { LIBRARY_CONFIG: JSON.stringify({ folder: DOWNLOADS, addresses }) },
          timeoutMs: LIBRARY_MS,
        });
        return checkLibraries(report, readOutput(output, libraryReportSchema, "The library check"), RETIRE_TOOL);
      }),
      attempt(["secrets"], GITLEAKS_TOOL, async () => {
        const output = await run("The secret scanner", {
          image: GITLEAKS_IMAGE,
          command: ["dir", DOWNLOADS, "--no-banner", "--log-level", "error", "--ignore-gitleaks-allow", "--exit-code", "0", "--report-format", "json", "--report-path", "-"],
          volumes: [files],
          timeoutMs: limits.scanMs,
        });
        const found = readSiteSecrets(output);
        hide = found.hide;
        secretsKnown = true;
        return checkSecrets(report, found.secrets, GITLEAKS_TOOL);
      }),
      attempt(["spf", "dmarc", "dkim", "caa", "dnssec"], OWN_TOOL, async () => checkDns(await readDnsFacts(target.host, options.dns))),
    ]);
    signal?.throwIfAborted();
    const pages = checkPages(report, target.origin, loadSupportData(), new Date().toISOString().slice(0, 10));
    const all = joinOutcomes([pages, libraries, secrets, dns]);
    // A secret can also be in an address, a header or a cookie name, so it is removed from every text.
    const safe = <T>(value: T): T => (typeof value === "string" ? hide(value) : Array.isArray(value) ? value.map(safe) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, safe(entry as unknown)])) : value) as T;
    return {
      checks: safe(all.checks),
      // Without the secret scanner nobody knows what to hide, so texts copied from the site are left out.
      findings: safe(secretsKnown ? all.findings : all.findings.map(({ evidence: { headers: _headers, extract: _extract, ...evidence }, ...finding }) => ({ ...finding, evidence }))),
      pagesChecked: report.pages.length,
      pagesSkipped: report.skippedPages,
      skipped: safe(report.skipped),
      tools: [OWN_TOOL, CSP_TOOL, RETIRE_TOOL, GITLEAKS_TOOL],
      requests: report.requests,
      ...(report.normalMs === undefined ? {} : { normalMs: report.normalMs }),
      ...(report.stopReason === undefined ? {} : { stopReason: report.stopReason }),
    };
  } finally {
    await session.cleanup();
  }
}
