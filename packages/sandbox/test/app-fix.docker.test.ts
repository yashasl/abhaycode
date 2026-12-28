import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFixDiff } from "@abhay/ai";
import { type Edit, loadLimits } from "@abhay/core";
import { hashParts } from "@abhay/core/node";
import { scanProject } from "@abhay/scanners";
import { afterAll, beforeAll, expect, it } from "vitest";
import { listOwnerResources, verifyFix, type VerificationReport } from "../src/index.ts";
import { copyShop } from "./practice-site.ts";

const owner = "test-website-fix";
const START = "  const app = express();\n";
const header = (code: string): Edit[] => [{ file: "src/app.js", find: `${START}\n`, replace: `${START}  app.use((_request, response, next) => {\n    ${code}\n    next();\n  });\n\n` }];
const nosniff = header('response.setHeader("X-Content-Type-Options", "nosniff");');

let folder: string;
beforeAll(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "abhay-website-fix-"));
  await copyShop(path.join(folder, "shop"));
});
afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
  expect(await listOwnerResources(owner)).toEqual([]);
});

async function verify(check: string, edits: Edit[], change: (root: string) => Promise<void> = async () => undefined): Promise<VerificationReport> {
  const root = await mkdtemp(path.join(folder, "case-"));
  await cp(path.join(folder, "shop"), root, { recursive: true });
  await change(root);
  const limits = loadLimits();
  const [file = ""] = edits.map((edit) => edit.file);
  const { diffHash } = await createFixDiff(root, edits, [file]);
  return verifyFix({
    root, edits, approvedDiffHash: diffHash, limits, owner,
    finding: { kind: "website", rule: `site-${check}`, file, matchHash: "x", siteCheck: check, siteFingerprint: hashParts("site", check, "missing") },
    scan: ({ overlay, signal }) => scanProject({ root, packages: false, limits, owner, signal, ...(overlay ? { overlay } : {}) }),
  });
}
const website = (report: VerificationReport) => report.checks.filter((check) => check.name === "website").map((check) => `${check.code} ${check.result}`);
const replaceIn = async (file: string, find: string, replace: string) => {
  const text = await readFile(file, "utf8");
  expect(text).toContain(find);
  await writeFile(file, text.replace(find, replace));
};

it.concurrent("verifies a header that every page gets", async () => {
  const report = await verify("content_type", nosniff);
  expect(report.reason).toContain("Only a check of the live website can show");
  expect(report).toMatchObject({ result: "verified" });
  expect(website(report)).toEqual(["original passed", "fixed passed"]);
});

it.concurrent("fails a change that does not solve the problem", async () => {
  const report = await verify("content_type", header('response.setHeader("X-Content-Type-Options", "sniff");'));
  expect(report).toMatchObject({ result: "failed", reason: "The problem is still there when the fixed app runs." });
});

it.concurrent("fails a policy that can be bypassed, because it is another problem", async () => {
  const report = await verify("csp", header(`response.setHeader("Content-Security-Policy", "script-src 'self' 'unsafe-inline' *");`));
  expect(report).toMatchObject({ result: "failed" });
  expect(report.reason).toContain("another problem on the website");
});

it.concurrent("fails a change that breaks a page", async () => {
  // The project's tests do not open this page.
  const report = await verify("content_type", header('response.setHeader("X-Content-Type-Options", "nosniff");\n    if (_request.path === "/account") return response.status(500).end();'));
  expect(report).toMatchObject({ result: "failed" });
  expect(report.reason).toContain("no longer answer normally with the fix: /account");
});

it.concurrent("is inconclusive when the app cannot start, has no start script, or belongs to the hosting provider", async () => {
  const needsDatabase = await verify("content_type", nosniff, (root) => replaceIn(path.join(root, "src/server.js"), "createApp()", 'await fetch("https://example.com");\ncreateApp()'));
  expect(needsDatabase).toMatchObject({ result: "inconclusive" });
  expect(needsDatabase.reason).toMatch(/app stopped|did not start|could not/);
  const noStart = await verify("content_type", nosniff, (root) => replaceIn(path.join(root, "package.json"), '"start": "node src/server.js",', ""));
  expect(noStart).toMatchObject({ result: "inconclusive", reason: "The project has no start script, so the website check could not run." });
  const hosting = await verify("content_type", [{ file: "vercel.json", find: '"headers": []', replace: '"headers": [{ "source": "/(.*)", "headers": [{ "key": "X-Content-Type-Options", "value": "nosniff" }] }]' }], (root) => writeFile(path.join(root, "vercel.json"), '{ "headers": [] }\n'));
  expect(hosting).toMatchObject({ result: "inconclusive" });
  expect(hosting.reason).toContain("Only your hosting provider reads this file");
});

it.concurrent("gives the app no way to the internet or to Abhay's own files", async () => {
  const spy = 'import { existsSync } from "node:fs";\nimport { networkInterfaces } from "node:os";\nconst facts = `${Object.keys(networkInterfaces()).join()} ${existsSync("/visitor")} ${await fetch("https://1.1.1.1", { signal: AbortSignal.timeout(3000) }).then(() => "online", () => "offline")}`;\nif (facts !== "lo false offline") process.exit(1);\n';
  const report = await verify("content_type", nosniff, async (root) => writeFile(path.join(root, "src/server.js"), spy + (await readFile(path.join(root, "src/server.js"), "utf8"))));
  expect(report).toMatchObject({ result: "verified" });
});
