import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadLimits, reportToHtml, type SiteScanResult } from "@abhay/core";
import type { Probe } from "@abhay/website";
import { afterEach, beforeEach, expect, it } from "vitest";
import { checkSite, type CheckSiteOptions, formatSiteResult, siteReport } from "../src/check-site.ts";

let folder: string;
let printed: string;
let records: string[];
const options: CheckSiteOptions = { confirmed: false, followRobots: true, json: false };
/** A site with a private address, so even a mistake in a test could not start a scan. */
const probe: Probe = { lookup: async () => ["10.0.0.1"], resolveTxt: async () => records, fetch: async () => ({ status: 404, body: "", truncated: false }) };
const run = (address: string, change: Partial<CheckSiteOptions> = {}) =>
  checkSite(address, { ...options, ...change }, { limits: loadLimits(), signal: new AbortController().signal, dataFolder: folder, probe, print: (text) => (printed += text) });

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "abhay-cli-"));
  printed = "";
  records = [];
});
afterEach(() => rm(folder, { recursive: true, force: true }));
const value = () => /abhay-verify=\S+/.exec(printed)?.[0] ?? "";

it("scans nothing without a proof and a confirmation", async () => {
  await expect(run("https://shop.example.com", { confirmed: true })).rejects.toThrow(/First prove/);
  await run("https://shop.example.com", { proof: "dns" });
  expect(printed).toContain("_abhay-challenge.shop.example.com");
  await expect(run("https://shop.example.com", { confirmed: true })).rejects.toThrow(/Nothing was scanned/);
  records = [value()];
  await expect(run("https://shop.example.com")).rejects.toThrow(/Answer y, or add --confirm/);
  // Proved and confirmed, but the address rules still apply.
  await expect(run("https://shop.example.com", { confirmed: true })).rejects.toThrow(/may not be scanned|not public|private/i);
  await expect(run("https://other.example.com", { confirmed: true })).rejects.toThrow(/First prove/);
});

it("keeps the same token, and forgets a proof that disappeared", async () => {
  await run("https://shop.example.com", { proof: "dns" });
  const first = value();
  printed = "";
  await run("https://shop.example.com", { proof: "dns" });
  expect(value()).toBe(first);
  records = [first];
  await expect(run("https://shop.example.com")).rejects.toThrow(/--confirm/);
  records = [];
  await expect(run("https://shop.example.com", { confirmed: true })).rejects.toThrow(/proof of ownership is gone/);
  records = [first];
  await expect(run("https://shop.example.com", { confirmed: true })).rejects.toThrow(/First prove/);
});

it("refuses an old unused token, a wrong method and a damaged file", async () => {
  await run("https://shop.example.com", { proof: "file" });
  const file = path.join(folder, "site-proofs.json");
  const saved = JSON.parse(await readFile(file, "utf8")) as Record<string, { createdAt: string }>;
  for (const proof of Object.values(saved)) proof.createdAt = "2020-01-01T00:00:00.000Z";
  await writeFile(file, JSON.stringify(saved));
  await expect(run("https://shop.example.com", { confirmed: true })).rejects.toThrow(/First prove/);
  await expect(run("https://name.github.io", { proof: "dns" })).rejects.toThrow(/only --proof file/);
  await expect(run("https://shop.example.com", { proof: "email" })).rejects.toThrow(/--proof dns or --proof file/);
  await writeFile(file, "{");
  await expect(run("https://shop.example.com")).rejects.toThrow(/damaged/);
});

it("prints results without control characters, and with the required words", () => {
  const result: SiteScanResult = {
    checks: [{ check: "dkim", state: "could_not_test", tool: "T", note: "No selector" }], pagesChecked: 1, pagesSkipped: 2, skipped: [{ address: "/x\u001b[2J", reason: "R" }], tools: ["T"], requests: 3,
    findings: [{ check: "versions", state: "information", confidence: "confirmed", title: "T\u001b[31m", detail: "D", evidence: { address: "/" }, tools: ["T"], fingerprint: "f" }],
  };
  const text = formatSiteResult(result, "https://a.example", "today");
  expect(text).not.toContain("\u001b");
  expect(text).toContain("Checked on today with Abhay 2.0. 1 page checked, 2 skipped.");
  expect(text).toContain("We found no problems in the checks we ran. This does not mean the site is secure.");
  expect(text).toContain("--- COULD NOT TEST ---");
});

it("refuses a report that it could not save, before it asks or scans anything", async () => {
  await expect(run("https://shop.example.com", { report: path.join(folder, "report.pdf") })).rejects.toThrow(/\.html or \.md/);
  const existing = path.join(folder, "mine.html");
  await writeFile(existing, "mine");
  await expect(run("https://shop.example.com", { report: existing })).rejects.toThrow(/already exists/);
  await expect(run("https://shop.example.com", { report: path.join(folder, "missing/report.html") })).rejects.toThrow(/no folder/);
  await expect(run("https://shop.example.com", { report: path.join(folder, "new.html") })).rejects.toThrow(/First prove/);
  expect(await readFile(existing, "utf8")).toBe("mine");
});

it("puts the results of a scan in a report, without what Abhay saw", () => {
  const result: SiteScanResult = {
    checks: [{ check: "dkim", state: "could_not_test", tool: "T", note: "No selector" }], pagesChecked: 1, pagesSkipped: 2, skipped: [], tools: ["T"], requests: 3, stopReason: "The site became slow.",
    findings: [{ check: "csp", state: "recommended", severity: "medium", confidence: "confirmed", title: "Weak policy", detail: "D", evidence: { address: "/a", extract: "PRIVATE" }, tools: ["T"], fingerprint: "f" }],
  };
  const report = siteReport(result, "shop.example.com", "today");
  expect(report).toMatchObject({ items: [{ where: "shop.example.com/a", severity: "medium" }], notTested: ["Signed email (DKIM): No selector"], sources: [expect.stringContaining("did not finish")] });
  expect(reportToHtml(report)).not.toContain("PRIVATE");
});
