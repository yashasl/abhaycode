import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { AbhayError, type Finding, SEVERITIES, type Severity, showHiddenCharacters } from "@abhay/core";
import { hashParts, isSafeRelativePath } from "@abhay/core/node";
import { z } from "zod";
import { parseOutput } from "./convert.ts";

/** Lockfiles name the exact version of each package. The value is the format name that OSV-Scanner uses. */
const LOCKFILES: Record<string, string> = {
  "package-lock.json": "package-lock.json",
  "npm-shrinkwrap.json": "package-lock.json",
  "yarn.lock": "yarn.lock",
  "pnpm-lock.yaml": "pnpm-lock.yaml",
  "requirements.txt": "requirements.txt",
  "poetry.lock": "poetry.lock",
  "Pipfile.lock": "Pipfile.lock",
  "uv.lock": "uv.lock",
};
/** Folders with installed packages. They are not part of the project. */
const INSTALLED = ["node_modules", "site-packages"];
/** Shows which package needs another one. */
const WHO_NEEDS: Record<string, string> = { npm: "npm ls", PyPI: "pip show" };
const SHOWN_PROBLEMS = 5;

export interface Lockfile {
  file: string;
  format: string;
}

/** Finds the lockfiles of a project, without following symbolic links. */
export async function findLockfiles(root: string): Promise<Lockfile[]> {
  const found: Lockfile[] = [];
  const visit = async (folder: string): Promise<void> => {
    const entries: Dirent[] = await readdir(path.join(root, folder), { withFileTypes: true });
    for (const entry of entries) {
      const file = path.posix.join(folder, entry.name);
      if (entry.isDirectory() && !INSTALLED.includes(entry.name) && entry.name !== ".git") await visit(file);
      const format = LOCKFILES[entry.name];
      if (entry.isFile() && format && isSafeRelativePath(file)) found.push({ file, format });
    }
  };
  await visit("");
  return found.sort((a, b) => a.file.localeCompare(b.file));
}

/** The packages in a requirements.txt file, and in the files it includes, that have no exact version. */
export async function findUnpinned(file: string, read: (file: string) => Promise<string>, seen = new Set<string>()): Promise<string[]> {
  seen.add(file);
  const found: string[] = [];
  const text = (await read(file)).replace(/\\\r?\n/g, " ");
  for (const line of text.split("\n").map((part) => part.replace(/(^|\s)#.*/, "").trim())) {
    const included = /^(?:-r|--requirement)[\s=]*(\S+)/.exec(line)?.[1];
    if (included) {
      const next = path.posix.join(path.posix.dirname(file), included);
      if (seen.has(next)) continue;
      if (isSafeRelativePath(next)) found.push(...(await findUnpinned(next, read, seen).catch(() => [included])));
      else found.push(included);
    } else if (/^(-e|--editable)\b/.test(line) || (line !== "" && !line.startsWith("-") && !/^[\w.-]+\s*(\[[^\]]*\])?\s*={2,3}\s*[^\s*,;]+\s*(;|--|$)/.test(line))) {
      found.push(/^\w[\w.-]*/.exec(line)?.[0] ?? line);
    }
  }
  return found;
}

const problemSchema = z.object({
  id: z.string().min(1),
  summary: z.string().default(""),
  database_specific: z.object({ severity: z.string().optional().catch(undefined) }).loose().optional(),
  affected: z
    .array(
      z.object({
        package: z.object({ name: z.string(), ecosystem: z.string() }).optional(),
        ranges: z.array(z.object({ events: z.array(z.object({ fixed: z.string().optional() }).loose()) })).default([]),
      }),
    )
    .default([]),
});
const outputSchema = z.object({
  results: z
    .array(
      z.object({
        source: z.object({ path: z.string() }),
        packages: z.array(
          z.object({
            package: z.object({ name: z.string().min(1).max(300), version: z.string().max(200), ecosystem: z.string() }),
            vulnerabilities: z.array(problemSchema).default([]),
            groups: z.array(z.object({ ids: z.array(z.string()), max_severity: z.string().default("") })).default([]),
          }),
        ),
      }),
    )
    .nullable(),
});
type Problem = z.infer<typeof problemSchema>;

const numbers = (version: string): number[] => (/^\D*(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(version)?.slice(1) ?? []).map((part) => Number(part || 0));
/** Compares the three main numbers of two versions. */
export function compareVersions(a: string, b: string): number {
  const [left, right] = [numbers(a), numbers(b)];
  return [0, 1, 2].map((index) => (left[index] ?? 0) - (right[index] ?? 0)).find((difference) => difference !== 0) ?? 0;
}

/** Python treats "Flask_Cors" and "flask-cors" as the same package. */
const pythonName = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, "-");

/** The first version after the installed one in which this problem is fixed. */
function fixedVersion(problem: Problem, { name, version, ecosystem }: { name: string; version: string; ecosystem: string }): string | undefined {
  return problem.affected
    .filter(({ package: item }) => item?.ecosystem === ecosystem && (item.name === name || (ecosystem === "PyPI" && pythonName(item.name) === pythonName(name))))
    .flatMap((affected) => affected.ranges.flatMap((range) => range.events.flatMap((event) => event.fixed ?? [])))
    .filter((fixed) => compareVersions(fixed, version) > 0)
    .sort(compareVersions)[0];
}

const NAMED: Record<string, Severity> = { CRITICAL: "critical", HIGH: "high", MODERATE: "medium", MEDIUM: "medium", LOW: "low" };
function severityOf(problem: Problem, score: string): Severity {
  if (problem.id.startsWith("MAL-")) return "critical";
  const number = Number.parseFloat(score);
  if (number > 0) return number >= 9 ? "critical" : number >= 7 ? "high" : number >= 4 ? "medium" : "low";
  return NAMED[problem.database_specific?.severity?.toUpperCase() ?? ""] ?? "medium";
}

/** The line of the lockfile that names the package, or the first line when it is not found. */
export function findPackageLine(lines: readonly string[], name: string, version: string): number {
  // npm writes both the wanted range and the installed version. The installed one is the useful line.
  const installed = lines.findIndex((line, start) => line.includes(`node_modules/${name}": {`) && lines[start + 1]?.includes(`"version": "${version}"`));
  if (installed !== -1) return installed + 1;
  const index = lines.findIndex((line, start) => {
    const at = line.indexOf(name);
    if (at === -1) return false;
    // A slash may only come from "node_modules/" or start the name, so "demo" is not found in "@scope/demo".
    return /(^|["'\s]|node_modules\/|^\s*["']?\/)$/.test(line.slice(0, at)) && /^["'@:/]/.test(line.slice(at + name.length)) && lines.slice(start, start + 4).some((next) => next.includes(version));
  });
  return index + 1 || 1;
}

/** The same for Python files, where the name can be written in several ways. */
export function findPythonPackageLine(lines: readonly string[], name: string, version: string): number {
  const find = (pattern: RegExp, reach: number) =>
    lines.findIndex((line, start) => {
      const written = pattern.exec(line)?.[1];
      return written !== undefined && pythonName(written) === pythonName(name) && lines.slice(start, start + reach).some((next) => next.includes(version));
    });
  // poetry.lock and uv.lock, then Pipfile.lock, where a list of hashes comes before the version, then requirements.txt.
  const index = [find(/^name = "([^"]+)"/, 3), find(/^\s*"([^"]+)": \{/, 200), find(/^\s*([\w.-]+)/, 1)].find((line) => line !== -1);
  return (index ?? 0) + 1;
}

/** Turns OSV-Scanner's JSON into one finding for each vulnerable package version in each lockfile. */
export async function convertOsvOutput(text: string, options: { folder: string; read: (file: string) => Promise<string> }): Promise<Finding[]> {
  const { results } = parseOutput(text, outputSchema, "package scanner");
  const findings = new Map<string, Finding>();
  for (const { source, packages } of results ?? []) {
    const file = path.posix.relative(options.folder, source.path);
    if (!isSafeRelativePath(file)) throw new AbhayError("scanner_failed", "The package scanner returned an invalid file location.");
    const lines = (await options.read(file)).split("\n");
    for (const { package: item, vulnerabilities, groups } of packages) {
      // Several databases can describe the same problem. Each group is one problem.
      const problems = groups
        .flatMap((group) => {
          const problem = vulnerabilities.find((candidate) => group.ids.includes(candidate.id));
          return problem ? [{ id: problem.id, summary: problem.summary, severity: severityOf(problem, group.max_severity), fixed: fixedVersion(problem, item) }] : [];
        })
        .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.id.localeCompare(b.id));
      const [worst] = problems;
      if (!worst) continue;

      const malicious = problems.some((problem) => problem.id.startsWith("MAL-"));
      const target = problems.flatMap((problem) => problem.fixed ?? []).sort(compareVersions).at(-1);
      const unfixed = problems.filter((problem) => !problem.fixed).map((problem) => problem.id);
      const listed = problems.slice(0, SHOWN_PROBLEMS).map((problem) => `${problem.id} (${problem.severity})${problem.summary ? `: ${problem.summary.slice(0, 300)}` : ""}`);
      const advice = malicious
        ? "This package is reported as malicious. Remove it, and replace every password and key on computers where it was installed."
        : [
            target ? `Update it to version ${target} or later.` : "",
            unfixed.length > 0 ? `No fixed version is known for ${unfixed.slice(0, SHOWN_PROBLEMS).join(", ")}. Check whether you use the affected part, or choose another package.` : "",
            `If another package brings it in, update that one.${WHO_NEEDS[item.ecosystem] ? ` "${WHO_NEEDS[item.ecosystem]} ${item.name}" shows which.` : ""}`,
          ].filter(Boolean).join(" ");
      const startLine = (item.ecosystem === "PyPI" ? findPythonPackageLine : findPackageLine)(lines, item.name, item.version);
      // A new problem in a dismissed package gives a new fingerprint, so it is shown again.
      const hash = hashParts("package", file, item.name, item.version, ...problems.map((problem) => problem.id).sort());
      findings.set(hash, {
        kind: "package",
        rule: malicious ? "malicious-package" : "vulnerable-package",
        title: showHiddenCharacters(`${malicious ? "Malicious" : "Vulnerable"} package: ${item.name} ${item.version}`),
        severity: worst.severity,
        message: showHiddenCharacters(
          [
            `${item.name} ${item.version} has ${problems.length === 1 ? "1 known security problem" : `${problems.length} known security problems`}.`,
            advice,
            "",
            ...listed,
            ...(problems.length > SHOWN_PROBLEMS ? [`And ${problems.length - SHOWN_PROBLEMS} more.`] : []),
            `Details: https://osv.dev/list?ecosystem=${encodeURIComponent(item.ecosystem)}&q=${encodeURIComponent(item.name)}`,
          ].join("\n"),
        ),
        file,
        startLine,
        endLine: startLine,
        fingerprint: hash,
        matchHash: hash,
        snippet: showHiddenCharacters(lines.slice(startLine - 1, startLine + 3).map((line) => line.slice(0, 500)).join("\n")),
        snippetStart: startLine,
      });
    }
  }
  return [...findings.values()];
}
