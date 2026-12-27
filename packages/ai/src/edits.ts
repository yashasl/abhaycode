import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { AbhayError, countHiddenCharacters, type Edit, editSchema, type FindingKind } from "@abhay/core";
import { isSafeRelativePath, resolveProjectFile, sha256 } from "@abhay/core/node";
import { createTwoFilesPatch, structuredPatch } from "diff";
import { isSecretFile } from "./redact.ts";

export interface FixDiff {
  /** Unified diff that the developer reviews. */
  diff: string;
  diffHash: string;
  files: { path: string; before: string; after: string }[];
}

const refuse = (reason: string): never => {
  throw new AbhayError("ai_answer_refused", reason);
};

const PROTECTED: readonly [RegExp, string][] = [
  [/(^|\/)(tests?|__tests__|__mocks__|specs?|e2e|cypress)\//i, "a test"],
  [/(^|[./_-])(test|spec)s?\.[cm]?[jt]sx?$/i, "a test"],
  [/(^|\/)(test_[^/]*|[^/]*_test|tests?|conftest)\.pyi?$/i, "a test"],
  [/(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|poetry\.lock|Pipfile\.lock|uv\.lock|pdm\.lock|pylock[^/]*\.toml)$/i, "a lockfile"],
  [/(^|\/)(Pipfile|(requirements|constraints)[^/]*\.(txt|in)|requirements\/[^/]+\.(txt|in))$/i, "a list of packages"],
  [/(^|\/)package\.json$/i, "package.json"],
  [/(^|\/)\.github\//i, "a GitHub workflow or setting"],
  [/(^|\/)(\.semgrep[^/]*|\.eslint[^/]*|eslint\.config\.[^/]+|biome\.jsonc?|\.oxlintrc[^/]*|\.prettier[^/]*|\.snyk|\.nsprc|sonar-project\.properties|tslint\.json)(\/|$)/i, "a scanner or linter setting"],
  [/(^|\/)(\.flake8|\.?ruff\.toml|\.?pylintrc[^/]*|\.bandit[^/]*|bandit\.ya?ml|\.?mypy\.ini|pyrightconfig\.json)$/i, "a scanner or linter setting"],
  [/(^|\/)(pyproject\.toml|setup\.(cfg|py)|tox\.ini|\.?pytest\.(ini|toml)|noxfile\.py|\.coveragerc)$/i, "a build or test setting"],
  [/(^|\/)(tsconfig[^/]*\.json|jsconfig\.json|\.npmrc|\.gitattributes|\.gitmodules|(jest|vitest|vite|playwright|cypress)\.(config|workspace)\.[^/]+|\.mocharc[^/]*)$/i, "a build or test setting"],
];

const SUPPRESSIONS = /nosem(?:grep)?\b|eslint-disable|@ts-(?:ignore|nocheck|expect-error)|biome-ignore|oxlint-disable|tslint:disable|NOSONAR|lgtm\s*\[|(?:istanbul|c8|v8)\s+ignore|noinspection|snyk:ignore|deepcode ignore|#\s*(?:nosec|type:\s*ignore|pyright:\s*ignore|mypy:\s*ignore|pylint:\s*(?:disable|skip-file)|pragma:\s*no\s*cover)|\bnoqa\b/gi;

const countSuppressions = (text: string): number => text.match(SUPPRESSIONS)?.length ?? 0;

const PACKAGE_FILES = ["package.json", "package-lock.json", "npm-shrinkwrap.json"];
/** The files that a fix may change. Only updates that npm prepared may change the files about packages, never an answer of the AI. */
export const fixScope = (finding: { kind?: FindingKind; file: string }): [scope: string[], options: { packages: boolean }] =>
  finding.kind === "package" ? [[finding.file, "package.json"], { packages: true }] : [[finding.file], { packages: false }];

/** Checks the path of an edit without touching the file system. */
export function checkEditPath(file: string, scope: readonly string[], options: { packages: boolean } = { packages: false }): void {
  // eslint-disable-next-line no-control-regex
  if (!isSafeRelativePath(file) || /[\u0000-\u001f\u007f]/.test(file)) refuse("The edit uses a path that is not inside the project.");
  for (const [pattern, what] of PROTECTED) {
    if (pattern.test(file) && !(options.packages && PACKAGE_FILES.includes(file))) refuse(`The edit changes ${what}, which is protected.`);
  }
  if (isSecretFile(file)) refuse("The edit changes a file that holds secrets.");
  if (!scope.includes(file)) refuse("The edit changes a file outside the scope of the finding.");
}

/**
 * Applies edits in memory and creates the diff. Nothing in the project is changed.
 * The result depends only on the project files and the edits, so it can be repeated and compared by hash.
 */
export async function createFixDiff(root: string, edits: readonly Edit[], scope: readonly string[], options: { packages: boolean } = { packages: false }): Promise<FixDiff> {
  if (edits.length === 0) refuse("There are no edits.");
  const byFile = new Map<string, Edit[]>();
  for (const edit of edits) {
    checkEditPath(edit.file, scope, options);
    byFile.set(edit.file, [...(byFile.get(edit.file) ?? []), edit]);
  }

  const files: FixDiff["files"] = [];
  for (const [file, fileEdits] of [...byFile].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const target = await resolveProjectFile(root, file).catch(() => refuse("The edit uses a path that is not a regular file inside the project."));
    const bytes = await readFile(target);
    const before = bytes.toString("utf8");
    if (!Buffer.from(before, "utf8").equals(bytes)) refuse("The file is not plain UTF-8 text.");
    const matchEndings = (text: string) => (before.includes("\r\n") ? text.replace(/\r?\n/g, "\r\n") : text);

    const changes = fileEdits.map((edit) => {
      const find = matchEndings(edit.find);
      const start = before.indexOf(find);
      if (find === "" || start === -1) refuse("The text to replace was not found in the file.");
      if (before.indexOf(find, start + 1) !== -1) refuse("The text to replace appears more than once in the file.");
      return { start, end: start + find.length, replace: matchEndings(edit.replace) };
    });
    changes.sort((a, b) => a.start - b.start);
    let after = "";
    let position = 0;
    for (const change of changes) {
      if (change.start < position) refuse("Two edits change the same text.");
      after += before.slice(position, change.start) + change.replace;
      position = change.end;
    }
    after += before.slice(position);

    if (after === before) refuse("The edit does not change anything.");
    if (after.trim() === "") refuse("The edit removes the whole file.");
    if (countSuppressions(after) > countSuppressions(before)) refuse("The edit hides a problem from a scanner or checker instead of fixing it.");
    if (countHiddenCharacters(after) > countHiddenCharacters(before)) refuse("The edit adds hidden characters that make code hard to review.");
    files.push({ path: file, before, after });
  }

  const diff = files
    .map(({ path: file, before, after }) => {
      const patch = createTwoFilesPatch(`a/${file}`, `b/${file}`, before, after, undefined, undefined, { context: 3 });
      return `diff --git a/${file} b/${file}\n${patch.replace(/^=+\n/, "")}`;
    })
    .join("");
  return { diff, diffHash: sha256(diff), files };
}

/** Describes a change of a whole file as edits, in which every "find" text appears only once. */
export function createEdits(file: string, before: string, after: string): Edit[] {
  if (before === after) return [];
  for (let context = 2; context <= 64; context *= 2) {
    const { hunks } = structuredPatch(file, file, before, after, undefined, undefined, { context });
    const text = (lines: string[], sign: string) => lines.filter((line) => line.startsWith(" ") || line.startsWith(sign)).map((line) => line.slice(1)).join("\n");
    const edits = hunks.map(({ lines }) => ({ file, find: text(lines, "-"), replace: text(lines, "+") }));
    if (edits.some((edit) => !editSchema.safeParse(edit).success)) break;
    if (edits.every(({ find }) => before.indexOf(find) === before.lastIndexOf(find))) return edits;
  }
  return refuse("The change is too large to review here.");
}

/** Writes the changed files into an empty folder that is laid over the project later. */
export async function writeOverlay(folder: string, files: FixDiff["files"]): Promise<void> {
  for (const file of files) {
    const target = path.join(folder, file.path);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.after, { flag: "wx" });
  }
}
