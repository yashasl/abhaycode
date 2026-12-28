/** Reads robots.txt the way RFC 9309 describes. Self-contained, because it runs inside a scan container. */

interface Rule {
  allow: boolean;
  pattern: string;
}

const MAX_LINES = 5000;

/** Matches a pattern with "*" and a closing "$", without regular expressions, so a bad file cannot make it slow. */
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split("*");
  const first = parts[0] ?? "";
  if (!path.startsWith(first)) return false;
  let at = first.length;
  for (const [index, part] of parts.slice(1).entries()) {
    const last = index === parts.length - 2;
    if (last && anchored) return path.length - part.length >= at && path.endsWith(part);
    const found = path.indexOf(part, at);
    if (found === -1) return false;
    at = found + part.length;
  }
  return !anchored || at === path.length;
}

/** Returns a function that says whether Abhay may read a path. A group for "abhay" goes before the general one. */
export function readRobots(text: string): (path: string) => boolean {
  const own: Rule[] = [];
  const general: Rule[] = [];
  let hasOwn = false;
  let targets: Rule[][] = [];
  let readingAgents = false;
  for (const raw of text.split(/\r\n|\r|\n/).slice(0, MAX_LINES)) {
    const line = (raw.split("#")[0] ?? "").trim();
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!readingAgents) targets = [];
      readingAgents = true;
      if (value === "*") targets.push(general);
      else if (/^abhay(?![a-z_-])/i.test(value)) {
        hasOwn = true;
        targets.push(own);
      }
    } else if (key === "allow" || key === "disallow") {
      readingAgents = false;
      if (value) for (const target of targets) target.push({ allow: key === "allow", pattern: value });
    }
  }
  const rules = hasOwn ? own : general;
  return (path) => {
    let best: Rule | undefined;
    for (const rule of rules) {
      if (!matches(rule.pattern, path)) continue;
      // The longest pattern decides. When both are as long, "allow" does.
      if (!best || rule.pattern.length > best.pattern.length || (rule.pattern.length === best.pattern.length && rule.allow)) best = rule;
    }
    return best?.allow ?? true;
  };
}
