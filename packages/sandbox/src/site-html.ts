/** Finds the few things in a page that the checks need. Self-contained, because it runs inside a scan container. */

export interface PageFacts {
  links: string[];
  scripts: { src: string; integrity: boolean }[];
  /** Addresses of styles and frames. */
  parts: string[];
  metaPolicies: string[];
  generator?: string;
  base?: string;
  passwordField: boolean;
}

const MAX_TAGS = 50_000;
/** The text inside these is not HTML. */
const RAW_TEXT = new Set(["script", "style", "textarea", "title", "noscript", "template"]);
const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", "#38": "&", "#x26": "&", "#39": "'", "#x2f": "/", "#47": "/" };
const decode = (value: string): string => value.replace(/&(#?\w{2,5});/g, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole);
const isSpace = (character: string | undefined): boolean => character !== undefined && /\s/.test(character);

/** Reads the attributes that start at `position`. Returns them and the position after the closing ">". */
function readAttributes(html: string, position: number): { attributes: Map<string, string>; end: number } {
  const attributes = new Map<string, string>();
  let at = position;
  while (at < html.length) {
    while (isSpace(html[at]) || html[at] === "/") at += 1;
    if (at >= html.length || html[at] === ">") break;
    const nameStart = at;
    at += 1;
    while (at < html.length && !isSpace(html[at]) && html[at] !== "=" && html[at] !== ">" && html[at] !== "/") at += 1;
    const name = html.slice(nameStart, at).toLowerCase();
    while (isSpace(html[at])) at += 1;
    let value = "";
    if (html[at] === "=") {
      at += 1;
      while (isSpace(html[at])) at += 1;
      const quote = html[at];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, at + 1);
        const stop = close === -1 ? html.length : close;
        value = html.slice(at + 1, stop);
        at = stop + 1;
      } else {
        const valueStart = at;
        while (at < html.length && !isSpace(html[at]) && html[at] !== ">") at += 1;
        value = html.slice(valueStart, at);
      }
    }
    if (!attributes.has(name)) attributes.set(name, decode(value).trim());
  }
  return { attributes, end: at + 1 };
}

export function readPage(html: string): PageFacts {
  const facts: PageFacts = { links: [], scripts: [], parts: [], metaPolicies: [], passwordField: false };
  // Searching for a closing tag again and again must not become slow on a page that has none.
  const lower = html.toLowerCase();
  const missing = new Set<string>();
  let at = 0;
  for (let count = 0; count < MAX_TAGS; count += 1) {
    at = html.indexOf("<", at);
    if (at === -1) break;
    if (html.startsWith("<!--", at)) {
      const close = html.indexOf("-->", at + 4);
      if (close === -1) break;
      at = close + 3;
      continue;
    }
    const name = /^[a-z][a-z0-9-]*/i.exec(html.slice(at + 1, at + 40))?.[0]?.toLowerCase();
    if (!name) {
      at += 1;
      continue;
    }
    const { attributes, end } = readAttributes(html, at + 1 + name.length);
    at = end;
    const src = attributes.get("src");
    const href = attributes.get("href");
    if (name === "a" || name === "area") {
      if (href) facts.links.push(href);
    } else if (name === "script") {
      if (src) facts.scripts.push({ src, integrity: Boolean(attributes.get("integrity")) });
    } else if (name === "iframe" || name === "frame" || name === "embed") {
      if (src) facts.parts.push(src);
    } else if (name === "link") {
      if (href && /\bstylesheet\b/i.test(attributes.get("rel") ?? "")) facts.parts.push(href);
    } else if (name === "base") {
      if (href) facts.base ??= href;
    } else if (name === "input") {
      if (attributes.get("type")?.toLowerCase() === "password") facts.passwordField = true;
    } else if (name === "meta") {
      const content = attributes.get("content") ?? "";
      if (attributes.get("http-equiv")?.toLowerCase() === "content-security-policy") facts.metaPolicies.push(content);
      if (attributes.get("name")?.toLowerCase() === "generator") facts.generator ??= content;
    }
    if (RAW_TEXT.has(name) && !missing.has(name)) {
      const close = lower.indexOf(`</${name}`, at);
      if (close === -1) {
        // Browsers treat the rest of the page as text then.
        if (name === "script" || name === "style") break;
        missing.add(name);
      } else at = close;
    }
  }
  return facts;
}
