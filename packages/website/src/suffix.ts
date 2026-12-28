import { readFileSync } from "node:fs";
import path from "node:path";
import { domainToASCII } from "node:url";
import { AbhayError, type ProofMethod } from "@abhay/core";

/**
 * The Public Suffix List says where one owner's names end and shared names begin.
 * `example.co.uk` is one owner; `co.uk` belongs to no one. `name.github.io` is a shared
 * name on GitHub Pages, where a user cannot set DNS records, so only the file proof works there.
 */
interface Rule {
  /** Labels of the rule, from right to left. A "*" matches any one label. */
  labels: string[];
  exception: boolean;
  /** From the private section of the list, which marks shared hosting. */
  private: boolean;
}

let rules: Map<string, Rule> | undefined;

/**
 * Finds the data file. A bundler (the web app) leaves `import.meta.dirname` undefined, so the web
 * app sets ABHAY_SUFFIX_FILE to the real path; plain Node (worker, tests) uses the folder next door.
 */
function dataFile(): string {
  return process.env.ABHAY_SUFFIX_FILE ?? path.join(import.meta.dirname, "..", "data", "public-suffix-list.dat");
}

function load(): Map<string, Rule> {
  if (rules) return rules;
  const text = readFileSync(dataFile(), "utf8");
  const map = new Map<string, Rule>();
  let isPrivate = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("// ===BEGIN PRIVATE DOMAINS===")) isPrivate = true;
    if (line === "" || line.startsWith("//")) continue;
    const exception = line.startsWith("!");
    const written = exception ? line.slice(1) : line;
    // The list uses Unicode names, but a parsed address always has the ASCII form.
    const body = /^[\x20-\x7e]+$/.test(written) ? written : written.split(".").map((label) => (label === "*" ? label : domainToASCII(label))).join(".");
    const labels = body.split(".").reverse();
    map.set(body, { labels, exception, private: isPrivate });
  }
  rules = map;
  return map;
}

export interface SuffixInfo {
  /** The public-suffix part of the host, such as "co.uk" or "github.io". */
  suffix: string;
  /** Whether the suffix comes from the list's private (shared hosting) section. */
  shared: boolean;
  /** True when the host itself is only a public suffix, which no one can own. */
  isSuffixItself: boolean;
}

/** Finds the public suffix of a host using the loaded list. */
export function suffixInfo(host: string): SuffixInfo {
  const all = load();
  const labels = host.split(".");
  let best: Rule | undefined;
  let bestLength = 0;
  // Try every tail of the host, longest first, and keep the most specific match.
  for (let start = 0; start < labels.length; start += 1) {
    const candidate = labels.slice(start).join(".");
    const direct = all.get(candidate);
    const wildcardParent = all.get(["*", ...labels.slice(start + 1)].join("."));
    const rule = direct ?? wildcardParent;
    if (!rule) continue;
    const length = labels.length - start;
    if (length > bestLength) {
      best = rule;
      bestLength = length;
    }
  }
  // The default rule: the last label is a public suffix.
  let suffixLabels = best && !best.exception ? bestLength : 1;
  // An exception rule removes its leftmost label from the suffix.
  if (best?.exception) suffixLabels = bestLength - 1;
  const suffix = labels.slice(labels.length - suffixLabels).join(".");
  return { suffix, shared: best?.private ?? false, isSuffixItself: suffixLabels >= labels.length };
}

/**
 * Which proof methods a host allows.
 * A bare public suffix such as `co.uk` is refused. A shared name such as `name.github.io`
 * allows only the file proof, because its owner cannot add DNS records there.
 */
export function proofMethodsFor(host: string): ProofMethod[] {
  const info = suffixInfo(host);
  if (info.isSuffixItself) {
    throw new AbhayError("invalid_input", `${host} is a public suffix, not a site that someone owns. Enter a full host, such as shop.${host}.`);
  }
  return info.shared ? ["file"] : ["dns", "file"];
}
