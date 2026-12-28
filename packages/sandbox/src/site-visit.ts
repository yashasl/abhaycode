import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import zlib from "node:zlib";
import type { SitePage, SiteReport } from "@abhay/website";
import { readPage } from "./site-html.ts";
import { Pace } from "./site-pace.ts";
import { readRobots } from "./site-robots.ts";

/**
 * Reads the pages and scripts of the site, one at a time, from inside a scan container. It only sends GET requests,
 * never follows a link or redirect to another host, and saves the bodies for the other checks. The report it
 * prints has no bodies, no cookie values and no values from addresses.
 */

const PAGE_BYTES = 2 * 1024 * 1024;
const SCRIPT_BYTES = 5 * 1024 * 1024;
/** Most bytes saved in one scan, after unpacking. */
const SAVED_BYTES = 100 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const START_SAMPLES = 3;
const CORS_PAGES = 5;
const SOURCE_MAPS = 5;
const SOURCE_MAP_BYTES = 64 * 1024;
/** Limits for the copy of the traffic that the passive scanner reads. */
const TRAFFIC_BYTES = 20 * 1024 * 1024;
const TRAFFIC_ENTRY_BYTES = 1024 * 1024;
const MAX_WAITING = 2000;
const MAX_LISTED = 200;
/** Different values after "?" usually show the same page. */
const VARIANTS_PER_PATH = 3;
/** The start page is measured again after so many requests, because other pages can be slow by nature. */
const MEASURE_EVERY = 10;

const HEADERS = [
  "content-type", "strict-transport-security", "content-security-policy", "content-security-policy-report-only", "x-frame-options",
  "x-content-type-options", "referrer-policy", "server", "x-powered-by", "x-aspnet-version", "x-generator",
];
/** A link can do something, even with GET. These words, as a whole part of an address, are never opened. */
const ACTION = /^(?:(?:log|sign)[-_]?(?:out|off)|delete|remove|destroy|unsubscribe|cancel|confirm|approve|revoke|disable|deactivate|activate|clear|buy|vote|add|add[-_]to[-_]\w+)(?:\.\w+)?$/i;
const OTHER_FILE = /\.(?:7z|avi|avif|bmp|css|csv|docx?|eot|exe|gif|gz|ico|jpe?g|js|json|map|mjs|mov|mp[34]|og[gv]|otf|pdf|png|pptx?|rar|rss|svg|tar|tiff?|ttf|txt|wav|web[mp]|woff2?|xlsx?|xml|zip)$/i;

export interface VisitConfig {
  origin: string;
  host: string;
  userAgent: string;
  requestsPerSecond: number;
  maxPages: number;
  /** After this time, no new request starts. */
  totalMs: number;
  followRobots: boolean;
  madeUpOrigin: string;
  /** Folder for the saved bodies. */
  folder: string;
  /** File for the traffic in the HAR format, for the passive scanner. */
  traffic: string;
  /** Only in the sandbox: tells the app which scheme visitors use in front of it. */
  forwardedProto?: string;
}

interface Answer {
  status: number;
  ms: number;
  headers: http.IncomingHttpHeaders;
  rawHeaders: string[];
  body: Buffer;
  complete: boolean;
  error?: string;
}

/** Hides the values after "?", because they can be private. The "#" part is never sent, and is left out. */
export function maskAddress(url: URL, origin: string): string {
  const query = url.search ? `?${[...new Set([...url.searchParams.keys()].map((key) => `${encodeURIComponent(key.slice(0, 50))}=…`))].slice(0, 20).join("&")}` : "";
  return `${url.origin === origin ? "" : url.origin}${url.pathname}${query}`.slice(0, 2000);
}

export function actionLink(url: URL): boolean {
  const parts = [...url.pathname.split("/"), ...[...url.searchParams].flat()];
  return parts.some((part) => ACTION.test(part));
}

function unpack(body: Buffer, encoding: string | undefined, limit: number): { body: Buffer; complete: boolean } {
  const kind = encoding?.trim().toLowerCase();
  if (!kind || kind === "identity") return { body, complete: true };
  const options = { maxOutputLength: limit };
  try {
    if (kind === "gzip" || kind === "x-gzip" || kind === "deflate") return { body: zlib.unzipSync(body, options), complete: true };
    if (kind === "br") return { body: zlib.brotliDecompressSync(body, options), complete: true };
    if (kind === "zstd") return { body: zlib.zstdDecompressSync(body, options), complete: true };
  } catch {
    // Damaged, cut off, or larger than the limit after unpacking.
  }
  return { body: Buffer.alloc(0), complete: false };
}

function get(url: URL, { userAgent, forwardedProto }: Pick<VisitConfig, "userAgent" | "forwardedProto">, limit: number, origin?: string): Promise<Answer> {
  const started = performance.now();
  return new Promise((resolve) => {
    const failed = (error: string) => resolve({ status: 0, ms: Math.round(performance.now() - started), headers: {}, rawHeaders: [], body: Buffer.alloc(0), complete: false, error });
    const headers = { "user-agent": userAgent, accept: "text/html,application/xhtml+xml,*/*;q=0.8", "accept-encoding": "identity", ...(origin ? { origin } : {}), ...(forwardedProto ? { "x-forwarded-proto": forwardedProto } : {}) };
    const options = { headers, signal: AbortSignal.timeout(TIMEOUT_MS), agent: false as const };
    const read = (response: http.IncomingMessage): void => {
      const chunks: Buffer[] = [];
      let size = 0;
      let cut = false;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > limit) {
          cut = true;
          response.destroy();
        } else chunks.push(chunk);
      });
      response.on("error", () => undefined);
      response.on("close", () => {
        const ms = Math.round(performance.now() - started);
        const { body, complete } = unpack(Buffer.concat(chunks), response.headers["content-encoding"], limit);
        resolve({ status: response.statusCode ?? 0, ms, headers: response.headers, rawHeaders: response.rawHeaders, body, complete: complete && !cut && response.complete });
      });
    };
    // A bad certificate is something to report, not a reason to stop. Nothing secret is sent.
    const request = url.protocol === "https:" ? https.get(url, { ...options, rejectUnauthorized: false }, read) : http.get(url, options, read);
    request.on("error", (error: NodeJS.ErrnoException) => failed(error.code ?? error.name));
  });
}

/** Every value of a header, because a repeated security header changes its meaning. */
function values(raw: string[], name: string): string[] {
  return raw.flatMap((entry, index) => (index % 2 === 1 && raw[index - 1]?.toLowerCase() === name ? [entry.slice(0, 10_000)] : [])).slice(0, 20);
}

/** Keeps the name and settings of a cookie, and never its value. */
export function readCookie(header: string): SitePage["cookies"][number] | undefined {
  const [pair = "", ...settings] = header.split(";").map((part) => part.trim());
  const name = pair.slice(0, pair.indexOf("=")).trim();
  if (!pair.includes("=") || !name) return undefined;
  const has = (wanted: string) => settings.some((setting) => setting.toLowerCase() === wanted);
  const sameSite = settings.find((setting) => /^samesite=/i.test(setting))?.slice(9);
  return { name: name.slice(0, 200), secure: has("secure"), httpOnly: has("httponly"), ...(sameSite ? { sameSite: sameSite.slice(0, 50) } : {}) };
}

export function readSecurityTxt(status: number, type: string, text: string, now: number): NonNullable<SiteReport["securityTxt"]> {
  if (status !== 200 || type.toLowerCase().includes("html")) return "missing";
  if (!/^contact:\s*\S/im.test(text)) return "missing";
  const expires = Date.parse(/^expires:\s*(.+)$/im.exec(text)?.[1]?.trim() ?? "");
  return Number.isNaN(expires) ? "incomplete" : expires < now ? "expired" : "good";
}

/** Writes answers in the HAR format. Only the passive scanner reads this file, and it is deleted with the other downloads. */
function openTraffic(file: string): { add: (url: URL, answer: Answer) => void; close: () => void } {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, '{"log":{"version":"1.2","creator":{"name":"Abhay","version":"2.0"},"entries":[');
  let size = 0;
  let first = true;
  return {
    add(url, answer) {
      const text = answer.body.length > TRAFFIC_ENTRY_BYTES ? "" : answer.body.toString("utf8");
      if (size + text.length > TRAFFIC_BYTES) return;
      const headers = answer.rawHeaders.flatMap((name, index) => (index % 2 === 0 && !/^(?:content-encoding|transfer-encoding|content-length)$/i.test(name) ? [{ name, value: answer.rawHeaders[index + 1] ?? "" }] : []));
      const entry = JSON.stringify({
        startedDateTime: new Date().toISOString(), time: answer.ms, cache: {}, timings: { send: 0, wait: answer.ms, receive: 0 },
        request: { method: "GET", url: url.href, httpVersion: "HTTP/1.1", cookies: [], headers: [{ name: "Host", value: url.host }], queryString: [], headersSize: -1, bodySize: 0 },
        response: { status: answer.status, statusText: http.STATUS_CODES[answer.status] ?? "Unknown", httpVersion: "HTTP/1.1", cookies: [], headers, content: { size: answer.body.length, mimeType: answer.headers["content-type"] ?? "", text }, redirectURL: answer.headers.location ?? "", headersSize: -1, bodySize: answer.body.length },
      });
      appendFileSync(file, (first ? "" : ",") + entry);
      first = false;
      size += entry.length;
    },
    close: () => appendFileSync(file, "]}}"),
  };
}

/** One request to the start page, to see between other tools if the site is still well. */
export async function measureSite(config: Pick<VisitConfig, "origin" | "userAgent">): Promise<{ status: number; ms: number }> {
  const { status, ms } = await get(new URL("/", config.origin), config, PAGE_BYTES);
  return { status, ms };
}

export async function readSite(config: VisitConfig): Promise<SiteReport> {
  const started = performance.now();
  const pace = new Pace(config);
  const report: SiteReport = { pages: [], scripts: [], skipped: [], skippedPages: 0, cors: [], sourceMaps: [], sourceMapsTried: 0, requests: 0 };
  let stopReason: string | undefined;
  let failures = 0;
  let sinceMeasure = 0;
  let saved = 0;
  mkdirSync(config.folder, { recursive: true });
  const traffic = openTraffic(config.traffic);

  const start = new URL("/", config.origin);
  const mask = (url: URL) => maskAddress(url, config.origin);
  const skip = (address: string, reason: string, page = false) => {
    if (page) report.skippedPages += 1;
    if (report.skipped.length < MAX_LISTED && !report.skipped.some((entry) => entry.address === address && entry.reason === reason)) report.skipped.push({ address, reason });
  };
  const sameHost = (url: URL) => url.origin === config.origin;

  /** Sends one request at the allowed speed. Returns nothing when the scan must stop. */
  const ask = async (url: URL, options: { limit?: number; origin?: string; measure?: boolean } = {}): Promise<Answer | undefined> => {
    if (stopReason) return undefined;
    if (report.requests > 0) await new Promise((resolve) => setTimeout(resolve, pace.waitMs));
    if (performance.now() - started > config.totalMs) {
      stopReason = "The scan reached its time limit.";
      return undefined;
    }
    report.requests += 1;
    sinceMeasure = options.measure ? 0 : sinceMeasure + 1;
    const answer = await get(url, config, options.limit ?? PAGE_BYTES, options.origin);
    const busy = answer.status === 429 || answer.status === 503;
    if (answer.status > 0 && (options.measure || busy)) pace.record({ status: answer.status, ms: answer.ms, retryAfter: answer.headers["retry-after"] });
    if (pace.stopReason) stopReason = pace.stopReason;
    return answer;
  };
  /** Two answers in a row that do not come at all mean that the site has a problem. */
  const failed = (answer: Answer): boolean => {
    failures = answer.status === 0 ? failures + 1 : 0;
    if (failures >= 2) stopReason ??= `The site stopped answering (${answer.error ?? "no answer"}).`;
    return answer.status === 0;
  };

  // robots.txt first, because it decides about every other page.
  let allowed = (_path: string) => true;
  let measured = start;
  if (config.followRobots) {
    const robots = await ask(new URL("/robots.txt", config.origin));
    if (robots?.status === 0) return { ...report, stopReason: `The site did not answer (${robots.error ?? "no answer"}).` };
    if (robots && robots.status >= 200 && robots.status < 300) allowed = readRobots(robots.body.toString("utf8"));
    // The standard says that a site whose robots.txt fails must be left alone. A busy site was already counted.
    else if (robots && robots.status >= 500) {
      skip("/", "robots.txt answered with an error, so no page may be read", true);
      allowed = () => false;
    }
    if (!allowed("/")) measured = new URL("/robots.txt", config.origin);
  }

  const save = (file: string, body: Buffer): boolean => {
    if (saved + body.length > SAVED_BYTES) return false;
    saved += body.length;
    writeFileSync(path.join(config.folder, file), body);
    return true;
  };

  // The normal answer time. The first of these answers is also the first page that is checked.
  let first: Answer | undefined;
  for (let sample = 0; sample < START_SAMPLES && !stopReason; sample += 1) {
    const answer = await ask(measured, { measure: true });
    if (answer?.status === 0) {
      stopReason ??= `The site did not answer (${answer.error ?? "no answer"}).`;
      break;
    }
    if (answer?.status !== 429 && answer?.status !== 503) first ??= answer;
  }
  /** Checks if the whole site became slower. One page that is slow by nature says nothing about that. */
  const measureAgain = async (slow: boolean): Promise<void> => {
    if (!slow && sinceMeasure < MEASURE_EVERY) return;
    for (let sample = 0; sample < START_SAMPLES && !stopReason; sample += 1) {
      const answer = await ask(measured, { measure: true });
      if (!answer || failed(answer) || answer.ms < 2 * Math.max(pace.normalMs ?? 0, 100)) return;
    }
  };

  const waiting: URL[] = [];
  const scripts = new Map<string, URL>();
  const known = new Set<string>();
  const variants = new Map<string, number>();
  const plan = (url: URL): void => {
    url.hash = "";
    if (known.has(url.href)) return;
    known.add(url.href);
    if (OTHER_FILE.test(url.pathname)) return;
    const count = (variants.get(url.pathname) ?? 0) + 1;
    variants.set(url.pathname, count);
    if (count > VARIANTS_PER_PATH) return skip(url.pathname, "Several addresses differ only after the question mark, so some were left out", true);
    if (actionLink(url)) return skip(mask(url), "Opening this address may change something", true);
    if (!allowed(url.pathname + url.search)) return skip(mask(url), "robots.txt asks not to read this", true);
    if (waiting.length < MAX_WAITING) waiting.push(url);
    else report.skippedPages += 1;
  };
  if (allowed("/")) plan(new URL(start));
  else skip("/", "robots.txt asks not to read this", true);

  const addPage = (url: URL, answer: Answer): void => {
    const headers: Record<string, string[]> = {};
    for (const name of HEADERS) {
      const found = values(answer.rawHeaders, name);
      if (found.length > 0) headers[name] = found;
    }
    traffic.add(url, answer);
    const type = headers["content-type"]?.[0]?.toLowerCase() ?? "";
    const html = type.includes("html") || (type === "" && /^\s*<(?:!doctype|html)/i.test(answer.body.toString("latin1", 0, 200)));
    const page: SitePage = {
      address: mask(url), status: answer.status, html, headers,
      cookies: values(answer.rawHeaders, "set-cookie").flatMap((header) => readCookie(header) ?? []),
      metaPolicies: [], passwordField: false, outsideScripts: [], insecureParts: [],
    };
    report.pages.push(page);
    const { location } = answer.headers;
    if (location && answer.status >= 300 && answer.status < 400) {
      const target = URL.parse(location, url);
      if (target) {
        page.location = maskAddress(target, config.origin);
        if (sameHost(target)) plan(target);
        else skip(maskAddress(target, config.origin), "A redirect to another host is never followed");
      }
      return;
    }
    if (!html) return;
    if (!answer.complete) skip(page.address, "The page was too large, too slow or damaged, so only a part was read");
    const text = answer.body.toString("utf8");
    const facts = readPage(text);
    const file = `page-${String(report.pages.length).padStart(3, "0")}.html`;
    if (save(file, answer.body)) page.file = file;
    page.metaPolicies = facts.metaPolicies.slice(0, 20).map((policy) => policy.slice(0, 10_000));
    page.passwordField = facts.passwordField;
    if (facts.generator) page.generator = facts.generator.slice(0, 200);
    const base = (facts.base ? URL.parse(facts.base, url) : undefined) ?? url;
    const insecure = (target: URL) => {
      if (url.protocol === "https:" && target.protocol === "http:" && page.insecureParts.length < 500) page.insecureParts.push(maskAddress(target, config.origin));
    };
    for (const { src, integrity } of facts.scripts) {
      const target = URL.parse(src, base);
      if (!target || !/^https?:$/.test(target.protocol)) continue;
      insecure(target);
      target.hash = "";
      if (sameHost(target)) scripts.set(target.href, target);
      else if (page.outsideScripts.length < 500) page.outsideScripts.push({ address: maskAddress(target, config.origin), integrity });
    }
    for (const part of facts.parts) {
      const target = URL.parse(part, base);
      if (target) insecure(target);
    }
    for (const link of facts.links) {
      const target = URL.parse(link, base);
      if (target && sameHost(target)) plan(target);
    }
  };

  while (waiting.length > 0 && report.pages.length < config.maxPages && !stopReason) {
    const url = waiting.shift();
    if (!url) break;
    const answer = url.href === start.href && first ? first : await ask(url);
    if (!answer) break;
    if (failed(answer)) {
      skip(mask(url), "The page did not answer", true);
      continue;
    }
    if (answer.status === 429 || answer.status === 503) {
      skip(mask(url), "The site was too busy", true);
      continue;
    }
    addPage(url, answer);
    await measureAgain(answer.ms >= 2 * Math.max(pace.normalMs ?? 0, 100) && sinceMeasure > 3);
  }
  report.skippedPages += waiting.length;
  if (waiting.length > 0) for (const url of waiting.slice(0, 20)) skip(mask(url), stopReason ? "The scan stopped before this page" : "The scan reached its limit of pages");

  const maps: { address: string; map: URL }[] = [];
  let number = 0;
  for (const url of scripts.values()) {
    const address = mask(url);
    if (stopReason) skip(address, "The scan stopped before this script");
    else if (number >= config.maxPages) skip(address, "The scan reached its limit of scripts");
    else if (!allowed(url.pathname + url.search)) skip(address, "robots.txt asks not to read this");
    else {
      const answer = await ask(url, { limit: SCRIPT_BYTES });
      if (!answer) continue;
      if (failed(answer) || answer.status !== 200) {
        skip(address, "The script did not answer normally");
        continue;
      }
      const file = `script-${String((number += 1)).padStart(3, "0")}.js`;
      if (!save(file, answer.body)) skip(address, "The scan reached its limit for saved files");
      else {
        report.scripts.push({ address, file, complete: answer.complete });
        traffic.add(url, answer);
        const named = /\/\/[#@]\s*sourceMappingURL=([^\s'"]{1,500})\s*$/.exec(answer.body.toString("latin1", Math.max(0, answer.body.length - 1000)))?.[1];
        const map = named && !named.startsWith("data:") ? URL.parse(named, url) : null;
        if (map && sameHost(map)) maps.push({ address, map });
        if (!answer.complete) skip(address, "The script was too large, too slow or damaged, so only a part was read");
      }
      await measureAgain(false);
    }
  }
  for (const address of new Set(report.pages.flatMap((page) => page.outsideScripts.map((script) => script.address)))) skip(address, "The script is on another host. Only its address was checked");

  if (allowed("/")) {
    const other = new URL("/", `${start.protocol === "https:" ? "http" : "https"}://${start.host}`);
    const answer = await ask(other);
    if (answer) {
      const target = answer.headers.location ? URL.parse(answer.headers.location, other) : null;
      report.otherScheme = { address: other.origin + "/", status: answer.status, ...(target ? { location: `${target.origin}${target.pathname}`.slice(0, 2000) } : {}) };
    }
  }
  const pages = report.pages.filter((page) => page.status < 300 && !page.address.includes("?")).slice(0, CORS_PAGES);
  for (const page of pages) {
    const answer = await ask(new URL(page.address, config.origin), { origin: config.madeUpOrigin });
    if (!answer) break;
    if (failed(answer)) continue;
    const allowOrigin = answer.headers["access-control-allow-origin"];
    report.cors.push({ address: page.address, status: answer.status, ...(allowOrigin ? { allowOrigin: allowOrigin.slice(0, 1000) } : {}), allowCredentials: answer.headers["access-control-allow-credentials"]?.trim() === "true" });
  }
  for (const { address, map } of maps.slice(0, SOURCE_MAPS)) {
    if (!allowed(map.pathname + map.search)) continue;
    const answer = await ask(map, { limit: SOURCE_MAP_BYTES });
    if (!answer || failed(answer)) continue;
    report.sourceMapsTried += 1;
    if (answer.status === 200 && /"(?:sources|mappings)"\s*:/.test(answer.body.toString("latin1"))) report.sourceMaps.push(address);
  }
  const contact = new URL("/.well-known/security.txt", config.origin);
  if (allowed(contact.pathname)) {
    const answer = await ask(contact, { limit: SOURCE_MAP_BYTES });
    if (answer && answer.status > 0 && answer.status < 500 && answer.status !== 429) report.securityTxt = readSecurityTxt(answer.status, answer.headers["content-type"] ?? "", answer.body.toString("utf8"), Date.now());
  }
  traffic.close();
  return { ...report, ...(pace.normalMs === undefined ? {} : { normalMs: pace.normalMs }), ...(stopReason ? { stopReason } : {}) };
}

if (import.meta.main) {
  const config = JSON.parse(process.env.VISIT_CONFIG ?? "{}") as VisitConfig;
  console.log(JSON.stringify(process.argv[2] === "measure" ? await measureSite(config) : await readSite(config)));
}
