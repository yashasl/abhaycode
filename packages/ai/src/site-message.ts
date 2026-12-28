import { type Confidence, type SiteEvidence, siteCheckInfo } from "@abhay/core";
import { Redactor } from "./redact.ts";

/** What the AI learns about one website finding. The page shows exactly this before the user agrees. */
export interface SiteMessage {
  /** Abhay's own words about this type of problem. */
  check: { title: string; what: string; why: string; fix: string };
  /** Comes from the website or repeats parts of it, so it is never trusted. */
  finding: Record<string, string>;
}

export interface SiteFindingInput {
  check: string;
  state: string;
  confidence: Confidence;
  title: string;
  detail: string;
  evidence: SiteEvidence;
}

const MAX_TEXT = 400;
const MAX_HEADERS = 8;
/** Values of these headers can identify a visitor or open an account. */
const PRIVATE_HEADERS = /^(?:set-cookie|cookie|authorization|proxy-authorization|www-authenticate)$/i;

/** Removes keys, personal data and the name of the site, and keeps the text short. */
function cleaner(host: string): (text: string) => string {
  const redactor = new Redactor();
  const name = host.replace(/^www\./, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (text) =>
    redactor
      .redact(text)
      .text.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[EMAIL]")
      .replace(new RegExp(`(?:[\\w-]+\\.)*${name}`, "gi"), "[THIS SITE]")
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[IP ADDRESS]")
      .replace(/(?:\+?\d[ -]?){9,}/g, "[LONG NUMBER]")
      .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
      .slice(0, MAX_TEXT);
}

/** Selects what is sent. The host, cookies, page bodies and other findings are never part of it. */
export function siteMessage(finding: SiteFindingInput, host: string): SiteMessage {
  const info = siteCheckInfo(finding.check);
  const clean = cleaner(host);
  const { address, method, status, headers = [], extract, pages } = finding.evidence;
  const facts: [string, string | undefined][] = [
    ["title", finding.title],
    ["detail", finding.detail],
    ["result", finding.state],
    ["confidence", finding.confidence],
    ["address", address],
    ["method", method],
    ["status", status?.toString()],
    ["pages with this problem", pages?.toString()],
    ...headers.filter(({ name }) => !PRIVATE_HEADERS.test(name)).slice(0, MAX_HEADERS).map(({ name, value }): [string, string] => [`header ${name}`, value]),
    ["extract", extract],
  ];
  return {
    check: { title: info?.title ?? "Unknown check", what: info?.what ?? "", why: info?.why ?? "", fix: info?.fix ?? "" },
    finding: Object.fromEntries(facts.flatMap(([name, value]) => (value ? [[clean(name), clean(value)]] : []))),
  };
}
