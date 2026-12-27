import path from "node:path";

/** Files that mostly hold secrets are never sent, whatever they contain. */
const SECRET_FILES = /^(\.env(\..*)?|.*\.(pem|key|p12|pfx|jks|keystore|asc)|id_(rsa|dsa|ecdsa|ed25519).*|\.npmrc|\.netrc|\.pgpass|\.htpasswd|credentials(\.\w+)?|secrets?(\.(json|ya?ml|txt|ini))?|service-?account.*\.json)$/i;

export const isSecretFile = (file: string): boolean => SECRET_FILES.test(path.posix.basename(file));

const SECRET_NAME = String.raw`[\w$.-]*(?:passw(?:or)?d|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|encryption[_-]?key|signing[_-]?key|client[_-]?key|credential|auth[_-]?key|connection[_-]?string)[\w$-]*`;

/** Each pattern has the secret itself in the group named "secret". */
const PATTERNS: readonly RegExp[] = [
  /(?<secret>-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$))/g,
  // Connection strings that include a password.
  /(?<secret>\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"'`]*:[^\s@"'`]+@[^\s"'`]+)/gi,
  // Tokens with a known shape.
  /(?<secret>\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|sk-[\w-]{16,}|[rs]k_(?:live|test)_\w{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{30,}|xox[abeoprs]-[\w-]{10,}|npm_[A-Za-z0-9]{30,}|SG\.[\w-]{16,}\.[\w-]{16,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*))/g,
  /\bBearer\s+(?<secret>[\w.~+/-]{16,}=*)/g,
  // A name such as "password" followed by a text value.
  new RegExp(String.raw`["'\x60]?${SECRET_NAME}["'\x60]?\]?\s*(?::\s*[\w<>|\s[\]]{1,40}?=|[:=]|\|\||\?\?|,)\s*[rbuf]{0,2}(?<quote>"""|\'\'\'|["'\x60])(?<secret>(?:(?!\k<quote>)[^\\\n]|\\.){3,})\k<quote>`, "gi"),
  // A fallback value: process.env.SECRET || "value"
  new RegExp(String.raw`process\.env\.${SECRET_NAME}\s*(?:\|\||\?\?)\s*(?<quote>["'\x60])(?<secret>(?:(?!\k<quote>)[^\\\n]|\\.){3,})\k<quote>`, "gi"),
  // The same in Python: os.environ.get("SIGNING_SALT", "value")
  /\b(?:environ\.get|getenv)\(\s*["'][^"'\n]*(?:key|secret|token|pass|pwd|credential|dsn|salt)[^"'\n]*["']\s*,\s*(?:default\s*=\s*)?[rbuf]{0,2}(?<quote>["'])(?<secret>(?:(?!\k<quote>)[^\\\n]|\\.){3,})\k<quote>/gi,
  /\bhmac\.(?:new|digest)\(\s*[rbuf]{0,2}(?<quote>["'])(?<secret>(?:(?!\k<quote>)[^\\\n]){3,})\k<quote>/g,
  /\bjwt\.(?:encode|decode)\((?:[^()\n]|\([^()\n]*\))*?,\s*[rbuf]{0,2}(?<quote>["'])(?<secret>(?:(?!\k<quote>)[^\\\n]){6,})\k<quote>/g,
  // The second value of functions that take a key.
  /\b(?:sign|verify|createHmac|createCipheriv|createDecipheriv|scryptSync|pbkdf2Sync)\((?:[^()\n]|\([^()\n]*\))*?,\s*(?<quote>["'`])(?<secret>(?:(?!\k<quote>)[^\\\n]){6,})\k<quote>/g,
  // Long random-looking text in quotes.
  /(?<quote>["'`])(?<secret>(?=[^"'`]*\d)(?=[^"'`]*[A-Za-z])[A-Za-z0-9+/_=-]{32,})\k<quote>/g,
];

export interface Redaction {
  text: string;
  /** Share of the text that was removed, from 0 to 1. */
  removedShare: number;
}

const PLACEHOLDER = /\[REDACTED_\d+\]/;

/**
 * Replaces likely secrets with numbered placeholders.
 * One instance is used per AI request, so the same secret always gets the same placeholder.
 */
export class Redactor {
  readonly #placeholders = new Map<string, string>();

  redact(text: string): Redaction {
    let removed = 0;
    let result = text;
    for (const pattern of PATTERNS) {
      result = result.replace(pattern, (...args: unknown[]) => {
        const match = args[0] as string;
        const { secret } = args.at(-1) as { secret: string };
        if (PLACEHOLDER.test(secret)) return match;
        removed += secret.length;
        // Keep the number of lines, so line positions stay correct.
        const replacement = this.#placeholder(secret) + "\n".repeat(secret.split("\n").length - 1);
        const start = match.lastIndexOf(secret);
        return match.slice(0, start) + replacement + match.slice(start + secret.length);
      });
    }
    return { text: result, removedShare: text.length === 0 ? 0 : removed / text.length };
  }

  #placeholder(secret: string): string {
    const existing = this.#placeholders.get(secret);
    if (existing) return existing;
    const placeholder = `[REDACTED_${this.#placeholders.size + 1}]`;
    this.#placeholders.set(secret, placeholder);
    return placeholder;
  }

  /** Puts the original values back. Happens only on this computer, to locate the text of an edit. */
  restore(text: string): string {
    let result = text;
    for (const [secret, placeholder] of this.#placeholders) result = result.replaceAll(placeholder, () => secret);
    return result;
  }

  static hasPlaceholder(text: string): boolean {
    return PLACEHOLDER.test(text);
  }
}
