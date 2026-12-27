import path from "node:path";
import ts from "typescript";

const CODE_FILE = /\.[cm]?[jt]sx?$/i;
export const canCheckNames = (file: string): boolean => CODE_FILE.test(file) && !/\.d\.[cm]?ts$/i.test(file);

/** "Cannot find name", in the forms that TypeScript uses for different kinds of names. */
const MISSING = new Set([2304, 2552, 2580, 2581, 2582, 2583, 2584, 2585, 2591, 2592, 2593, 2868]);
/** Declared twice, or a new value for a constant. Both stop the program. */
const BROKEN = new Set([2451, 2588]);
const RUNTIME_NAMES = new Set([...Object.getOwnPropertyNames(globalThis), "require", "module", "exports", "__dirname", "__filename", "arguments", "undefined"]);

const OPTIONS: ts.CompilerOptions = {
  allowJs: true,
  checkJs: true,
  noEmit: true,
  noResolve: true,
  strict: false,
  types: [],
  lib: ["lib.esnext.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  jsx: ts.JsxEmit.Preserve,
};
const LIBRARY = path.dirname(ts.getDefaultLibFilePath(OPTIONS));
const libraryFiles = new Map<string, ts.SourceFile | undefined>();

/** Reads the code only. Nothing is run, and no other file of the project is opened. */
function problems(name: string, text: string): Map<string, string> | undefined {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.ESNext, true);
  const library = (file: string): ts.SourceFile | undefined => {
    if (path.dirname(file) !== LIBRARY) return undefined;
    if (!libraryFiles.has(file)) {
      const content = ts.sys.readFile(file);
      libraryFiles.set(file, content === undefined ? undefined : ts.createSourceFile(file, content, ts.ScriptTarget.ESNext));
    }
    return libraryFiles.get(file);
  };
  const program = ts.createProgram([name], OPTIONS, {
    getSourceFile: (file) => (file === name ? source : library(file)),
    getDefaultLibFileName: () => path.join(LIBRARY, "lib.esnext.d.ts"),
    getDefaultLibLocation: () => LIBRARY,
    writeFile: () => undefined,
    getCurrentDirectory: () => "/",
    getCanonicalFileName: (file) => file,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (file) => file === name || library(file) !== undefined,
    readFile: () => undefined,
  });
  // The security scan already refuses code that cannot be read.
  if (program.getSyntacticDiagnostics(source).some((item) => item.code < 8000)) return undefined;

  const found = new Map<string, string>();
  for (const { code, start, length } of program.getSemanticDiagnostics(source)) {
    if (start === undefined || (!MISSING.has(code) && !BROKEN.has(code))) continue;
    const word = text.slice(start, start + (length ?? 0));
    // For require("fs"), the text of the package is reported too. That is not a name.
    if (MISSING.has(code) && (RUNTIME_NAMES.has(word) || !/^[\p{ID_Start}$_]/u.test(word))) continue;
    found.set(`${MISSING.has(code) ? "missing" : code} ${word}`, MISSING.has(code) ? `"${word}" is used but never declared or imported` : code === 2451 ? `"${word}" is declared twice` : `"${word}" is a constant and gets a new value`);
  }
  return found;
}

/** Problems with names that the changed file has and the original does not. */
export function findNewNameProblems(file: string, before: string, after: string): string[] {
  if (!canCheckNames(file)) return [];
  const name = `/checked${path.extname(file).toLowerCase()}`;
  const changed = problems(name, after);
  if (!changed || changed.size === 0) return [];
  const original = problems(name, before) ?? new Map<string, string>();
  return [...changed].filter(([key]) => !original.has(key)).map(([, message]) => message);
}
