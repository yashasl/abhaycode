import { DEFAULT_SITE_SCAN_LIMITS, loadLimits, SITE_CHECK_IDS, type SiteScanLimits, type SiteScanResult } from "@abhay/core";
import type { DnsReader } from "@abhay/website";
import { afterEach, expect } from "vitest";
import { listOwnerResources, scanSite } from "../src/index.ts";
import { goodDns, type LoggedRequest, type PracticeSite, startPracticeSite } from "./practice-site.ts";

let site: PracticeSite | undefined;
afterEach(async () => {
  await site?.stop();
  site = undefined;
});

export interface PracticeScan {
  result: SiteScanResult;
  log: LoggedRequest[];
  seconds: number;
}
export interface PracticeOptions {
  dns?: DnsReader;
  siteLimits?: Partial<SiteScanLimits>;
  /** Whether the scanner knows the authority of the practice site, as browsers know a real one. */
  trusted?: boolean;
  memoryMb?: number;
}

/** Starts a practice site and returns a function that scans it. Each site has its own name, so the test files can run at the same time. */
export async function practice(name: "clean" | "vulnerable" | "hostile", label: string = name): Promise<(options?: PracticeOptions) => Promise<PracticeScan>> {
  const running = await startPracticeSite(name, `test-practice-${label}`);
  site = running;
  const owner = `test-scan-${label}`;
  const host = `${label}.example.com`;
  return async (options = {}) => {
    running.log();
    const started = Date.now();
    const result = await scanSite({
      target: { origin: `https://${host}`, host, address: running.address },
      limits: { ...loadLimits(), ...(options.memoryMb ? { memoryMb: options.memoryMb } : {}) }, siteLimits: { ...DEFAULT_SITE_SCAN_LIMITS, ...options.siteLimits }, followRobots: true, dns: options.dns ?? goodDns, owner,
      testOnly: { allowedAddress: running.address, ...(options.trusted ? { certificateAuthority: running.certificateAuthority } : {}) },
    });
    expect(await listOwnerResources(owner)).toEqual([]);
    expect(result.checks.map((entry) => entry.check)).toEqual(SITE_CHECK_IDS);
    return { result, log: running.log(), seconds: Math.round((Date.now() - started) / 1000) };
  };
}
/** The most requests that started within one second. */
export const busiestSecond = (log: LoggedRequest[]): number => Math.max(0, ...log.map((first) => log.filter((request) => request.at >= first.at && request.at < first.at + 1000).length));
