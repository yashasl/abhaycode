import { createHash, createHmac } from "node:crypto";

export function sha256(text: string | Uint8Array): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * Recognizes the same secret in the code and on the website. Without the key, which stays in Abhay's data folder,
 * nobody can test guesses against it.
 */
export const hashSecret = (key: string, secret: string): string => createHmac("sha256", key).update(secret).digest("hex");

/** Removes whitespace differences and blank lines, so reformatting does not change a fingerprint. */
export function normalizeCode(lines: readonly string[]): string {
  return lines
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line !== "")
    .join("\n");
}

export const hashParts = (...parts: string[]): string => sha256(JSON.stringify(parts)).slice(0, 32);

export interface FingerprintInput {
  rule: string;
  file: string;
  lines: readonly string[];
  startLine: number;
  endLine: number;
}

/** Combines the rule, file and nearby code. Line numbers are not part of it. */
export function fingerprint({ rule, file, lines, startLine, endLine }: FingerprintInput): string {
  const nonBlank = (line: string): boolean => line.trim() !== "";
  const before = lines.slice(0, startLine - 1).filter(nonBlank).slice(-2);
  const after = lines.slice(endLine).filter(nonBlank).slice(0, 2);
  return hashParts(rule, file, normalizeCode([...before, ...lines.slice(startLine - 1, endLine), ...after]));
}

export function matchHash({ rule, file, lines, startLine, endLine }: FingerprintInput): string {
  return hashParts(rule, file, normalizeCode(lines.slice(startLine - 1, endLine)));
}
