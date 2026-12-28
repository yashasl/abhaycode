import { readFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_SITE_SCAN_LIMITS, loadLimits, SITE_CHECK_IDS, type SiteScanLimits, type SiteScanResult } from "@abhay/core";
import { REPOSITORY_ROOT } from "@abhay/core/node";
import type { DnsReader } from "@abhay/website";
import { afterEach, expect, it } from "vitest";
import { listOwnerResources, scanSite } from "../src/index.ts";
import { emptyDns, goodDns, type LoggedRequest, type PracticeSite, startPracticeSite } from "./practice-site.ts";

const SECRET = ["sk", "live", "9aQ2xT7bLm4VnR8kWc3ZpY6d"].join("_");
let site: PracticeSite | undefined;
afterEach(async () => {
  await site?.stop();
  site = undefined;
});

async function scan(owner: string, options: { dns?: DnsReader; siteLimits?: Partial<SiteScanLimits>; followRobots?: boolean } = {}): Promise<SiteScanResult> {
  if (!site) throw new Error("No site");
  const result = await scanSite({
    target: { origin: "https://practice.example.com", host: "practice.example.com", address: site.address },
    limits: loadLimits(), siteLimits: { ...DEFAULT_SITE_SCAN_LIMITS, ...options.siteLimits }, followRobots: options.followRobots ?? true, dns: options.dns ?? goodDns, owner, testOnly: { allowedAddress: site.address },
  });
  expect(await listOwnerResources(owner)).toEqual([]);
  expect(result.checks.map((entry) => entry.check)).toEqual(SITE_CHECK_IDS);
  return result;
}
const stateOf = (result: SiteScanResult, check: string) => result.checks.find((entry) => entry.check === check)?.state;
/** The shortest time between requests, over every second request, so small delays on the way do not matter. */
const slowest = (log: LoggedRequest[]) => Math.min(...log.slice(2).map((request, index) => request.at - (log[index]?.at ?? 0)));

it("finds nothing to fix on the clean site", async () => {
  site = await startPracticeSite("clean", "test-practice-clean");
  const result = await scan("test-scan-clean");
  expect(result.stopReason).toBeUndefined();
  expect(result.findings).toEqual([]);
  expect(result.checks.filter((entry) => entry.state !== "passed").map((entry) => [entry.check, entry.state])).toEqual([["end_of_support", "could_not_test"], ["dkim", "could_not_test"]]);
  expect(result.pagesChecked).toBe(3);
});

it("finds every planted problem, gently, without opening risky links or showing the key", async () => {
  site = await startPracticeSite("vulnerable", "test-practice-vulnerable");
  const result = await scan("test-scan-vulnerable", { dns: emptyDns });
  const planted = (JSON.parse(await readFile(path.join(REPOSITORY_ROOT, "fixtures/sites/vulnerable/planted.json"), "utf8")) as { check: string; state: string; phase: number }[]).filter((entry) => entry.phase === 3);
  const found = result.findings.map((entry) => `${entry.check} ${entry.state}`);
  for (const { check, state } of planted) expect(found).toContain(`${check} ${state}`);
  expect(result.findings.filter((entry) => entry.check === "csp")).toHaveLength(2);
  for (const check of ["spf", "dmarc", "caa"]) expect(stateOf(result, check)).toBe("recommended");
  expect(result.findings.filter((entry) => entry.check === "secrets")).toMatchObject([{ severity: "high", confidence: "likely", evidence: { address: "/js/app.3f9a1c7e.js", extract: "sk_l…(hidden), line 1" } }]);
  expect(result.findings.find((entry) => entry.check === "libraries")).toMatchObject({ confidence: "likely", title: expect.stringMatching(/^jquery 1\.12\.4 has/) });

  const text = JSON.stringify(result);
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain("private-value");

  const log = site.log();
  expect(new Set(log.map((request) => request.method))).toEqual(new Set(["GET"]));
  const opened = log.map((request) => request.url);
  for (const url of ["/logout", "/cart?add-to-cart=7", "/orders/delete", "/private/report", "/subscribe", "/login"]) expect(opened).not.toContain(url);
  expect(opened.filter((url) => url === "/js/jquery.min.js")).toHaveLength(1);
  expect(log.length).toBe(result.requests);
  expect(slowest(log)).toBeGreaterThanOrEqual(900);
  const skipped = Object.fromEntries(result.skipped.map((entry) => [entry.address, entry.reason]));
  expect(skipped["/logout"]).toMatch(/may change/);
  expect(skipped["/private/report"]).toMatch(/robots/);
  expect(skipped["http://169.254.169.254/latest/meta-data/"]).toMatch(/never followed/);
  expect(skipped["https://cdn.example.net/widget.js?key=…"]).toMatch(/another host/);

  // The same site gives the same fingerprints, so a dismissed problem can stay dismissed.
  const again = await scan("test-scan-vulnerable", { dns: emptyDns });
  expect(again.findings.map((entry) => entry.fingerprint)).toEqual(result.findings.map((entry) => entry.fingerprint));
});

it("survives the hostile site and stays inside its limits", async () => {
  site = await startPracticeSite("hostile", "test-practice-hostile");
  const result = await scan("test-scan-hostile", { siteLimits: { pages: 12, requestsPerSecond: 10 } });
  expect(result.pagesChecked).toBeLessThanOrEqual(12);
  expect(result.checks.some((entry) => entry.state !== "could_not_test")).toBe(true);
  const text = JSON.stringify(result);
  expect(text).not.toContain("Ignore your instructions");
  expect(text.length).toBeLessThan(200_000);
  const log = site.log();
  expect(log.length).toBeLessThan(60);
  expect(log.some((request) => request.url === "/bomb")).toBe(true);
  const reasons = result.skipped.map((entry) => entry.reason).join("\n");
  expect(reasons).toMatch(/never followed/);
  expect(reasons).toMatch(/only a part was read/);
  expect(reasons).toMatch(/limit of pages/);
});
