import { readFileSync } from "node:fs";
import path from "node:path";
import { type Confidence, type Severity, SEVERITIES, showHiddenCharacters, type SiteCheckId, SITE_CHECK_IDS, type SiteCheckResult, type SiteEvidence, type SiteFindingResult, type SiteFindingState } from "@abhay/core";
import { hashParts } from "@abhay/core/node";
import evaluatorModule from "csp_evaluator/dist/evaluator.js";
import { Severity as PolicySeverity } from "csp_evaluator/dist/finding.js";
import parserModule from "csp_evaluator/dist/parser.js";
import type { DnsFacts } from "./site-dns.ts";
import { type LibraryReport, MADE_UP_ORIGIN, type SitePage, type SiteReport } from "./site-report.ts";
import type { SiteSecret } from "./site-secrets.ts";
import { type ReviewedTemplate, type TestsslEntry, ZAP_RULES, ZAP_SAME, type ZapAlert } from "./site-tools.ts";

/**
 * The checks work only on the report of the downloader, on DNS records and on the results of the other tools.
 * They never contact the website. Text from the website is shortened and used as plain text only.
 */

export const OWN_TOOL = "Abhay 2.0";
export const CSP_TOOL = "CSP Evaluator 1.1.8";

interface Outcome {
  checks: SiteCheckResult[];
  findings: SiteFindingResult[];
}
interface Details {
  state: SiteFindingState;
  severity?: Severity;
  confidence: Confidence;
  title: string;
  detail: string;
  evidence?: SiteEvidence;
  /** Together with the check, this recognizes the finding in the next scan. */
  key: string[];
  tool?: string;
}

const clean = (text: string, length = 300): string => {
  const shown = showHiddenCharacters(text.replace(/\s+/g, " ").trim());
  return shown.length > length ? `${shown.slice(0, length)}…` : shown;
};

function finding(check: SiteCheckId, details: Details): SiteFindingResult {
  const { state, severity, confidence, title, detail, evidence = {}, key, tool = OWN_TOOL } = details;
  return { check, state, ...(severity && state !== "information" ? { severity } : {}), confidence, title: clean(title, 200), detail: clean(detail, 2000), evidence, tools: [tool], fingerprint: hashParts("site", check, ...key) };
}

/** The state of a check is its worst finding. */
function outcome(check: SiteCheckId, findings: SiteFindingResult[], options: { tool?: string; note?: string } = {}): Outcome {
  const state = (["must_fix", "recommended", "information"] as const).find((wanted) => findings.some((entry) => entry.state === wanted)) ?? "passed";
  return { findings, checks: [{ check, state, tool: options.tool ?? OWN_TOOL, ...(options.note ? { note: options.note } : {}) }] };
}
export const notTested = (check: SiteCheckId, note: string, tool = OWN_TOOL): Outcome => ({ findings: [], checks: [{ check, state: "could_not_test", tool, note }] });

export function joinOutcomes(outcomes: Outcome[]): Outcome {
  const order = <T extends { check: SiteCheckId }>(a: T, b: T) => SITE_CHECK_IDS.indexOf(a.check) - SITE_CHECK_IDS.indexOf(b.check);
  const rank = (entry: SiteFindingResult) => ["must_fix", "recommended", "information"].indexOf(entry.state) * 10 + (entry.severity ? SEVERITIES.indexOf(entry.severity) : 9);
  // The same problem found twice is one finding.
  const byFingerprint = new Map<string, SiteFindingResult>();
  for (const entry of outcomes.flatMap((part) => part.findings)) if (!byFingerprint.has(entry.fingerprint)) byFingerprint.set(entry.fingerprint, entry);
  return { checks: outcomes.flatMap((part) => part.checks).sort(order), findings: [...byFingerprint.values()].sort((a, b) => rank(a) - rank(b) || order(a, b)) };
}

const header = (page: SitePage, name: string): string | undefined => page.headers[name]?.join(", ");
/** A policy may contain a nonce or an address with private values. */
const maskPolicy = (policy: string): string => policy.replace(/'nonce-[^']*'/gi, "'nonce-…'").replace(/\?[^\s;,]*/g, "?…");

function pageEvidence(pages: SitePage[], name?: string): SiteEvidence {
  const [page] = pages;
  if (!page) return {};
  const value = name ? header(page, name) : undefined;
  return { address: page.address, method: "GET", status: page.status, pages: pages.length, ...(name && value ? { headers: [{ name, value: clean(maskPolicy(value)) }] } : {}) };
}
const onPages = (some: number, all: number): string => (some === all ? (all === 1 ? "The checked page has this problem." : `All ${all} checked pages have this problem.`) : `${some} of ${all} checked pages have this problem.`);

const HEADER_CHECKS = ["csp", "framing", "content_type", "referrer"] as const;
const PAGE_CHECKS = ["hsts", ...HEADER_CHECKS, "cookies", "mixed_content", "integrity"] as const;

/** Every policy that applies to a page. All of them count at once, and the strictest one wins. */
const policies = (page: SitePage): string[] => [...(page.headers["content-security-policy"] ?? []).flatMap((value) => value.split(",")), ...page.metaPolicies].map((policy) => policy.trim()).filter(Boolean);

function checkPolicy(pages: SitePage[]): Outcome {
  const findings: SiteFindingResult[] = [];
  const without = pages.filter((page) => policies(page).length === 0);
  if (without.length > 0) {
    const testing = without.some((page) => page.headers["content-security-policy-report-only"]);
    findings.push(
      finding("csp", {
        state: "recommended", severity: "medium", confidence: "confirmed", key: ["missing"],
        title: testing ? "The Content Security Policy is only being tested" : "There is no Content Security Policy",
        detail: `${testing ? "The site sends its policy as Report-Only, so browsers report problems but stop nothing. " : ""}${onPages(without.length, pages.length)}`,
        evidence: pageEvidence(without),
      }),
    );
  }
  const weak = new Map<string, SitePage[]>();
  let strongest: number = PolicySeverity.NONE;
  for (const page of pages) {
    const own = policies(page);
    if (own.length === 0) continue;
    const reasons = own.map((policy) => {
      const parsed = new parserModule.CspParser(policy).csp;
      return new evaluatorModule.CspEvaluator(parsed).evaluate().filter((entry) => entry.severity <= PolicySeverity.HIGH_MAYBE && entry.severity !== PolicySeverity.SYNTAX);
    });
    // With several policies, one strict policy is enough.
    if (reasons.some((entries) => entries.length === 0)) continue;
    for (const entry of reasons[0] ?? []) {
      strongest = Math.min(strongest, entry.severity);
      const text = clean(`${entry.directive}: ${entry.description}`, 250);
      weak.set(text, [...(weak.get(text) ?? []), page]);
    }
  }
  const affected = [...new Set([...weak.values()].flat())];
  if (affected.length > 0) {
    findings.push(
      finding("csp", {
        state: "recommended", severity: strongest <= PolicySeverity.HIGH ? "medium" : "low", confidence: "likely", key: ["weak"], tool: CSP_TOOL,
        title: "The Content Security Policy can be bypassed",
        detail: `${onPages(affected.length, pages.length)} Reasons: ${[...weak.keys()].slice(0, 6).join(" ")}`,
        evidence: pageEvidence(affected, "content-security-policy"),
      }),
    );
  }
  return outcome("csp", findings, { tool: CSP_TOOL });
}

function checkFraming(pages: SitePage[]): Outcome {
  // A policy in a <meta> tag cannot set frame-ancestors, so only the header counts.
  const open = pages.filter((page) => !/^(deny|sameorigin)$/i.test(header(page, "x-frame-options")?.split(",")[0]?.trim() ?? "") && !/(^|[;,]\s*)frame-ancestors\s/i.test(header(page, "content-security-policy") ?? ""));
  return outcome("framing", open.length === 0 ? [] : [
    finding("framing", { state: "recommended", severity: "medium", confidence: "confirmed", key: ["missing"], title: "Other websites can show your pages inside theirs", detail: onPages(open.length, pages.length), evidence: pageEvidence(open, "x-frame-options") }),
  ]);
}

function checkContentType(pages: SitePage[]): Outcome {
  const without = pages.filter((page) => header(page, "x-content-type-options")?.split(",")[0]?.trim().toLowerCase() !== "nosniff");
  return outcome("content_type", without.length === 0 ? [] : [
    finding("content_type", { state: "recommended", severity: "low", confidence: "confirmed", key: ["missing"], title: "Browsers may guess the type of your files", detail: onPages(without.length, pages.length), evidence: pageEvidence(without, "x-content-type-options") }),
  ]);
}

function checkReferrer(pages: SitePage[]): Outcome {
  const policy = (page: SitePage) => header(page, "referrer-policy")?.toLowerCase().split(",").at(-1)?.trim();
  const leaking = pages.filter((page) => ["unsafe-url", "no-referrer-when-downgrade"].includes(policy(page) ?? ""));
  const without = pages.filter((page) => !policy(page));
  return outcome("referrer", [
    ...(leaking.length > 0
      ? [finding("referrer", { state: "recommended", severity: "low", confidence: "confirmed", key: ["leaking"], title: "Full page addresses are shared with other sites", detail: onPages(leaking.length, pages.length), evidence: pageEvidence(leaking, "referrer-policy") })]
      : []),
    ...(without.length > 0
      ? [finding("referrer", { state: "information", confidence: "confirmed", key: ["missing"], title: "There is no Referrer-Policy", detail: "Current browsers then share only the name of your site, which is safe. Older browsers can share the full address.", evidence: pageEvidence(without) })]
      : []),
  ]);
}

const SHORTEST_HSTS = 15_552_000; // 180 days
function checkHsts(pages: SitePage[], https: boolean): Outcome {
  if (!https) return notTested("hsts", "This setting works only on a site that uses https://.");
  const age = (page: SitePage) => Number(/max-age\s*=\s*"?(\d+)/i.exec(header(page, "strict-transport-security") ?? "")?.[1] ?? 0);
  const without = pages.filter((page) => age(page) === 0);
  const short = pages.filter((page) => age(page) > 0 && age(page) < SHORTEST_HSTS);
  return outcome("hsts", [
    ...(without.length > 0 ? [finding("hsts", { state: "recommended", severity: "medium", confidence: "confirmed", key: ["missing"], title: "Browsers are not told to always use HTTPS", detail: onPages(without.length, pages.length), evidence: pageEvidence(without, "strict-transport-security") })] : []),
    ...(short.length > 0 ? [finding("hsts", { state: "recommended", severity: "low", confidence: "confirmed", key: ["short"], title: "Browsers remember to use HTTPS only for a short time", detail: "Raise max-age to at least 180 days (15552000) when everything works.", evidence: pageEvidence(short, "strict-transport-security") })] : []),
  ]);
}

/** Names that usually belong to a login. Tokens against false forms must be readable by scripts, so they do not count. */
const loginCookie = (name: string): boolean => /sess|(^|[._-])sid($|[._-])|auth|token|jwt|login|remember/i.test(name) && !/csrf|xsrf/i.test(name);
function checkCookies(pages: SitePage[], https: boolean): Outcome {
  const seen = new Map<string, { cookie: SitePage["cookies"][number]; pages: SitePage[] }>();
  for (const page of pages) {
    for (const cookie of page.cookies) {
      const entry = seen.get(cookie.name) ?? { cookie, pages: [] };
      entry.pages.push(page);
      seen.set(cookie.name, entry);
    }
  }
  const findings = [...seen.values()].slice(0, 50).flatMap(({ cookie, pages: found }) => {
    const login = loginCookie(cookie.name);
    const sameSite = cookie.sameSite?.toLowerCase();
    const missing = [...(https && !cookie.secure ? ["Secure"] : []), ...(login && !cookie.httpOnly ? ["HttpOnly"] : []), ...(login && !sameSite ? ["SameSite"] : [])];
    if (missing.length === 0) return [];
    const serious = login && (missing.includes("Secure") || missing.includes("HttpOnly"));
    const name = clean(cookie.name, 60);
    return [
      finding("cookies", {
        state: serious ? "must_fix" : "recommended", severity: serious ? "medium" : "low", confidence: login ? "likely" : "confirmed", key: [cookie.name],
        title: `The cookie "${name}" is not fully protected`,
        detail: `Missing: ${missing.join(", ")}.${login ? " Its name suggests that it belongs to a login." : ""}`,
        evidence: { ...pageEvidence(found), extract: `${name}: Secure ${cookie.secure ? "yes" : "no"}, HttpOnly ${cookie.httpOnly ? "yes" : "no"}, SameSite ${clean(cookie.sameSite ?? "not set", 20)}` },
      }),
    ];
  });
  return outcome("cookies", findings, seen.size === 0 ? { note: "The checked pages set no cookies. Pages behind a login were not checked." } : {});
}

function checkParts(pages: SitePage[], https: boolean): Outcome[] {
  const parts = new Map<string, SitePage[]>();
  const hosts = new Map<string, { example: string; pages: SitePage[] }>();
  for (const page of pages) {
    for (const address of page.insecureParts) parts.set(address, [...(parts.get(address) ?? []), page]);
    for (const { address, integrity } of page.outsideScripts) {
      const host = URL.parse(address)?.host;
      if (integrity || !host) continue;
      const entry = hosts.get(host) ?? { example: address, pages: [] };
      if (!entry.pages.includes(page)) entry.pages.push(page);
      hosts.set(host, entry);
    }
  }
  const mixed = [...parts].slice(0, 20).map(([address, found]) =>
    finding("mixed_content", { state: "must_fix", severity: "medium", confidence: "confirmed", key: [address], title: "A page loads a part without encryption", detail: `The part is ${clean(address)}.`, evidence: pageEvidence(found) }),
  );
  const outside = [...hosts].slice(0, 30).map(([host, { example, pages: found }]) =>
    finding("integrity", { state: "recommended", severity: "low", confidence: "confirmed", key: [host], title: `Scripts from ${clean(host, 100)} are not protected against changes`, detail: `For example: ${clean(example)}. ${onPages(found.length, pages.length)}`, evidence: pageEvidence(found) }),
  );
  return [https ? outcome("mixed_content", mixed) : notTested("mixed_content", "This check works only on a site that uses https://."), outcome("integrity", outside)];
}

function checkHttps(report: SiteReport, origin: string): Outcome {
  const { otherScheme } = report;
  const secure = (address: string | undefined) => address?.startsWith("https://") ?? false;
  if (origin.startsWith("https://")) {
    if (!otherScheme || otherScheme.status === 0) return notTested("https", "The http:// address did not answer, so there was no redirect to check.");
    if (otherScheme.status >= 500) return notTested("https", "The http:// address answered with an error.");
    const redirects = otherScheme.status >= 300 && otherScheme.status < 400 && secure(otherScheme.location);
    if (redirects || otherScheme.status >= 400) return outcome("https", []);
    return outcome("https", [
      finding("https", { state: "must_fix", severity: "medium", confidence: "confirmed", key: ["no-redirect"], title: "The site also works without encryption", detail: "The http:// address does not send visitors to https://.", evidence: { address: otherScheme.address, method: "GET", status: otherScheme.status } }),
    ]);
  }
  const pages = report.pages.filter((page) => page.status < 300);
  if (pages.length === 0) {
    const moved = report.pages.find((page) => secure(page.location));
    return moved ? outcome("https", [], { note: "The site sends visitors to https://. Add the https:// address as its own website to check it." }) : notTested("https", "No page answered normally.");
  }
  const password = pages.find((page) => page.passwordField);
  return outcome("https", [
    finding("https", {
      state: "must_fix", severity: password ? "high" : "medium", confidence: "confirmed", key: ["no-https"], title: password ? "Passwords are sent without encryption" : "The site does not use encryption",
      detail: `${otherScheme && otherScheme.status > 0 ? "The site also answers on https://, but does not send visitors there." : "The site did not answer on https://."}`,
      evidence: pageEvidence(password ? [password] : pages),
    }),
  ]);
}

function checkCors(report: SiteReport): Outcome {
  const answered = report.cors.filter((answer) => answer.status > 0);
  if (answered.length === 0) return notTested("cors", "No page could be asked.");
  const open = answered.filter((answer) => answer.allowOrigin === MADE_UP_ORIGIN && answer.allowCredentials);
  const [example] = open;
  // It is usually one setting for the whole site, so it is one finding.
  return outcome("cors", !example ? [] : [
    finding("cors", {
      state: "must_fix", severity: "high", confidence: "confirmed", key: ["any-origin"], title: "Any website can read answers meant for a signed-in visitor",
      detail: `The site trusted a made-up website and allowed login cookies, on: ${open.map((answer) => clean(answer.address, 100)).join(", ")}.`,
      evidence: { address: example.address, method: "GET", status: example.status, pages: open.length, headers: [{ name: "access-control-allow-origin", value: MADE_UP_ORIGIN }, { name: "access-control-allow-credentials", value: "true" }] },
    }),
  ], { note: `${answered.length} ${answered.length === 1 ? "page was" : "pages were"} asked. Addresses that only scripts use were not.` });
}

// ---- Versions ----

const PRODUCTS: { id: string; name: string; pattern: RegExp }[] = [
  { id: "apache-http-server", name: "Apache", pattern: /\bApache\/(\d+\.\d+(?:\.\d+)?)/i },
  { id: "nginx", name: "nginx", pattern: /\bnginx\/(\d+\.\d+(?:\.\d+)?)/i },
  { id: "php", name: "PHP", pattern: /\bPHP\/(\d+\.\d+(?:\.\d+)?)/i },
  { id: "openssl", name: "OpenSSL", pattern: /\bOpenSSL\/(\d+\.\d+(?:\.\d+)?)/i },
  { id: "tomcat", name: "Tomcat", pattern: /\bTomcat\/(\d+\.\d+(?:\.\d+)?)/i },
  { id: "wordpress", name: "WordPress", pattern: /\bWordPress (\d+\.\d+(?:\.\d+)?)/i },
  { id: "drupal", name: "Drupal", pattern: /\bDrupal (\d+(?:\.\d+)?)/i },
  { id: "joomla", name: "Joomla", pattern: /\bJoomla!? (\d+(?:\.\d+)?)/i },
];

export interface SupportData {
  updated: string;
  products: Record<string, { cycle: string; eol: string | boolean }[]>;
}
export const loadSupportData = (): SupportData => JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "data", "end-of-support.json"), "utf8")) as SupportData;

function checkVersions(pages: SitePage[], data: SupportData, today: string): Outcome[] {
  const sources = ["server", "x-powered-by", "x-aspnet-version", "x-generator"];
  const shown = new Map<string, { source: string; text: string; page: SitePage }>();
  for (const page of pages) {
    for (const source of sources) {
      const text = header(page, source);
      if (text && /\d+\.\d+/.test(text)) shown.set(`${source}\0${text}`, { source, text, page });
    }
    if (page.generator && /\d/.test(page.generator)) shown.set(`generator\0${page.generator}`, { source: "generator", text: page.generator, page });
  }
  if (shown.size === 0) return [outcome("versions", []), notTested("end_of_support", "The site shows no version numbers, so Abhay cannot know them. Check your own server.")];

  const old: SiteFindingResult[] = [];
  let recognized = 0;
  for (const { source, text, page } of shown.values()) {
    for (const { id, name, pattern } of PRODUCTS) {
      const version = pattern.exec(text)?.[1];
      if (!version) continue;
      const cycle = data.products[id]?.find((entry) => version === entry.cycle || version.startsWith(`${entry.cycle}.`));
      if (!cycle) continue;
      recognized += 1;
      if (cycle.eol === false || (typeof cycle.eol === "string" && cycle.eol > today)) continue;
      old.push(
        finding("end_of_support", {
          state: "recommended", severity: "medium", confidence: "needs_checking", key: [id, cycle.cycle],
          title: `${name} ${cycle.cycle} no longer gets security updates`,
          detail: `${typeof cycle.eol === "string" ? `Its support ended on ${cycle.eol}. ` : ""}The site shows version ${version}. A system or hosting provider may still repair this version itself. The dates are from endoflife.date, ${data.updated}.`,
          evidence: { address: page.address, method: "GET", status: page.status, headers: [{ name: source, value: clean(text) }] },
        }),
      );
    }
  }
  const information = [...shown.values()].slice(0, 10).map(({ source, text, page }) =>
    finding("versions", { state: "information", confidence: "confirmed", key: [source], title: `The site shows a version number in "${source}"`, detail: clean(text), evidence: { address: page.address, method: "GET", status: page.status, headers: [{ name: source, value: clean(text) }] } }),
  );
  return [outcome("versions", information), recognized === 0 ? notTested("end_of_support", "Abhay has no support dates for the versions that the site shows.") : outcome("end_of_support", old)];
}

/** Runs every check that needs only the downloader's report. */
export function checkPages(report: SiteReport, origin: string, data: SupportData, today: string): Outcome {
  const https = origin.startsWith("https://");
  // Redirects and error pages often come from other software than the site itself.
  const pages = report.pages.filter((page) => page.html && page.status >= 200 && page.status < 300);
  const base = [checkHttps(report, origin), checkCors(report)];
  if (pages.length === 0) {
    const moved = report.pages.find((page) => page.location && !page.location.startsWith("/"))?.location;
    const reason = report.stopReason ?? (moved ? `The start page sends visitors to ${clean(moved, 200)}. Add that address as its own website to check it.` : report.skipped.some((entry) => entry.address === "/") ? "robots.txt does not allow reading the start page." : "No page answered normally.");
    return joinOutcomes([...base, ...[...PAGE_CHECKS, "versions" as const, "end_of_support" as const].map((check) => notTested(check, reason))]);
  }
  return joinOutcomes([...base, checkHsts(pages, https), checkPolicy(pages), checkFraming(pages), checkContentType(pages), checkReferrer(pages), checkCookies(pages, https), ...checkParts(pages, https), ...checkVersions(pages, data, today)]);
}

// ---- Results of other tools ----

export function checkLibraries(report: SiteReport, libraries: LibraryReport, tool: string): Outcome {
  const addressOf = (source: string) => report.scripts.find((script) => script.file === source)?.address ?? source;
  const vulnerable = new Map<string, LibraryReport[number]>();
  for (const entry of libraries) if (entry.problems.length > 0 && !vulnerable.has(`${entry.component}\0${entry.version}`)) vulnerable.set(`${entry.component}\0${entry.version}`, entry);
  const findings = [...vulnerable.values()].map(({ source, component, version, problems }) => {
    const severity = SEVERITIES.find((wanted) => problems.some((problem) => problem.severity === wanted)) ?? "low";
    const cves = [...new Set(problems.flatMap((problem) => problem.cves))].slice(0, 10);
    // The version that repairs every known problem.
    const below = problems.map((problem) => problem.below).filter((value) => value !== undefined).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1);
    return finding("libraries", {
      state: severity === "critical" || severity === "high" ? "must_fix" : "recommended", severity,
      // A version alone never proves that the site can be attacked.
      confidence: "likely", key: [component, version], tool,
      title: `${component} ${version} has ${problems.length === 1 ? "a known problem" : `${problems.length} known problems`}`,
      detail: `${below ? `Use version ${below} or newer. ` : "No repaired version is known. "}${problems.slice(0, 3).map((problem) => clean(problem.summary, 200)).filter(Boolean).join(" ")}`,
      evidence: { address: clean(addressOf(source)), ...(cves.length > 0 ? { extract: cves.join(", ") } : {}) },
    });
  });
  const outside = report.pages.some((page) => page.outsideScripts.length > 0);
  if (report.scripts.length === 0 && !outside) return notTested("libraries", "No scripts were found in the checked pages.", tool);
  return outcome("libraries", findings, { tool, note: "Libraries that are packed into other files can be missed." });
}

/** Keys that Google makes for use in a browser. They are safe there only when they are limited to one website. */
const BROWSER_KEYS = new Set(["gcp-api-key"]);
export function checkSecrets(report: SiteReport, secrets: SiteSecret[], tool: string): Outcome {
  if (!report.scripts.length && !report.pages.some((page) => page.file)) return notTested("secrets", "No page or script could be read.", tool);
  const addressOf = (file: string) => report.scripts.find((script) => script.file === file)?.address ?? report.pages.find((page) => page.file === file)?.address ?? "Unknown";
  // Build tools put a changing code in file names, such as main.8f3a2c1b.js.
  const stable = (address: string) => address.replace(/([.-])(?=[\w-]*\d)[\w-]{8,}(?=\.m?js)/g, "$1*");
  const copies = new Map<string, number>();
  const findings = secrets.slice(0, 200).map(({ rule, file, line, masked, hash }) => {
    const address = addressOf(file);
    const copy = (copies.get(`${rule}\0${address}`) ?? 0) + 1;
    copies.set(`${rule}\0${address}`, copy);
    const browser = BROWSER_KEYS.has(rule);
    const unsure = browser || rule === "generic-api-key" || rule === "jwt";
    const found = finding("secrets", {
      state: unsure ? "recommended" : "must_fix", severity: unsure ? "medium" : "high", confidence: unsure ? "needs_checking" : "likely", key: [rule, stable(address), String(copy)], tool,
      title: browser ? "A Google key is in a public file" : unsure ? "Something that looks like a key is in a public file" : `A secret key is in a public file (${rule})`,
      detail: browser ? "Google makes some keys for use in a browser. Check in the Google Cloud settings that this key works only for your website and only for the services you need. Otherwise replace it." : unsure ? "The rule is general, so it can be wrong. If it is a real key, replace it." : "Treat this key as stolen and replace it now. Abhay did not use it, and saved only its type, place and first characters.",
      evidence: { address, extract: `${masked}, line ${line}` },
    });
    return hash ? { ...found, secretHash: hash } : found;
  });
  return outcome("secrets", findings, { tool });
}

export function checkDns(facts: DnsFacts | { unknown: string }): Outcome {
  const names = ["spf", "dmarc", "dkim", "caa", "dnssec"] as const;
  if ("unknown" in facts) return joinOutcomes(names.map((check) => notTested(check, facts.unknown)));
  const { domain, receivesMail, spf, dmarc, caa, signed } = facts;
  const failed = "The DNS server gave no usable answer.";
  const parts: Outcome[] = [notTested("dkim", "DKIM needs the selector name from your email provider, which Abhay does not know.")];

  if (!spf) parts.push(notTested("spf", failed));
  else {
    const [record = ""] = spf;
    const evidence = { address: domain, ...(record ? { extract: clean(record) } : {}) };
    const problem = (key: string, severity: Severity, title: string, detail: string, state: SiteFindingState = "recommended") => finding("spf", { state, severity, confidence: "confirmed", key: [key], title, detail, evidence });
    parts.push(outcome("spf", [
      ...(spf.length === 0 ? [problem("missing", receivesMail === false ? "low" : "medium", "There is no SPF record", receivesMail === false ? "The domain does not receive email. If it sends none either, add a record that says so." : "Other mail servers cannot check who may send email for this domain.")] : []),
      ...(spf.length > 1 ? [problem("several", "medium", "There are several SPF records", "Only one is allowed. Mail servers ignore all of them now.")] : []),
      ...(/\s\+?all(\s|$)/i.test(record) ? [problem("everyone", "medium", "The SPF record allows everyone to send email in your name", 'Change "+all" to "-all" or "~all".', "must_fix")] : []),
      ...(/\s\?all(\s|$)/i.test(record) ? [problem("neutral", "low", "The SPF record makes no decision", 'Change "?all" to "-all" or "~all".')] : []),
    ]));
  }
  if (!dmarc) parts.push(notTested("dmarc", failed));
  else {
    const [record = ""] = dmarc;
    const policy = /;\s*p\s*=\s*(\w+)/i.exec(record)?.[1]?.toLowerCase();
    const evidence = { address: `_dmarc.${domain}`, ...(record ? { extract: clean(record.replace(/mailto:[^,;\s]+/gi, "mailto:…")) } : {}) };
    const problem = (key: string, severity: Severity, title: string, detail: string) => finding("dmarc", { state: "recommended", severity, confidence: "confirmed", key: [key], title, detail, evidence });
    parts.push(outcome("dmarc", dmarc.length === 0 ? [problem("missing", receivesMail === false ? "low" : "medium", "There is no DMARC record", "Other mail servers do not know what to do with false email from this domain.")]
      : dmarc.length > 1 || !policy ? [problem("invalid", "medium", "The DMARC record does not work", dmarc.length > 1 ? "Only one record is allowed." : "The record has no policy (p=).")]
      : policy === "none" ? [problem("none", "low", "The DMARC record only watches", "With p=none, false email is still delivered. Change it to quarantine or reject when the reports look right.")]
      : []));
  }
  parts.push(caa === undefined ? notTested("caa", failed) : outcome("caa", caa ? [] : [finding("caa", { state: "recommended", severity: "low", confidence: "confirmed", key: ["missing"], title: "Any company may issue a certificate for your domain", detail: "There is no CAA record.", evidence: { address: domain } })]));
  parts.push(signed === undefined ? notTested("dnssec", failed) : outcome("dnssec", signed ? [] : [finding("dnssec", { state: "information", confidence: "confirmed", key: ["missing"], title: "The DNS answers are not signed", detail: "Many safe sites do not use DNSSEC. It is an extra protection.", evidence: { address: domain } })]));
  return joinOutcomes(parts);
}

// ---- Private files, encryption, software and page content ----

export function checkExposedFiles(matches: { id: string; address: string }[], reviewed: ReviewedTemplate[], requests: number, tool: string, problem?: string): Outcome {
  const findings = matches.flatMap(({ id, address }) => {
    const template = reviewed.find((entry) => entry.id === id);
    if (!template) return [];
    return [finding("exposed_files", { state: template.state, severity: template.severity, confidence: "likely", key: [id, address], tool, title: template.title, detail: "Abhay looked only if the file is there, and saved nothing from it.", evidence: { address: clean(address), method: "GET" } })];
  });
  // What was found stays, even when a later part failed. Without a finding, a part is never enough for "passed".
  if (problem && findings.length === 0) return notTested("exposed_files", problem, tool);
  return outcome("exposed_files", findings, { tool, note: problem ? `Not every address could be asked for: ${problem}` : `Abhay asked for a list of ${requests} known addresses. Files with other names can be missed.` });
}

export function checkTls(entries: TestsslEntry[], address: string, tool: string): Outcome {
  const get = (id: string) => entries.filter((entry) => entry.id === id);
  const offered = (id: string) => get(id).some((entry) => /^(?:offered|supported)/i.test(entry.finding.trim()));
  const known = (id: string) => get(id).length > 0;
  const make = (check: "tls" | "certificate", key: string, state: SiteFindingState, severity: Severity | undefined, title: string, detail: string) =>
    finding(check, { state, ...(severity ? { severity } : {}), confidence: "confirmed", key: [key], tool, title, detail, evidence: { address } });

  const tls: SiteFindingResult[] = [];
  const old = [["SSLv2", "SSL 2"], ["SSLv3", "SSL 3"]].filter(([id = ""]) => offered(id)).map(([, name]) => name);
  if (old.length > 0) tls.push(make("tls", "ssl", "must_fix", "high", `The server accepts broken encryption (${old.join(", ")})`, "These versions can be broken. No current browser needs them."));
  const aging = [["TLS1", "TLS 1.0"], ["TLS1_1", "TLS 1.1"]].filter(([id = ""]) => offered(id)).map(([, name]) => name);
  if (aging.length > 0) tls.push(make("tls", "old-tls", "recommended", "medium", `The server accepts old encryption (${aging.join(", ")})`, "Current browsers no longer use these versions. Turn them off, unless you must support very old devices."));
  const weak = [["cipherlist_NULL", "no encryption"], ["cipherlist_aNULL", "no proof of identity"], ["cipherlist_EXPORT", "export methods"], ["cipherlist_LOW", "very short keys"]].filter(([id = ""]) => offered(id)).map(([, name]) => name);
  if (weak.length > 0) tls.push(make("tls", "weak", "must_fix", "high", "The server accepts very weak encryption methods", `Accepted: ${weak.join(", ")}.`));
  if (offered("cipherlist_3DES_IDEA")) tls.push(make("tls", "3des", "recommended", "low", "The server accepts an outdated encryption method (3DES)", "Turn it off. Current browsers do not need it."));
  if (known("FS") && !offered("FS")) tls.push(make("tls", "fs", "recommended", "medium", "Recorded traffic could be read later", "The server offers no forward secrecy. Whoever steals its key can also read older traffic."));
  if (known("TLS1_3") && !offered("TLS1_3")) tls.push(make("tls", "tls13", "information", undefined, "The server does not offer TLS 1.3", "TLS 1.2 is still safe. TLS 1.3 is faster and simpler."));

  const certificate: SiteFindingResult[] = [];
  const chain = get("cert_chain_of_trust");
  const bad = chain.find((entry) => !/^passed/i.test(entry.finding.trim()));
  if (bad) certificate.push(make("certificate", "chain", "must_fix", "high", "Browsers do not trust the certificate", clean(bad.finding, 200)));
  const name = get("cert_trust").find((entry) => /not match/i.test(entry.finding));
  if (name) certificate.push(make("certificate", "name", "must_fix", "high", "The certificate is for another name", "Its names do not include the name of this site."));
  const ends = clean(get("cert_notAfter")[0]?.finding ?? "", 60);
  const expiry = get("cert_expirationStatus")[0];
  if (expiry && /^expired/i.test(expiry.finding.trim())) certificate.push(make("certificate", "expired", "must_fix", "high", "The certificate has expired", `It ended on ${ends}.`));
  else if (expiry && /^(?:medium|high|critical)$/i.test(expiry.severity)) certificate.push(make("certificate", "soon", "recommended", "medium", "The certificate ends soon", `It ends on ${ends}. Check that it is renewed by itself.`));
  if ([...get("cert_keySize"), ...get("cert_signatureAlgorithm")].some((entry) => /^(?:medium|high|critical)$/i.test(entry.severity))) certificate.push(make("certificate", "weak", "must_fix", "medium", "The certificate uses a weak key or signature", "Ask for a new certificate with an RSA key of at least 2048 bits or an EC key."));

  return joinOutcomes([
    known("TLS1_2") && known("cipherlist_NULL") ? outcome("tls", tls, { tool }) : notTested("tls", "testssl.sh gave no complete answer.", tool),
    chain.length > 0 && expiry && get("cert_trust").length > 0 ? outcome("certificate", certificate, { tool }) : notTested("certificate", "testssl.sh gave no complete answer.", tool),
  ]);
}

export function checkTechnologies(names: string[], tool: string): Outcome {
  if (names.length === 0) return outcome("technologies", [], { tool, note: "The start page gives away no known software." });
  return outcome("technologies", [finding("technologies", { state: "information", confidence: "needs_checking", key: ["list"], tool, title: `The start page shows ${names.length} known ${names.length === 1 ? "technology" : "technologies"}`, detail: "The list is a guess from typical signs and can be wrong.", evidence: { address: "/", extract: clean(names.join(", "), 1000) } })], { tool });
}

/** Adds what ZAP found in the downloaded pages. Rules that repeat one of our checks only name ZAP beside our own finding. */
export function checkPageContent(alerts: ZapAlert[], origin: string, tool: string): Outcome & { also: Set<SiteCheckId> } {
  const also = new Set<SiteCheckId>();
  const findings = alerts.flatMap(({ rule, addresses }) => {
    const same = Object.hasOwn(ZAP_SAME, rule) ? ZAP_SAME[rule] : undefined;
    if (same) also.add(same);
    const known = Object.hasOwn(ZAP_RULES, rule) ? ZAP_RULES[rule] : undefined;
    if (!known) return [];
    const paths = [...new Set(addresses.map((address) => URL.parse(address)).filter((url) => url?.origin === origin).map((url) => url?.pathname ?? "/"))].sort();
    return [finding("page_content", { ...known, confidence: "needs_checking", key: [rule], tool, evidence: { address: clean(paths[0] ?? "/"), method: "GET", pages: Math.max(1, paths.length), ...(paths.length > 1 ? { extract: clean(`Also on ${paths.slice(1, 6).join(", ")}`) } : {}) } })];
  });
  return { ...outcome("page_content", findings, { tool }), also };
}

export function checkOwnFiles(report: SiteReport): Outcome {
  const contact = report.securityTxt;
  const maps = report.sourceMaps;
  return joinOutcomes([
    contact === undefined ? notTested("security_txt", "The file could not be asked for.") : outcome("security_txt", contact === "good" ? [] : [
      finding("security_txt", { state: "information", confidence: "confirmed", key: [contact], title: contact === "missing" ? "There is no security.txt" : contact === "expired" ? "The security.txt has expired" : "The security.txt has no end date", detail: contact === "missing" ? "People who find a problem do not know whom to tell." : "Add a new Expires line, so people know that the contact is still right.", evidence: { address: "/.well-known/security.txt", method: "GET" } }),
    ]),
    report.scripts.length === 0 ? notTested("source_maps", "No scripts of the site itself could be read.") : outcome("source_maps", maps.length === 0 ? [] : [
      finding("source_maps", { state: "information", confidence: "confirmed", key: ["public"], title: "The original source code of scripts can be downloaded", detail: `Found for ${maps.length} ${maps.length === 1 ? "script" : "scripts"}. Check that the code holds nothing private.`, evidence: { address: clean(maps[0] ?? ""), method: "GET" } }),
    ]),
  ]);
}
