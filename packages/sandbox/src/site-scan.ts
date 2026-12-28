import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AbhayError, type Limits, publicErrorMessage, type SiteCheckId, type SiteScanLimits, type SiteScanResult } from "@abhay/core";
import { type DnsReader, libraryReportSchema, MADE_UP_ORIGIN, readDnsFacts, readSiteSecrets, type SiteReport, siteReportSchema } from "@abhay/website";
import { checkDns, checkExposedFiles, checkLibraries, checkOwnFiles, checkPageContent, checkPages, checkSecrets, checkTechnologies, checkTls, CSP_TOOL, joinOutcomes, loadSupportData, notTested, OWN_TOOL } from "@abhay/website/checks";
import { loadReviewedTemplates, readHttpx, readNuclei, readTestssl, readZap, templateGroups } from "@abhay/website/tools";
import { z } from "zod";
import { DockerSession, ensureImage, GITLEAKS_IMAGE, GITLEAKS_VERSION, HTTPX_IMAGE, HTTPX_VERSION, NODE_IMAGE, NUCLEI_IMAGE, NUCLEI_VERSION, type StepOptions, type StepResult, TESTSSL_IMAGE, TESTSSL_VERSION, WEBSITE_IMAGES, ZAP_IMAGE, ZAP_VERSION } from "./docker.ts";
import { openSiteGate } from "./site-gate.ts";
import type { VisitConfig } from "./site-visit.ts";

const RETIRE_TOOL = "Retire.js 6.1.3";
const GITLEAKS_TOOL = `Gitleaks ${GITLEAKS_VERSION}`;
const NUCLEI_TOOL = `Nuclei ${NUCLEI_VERSION}`;
const HTTPX_TOOL = `httpx ${HTTPX_VERSION}`;
const TESTSSL_TOOL = `testssl.sh ${TESTSSL_VERSION}`;
const ZAP_TOOL = `ZAP ${ZAP_VERSION}`;

const DOWNLOADS = "/files/site";
const TRAFFIC = "/files/traffic/site.har";
const REPORT_BYTES = 32 * 1024 * 1024;
const OFFLINE_MS = 3 * 60_000;
/** Time for the last request and the report, after the downloader stops by itself. */
const CLOSING_MS = 60_000;
/** Requests for private files before Abhay looks again if the site is still well. */
const GROUP_REQUESTS = 25;
/** A pause of this length gives a slow site time to recover before it is measured again. */
const RECOVERY_MS = 5000;
const SMALLEST_NORMAL_MS = 100;
/**
 * testssl.sh has to open many short connections, because each one tests one setting. It asks for at most one page.
 * So it gets its own limits: five new connections each second, five at once, for at most four minutes.
 */
const TLS_LIMITS = { requestsPerSecond: 5, connections: 5, scanMs: 4 * 60_000, maxBytes: 10 * 1024 * 1024 };

export interface SiteScanOptions {
  target: { origin: string; host: string; address: string };
  limits: Limits;
  siteLimits: SiteScanLimits;
  /** Whether to leave out what robots.txt asks robots not to read. */
  followRobots: boolean;
  dns: DnsReader;
  /** Repeats one check instead of all. `address` is where the problem was seen. */
  only?: { check: SiteCheckId; address?: string };
  /** Makes hashes of secrets, see `hashSecret`. */
  secretKey?: string;
  owner: string;
  project?: string;
  signal?: AbortSignal;
  /** Told what the scan does now, in words for the user, and the number of pages once it is known. */
  onProgress?: (text: string, pages?: number) => void;
  /** Practice sites have a private address and a certificate from their own authority. No setting can reach this. */
  testOnly?: { allowedAddress?: string; certificateAuthority?: string; requestsPerSecond?: number };
}

/** Reads a tool's output, which a website can influence. Errors never contain it. */
function readOutput<T>(text: string, schema: z.ZodType<T>, tool: string): T {
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    throw new AbhayError("scanner_failed", `${tool} returned output that could not be read.`);
  }
}

/** These read all pages. A page that was not read again says nothing about its problem. */
const PAGE_CHECKS = new Set<SiteCheckId>(["csp", "framing", "content_type", "referrer", "hsts", "cookies", "cors", "mixed_content", "integrity", "versions", "end_of_support", "libraries", "secrets", "page_content", "source_maps"]);

function onlyCheck(outcome: ReturnType<typeof notTested>, { check, address }: { check: SiteCheckId; address?: string }, report: SiteReport): ReturnType<typeof notTested> {
  const findings = outcome.findings.filter((finding) => finding.check === check);
  const checks = outcome.checks.filter((entry) => entry.check === check);
  // A script gets a new name when it changes, so only a missing page counts. Then nobody knows if the problem is gone.
  const page = PAGE_CHECKS.has(check) && address?.startsWith("/") && !/\.m?js$/.test(address);
  if (page && !report.pages.some((entry) => entry.address === address && entry.status < 400)) return joinOutcomes([notTested(check, "The page where the problem was seen did not answer normally this time.")]);
  return { checks, findings };
}

/** ZAP reads only the saved traffic. The plan has no crawler and no active scan, and the container has no network. */
const zapPlan = (origin: string): string =>
  JSON.stringify({
    env: { contexts: [{ name: "site", urls: [origin] }], parameters: { failOnError: true, failOnWarning: false, progressToStdout: true } },
    jobs: [
      { type: "passiveScan-config", parameters: { maxAlertsPerRule: 50, scanOnlyInScope: true, enableTags: false } },
      { type: "import", parameters: { type: "har", fileName: TRAFFIC } },
      { type: "passiveScan-wait", parameters: { maxDuration: 2 } },
      { type: "report", parameters: { template: "traditional-json", reportDir: "/tmp", reportFile: "report.json", displayReport: false } },
    ],
  });

/**
 * Runs the safe checks of one website. Tools that contact the site run one after another, and only through the gate.
 * The others read the downloaded files without a network. Everything downloaded is deleted at the end.
 */
export async function scanSite(options: SiteScanOptions): Promise<SiteScanResult> {
  const { target, limits, owner, project, signal, testOnly } = options;
  const siteLimits = { ...options.siteLimits, ...(testOnly?.requestsPerSecond ? { requestsPerSecond: testOnly.requestsPerSecond } : {}) };
  const { origin, host } = target;
  const https = origin.startsWith("https://");
  const session = new DockerSession({ owner, limits, ...(project ? { project } : {}), ...(signal ? { signal } : {}) });
  const started = Date.now();
  /** Every live tool shares the one time limit of the scan. */
  const timeLeft = () => Math.max(1000, siteLimits.scanMs - (Date.now() - started));
  const { only } = options;
  const wants = (...checks: SiteCheckId[]) => !only || checks.includes(only.check);
  const progress = options.onProgress ?? (() => undefined);
  try {
    progress("Getting the scanners ready");
    await Promise.all(WEBSITE_IMAGES.map(ensureImage));
    signal?.throwIfAborted();
    const gate = await openSiteGate(session, { siteIp: target.address, siteHost: host }, siteLimits, testOnly);
    const downloads = await session.createVolume();
    // The first copy gives the new volume to the user of the scan containers.
    const empty = await mkdtemp(path.join(tmpdir(), "abhay-empty-"));
    try {
      await session.copyIn(downloads, empty, "site");
    } finally {
      await rm(empty, { recursive: true, force: true });
    }

    const run = async (tool: string, step: Omit<StepOptions, "maxOutputBytes">): Promise<StepResult> => {
      const result = await session.runStep({ ...step, maxOutputBytes: REPORT_BYTES });
      if (signal?.aborted || result.stopped === "aborted") throw new AbhayError("scanner_failed", "The scan was stopped.");
      if (result.stopped === "timeout") throw new AbhayError("limit_reached", `${tool} took longer than its time limit.`);
      if (result.stopped === "memory") throw new AbhayError("limit_reached", `${tool} needed more memory than the limit.`);
      if (result.truncated) throw new AbhayError("limit_reached", `${tool} produced too many results.`);
      if (result.exitCode !== 0) throw new AbhayError("scanner_failed", `${tool} did not finish.`);
      return result;
    };

    const userAgent = `Abhay/2.0 (+https://github.com/yashasl/abhaycode; scan ${randomBytes(6).toString("hex")})`;
    const config: VisitConfig = {
      origin, host, userAgent,
      requestsPerSecond: siteLimits.requestsPerSecond,
      // Other checks need only the start page, to see that the site is well.
      maxPages: only && !PAGE_CHECKS.has(only.check) ? 1 : siteLimits.pages,
      totalMs: Math.max(1000, siteLimits.scanMs - CLOSING_MS),
      followRobots: options.followRobots,
      madeUpOrigin: MADE_UP_ORIGIN,
      folder: DOWNLOADS,
      traffic: TRAFFIC,
    };
    const visitor = { image: NODE_IMAGE, volumes: [gate.tools.volume], env: { VISIT_CONFIG: JSON.stringify(config) }, network: gate.network };
    progress("Reading the pages");
    const reading = await run("The page downloader", { ...visitor, command: ["node", `${gate.tools.folder}/site-visit.ts`], volumes: [gate.tools.volume, { name: downloads, path: "/files" }], timeoutMs: siteLimits.scanMs });
    const report = readOutput(reading.stdout, siteReportSchema, "The page downloader");
    let { stopReason, requests } = report;
    progress("Checking the pages", report.pages.length);

    /** When one tool fails, its checks are listed as not completed and the others continue. */
    const attempt = async <T extends ReturnType<typeof notTested>>(checks: readonly SiteCheckId[], tool: string, work: () => Promise<T>): Promise<T | ReturnType<typeof notTested>> => {
      try {
        return await work();
      } catch (error) {
        if (signal?.aborted) throw error;
        return joinOutcomes(checks.map((check) => notTested(check, publicErrorMessage(error), tool)));
      }
    };
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    /** Other tools cannot notice that a site gets slow, so Abhay measures it between them. */
    const stillWell = async (): Promise<boolean> => {
      const slow = 3 * Math.max(report.normalMs ?? 0, SMALLEST_NORMAL_MS);
      for (let sample = 0; sample < 3 && !signal?.aborted; sample += 1) {
        if (sample > 0) await pause(RECOVERY_MS);
        const step = await run("The page downloader", { ...visitor, command: ["node", `${gate.tools.folder}/site-visit.ts`, "measure"], timeoutMs: 60_000 });
        const { status, ms } = readOutput(step.stdout, z.object({ status: z.number(), ms: z.number() }), "The page downloader");
        requests += 1;
        if (status > 0 && status !== 429 && status !== 503 && ms < slow) return true;
      }
      stopReason = "The site became slow or busy, so Abhay stopped.";
      return false;
    };

    const live = async () => {
      const outcomes: ReturnType<typeof notTested>[] = [];
      const answered = report.pages.some((page) => page.status < 500);
      const skipped = (check: SiteCheckId, tool: string) => outcomes.push(notTested(check, stopReason ?? "The start page could not be read.", tool));

      if (!wants("technologies")) progress("Repeating the check");
      else if (stopReason || !answered) skipped("technologies", HTTPX_TOOL);
      else {
        progress("Recognizing the software");
        outcomes.push(
          await attempt(["technologies"], HTTPX_TOOL, async () => {
            const { stdout } = await run("httpx", {
              image: HTTPX_IMAGE,
              command: ["-u", origin, "-td", "-j", "-nfs", "-duc", "-silent", "-rl", "1", "-t", "1", "-retries", "0", "-timeout", "15", "-H", `User-Agent: ${userAgent}`],
              network: gate.network,
              timeoutMs: Math.min(60_000, timeLeft()),
            });
            requests += 1;
            return checkTechnologies(readHttpx(stdout), HTTPX_TOOL);
          }),
        );
      }

      if (wants("exposed_files") && (stopReason || !answered)) skipped("exposed_files", NUCLEI_TOOL);
      else if (wants("exposed_files")) {
        progress("Looking for private files that everyone can open");
        outcomes.push(
          await attempt(["exposed_files"], NUCLEI_TOOL, async () => {
            const { templates } = loadReviewedTemplates();
            const matches: { id: string; address: string }[] = [];
            let asked = 0;
            const askGroup = async (group: typeof templates) => {
              // Its limiter counts whole seconds, so two seconds can meet. Half the limit keeps even that moment inside it.
              const rate = Math.max(1, Math.floor(siteLimits.requestsPerSecond / 2));
              const { stdout, output } = await run("Nuclei", {
                image: NUCLEI_IMAGE,
                command: [
                  "-u", origin, ...group.flatMap(({ id }) => ["-t", `${gate.tools.folder}/nuclei/${id}.yaml`]),
                  // Only signed templates, no callback server, no updates, no redirects, and no copies of answers.
                  "-dut", "-ni", "-duc", "-dr", "-or", "-ot", "-nh", "-sr", "-nc", "-jsonl", "-stats", "-sj",
                  "-rl", String(rate), "-c", "1", "-bs", "1", "-pc", "1", "-retries", "0", "-timeout", "15", "-H", `User-Agent: ${userAgent}`,
                ],
                volumes: [gate.tools.volume],
                network: gate.network,
                timeoutMs: Math.min(5 * 60_000, timeLeft()),
              });
              const result = readNuclei(stdout, output, origin, group);
              matches.push(...result.matches);
              asked += result.requests;
              requests += result.requests;
              if (!result.complete) throw new AbhayError("scanner_failed", "The site did not answer enough requests for private files.");
            };
            let problem: string | undefined;
            for (const group of templateGroups(templates, GROUP_REQUESTS)) {
              try {
                if (!(await stillWell())) problem = stopReason;
                else await askGroup(group);
              } catch (error) {
                if (signal?.aborted) throw error;
                problem = publicErrorMessage(error);
              }
              if (problem) break;
            }
            return checkExposedFiles(matches, templates, asked, NUCLEI_TOOL, problem);
          }),
        );
      }

      if (!wants("tls", "certificate")) progress("Finishing the results");
      else if (!https) outcomes.push(notTested("tls", "The site is checked without https://.", TESTSSL_TOOL), notTested("certificate", "The site is checked without https://.", TESTSSL_TOOL));
      else if (stopReason || report.pages.length === 0) {
        skipped("tls", TESTSSL_TOOL);
        skipped("certificate", TESTSSL_TOOL);
      } else {
        progress("Checking the certificate and the encryption");
        await gate.stop();
        outcomes.push(
          await attempt(["tls", "certificate"], TESTSSL_TOOL, async () => {
            const own = await openSiteGate(session, { siteIp: target.address, siteHost: host }, { ...siteLimits, ...TLS_LIMITS }, testOnly);
            try {
              // -p versions, -s kinds of methods, -f forward secrecy, -S certificate. The tests that use a fault, such as Heartbleed, are left out.
              const script = 'if [ -n "$CA" ]; then printf %s "$CA" > /tmp/ca.pem; set -- --add-ca /tmp/ca.pem "$@"; fi; testssl.sh --quiet --color 0 --ids-friendly --warnings off --nodns min --connect-timeout 10 --openssl-timeout 10 --user-agent "$AGENT" -p -s -f -S --jsonfile-pretty /tmp/result.json "$@" >/dev/null 2>&1; cat /tmp/result.json';
              const { stdout } = await run("testssl.sh", {
                image: TESTSSL_IMAGE,
                entrypoint: "bash",
                command: ["-c", script, "bash", origin],
                env: { AGENT: userAgent, CA: testOnly?.certificateAuthority ?? "" },
                network: own.network,
                timeoutMs: Math.min(TLS_LIMITS.scanMs, timeLeft()),
              });
              requests += 1;
              return checkTls(readTestssl(stdout), "/", TESTSSL_TOOL);
            } finally {
              await own.stop();
            }
          }),
        );
      }
      await gate.stop();
      progress("Finishing the results");
      return joinOutcomes(outcomes);
    };

    const files = { name: downloads, path: "/files", readOnly: true };
    let hide = (text: string): string => text;
    let secretsKnown = false;
    const offline = [
      attempt(["libraries"], RETIRE_TOOL, async () => {
        const addresses = [...new Set(report.pages.flatMap((page) => page.outsideScripts.map((script) => script.address)))].slice(0, 200);
        const { stdout } = await run("The library check", {
          image: NODE_IMAGE,
          command: ["node", `${gate.tools.folder}/site-libraries.ts`],
          volumes: [gate.tools.volume, files],
          env: { LIBRARY_CONFIG: JSON.stringify({ folder: DOWNLOADS, addresses }) },
          timeoutMs: OFFLINE_MS,
        });
        return checkLibraries(report, readOutput(stdout, libraryReportSchema, "The library check"), RETIRE_TOOL);
      }),
      attempt(["secrets"], GITLEAKS_TOOL, async () => {
        const { stdout } = await run("The secret scanner", {
          image: GITLEAKS_IMAGE,
          command: ["dir", DOWNLOADS, "--no-banner", "--log-level", "error", "--ignore-gitleaks-allow", "--exit-code", "0", "--report-format", "json", "--report-path", "-"],
          volumes: [files],
          timeoutMs: limits.scanMs,
        });
        const found = readSiteSecrets(stdout, options.secretKey);
        hide = found.hide;
        secretsKnown = true;
        return checkSecrets(report, found.secrets, GITLEAKS_TOOL);
      }),
      attempt(["spf", "dmarc", "dkim", "caa", "dnssec"], OWN_TOOL, async () => checkDns(await readDnsFacts(host, options.dns))),
    ];
    let also: ReadonlySet<SiteCheckId> = new Set();
    const zap = !wants("page_content") ? Promise.resolve(joinOutcomes([])) : attempt(["page_content"], ZAP_TOOL, async () => {
      if (!report.pages.some((page) => page.html)) return notTested("page_content", stopReason ?? "No page could be read.", ZAP_TOOL);
      const { stdout } = await run("ZAP", {
        image: ZAP_IMAGE,
        entrypoint: "sh",
        command: ["-c", 'printf %s "$PLAN" > /tmp/plan.yaml && /zap/zap.sh -Xmx1200m -cmd -silent -dir /tmp/zap -autorun /tmp/plan.yaml >/dev/null 2>&1 && cat /tmp/report.json'],
        volumes: [files],
        env: { PLAN: zapPlan(origin) },
        timeoutMs: OFFLINE_MS,
      });
      const checked = checkPageContent(readZap(stdout), origin, ZAP_TOOL);
      ({ also } = checked);
      return { checks: checked.checks, findings: checked.findings };
    });
    // The cleanup must not start while another tool still runs, so every one of them ends first.
    const settled = await Promise.allSettled([live(), ...offline, zap]);
    signal?.throwIfAborted();
    const outcomes = settled.map((result) => {
      if (result.status === "rejected") throw result.reason as Error;
      return result.value;
    });

    const pages = checkPages(report, origin, loadSupportData(), new Date().toISOString().slice(0, 10));
    const every = joinOutcomes([pages, checkOwnFiles(report), ...outcomes]);
    const all = only ? onlyCheck(every, only, report) : every;
    const findings = all.findings.map((finding) => (also.has(finding.check) ? { ...finding, tools: [...finding.tools, ZAP_TOOL] } : finding));
    // A secret can also be in an address, a header or a cookie name, so it is removed from every text.
    const safe = <T>(value: T): T => (typeof value === "string" ? hide(value) : Array.isArray(value) ? value.map(safe) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, safe(entry as unknown)])) : value) as T;
    return {
      checks: safe(all.checks),
      // Without the secret scanner nobody knows what to hide, so texts copied from the site are left out.
      findings: safe(secretsKnown ? findings : findings.map(({ evidence: { headers: _headers, extract: _extract, ...evidence }, ...finding }) => ({ ...finding, evidence }))),
      pagesChecked: report.pages.length,
      pagesSkipped: report.skippedPages,
      skipped: safe(report.skipped),
      tools: [OWN_TOOL, CSP_TOOL, RETIRE_TOOL, GITLEAKS_TOOL, NUCLEI_TOOL, HTTPX_TOOL, ...(https ? [TESTSSL_TOOL] : []), ZAP_TOOL],
      requests,
      ...(report.normalMs === undefined ? {} : { normalMs: report.normalMs }),
      ...(stopReason === undefined ? {} : { stopReason }),
    };
  } finally {
    await session.cleanup();
  }
}
