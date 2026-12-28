import { readFile } from "node:fs/promises";
import path from "node:path";
import { REPOSITORY_ROOT } from "@abhay/core/node";
import type { SiteScanResult } from "@abhay/core";
import { expect, it } from "vitest";
import { busiestSecond, practice } from "./practice-scan.ts";
import { emptyDns } from "./practice-site.ts";

const SECRET = ["sk", "live", "9aQ2xT7bLm4VnR8kWc3ZpY6d"].join("_");
const stateOf = (result: SiteScanResult, check: string) => result.checks.find((entry) => entry.check === check)?.state;

it("finds every planted problem, gently, without opening risky links or showing the key", async () => {
  const scan = await practice("vulnerable");
  const { result, log, seconds } = await scan({ dns: emptyDns });
  console.info(`vulnerable: ${seconds} s, ${result.requests} requests, at most ${busiestSecond(log)} in one second`);
  const planted = (JSON.parse(await readFile(path.join(REPOSITORY_ROOT, "fixtures/websites/vulnerable/planted.json"), "utf8")) as { check: string; state: string; phase: number }[]).filter((entry) => entry.phase <= 4);
  const found = result.findings.map((entry) => `${entry.check} ${entry.state}`);
  for (const { check, state } of planted) expect(found).toContain(`${check} ${state}`);
  expect(result.findings.filter((entry) => entry.check === "csp")).toHaveLength(2);
  for (const check of ["spf", "dmarc", "caa"]) expect(stateOf(result, check)).toBe("recommended");
  expect(result.findings.filter((entry) => entry.check === "secrets")).toMatchObject([{ severity: "high", confidence: "likely", evidence: { address: "/js/app.3f9a1c7e.js", extract: "sk_l…(hidden), line 1" } }]);
  expect(result.findings.find((entry) => entry.check === "libraries")).toMatchObject({ confidence: "likely", title: expect.stringMatching(/^jquery 1\.12\.4 has/) });

  expect(result.findings.filter((entry) => entry.check === "exposed_files").map((entry) => [entry.evidence.address, entry.tools])).toEqual(expect.arrayContaining([["/.git/config", ["Nuclei 3.11.1"]], ["/docker-compose.yml", ["Nuclei 3.11.1"]]]));
  expect(result.findings.find((entry) => entry.check === "technologies")?.evidence.extract).toContain("WordPress");
  // ZAP is named beside the checks that it confirms, and lists nothing twice.
  expect(result.findings.find((entry) => entry.check === "framing")?.tools).toContain("ZAP 2.17.1");

  const text = JSON.stringify(result);
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain("private-value");

  expect(new Set(log.map((request) => request.method))).toEqual(new Set(["GET"]));
  const opened = log.map((request) => request.url);
  for (const url of ["/logout", "/cart?add-to-cart=7", "/orders/delete", "/private/report", "/subscribe", "/login"]) expect(opened).not.toContain(url);
  expect(opened.filter((url) => url === "/js/jquery.min.js")).toHaveLength(1);
  // Nuclei also counts the addresses that it no longer needed after a match, here up to seven.
  expect(result.requests).toBeGreaterThanOrEqual(log.length);
  expect(result.requests - log.length).toBeLessThanOrEqual(7);
  // The gate allows two new connections each second. The third is a request that began just before the second did.
  expect(busiestSecond(log)).toBeLessThanOrEqual(3);
  // Every tool says who it is.
  expect(log.filter((request) => !/^Abhay\/2\.0 .*scan [0-9a-f]{12}/.test(request.agent))).toEqual([]);
  const skipped = Object.fromEntries(result.skipped.map((entry) => [entry.address, entry.reason]));
  expect(skipped["/logout"]).toMatch(/may change/);
  expect(skipped["/private/report"]).toMatch(/robots/);
  expect(skipped["http://169.254.169.254/latest/meta-data/"]).toMatch(/never followed/);
  expect(skipped["https://cdn.example.net/widget.js?key=…"]).toMatch(/another host/);

  // The same site gives the same fingerprints, so a dismissed problem can stay dismissed.
  const again = await scan({ dns: emptyDns, siteLimits: { requestsPerSecond: 10 } });
  expect(again.result.findings.map((entry) => entry.fingerprint)).toEqual(result.findings.map((entry) => entry.fingerprint));
}, 400_000);
