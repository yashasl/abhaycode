import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadLimits } from "@abhay/core";
import { listOwnerResources } from "@abhay/sandbox";
import type { Probe } from "@abhay/website";
import { expect, it } from "vitest";
import { emptyDns, startPracticeSite } from "../../../packages/sandbox/test/practice-site.ts";
import { checkSite } from "../src/check-site.ts";

it("checks a website after a proof, and never prints or saves the key it found", async () => {
  const practice = await startPracticeSite("vulnerable", "test-cli-practice");
  const dataFolder = await mkdtemp(path.join(tmpdir(), "abhay-cli-"));
  let printed = "";
  let token = "";
  const probe: Probe = { lookup: async () => [practice.address], resolveTxt: async () => [token], fetch: async () => ({ status: 404, body: "", truncated: false }) };
  const context = { limits: loadLimits(), signal: new AbortController().signal, dataFolder, probe, dns: emptyDns, testOnlySiteAddress: practice.address, testOnlySiteSpeed: 10, print: (text: string) => void (printed += text) };
  const options = { confirmed: true, followRobots: true, json: false };
  try {
    await checkSite("https://cli.example.com", { ...options, proof: "dns" }, context);
    token = /abhay-verify=\S+/.exec(printed)?.[0] ?? "";
    // A second scan of the same website cannot start while the first one runs.
    const file = path.join(dataFolder, "report.html");
    const first = checkSite("https://cli.example.com", { ...options, report: file }, context);
    await new Promise((resolve) => setTimeout(resolve, 7000));
    await expect(checkSite("https://cli.example.com", options, context)).rejects.toThrow(/already running/);
    await first;
    expect(printed).toContain("--- MUST FIX ---");
    expect(printed).toContain("A secret key is in a public file");
    expect(printed + (await readFile(path.join(dataFolder, "site-proofs.json"), "utf8"))).not.toContain("9aQ2xT7bLm4VnR8kWc3ZpY6d");
    const report = await readFile(file, "utf8");
    expect(report).toContain("A secret key is in a public file");
    expect(report).not.toContain("9aQ2xT7bLm4VnR8kWc3ZpY6d");
    expect(await listOwnerResources("cli")).toEqual([]);
  } finally {
    await practice.stop();
    await rm(dataFolder, { recursive: true, force: true });
  }
});
