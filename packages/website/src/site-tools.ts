import { readFileSync } from "node:fs";
import path from "node:path";
import { AbhayError, type Severity, type SiteCheckId, type SiteFindingState } from "@abhay/core";
import { z } from "zod";

/** Reads what the outside scanners print. All of it can be influenced by the website, so only known fields and known ids are used. */

const DATA = path.join(import.meta.dirname, "..", "data");
const unreadable = (tool: string): AbhayError => new AbhayError("scanner_failed", `${tool} returned output that could not be read.`);

// ---- Nuclei ----

const reviewedSchema = z.object({
  version: z.string(),
  templates: z.array(z.object({ id: z.string(), requests: z.number().int().positive(), state: z.enum(["must_fix", "recommended", "information"]), severity: z.enum(["critical", "high", "medium", "low"]), title: z.string(), reason: z.string() })),
  leftOut: z.array(z.object({ id: z.string(), reason: z.string() })),
});
export type ReviewedTemplate = z.infer<typeof reviewedSchema>["templates"][number];
export const TEMPLATE_FOLDER = path.join(DATA, "nuclei");
export const loadReviewedTemplates = (): z.infer<typeof reviewedSchema> => reviewedSchema.parse(JSON.parse(readFileSync(path.join(DATA, "nuclei-reviewed.json"), "utf8")));

/** Splits the templates into groups of about `size` requests. Between groups, Abhay looks if the site is still well. */
export function templateGroups(templates: ReviewedTemplate[], size: number): ReviewedTemplate[][] {
  const groups: { requests: number; templates: ReviewedTemplate[] }[] = [];
  for (const template of templates) {
    const last = groups.at(-1);
    if (last && last.requests + template.requests <= size) {
      last.requests += template.requests;
      last.templates.push(template);
    } else groups.push({ requests: template.requests, templates: [template] });
  }
  return groups.map((group) => group.templates);
}

const matchSchema = z.object({ "template-id": z.string(), "matched-at": z.string().max(3000) });
const statsSchema = z.object({ requests: z.coerce.number(), errors: z.coerce.number(), total: z.coerce.number() });

/**
 * `results` are the matches, `log` also has the statistics. Nuclei ends normally even when the site never answered or
 * when it skipped a template with a wrong signature, so the statistics must fit the `expected` templates.
 */
export function readNuclei(results: string, log: string, origin: string, expected: ReviewedTemplate[]): { matches: { id: string; address: string }[]; requests: number; complete: boolean } {
  const lines = (text: string) => text.split("\n").filter((line) => line.startsWith("{"));
  const parse = (line: string): unknown => {
    try {
      return JSON.parse(line);
    } catch {
      throw unreadable("Nuclei");
    }
  };
  const stats = lines(log).flatMap((line) => statsSchema.safeParse(parse(line)).data ?? []).at(-1);
  if (!stats) throw unreadable("Nuclei");
  const matches = lines(results).map((line) => {
    const match = matchSchema.safeParse(parse(line)).data;
    const url = match && URL.parse(match["matched-at"]);
    if (!match || url?.origin !== origin) throw unreadable("Nuclei");
    return { id: match["template-id"], address: url.pathname };
  });
  const planned = expected.reduce((sum, template) => sum + template.requests, 0);
  if (stats.total !== planned) throw new AbhayError("scanner_failed", "Nuclei did not use every reviewed template.");
  // Some templates stop after their first match, so a match can explain missing requests.
  const saved = expected.filter((template) => matches.some((match) => match.id === template.id)).reduce((sum, template) => sum + template.requests - 1, 0);
  return { matches, requests: stats.requests, complete: stats.requests >= planned - saved && stats.errors <= planned / 5 };
}

// ---- testssl.sh ----

const entrySchema = z.object({ id: z.string().max(200), severity: z.string().max(50), finding: z.string().max(100_000) });
const testsslSchema = z.object({ scanResult: z.array(z.record(z.string(), z.union([z.string(), z.array(entrySchema)]))).min(1) });
export type TestsslEntry = z.infer<typeof entrySchema>;

export function readTestssl(text: string): TestsslEntry[] {
  let parsed: z.infer<typeof testsslSchema>;
  try {
    parsed = testsslSchema.parse(JSON.parse(text));
  } catch {
    throw unreadable("testssl.sh");
  }
  // A server with several certificates gets ids such as "cert_trust <cert#2>".
  return parsed.scanResult.flatMap((result) => Object.values(result).flatMap((value) => (Array.isArray(value) ? value : []))).map((entry) => ({ ...entry, id: entry.id.split(" ")[0] ?? "" }));
}

// ---- httpx ----

const httpxSchema = z.object({ tech: z.array(z.string().max(200)).max(200).default([]), failed: z.boolean() });
export function readHttpx(text: string): string[] {
  let result: z.infer<typeof httpxSchema>;
  try {
    result = httpxSchema.parse(JSON.parse(text.trim()));
  } catch {
    throw unreadable("httpx");
  }
  if (result.failed) throw new AbhayError("scanner_failed", "The start page did not answer httpx.");
  return [...new Set(result.tech.map((name) => name.replace(":", " ")))].sort();
}

// ---- ZAP ----

const zapSchema = z.object({
  site: z.array(z.object({ alerts: z.array(z.object({ pluginid: z.string().max(20), instances: z.array(z.object({ uri: z.string().max(5000) })).max(100_000) })).max(2000) })).max(100),
});
export interface ZapAlert {
  rule: string;
  addresses: string[];
}
export function readZap(text: string): ZapAlert[] {
  try {
    return zapSchema.parse(JSON.parse(text)).site.flatMap((site) => site.alerts.map((alert) => ({ rule: alert.pluginid, addresses: alert.instances.map((instance) => instance.uri) })));
  } catch {
    throw unreadable("ZAP");
  }
}

/** ZAP rules that look for the same thing as one of our checks. ZAP is then named beside our result, and nothing is listed twice. */
export const ZAP_SAME: Readonly<Record<string, SiteCheckId>> = {
  "10038": "csp", "10055": "csp", "10020": "framing", "10021": "content_type", "10035": "hsts", "10010": "cookies", "10011": "cookies", "10054": "cookies",
  "10040": "mixed_content", "90003": "integrity", "10017": "integrity", "10003": "libraries", "10036": "versions", "10037": "versions", "10061": "versions", "20020": "end_of_support", "10098": "cors",
};

export interface ZapRule {
  title: string;
  detail: string;
  state: SiteFindingState;
  severity?: Severity;
}
/** ZAP rules that add something. Every other rule is ignored, because it is about style or is wrong too often. */
export const ZAP_RULES: Readonly<Record<string, ZapRule>> = {
  "10115": { title: "A page loads a script from a service that is known to be harmful", detail: "The service (such as polyfill.io) was taken over and sent harmful code. Remove the script now.", state: "must_fix", severity: "critical" },
  "10042": { title: "A form sends its data without encryption", detail: "The page uses https://, but the form sends to an http:// address. Change it to https://.", state: "must_fix", severity: "high" },
  "10041": { title: "A form is shown on a page without encryption", detail: "Someone on the network can change where the form sends its data. Show the page only over https://.", state: "must_fix", severity: "medium" },
  "10105": { title: "The login sends passwords in a weak form", detail: "The server uses Basic or Digest login over an unencrypted connection. Use https://.", state: "must_fix", severity: "high" },
  "10062": { title: "A page may show personal data", detail: "Something looks like a card or identity number. Check if visitors should see it.", state: "recommended", severity: "high" },
  "10099": { title: "A page may show source code", detail: "Part of the page looks like program code of the server. Check the page.", state: "recommended", severity: "medium" },
  "90022": { title: "A page shows an error message with internal details", detail: "Show visitors a short message, and keep the details in your own log.", state: "recommended", severity: "medium" },
  "10023": { title: "A page shows a debug message", detail: "Turn off debug mode on the live site.", state: "recommended", severity: "medium" },
  "10033": { title: "A folder shows a list of its files", detail: "Turn off directory listing in the settings of your server.", state: "recommended", severity: "medium" },
  "10056": { title: "The site gives away a debug token", detail: "Turn off the debug tools of the framework on the live site.", state: "recommended", severity: "medium" },
  "10052": { title: "The site sends debug data to the browser", detail: "Turn off the ChromeLogger header on the live site.", state: "recommended", severity: "medium" },
  "3": { title: "Login numbers are part of page addresses", detail: "Others can see such an address in logs and shared links. Keep the session in a protected cookie.", state: "recommended", severity: "medium" },
  "2": { title: "A page shows an internal network address", detail: "This is not a danger by itself, but visitors do not need it.", state: "information" },
  "10202": { title: "A form may have no protection against false requests (CSRF)", detail: "Abhay found no hidden token in the form. Your framework may protect it in another way, such as SameSite cookies. Forms that change nothing, such as a search, need no protection.", state: "recommended", severity: "low" },
};
