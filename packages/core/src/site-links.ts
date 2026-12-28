import { z } from "zod";
import type { SiteCheckId, SiteEvidence } from "./site-checks.ts";
import type { FindingKind } from "./types.ts";

/** How sure Abhay is that a place in the code causes a problem on the website. */
export const LINK_STRENGTHS = ["confirmed", "likely", "no_match"] as const;
export type LinkStrength = (typeof LINK_STRENGTHS)[number];

const place = z.object({ file: z.string(), startLine: z.number().int().positive(), endLine: z.number().int().positive(), snippet: z.string(), snippetStart: z.number().int().positive() });
export type CodePlace = z.infer<typeof place>;

/** Places in the code that decide what a website sends. Read by a code scan, without running anything. */
export const codeMapSchema = z.object({
  settings: z.array(
    place.extend({
      /**
       * header: sets the header `name`. off: turns the header `name` of Helmet off. cookie: sets the cookie `name`.
       * cors: lets every other website read answers. helmet, app, next-config, hosting: where a missing header belongs.
       */
      kind: z.enum(["header", "off", "cookie", "cors", "helmet", "app", "next-config", "hosting", "source-maps"]),
      name: z.string().optional(),
      value: z.string().optional(),
    }),
  ),
  routes: z.array(place.extend({ method: z.string(), pattern: z.string() })),
  packages: z.array(z.object({ name: z.string(), version: z.string(), file: z.string(), line: z.number().int().positive() })),
  /** Files that the website gives out as they are, by their address. */
  publicFiles: z.array(z.object({ address: z.string(), file: z.string() })),
  /** Every file a user can choose by hand, with its number of lines. */
  files: z.array(z.object({ file: z.string(), lines: z.number().int().positive() })),
});
export type CodeMap = z.infer<typeof codeMapSchema>;
export type CodeSetting = CodeMap["settings"][number];

export interface LinkedFinding {
  id: string;
  kind: FindingKind;
  title: string;
  file: string;
  startLine: number;
  endLine: number;
  secretHash?: string | null;
}
export interface SiteLink {
  strength: LinkStrength;
  reason: string;
  place?: CodePlace;
  /** A finding of the code scan about the same problem. */
  findingId?: string;
}

/** Problems that one header decides. */
const HEADER_OF: Partial<Record<SiteCheckId, string>> = {
  csp: "content-security-policy",
  framing: "x-frame-options",
  content_type: "x-content-type-options",
  referrer: "referrer-policy",
  hsts: "strict-transport-security",
};
export const LINKED_HEADERS: ReadonlySet<string> = new Set([...Object.values(HEADER_OF), "access-control-allow-origin", "set-cookie"]);

/** Checks that the sandbox can repeat on the started app. Only for these can a fix be prepared from a website finding. */
export const APP_CHECKS = ["csp", "framing", "content_type", "referrer", "hsts", "cookies", "cors"] as const satisfies readonly SiteCheckId[];
export const isAppCheck = (check: string): boolean => APP_CHECKS.some((known) => known === check);

/** These belong to a hosting, email or domain provider. */
const ELSEWHERE = new Set<string>(["https", "certificate", "tls", "spf", "dmarc", "dkim", "caa", "dnssec", "end_of_support", "versions", "technologies"]);

/** Names in the list of website libraries that npm spells in another way. */
const NPM_NAMES: Record<string, string> = { angularjs: "angular", "moment.js": "moment", "underscore.js": "underscore", nextjs: "next", "handlebars.js": "handlebars", "ember.js": "ember-source", "backbone.js": "backbone" };

const none = (reason: string): SiteLink => ({ strength: "no_match", reason });
const linked = (strength: "confirmed" | "likely", found: CodePlace, reason: string): SiteLink => {
  const { file, startLine, endLine, snippet, snippetStart } = found;
  return { strength, reason, place: { file, startLine, endLine, snippet, snippetStart } };
};
const linkedTo = (strength: "confirmed" | "likely", finding: LinkedFinding, reason: string): SiteLink => ({ strength, reason, findingId: finding.id, place: { file: finding.file, startLine: finding.startLine, endLine: finding.endLine, snippet: "", snippetStart: finding.startLine } });
const plain = (value: string): string => value.toLowerCase().replace(/\s+/g, " ").trim();

function linkHeader(name: string, seen: string | undefined, { settings }: CodeMap): SiteLink {
  const sets = settings.filter((entry) => entry.kind === "header" && entry.name === name);
  if (seen) {
    const same = sets.filter((entry) => entry.value !== undefined && plain(entry.value) === plain(seen));
    const [only] = same;
    if (only) return linked(same.length === 1 ? "confirmed" : "likely", only, same.length === 1 ? "This line sets exactly the value that the website sends." : `${same.length} places set the value that the website sends. This is the first.`);
    const [first] = sets;
    if (first) return linked("likely", first, "This line sets the header, but Abhay cannot see that it is the value the website sends.");
    return none("The website sends this header, but Abhay did not find where the code sets it. A hosting provider can also add it.");
  }
  const off = settings.find((entry) => entry.kind === "off" && entry.name === name);
  if (off) return linked("confirmed", off, "This setting of Helmet turns the header off.");
  const [set] = sets;
  if (set) return linked("likely", set, "The code sets the header here, but the website does not send it on every page. The newest code may not be online yet, or this part does not run for every page.");
  const helmet = settings.find((entry) => entry.kind === "helmet");
  if (helmet) return linked("likely", helmet, "Helmet sets this header, but the website does not send it on every page. Helmet has to run before the pages, or the newest code is not online yet.");
  const next = settings.find((entry) => entry.kind === "next-config");
  if (next) return linked("likely", next, "Nothing in the code sets this header. With Next.js, it belongs in this file.");
  const apps = settings.filter((entry) => entry.kind === "app");
  const [app] = apps;
  if (app && apps.length === 1) return linked("likely", app, "Nothing in the code sets this header. The app starts here, so it can be set right after this line for every page.");
  if (apps.length > 1) return none(`Nothing in the code sets this header, and the project has ${apps.length} Express apps. Choose the one that is your website.`);
  const hosting = settings.find((entry) => entry.kind === "hosting");
  if (hosting) return linked("likely", hosting, "Nothing in the code sets this header. This file holds the settings of your hosting provider, which can add it.");
  return none("Nothing in the code sets this header, and Abhay did not find where the app starts.");
}

function linkCookie(evidence: SiteEvidence, map: CodeMap): SiteLink {
  const name = /^(.+?): Secure (?:yes|no)/.exec(evidence.extract ?? "")?.[1];
  const sets = map.settings.filter((entry) => entry.kind === "cookie" && entry.name === name);
  const [first] = sets;
  if (first) return linked(sets.length === 1 ? "confirmed" : "likely", first, sets.length === 1 ? "This is the only place that sets a cookie with this name." : `${sets.length} places set a cookie with this name. This is the first.`);
  return none("Abhay did not find where the code sets a cookie with this name. A package or a hosting provider may set it.");
}

function linkCors(map: CodeMap): SiteLink {
  const open = map.settings.filter((entry) => entry.kind === "cors");
  const [first] = open;
  if (first) return linked(open.length === 1 ? "confirmed" : "likely", first, open.length === 1 ? "This setting lets every website read answers, together with login cookies." : `${open.length} places let every website read answers. This is the first.`);
  const set = map.settings.find((entry) => entry.kind === "header" && entry.name === "access-control-allow-origin");
  return set ? linked("likely", set, "This line decides which other websites may read answers.") : none("Abhay did not find a setting for other websites (CORS) in the code. A hosting provider can also add it.");
}

const pathOf = (address: string | undefined): string | undefined => (address?.startsWith("/") ? address.replace(/[?#].*$/, "") : undefined);
const wholeFile = (file: string): CodePlace => ({ file, startLine: 1, endLine: 1, snippet: "", snippetStart: 1 });

/** Turns "/users/:id", "/users/[id]" and "/files/[...rest]" into an expression. More fixed parts make a better match. */
export function matchRoute(pattern: string, path: string): number {
  const parts = pattern.split("/").filter(Boolean);
  const wanted = path.split("/").filter(Boolean);
  let score = 1;
  for (const [index, part] of parts.entries()) {
    if (/^\[{1,2}\.\.\.|^\*|^\{\*/.test(part)) return wanted.length >= index + (part.startsWith("[[") ? 0 : 1) ? score : 0;
    const given = wanted[index];
    if (given === undefined) return 0;
    if (/^:|^\[/.test(part)) score += 1;
    else if (part === given) score += 10;
    else return 0;
  }
  return parts.length === wanted.length ? score : 0;
}

function linkPage(evidence: SiteEvidence, map: CodeMap): SiteLink {
  const path = pathOf(evidence.address);
  if (!path) return none("This problem has no address that belongs to a page.");
  const file = map.publicFiles.find((entry) => entry.address === path);
  if (file) return linked("likely", wholeFile(file.file), "The website gives out this file at the address where Abhay saw the problem.");
  const method = evidence.method ?? "GET";
  const routes = map.routes.map((route) => ({ route, score: route.method === method || route.method === "ALL" ? matchRoute(route.pattern, path) : 0 })).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);
  const [best, second] = routes;
  if (!best) return none("Abhay did not find the code that answers this address.");
  return linked("likely", best.route, second?.score === best.score ? "Several places can answer the address where Abhay saw the problem. This is the first." : "This code answers the address where Abhay saw the problem.");
}

function linkLibrary(title: string, evidence: SiteEvidence, map: CodeMap, findings: readonly LinkedFinding[]): SiteLink {
  const [, component = "", version = ""] = /^(\S+) (\S+) has /.exec(title) ?? [];
  const name = NPM_NAMES[component.toLowerCase()] ?? component.toLowerCase();
  const installed = map.packages.filter((entry) => entry.name.toLowerCase() === name);
  const same = installed.find((entry) => entry.version === version);
  if (same) {
    const known = findings.find((entry) => entry.kind === "package" && entry.title === `Vulnerable package: ${same.name} ${same.version}`);
    const reason = "The lockfile has exactly the version that the website uses.";
    return known ? linkedTo("confirmed", known, reason) : linked("confirmed", { file: same.file, startLine: same.line, endLine: same.line, snippet: "", snippetStart: same.line }, reason);
  }
  const copy = map.publicFiles.find((entry) => entry.address === pathOf(evidence.address));
  if (copy) return linked("confirmed", wholeFile(copy.file), "The website gives out this file, which is a copy of the library.");
  const [other] = installed;
  if (other) return linked("likely", { file: other.file, startLine: other.line, endLine: other.line, snippet: "", snippetStart: other.line }, `The lockfile has version ${other.version}, and the website uses ${version}. The newest code may not be online yet.`);
  return none("The library is not in a lockfile, and Abhay did not find a copy of it in the project.");
}

function linkSecret(finding: SiteFindingToLink, map: CodeMap, findings: readonly LinkedFinding[]): SiteLink {
  const same = finding.secretHash ? findings.filter((entry) => entry.kind === "secret" && entry.secretHash === finding.secretHash) : [];
  const [first] = same;
  if (first) return linkedTo("confirmed", first, "The code scan found the same key here. Abhay compared only a keyed hash, not the key.");
  const file = map.publicFiles.find((entry) => entry.address === pathOf(finding.evidence.address));
  return file ? linked("likely", wholeFile(file.file), "The website gives out this file, but the code scan did not find the same key in it.") : none("The code scan did not find this key. A build tool or a hosting provider may add it.");
}

export interface SiteFindingToLink {
  check: string;
  title: string;
  evidence: SiteEvidence;
  secretHash?: string | null;
}

/** Finds the place in the code that most likely causes a website finding. It only compares, and reads no file. */
export function linkToCode(finding: SiteFindingToLink, map: CodeMap, findings: readonly LinkedFinding[]): SiteLink {
  const { check, evidence, title } = finding;
  if (ELSEWHERE.has(check)) return none("This is decided by your server, hosting provider or domain provider, not by the code of the project.");
  const header = HEADER_OF[check as SiteCheckId];
  if (header) return linkHeader(header, evidence.headers?.find((entry) => entry.name === header)?.value, map);
  if (check === "cors") return linkCors(map);
  if (check === "libraries") return linkLibrary(title, evidence, map, findings);
  if (check === "secrets") return linkSecret(finding, map, findings);
  if (check === "cookies") return linkCookie(evidence, map);
  if (check === "source_maps") {
    const setting = map.settings.find((entry) => entry.kind === "source-maps");
    return setting ? linked("confirmed", setting, "This setting publishes the original source code of the scripts.") : linkPage(evidence, map);
  }
  return linkPage(evidence, map);
}
