import { AbhayError } from "@abhay/core";
import { hashSecret } from "@abhay/core/hash";
import { z } from "zod";

const outputSchema = z.array(z.object({ RuleID: z.string().min(1).max(200), StartLine: z.number().int().nonnegative(), File: z.string(), Secret: z.string().min(1), Match: z.string() }));

export interface SiteSecret {
  /** Type of the secret, from the scanner's own list. */
  rule: string;
  file: string;
  line: number;
  /** The first characters only. */
  masked: string;
  /** Keyed hash, only when a key was given. */
  hash?: string;
}

/** Shows just enough to recognize a key in the settings of its service. */
export const maskSecret = (secret: string): string => (secret.length >= 20 && /^[\x21-\x7e]+$/.test(secret) ? `${secret.slice(0, 4)}…` : "") + "(hidden)";

/** Protection against false forms puts a random value in every page. It looks like a key, but is meant to be there. */
const FORM_TOKEN = /csrf|xsrf|nonce|authenticity|captcha|integrity|__viewstate|requestverification/i;

/** Reads Gitleaks' results for the downloaded files. The secrets stay in memory, and no error contains them. */
export function readSiteSecrets(text: string, secretKey?: string): { secrets: SiteSecret[]; hide: (text: string) => string } {
  let parsed: z.infer<typeof outputSchema>;
  try {
    parsed = outputSchema.parse(JSON.parse(text));
  } catch {
    throw new AbhayError("scanner_failed", "The secret scanner returned output that could not be read.");
  }
  const secrets: SiteSecret[] = [];
  const seen = new Set<string>();
  const values: string[] = [];
  for (const { RuleID: rule, StartLine: line, File, Secret, Match } of parsed) {
    const file = /(?:^|\/)((?:page|script)-\d{3}\.(?:html|js))$/.exec(File)?.[1];
    if (!file) throw new AbhayError("scanner_failed", "The secret scanner returned an unknown file.");
    if (Secret.length >= 4) values.push(Secret);
    if (rule === "generic-api-key" && FORM_TOKEN.test(Match)) continue;
    // A script that is on every page is read once, but a key in the page itself can repeat.
    const key = `${rule}\0${Secret}`;
    if (seen.has(key)) continue;
    seen.add(key);
    secrets.push({ rule, file, line, masked: maskSecret(Secret), ...(secretKey ? { hash: hashSecret(secretKey, Secret) } : {}) });
  }
  values.sort((a, b) => b.length - a.length);
  return { secrets, hide: (value) => values.reduce((current, secret) => current.replaceAll(secret, "(hidden)"), value) };
}
