import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { AbhayError, type Finding, FINDING_KINDS, type ScanResult, SEVERITIES, type Severity, showHiddenCharacters } from "@abhay/core";
import { fingerprint, isSafeRelativePath, matchHash, readProjectFile, sha256 } from "@abhay/core/node";
import { z } from "zod";

const position = z.object({ line: z.number().int().positive() });

const outputSchema = z.object({
  version: z.string(),
  results: z.array(
    z.object({
      check_id: z.string().min(1),
      path: z.string().min(1),
      start: position,
      end: position,
      extra: z.object({
        message: z.string(),
        severity: z.string(),
        metadata: z.object({ title: z.string().optional(), level: z.string().optional() }).loose().default({}),
      }),
    }),
  ),
  errors: z.array(z.object({ level: z.string(), message: z.string().optional(), path: z.string().optional() })),
  paths: z.object({ scanned: z.array(z.string()) }),
});

const FALLBACK_SEVERITY: Record<string, Severity> = { CRITICAL: "critical", ERROR: "high", HIGH: "high", WARNING: "medium", MEDIUM: "medium", INFO: "low", LOW: "low" };
export const CONTEXT_LINES = 5;

/** Reads the JSON of a scanner. Errors never contain the output, because it can include secrets. */
export function parseOutput<T>(text: string, schema: z.ZodType<T>, scanner: string): T {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new AbhayError("scanner_failed", `The ${scanner} returned output that could not be read.`);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new AbhayError("scanner_failed", `The ${scanner} returned output in an unexpected format.`);
  return parsed.data;
}

/** Sorts findings, most severe first and the project's own code before its packages, and makes every fingerprint unique. */
export function orderFindings(findings: Finding[]): Finding[] {
  const sorted = findings.toSorted(
    (a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || FINDING_KINDS.indexOf(a.kind) - FINDING_KINDS.indexOf(b.kind) || a.file.localeCompare(b.file) || a.startLine - b.startLine || a.rule.localeCompare(b.rule),
  );
  // Identical code can appear twice in one file, so the copies are numbered.
  const copies = new Map<string, number>();
  return sorted.map((finding) => {
    const count = (copies.get(finding.fingerprint) ?? 0) + 1;
    copies.set(finding.fingerprint, count);
    return count > 1 ? { ...finding, fingerprint: sha256(`${finding.fingerprint}:${count}`).slice(0, 32) } : finding;
  });
}

/** Checks Semgrep's JSON and turns it into the platform's own format. */
export async function convertSemgrepOutput(
  text: string,
  options: { rulesVersion: string; read: (file: string) => Promise<string> },
): Promise<ScanResult> {
  const fail = (message: string, cause?: unknown): never => {
    throw new AbhayError("scanner_failed", message, { cause });
  };
  const output = parseOutput(text, outputSchema, "code scanner");

  // Errors without a file are problems with the scan itself, such as an invalid rule.
  const fatal = output.errors.find((error) => error.level === "error" && !error.path);
  if (fatal) return fail("The scanner reported an error and did not finish.", new Error(fatal.message));

  const files = new Map<string, string[]>();
  const findings: Finding[] = [];
  const seen = new Set<string>();
  for (const result of output.results) {
    const file = path.posix.normalize(result.path);
    const { line: startLine } = result.start;
    const { line: endLine } = result.end;
    if (!isSafeRelativePath(file) || endLine < startLine) return fail("The scanner returned an invalid file location.");
    let lines = files.get(file);
    if (!lines) {
      lines = (await options.read(file)).split("\n");
      files.set(file, lines);
    }
    if (endLine > lines.length) return fail("The scanner returned a line that does not exist.");

    const rule = result.check_id.split(".").at(-1) ?? result.check_id;
    // One rule can match several parts of the same line.
    const key = `${rule}\0${file}\0${startLine}\0${endLine}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const level = result.extra.metadata.level;
    const location = { rule, file, lines, startLine, endLine };
    const snippetStart = Math.max(1, startLine - CONTEXT_LINES);
    findings.push({
      kind: "code",
      rule,
      title: result.extra.metadata.title ?? rule,
      severity: SEVERITIES.find((s) => s === level) ?? FALLBACK_SEVERITY[result.extra.severity.toUpperCase()] ?? "medium",
      message: result.extra.message,
      file,
      startLine,
      endLine,
      fingerprint: fingerprint(location),
      matchHash: matchHash(location),
      snippet: showHiddenCharacters(lines.slice(snippetStart - 1, endLine + CONTEXT_LINES).join("\n")),
      snippetStart,
    });
  }

  return {
    scannerVersion: `Semgrep ${output.version}`,
    rulesVersion: options.rulesVersion,
    findings: orderFindings(findings),
    unparsedFiles: [...new Set(output.errors.flatMap((error) => (error.path ? [path.posix.normalize(error.path)] : [])))].sort(),
    filesScanned: output.paths.scanned.length,
    warnings: [],
  };
}

/** Reads from the overlay folder first, then from the project. */
export const projectReader =
  (root: string, overlay?: string) =>
  async (file: string): Promise<string> => {
    if (overlay) {
      try {
        return await readProjectFile(overlay, file);
      } catch {
        // Not part of the overlay.
      }
    }
    return readProjectFile(root, file);
  };

export async function hashRules(folder: string): Promise<string> {
  const names = (await readdir(folder)).filter((name) => name.endsWith(".yaml")).sort();
  const parts = await Promise.all(names.map(async (name) => `${name}\0${await readFile(path.join(folder, name), "utf8")}`));
  return `abhay-rules-${sha256(parts.join("\0")).slice(0, 12)}`;
}
