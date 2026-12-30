import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { AbhayError, CHECK_STATES, CONFIDENCE_LABELS, DEFAULT_SITE_SCAN_LIMITS, type Limits, NO_SITE_PROBLEMS, PROOF_METHODS, PROOF_TOKEN_DAYS, type ProofMethod, type Report, reportToHtml, reportToMarkdown, SITE_CONSENT_TEXT, siteCheckInfo, siteResultNotice, type SiteScanResult } from "@abhay/core";
import { readSetting, REPOSITORY_ROOT } from "@abhay/core/node";
import { scanSite } from "@abhay/sandbox";
import { createDnsReader, createProbe, createToken, dnsChallengeName, dnsRecordValue, type DnsReader, parseTarget, type Probe, PROOF_FILE_PATH, proofMethodsFor, resolveTarget, verifyProof } from "@abhay/website";
import { z } from "zod";
import { ask } from "./ai.ts";
import { indent, plain } from "./print.ts";

/** Tokens are kept between runs. They are not secret: anyone can read them on the website. */
const proofsSchema = z.record(z.string(), z.object({ method: z.enum(PROOF_METHODS), token: z.string().min(20), createdAt: z.iso.datetime(), verified: z.boolean() }));
type Proofs = z.infer<typeof proofsSchema>;

export interface CheckSiteOptions {
  /** Shows what to put in place for this method, and does not scan. */
  proof?: string;
  /** The user states that they may test this site. */
  confirmed: boolean;
  followRobots: boolean;
  json: boolean;
  /** Also saves a report in this new file, which ends in .html or .md. */
  report?: string;
}
export interface CheckSiteContext {
  limits: Limits;
  signal: AbortSignal;
  dataFolder?: string;
  probe?: Probe;
  dns?: DnsReader;
  /** For tests only: practice sites have private addresses. main.ts never sets this. */
  testOnlySiteAddress?: string;
  /** Requests each second to a practice site, so tests that are not about speed end sooner. */
  testOnlySiteSpeed?: number;
  print?: (text: string) => void;
}

const LABELS: Record<(typeof CHECK_STATES)[number], string> = { must_fix: "MUST FIX", recommended: "RECOMMENDED", information: "INFORMATION", passed: "PASSED", could_not_test: "COULD NOT TEST" };

export function formatSiteResult(result: SiteScanResult, origin: string, date: string): string {
  const lines = [`Website: ${origin}`, siteResultNotice(date, result.pagesChecked, result.pagesSkipped), `Tools: ${result.tools.join(", ")}`];
  if (result.stopReason) lines.push(`The scan did not finish: ${result.stopReason}`);
  if (!result.findings.some((finding) => finding.state !== "information")) lines.push("", NO_SITE_PROBLEMS);
  for (const state of CHECK_STATES) {
    const findings = result.findings.filter((finding) => finding.state === state);
    const checks = state === "passed" || state === "could_not_test" ? result.checks.filter((check) => check.state === state) : [];
    if (findings.length + checks.length > 0) lines.push("", `--- ${LABELS[state]} ---`);
    findings.forEach((finding, index) => {
      const info = siteCheckInfo(finding.check);
      const { address, extract, headers = [] } = finding.evidence;
      lines.push("", `${index + 1}. ${finding.severity ? `[${finding.severity.toUpperCase()}] ` : ""}${finding.title}`, indent(finding.detail, "   "));
      if (address) lines.push(`   Where: ${address}`);
      for (const { name, value } of headers) lines.push(`   ${name}: ${value}`);
      if (extract) lines.push(`   Details: ${extract}`);
      if (info) lines.push(`   Why it matters: ${info.why}`, `   How to fix it: ${info.fix}`);
      lines.push(`   How sure: ${CONFIDENCE_LABELS[finding.confidence]}. Found by ${finding.tools.join(", ")}`);
    });
    for (const { check, note } of checks) lines.push(`- ${siteCheckInfo(check)?.title ?? check}${note ? `: ${note}` : ""}`);
  }
  if (result.skipped.length > 0) lines.push("", "--- SKIPPED ADDRESSES ---", ...result.skipped.map(({ address, reason }) => `- ${address}: ${reason}.`));
  return plain(`${lines.join("\n")}\n`);
}

/** Fails before a scan, not after it, when the report could not be saved. */
async function checkReportFile(file: string): Promise<void> {
  if (!/\.(?:html|md)$/i.test(file)) throw new AbhayError("invalid_input", "The name of the report must end in .html or .md.");
  if (await stat(file).then(() => true, () => false)) throw new AbhayError("invalid_input", `The file ${file} already exists. Choose another name for the report.`);
  if (!(await stat(path.dirname(path.resolve(file))).then((folder) => folder.isDirectory(), () => false))) throw new AbhayError("invalid_input", `There is no folder for the report ${file}.`);
}

export function siteReport(result: SiteScanResult, host: string, date: string): Report {
  return {
    name: host,
    date,
    items: result.findings.map((finding) => {
      const { why, fix } = siteCheckInfo(finding.check) ?? {};
      const { address = "" } = finding.evidence;
      return { title: finding.title, source: "website", where: address.startsWith("/") ? `${host}${address}` : address || host, ...(finding.severity ? { severity: finding.severity } : {}), detail: finding.detail, ...(why && fix ? { why, fix } : {}), confidence: CONFIDENCE_LABELS[finding.confidence] };
    }),
    sources: [`${host}: ${siteResultNotice(date, result.pagesChecked, result.pagesSkipped)}${result.stopReason ? ` The scan did not finish: ${result.stopReason}` : ""}`],
    notTested: result.checks.filter((check) => check.state === "could_not_test").map(({ check, note }) => `${siteCheckInfo(check)?.title ?? check}${note ? `: ${note}` : ""}`),
    leftOut: [],
  };
}

/** Checks one website, under the same rules as the web app: a proof that is looked up again each time, and a confirmation. */
export async function checkSite(address: string, options: CheckSiteOptions, context: CheckSiteContext): Promise<SiteScanResult | undefined> {
  const { limits, signal, print = console.log } = context;
  const target = parseTarget(address);
  if (options.report !== undefined) await checkReportFile(options.report);
  const methods = proofMethodsFor(target.host);
  const folder = context.dataFolder ?? path.resolve(REPOSITORY_ROOT, readSetting("ABHAY_DATA_FOLDER") ?? ".data");
  const file = path.join(folder, "site-proofs.json");
  let proofs: Proofs = {};
  try {
    proofs = proofsSchema.parse(JSON.parse(await readFile(file, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new AbhayError("invalid_input", `The file ${file} is damaged. Remove it, then prove your websites again.`, { cause: error });
  }
  const save = async () => {
    await mkdir(folder, { recursive: true });
    await writeFile(`${file}.new`, JSON.stringify(proofs, null, 2), { mode: 0o600 });
    await rename(`${file}.new`, file);
  };
  const usable = (method?: ProofMethod) => {
    const proof = Object.hasOwn(proofs, target.origin) ? proofs[target.origin] : undefined;
    const old = proof && !proof.verified && Date.now() - Date.parse(proof.createdAt) > PROOF_TOKEN_DAYS * 24 * 60 * 60_000;
    return proof && !old && (!method || proof.method === method) ? proof : undefined;
  };

  if (options.proof !== undefined) {
    const method = PROOF_METHODS.find((known) => known === options.proof);
    if (!method) throw new AbhayError("invalid_input", "Use --proof dns or --proof file.");
    if (!methods.includes(method)) throw new AbhayError("invalid_input", "This address is on shared hosting, so only --proof file can be used.");
    const proof = usable(method) ?? { method, token: createToken(), createdAt: new Date().toISOString(), verified: false };
    proofs[target.origin] = proof;
    await save();
    print(
      plain(
        [
          `To prove that ${target.origin} is yours:`,
          ...(method === "dns"
            ? ["Add this DNS record at the company where you manage your domain:", `  Name:  ${dnsChallengeName(target.host)}`, "  Type:  TXT", `  Value: ${dnsRecordValue(proof.token)}`]
            : ["Upload a text file that holds only this token:", `  Address: ${target.origin}${PROOF_FILE_PATH}`, `  Token:   ${proof.token}`]),
          "Leave it there, because Abhay looks it up before every scan.",
          `Then run: abhay check-site ${target.origin}`,
        ].join("\n"),
      ),
    );
    return undefined;
  }

  const proof = usable();
  if (!proof) throw new AbhayError("conflict", `First prove that this website is yours. Add ${methods.map((method) => `--proof ${method}`).join(" or ")} to see how.`);
  const probe = context.probe ?? createProbe();
  const check = await verifyProof({ method: proof.method, target, token: proof.token, probe });
  if (!check.verified) {
    if (proof.verified) {
      // A proof that disappeared cannot come back. The site may have a new owner.
      proofs = Object.fromEntries(Object.entries(proofs).filter(([origin]) => origin !== target.origin));
      await save();
      throw new AbhayError("conflict", `The proof of ownership is gone, so nothing was scanned. ${check.detail} Start again with --proof.`);
    }
    throw new AbhayError("conflict", `Nothing was scanned. ${check.detail}`);
  }
  proofs[target.origin] = { ...proof, verified: true };
  await save();

  if (!options.confirmed) {
    console.error(`\nAbhay will read up to ${DEFAULT_SITE_SCAN_LIMITS.pages} pages of ${target.origin}, with at most ${DEFAULT_SITE_SCAN_LIMITS.requestsPerSecond} requests each second. It also asks for about 80 known addresses of private files, and opens up to 5 short connections each second to check the encryption.\n"${SITE_CONSENT_TEXT}"\n`);
    if (!/^y(es)?$/i.test(await ask("Is this true? [y/N] ", signal))) throw new AbhayError("conflict", "Nothing was scanned. Answer y, or add --confirm, to state that you may test this site.");
  }
  const testOnly = context.testOnlySiteAddress ? { allowedAddress: context.testOnlySiteAddress, ...(context.testOnlySiteSpeed ? { requestsPerSecond: context.testOnlySiteSpeed } : {}) } : {};
  const resolved = await resolveTarget(target, probe, testOnly);
  console.error("Checking the website. This can take several minutes. Press Ctrl+C to stop...");
  const result = await scanSite({ target: resolved, limits, siteLimits: DEFAULT_SITE_SCAN_LIMITS, followRobots: options.followRobots, dns: context.dns ?? createDnsReader(), owner: "cli", signal, testOnly });
  const date = new Date().toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  print(options.json ? JSON.stringify({ website: target.origin, checkedAt: new Date().toISOString(), ...result }, null, 2) : formatSiteResult(result, target.origin, date));
  if (options.report !== undefined) {
    const report = siteReport(result, target.host, date);
    // "wx" never replaces a file that appeared in the meantime.
    await writeFile(options.report, /\.md$/i.test(options.report) ? reportToMarkdown(report) : reportToHtml(report), { flag: "wx", mode: 0o600 });
    console.error(`Saved the report in ${options.report}.`);
  }
  return result;
}
