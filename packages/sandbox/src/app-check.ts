import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AbhayError, isAppCheck, type SiteFindingResult } from "@abhay/core";
import { MADE_UP_ORIGIN, type SiteReport, siteReportSchema } from "@abhay/website";
import { checkPages, loadSupportData } from "@abhay/website/checks";
import { type DockerSession, NODE_IMAGE } from "./docker.ts";
import type { VisitConfig } from "./site-visit.ts";

const TOOLS = ["site-app.ts", "site-html.ts", "site-pace.ts", "site-robots.ts", "site-visit.ts"];
const START_MS = 90_000;
const VISIT_MS = 60_000;

/** What the website check saw on the started app. */
export interface AppResult {
  findings: SiteFindingResult[];
  pages: { address: string; status: number }[];
}
export interface WebsiteTarget {
  check: string;
  fingerprint: string;
}

/** Puts Abhay's visitor into a volume of its own. Project code never gets this volume. */
export async function prepareVisitor(session: DockerSession): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), "abhay-visitor-"));
  try {
    for (const file of TOOLS) await cp(path.join(import.meta.dirname, file), path.join(folder, file));
    const volume = await session.createVolume();
    await session.copyIn(volume, folder, "tools");
    return volume;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Starts the app without any network, reads its pages, and runs the same checks as on the live website. */
export async function checkApp(session: DockerSession, options: { app: string; visitor: string; workdir: string; timeoutMs: number }): Promise<AppResult> {
  const app = await session.startBackground({
    image: NODE_IMAGE,
    command: ["npm", "start"],
    volumes: [{ name: options.app, path: "/home/node" }],
    workdir: options.workdir,
    env: { PORT: "3000", NODE_ENV: "production", npm_config_cache: "/tmp/npm", npm_config_logs_max: "0", npm_config_update_notifier: "false", NEXT_TELEMETRY_DISABLED: "1" },
  });
  try {
    const config: Omit<VisitConfig, "origin" | "host"> & { waitMs: number } = {
      waitMs: START_MS, userAgent: "Abhay/2.0 (sandbox)", requestsPerSecond: 50, maxPages: 20, totalMs: VISIT_MS, followRobots: false, madeUpOrigin: MADE_UP_ORIGIN,
      folder: "/tmp/site", traffic: "/tmp/traffic/site.har",
      // A hosting provider ends the encryption before the app, and says so with this header.
      forwardedProto: "https",
    };
    const step = await session.runStep({
      image: NODE_IMAGE,
      command: ["node", "/visitor/tools/site-app.ts"],
      volumes: [{ name: options.visitor, path: "/visitor", readOnly: true }],
      env: { APP_CONFIG: JSON.stringify(config) },
      network: `container:${app}`,
      timeoutMs: Math.min(options.timeoutMs, START_MS + VISIT_MS + 30_000),
      maxOutputBytes: 32 * 1024 * 1024,
    });
    if (step.stopped || step.exitCode !== 0) throw new AbhayError("sandbox_failed", "The app stopped or did not answer in time.");
    let report: SiteReport | null;
    try {
      report = siteReportSchema.nullable().parse(JSON.parse(step.stdout));
    } catch {
      throw new AbhayError("sandbox_failed", "The answers of the app could not be read.");
    }
    if (!report) throw new AbhayError("sandbox_failed", "The app did not start. It may need a database, a setting or the internet, which it does not have here.");
    if (!report.pages.some((page) => page.html && page.status < 300)) throw new AbhayError("sandbox_failed", "The app started, but showed no normal page.");
    const { findings } = checkPages(report, "https://localhost", loadSupportData(), new Date().toISOString().slice(0, 10));
    return { findings: findings.filter((finding) => isAppCheck(finding.check)), pages: report.pages.map(({ address, status }) => ({ address, status })) };
  } finally {
    await session.stopContainer(app);
  }
}

/** The problem must be there before the change and gone after it, and nothing else may get worse. */
export function compareApps(before: AppResult, after: AppResult, target: WebsiteTarget): { result: "passed" | "failed" | "inconclusive"; message: string } {
  const has = (result: AppResult, fingerprint: string) => result.findings.some((finding) => finding.fingerprint === fingerprint);
  if (!has(before, target.fingerprint)) return { result: "inconclusive", message: "The problem does not appear when the original app runs in the sandbox, so the fix cannot be judged." };
  if (has(after, target.fingerprint)) return { result: "failed", message: "The problem is still there when the fixed app runs." };
  const broken = before.pages.filter((page) => page.status < 400 && !after.pages.some((other) => other.address === page.address && other.status < 400));
  if (broken.length > 0) return { result: "failed", message: `These pages no longer answer normally with the fix: ${broken.slice(0, 5).map((page) => page.address).join(", ")}` };
  const added = after.findings.filter((finding) => !has(before, finding.fingerprint));
  if (added.length > 0) return { result: "failed", message: `The fix causes another problem on the website: ${added.map((finding) => finding.title).join("; ")}` };
  return { result: "passed", message: `The problem was there with the original app and is gone with the fix. ${after.pages.length} ${after.pages.length === 1 ? "page was" : "pages were"} read, without internet.` };
}
