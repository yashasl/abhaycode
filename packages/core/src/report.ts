import { showHiddenCharacters } from "./text.ts";
import { SEVERITIES, type Severity } from "./types.ts";

/** One problem in a saved report. It has the place, but never code or a found secret. */
export interface ReportItem {
  title: string;
  source: "code" | "website";
  where: string;
  /** Not set for information. */
  severity?: Severity;
  detail: string;
  why?: string;
  fix?: string;
  /** How sure Abhay is. */
  confidence?: string;
}

/** Everything a saved report shows. Titles, details and places can come from a scanned project or website. */
export interface Report {
  name: string;
  /** When the report was made, in words. */
  date: string;
  items: ReportItem[];
  /** Which scans the results come from, and what each one read. */
  sources: string[];
  /** What changed on the websites since the scan before. */
  changes?: string[];
  /** Checks that could not be done, with the reason. */
  notTested: string[];
  /** Problems that are not in the list, such as dismissed ones. */
  leftOut: string[];
}

export const REPORT_FORMATS = ["html", "md"] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export const REPORT_NOTICE = "Automatic checks can miss problems and can be wrong. This report does not mean that everything else is secure. It names weak places, so share it only with people you trust.";
export const NOTHING_FOUND = "Abhay found no open problems in the checks it ran. This does not mean that everything is secure.";

const LABELS: Record<Severity, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };
export const severityLabel = (severity: Severity | undefined): string => (severity ? LABELS[severity] : "Information");

/** The most severe first, and information last. Items of one severity keep their order. */
export function sortItems(items: readonly ReportItem[]): ReportItem[] {
  const rank = ({ severity }: ReportItem) => (severity ? SEVERITIES.indexOf(severity) : SEVERITIES.length);
  return items.toSorted((a, b) => rank(a) - rank(b));
}

/** For example "1 critical, 2 medium". */
export function countSeverities(items: readonly ReportItem[]): string {
  const counts = [...SEVERITIES, undefined].flatMap((severity) => {
    const number = items.filter((item) => item.severity === severity).length;
    return number > 0 ? [`${number} ${severityLabel(severity).toLowerCase()}`] : [];
  });
  return counts.join(", ") || "none";
}

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Text of a website or a project is shown exactly as it is, and can never become part of the page. */
export const escapeHtml = (text: string): string => showHiddenCharacters(text).replace(/[&<>"']/g, (character) => ENTITIES[character] ?? "");

const STYLE = `
:root { color-scheme: light; }
body { margin: 0 auto; max-width: 50rem; padding: 2rem 1.25rem; font: 1rem/1.6 system-ui, sans-serif; color: #1a2421; background: #fff; }
h1 { font-size: 1.75rem; line-height: 1.25; margin: 0; } h2 { font-size: 1.25rem; margin: 2.5rem 0 .75rem; } h3 { font-size: 1.05rem; margin: 0; }
h1, h3, p, li, code { overflow-wrap: anywhere; } p { margin: .5rem 0 0; } code { font: .9em ui-monospace, monospace; }
article { border: 1px solid #cfd8d4; border-left-width: 6px; border-radius: 6px; padding: 1rem; margin-top: 1rem; break-inside: avoid; }
.critical { border-left-color: #8f0b2e; } .high { border-left-color: #b23c00; } .medium { border-left-color: #8a5a00; } .low { border-left-color: #35557f; } .information { border-left-color: #66736e; }
.soft { color: #55635e; } .notice { border: 1px solid #cfd8d4; border-radius: 6px; padding: .25rem 1rem 1rem; margin-top: 1.5rem; }
@media print { body { padding: 0; } }`;

/** One file that opens in every browser and can be printed. It loads nothing, runs nothing and links to nothing. */
export function reportToHtml(report: Report): string {
  const e = escapeHtml;
  const items = sortItems(report.items);
  const list = (title: string, entries: readonly string[]) => (entries.length > 0 ? `<h2>${title}</h2>\n<ul>\n${entries.map((entry) => `<li>${e(entry)}</li>`).join("\n")}\n</ul>\n` : "");
  const line = (label: string, text: string | undefined) => (text ? `<p><strong>${label}:</strong> ${e(text)}</p>\n` : "");
  const article = (item: ReportItem) =>
    `<article class="${item.severity ?? "information"}">\n<h3>${e(item.title)}</h3>\n<p class="soft">${severityLabel(item.severity)} · ${item.source === "code" ? "Code" : "Website"} · <code>${e(item.where)}</code></p>\n<p>${e(item.detail)}</p>\n${line("Why it matters", item.why)}${line("How to fix it", item.fix)}${line("How sure", item.confidence)}</article>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Security report: ${e(report.name)}</title>
<style>${STYLE}
</style>
</head>
<body>
<h1>Security report: ${e(report.name)}</h1>
<p class="soft">Made with Abhay on ${e(report.date)}</p>
<p><strong>Open results:</strong> ${countSeverities(items)}</p>
<div class="notice"><p>${e(REPORT_NOTICE)}</p></div>
<h2>Results</h2>
${items.length > 0 ? items.map(article).join("\n") : `<p>${e(NOTHING_FOUND)}</p>`}
${list("Since the scan before", report.changes ?? [])}${list("Could not be checked", report.notTested)}${list("Not in this list", report.leftOut)}${list("Where these results come from", report.sources)}</body>
</html>
`;
}

/** Characters that mean something in Markdown are escaped, so a website cannot add links, images or HTML. */
export const escapeMarkdown = (text: string): string =>
  showHiddenCharacters(text)
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_[\]<>|~&]/g, "\\$&")
    // Many programs turn plain addresses into links.
    .replace(/:\/\//g, "\\://")
    .replace(/\bwww\./gi, (start) => `${start.slice(0, -1)}\\.`)
    // At the start of a line, these make a heading or a list.
    .replace(/^[-+=#]/, "\\$&")
    .replace(/^(\d+)([.)])/, "$1\\$2");

/** The same report as text, for example for an issue or a note next to the code. */
export function reportToMarkdown(report: Report): string {
  const e = escapeMarkdown;
  const items = sortItems(report.items);
  const line = (label: string, text: string | undefined) => (text ? [`**${label}:** ${e(text)}`, ""] : []);
  const list = (title: string, entries: readonly string[]) => (entries.length > 0 ? [`## ${title}`, "", ...entries.map((entry) => `- ${e(entry)}`), ""] : []);
  return [
    `# Security report: ${e(report.name)}`, "",
    `Made with Abhay on ${e(report.date)}`, "",
    `**Open results:** ${countSeverities(items)}`, "",
    `> ${REPORT_NOTICE}`, "",
    "## Results", "",
    ...(items.length === 0 ? [NOTHING_FOUND, ""] : []),
    ...items.flatMap((item, index) => [
      `### ${index + 1}. ${e(item.title)}`, "",
      `${severityLabel(item.severity)}, ${item.source === "code" ? "code" : "website"}, ${e(item.where)}`, "",
      e(item.detail), "",
      ...line("Why it matters", item.why), ...line("How to fix it", item.fix), ...line("How sure", item.confidence),
    ]),
    ...list("Since the scan before", report.changes ?? []), ...list("Could not be checked", report.notTested), ...list("Not in this list", report.leftOut), ...list("Where these results come from", report.sources),
  ].join("\n");
}
