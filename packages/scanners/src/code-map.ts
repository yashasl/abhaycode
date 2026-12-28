import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { type CodeMap, type CodeSetting, LINKED_HEADERS, showHiddenCharacters } from "@abhay/core";
import { isSafeRelativePath, readProjectFile } from "@abhay/core/node";
import ts from "typescript";

/** Installed packages, built files and tests do not decide what the website of this project sends. */
const LEFT_OUT = new Set(["node_modules", "site-packages", ".git", ".next", ".vercel", ".netlify", "dist", "build", "out", "coverage", "test", "tests", "__tests__", "__mocks__", "e2e", "cypress"]);
const TEST_FILE = /\.(?:test|spec|stories)\.[cm]?[jt]sx?$|\.d\.[cm]?ts$/i;
const CODE_FILE = /\.[cm]?[jt]sx?$/i;
const NEXT_CONFIG = /(?:^|\/)next\.config\.[cm]?[jt]s$/;
const CHOOSABLE = /\.(?:[cm]?[jt]sx?|json|toml|html?|py|ya?ml|vue|svelte)$|(?:^|\/)_headers$/i;
/** Reading stops here, so a huge project cannot keep the worker busy. */
const MAX_FILES = 5000;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_LISTED = 2000;
const CONTEXT = 3;
const LONGEST = 500;

/** Options of Helmet, and the header that each one sets. */
const HELMET: Record<string, string> = {
  contentSecurityPolicy: "content-security-policy", xFrameOptions: "x-frame-options", frameguard: "x-frame-options", xContentTypeOptions: "x-content-type-options", noSniff: "x-content-type-options",
  referrerPolicy: "referrer-policy", strictTransportSecurity: "strict-transport-security", hsts: "strict-transport-security",
};
const SETTERS = new Set(["set", "setHeader", "header", "append", "appendHeader"]);
const ROUTERS = ["express", "fastify", "koa-router", "@koa/router", "hono"];
const ROUTE_METHODS = new Set(["get", "post", "put", "patch", "delete", "all"]);

type Place = Pick<CodeSetting, "file" | "startLine" | "endLine" | "snippet" | "snippetStart">;
interface Reader {
  map: CodeMap;
  hide: (text: string) => string;
  /** Files that another file mounts under an address, such as app.use("/shop", shopRoutes). */
  mounts: { file: string; prefix: string }[];
  staticFolders: { folder: string; prefix: string }[];
}

function placeOf(reader: Reader, file: string, lines: string[], startLine: number, endLine: number): Place {
  const snippetStart = Math.max(1, startLine - CONTEXT);
  const last = Math.min(endLine, startLine + 20);
  const text = lines.slice(snippetStart - 1, last + CONTEXT).map((line) => line.slice(0, LONGEST)).join("\n");
  return { file, startLine, endLine: last, snippet: showHiddenCharacters(reader.hide(text)), snippetStart };
}

/** Reads one JavaScript, TypeScript or JSON file as a tree. Nothing is run. */
function readCode(reader: Reader, file: string, text: string): void {
  const kind = /\.json$/i.test(file) ? ts.ScriptKind.JSON : /\.[cm]?ts$/i.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.TSX;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true, kind);
  const lines = text.split("\n");
  const constants = new Map<string, string>();
  /** The package or file behind a name. Only "Router" of { Router } is not Express itself, so such names are kept apart. */
  const imports = new Map<string, string>();
  const parts = new Set<string>();
  const packages = new Set<string>();
  const at = (node: ts.Node): Place => placeOf(reader, file, lines, source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, source.getLineAndCharacterOfPosition(node.getEnd()).line + 1);
  const { settings, routes } = reader.map;
  const add = (kindOf: CodeSetting["kind"], node: ts.Node, name?: string, value?: string) => {
    // A setting inside a longer call is marked at its own line only.
    settings.push({ kind: kindOf, ...at(node), ...(name ? { name } : {}), ...(value === undefined ? {} : { value: reader.hide(value).slice(0, 2000) }) });
  };
  const textOf = (node: ts.Node | undefined): string | undefined => (node && ts.isStringLiteralLike(node) ? node.text : node && ts.isIdentifier(node) ? constants.get(node.text) : undefined);
  const nameOf = (name: ts.PropertyName): string | undefined => (ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : undefined);
  const property = (node: ts.Node | undefined, wanted: string): ts.PropertyAssignment | undefined =>
    node && ts.isObjectLiteralExpression(node) ? node.properties.find((entry): entry is ts.PropertyAssignment => ts.isPropertyAssignment(entry) && nameOf(entry.name) === wanted) : undefined;
  const isTrue = (node: ts.Node | undefined) => node?.kind === ts.SyntaxKind.TrueKeyword;
  const isFalse = (node: ts.Node | undefined) => node?.kind === ts.SyntaxKind.FalseKeyword;

  const collect = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) packages.add(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require") packages.add(textOf(node.arguments[0]) ?? "");
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (ts.isStringLiteralLike(node.initializer)) constants.set(node.name.text, node.initializer.text);
      const required = ts.isCallExpression(node.initializer) && ts.isIdentifier(node.initializer.expression) && node.initializer.expression.text === "require" ? textOf(node.initializer.arguments[0]) : undefined;
      if (required) imports.set(node.name.text, required);
    }
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && node.importClause) {
      const { name, namedBindings } = node.importClause;
      if (name) imports.set(name.text, node.moduleSpecifier.text);
      if (namedBindings && ts.isNamespaceImport(namedBindings)) imports.set(namedBindings.name.text, node.moduleSpecifier.text);
      else if (namedBindings) for (const entry of namedBindings.elements) {
        imports.set(entry.name.text, node.moduleSpecifier.text);
        if ((entry.propertyName ?? entry.name).text !== "default") parts.add(entry.name.text);
      }
    }
    ts.forEachChild(node, collect);
  };
  collect(source);

  const header = (node: ts.Node, rawName: string | undefined, value: ts.Node | undefined): boolean => {
    const name = rawName?.toLowerCase();
    if (!name || !LINKED_HEADERS.has(name) || !value) return false;
    if (name === "set-cookie") {
      for (const entry of ts.isArrayLiteralExpression(value) ? value.elements : [value]) {
        const start = textOf(entry) ?? (ts.isTemplateExpression(entry) ? entry.head.text : undefined);
        const cookie = /^([^=;\s]+)=/.exec(start ?? "")?.[1];
        if (cookie) add("cookie", entry, cookie);
      }
    } else if (name === "access-control-allow-origin" && textOf(value) === undefined && /origin/i.test(value.getText(source))) add("cors", node);
    else add("header", node, name, textOf(value));
    return true;
  };

  const readHelmet = (node: ts.CallExpression): void => {
    add("helmet", node);
    const [options] = node.arguments;
    for (const [option, name] of Object.entries(HELMET)) {
      const setting = property(options, option);
      if (!setting) continue;
      if (isFalse(setting.initializer)) add("off", setting, name);
      else if (name === "referrer-policy") add("header", setting, name, textOf(property(setting.initializer, "policy")?.initializer));
      else add("header", setting, name);
    }
  };

  const readCall = (node: ts.CallExpression): void => {
    const [first, second] = node.arguments;
    if (ts.isIdentifier(node.expression)) {
      const from = imports.get(node.expression.text);
      if (from === "express" && !parts.has(node.expression.text) && node.arguments.length === 0) add("app", node);
      else if (from === "helmet") readHelmet(node);
      else if (from === "cors" && isTrue(property(first, "credentials")?.initializer)) {
        const origin = property(first, "origin")?.initializer;
        if (origin && (isTrue(origin) || ts.isArrowFunction(origin) || ts.isFunctionExpression(origin))) add("cors", property(first, "origin") ?? node);
      } else if (from === "express-session" || from === "cookie-session") add("cookie", node, textOf(property(first, "name")?.initializer) ?? (from === "express-session" ? "connect.sid" : "session"));
      return;
    }
    if (!ts.isPropertyAccessExpression(node.expression)) return;
    const method = node.expression.name.text;
    const target = node.expression.expression;
    const targetText = target.getText(source);
    if (SETTERS.has(method) && header(node, textOf(first), second)) return;
    if (method === "cookie" || (method === "set" && /\bcookies(?:\(\))?\)?$/.test(targetText))) {
      const name = textOf(first) ?? textOf(property(first, "name")?.initializer);
      if (name) add("cookie", node, name);
    }
    if (method === "static" && imports.get(targetText) === "express") {
      // express.static("public"), or a folder made with path.join(__dirname, "public").
      const names = [first, ...(first && ts.isCallExpression(first) ? first.arguments : [])].flatMap((entry) => textOf(entry) ?? []);
      const folder = names.join("/").replace(/^(?:\.{1,2}\/)+|\/+$/g, "");
      const use = node.parent;
      const prefix = ts.isCallExpression(use) && use.arguments[0] !== node ? (textOf(use.arguments[0]) ?? "") : "";
      if (folder) reader.staticFolders.push({ folder, prefix: prefix.replace(/\/$/, "") });
    }
    if (method === "use" && textOf(first)?.startsWith("/")) {
      for (const entry of node.arguments.slice(1)) {
        const from = ts.isIdentifier(entry) ? imports.get(entry.text) : undefined;
        if (from?.startsWith(".")) reader.mounts.push({ file: path.posix.normalize(path.posix.join(path.posix.dirname(file), from)).replace(CODE_FILE, ""), prefix: (textOf(first) ?? "").replace(/\/$/, "") });
      }
    }
    const pattern = textOf(first);
    if (ROUTE_METHODS.has(method) && pattern?.startsWith("/") && second && ROUTERS.some((name) => packages.has(name))) routes.push({ method: method.toUpperCase(), pattern, ...at(node) });
  };

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) readCall(node);
    if (ts.isObjectLiteralExpression(node)) {
      // The form of Next.js and Vercel: { key: "X-Frame-Options", value: "DENY" }.
      const key = property(node, "key");
      if (key) header(node, textOf(key.initializer), property(node, "value")?.initializer);
    }
    if (ts.isPropertyAssignment(node) && ts.isStringLiteralLike(node.name)) header(node, node.name.text, node.initializer);
    if (ts.isPropertyAssignment(node) && nameOf(node.name) === "productionBrowserSourceMaps" && isTrue(node.initializer)) add("source-maps", node);
    ts.forEachChild(node, visit);
  };
  visit(source);

  if (NEXT_CONFIG.test(file)) {
    let config: ts.Node | undefined;
    let own = false;
    const find = (node: ts.Node): void => {
      if (own) return;
      own = (ts.isMethodDeclaration(node) || ts.isPropertyAssignment(node)) && nameOf(node.name) === "headers";
      if (own && (ts.isMethodDeclaration(node) || ts.isPropertyAssignment(node))) config = node.name;
      else if (!config && ts.isObjectLiteralExpression(node) && (ts.isVariableDeclaration(node.parent) || ts.isExportAssignment(node.parent) || ts.isBinaryExpression(node.parent))) config = node.getFirstToken(source);
      ts.forEachChild(node, find);
    };
    find(source);
    add("next-config", config ?? source.statements[0] ?? source);
  }
}

/** Reads the simple "Name: value" and "Name = "value"" lines of Netlify's files. */
function readNetlify(reader: Reader, file: string, text: string): void {
  const lines = text.split("\n");
  let found = false;
  for (const [index, line] of lines.entries()) {
    const [, name = "", value = ""] = /^\s*"?([\w-]+)"?\s*[:=]\s*"?(.*?)"?\s*$/.exec(line) ?? [];
    const header = name.toLowerCase();
    if (LINKED_HEADERS.has(header) && header !== "set-cookie") reader.map.settings.push({ kind: "header", name: header, value: reader.hide(value), ...placeOf(reader, file, lines, index + 1, index + 1) });
    else if (!found && /^\s*\[\[headers\]\]/.test(line)) {
      found = true;
      reader.map.settings.push({ kind: "hosting", ...placeOf(reader, file, lines, index + 1, index + 1) });
    }
  }
  if (!found) reader.map.settings.push({ kind: "hosting", ...placeOf(reader, file, lines, 1, 1) });
}

/** Next.js answers an address with the file of the same name. */
export function nextRoute(file: string): string | undefined {
  const app = /^(?:.*\/)?app\/(?:(.*)\/)?(?:page|route)\.[jt]sx?$/.exec(file);
  // Folders in brackets, such as (shop), and slots, such as @side, are not part of the address.
  if (app) return `/${(app[1] ?? "").split("/").filter((part) => part && !/^\(.*\)$|^@/.test(part)).join("/")}`;
  const pages = /^(?:src\/)?pages\/(.+)\.[jt]sx?$/.exec(file)?.[1];
  if (!pages || /^_/.test(pages)) return undefined;
  return `/${pages.replace(/(?:^|\/)index$/, "")}`;
}

function readPackages(reader: Reader, file: string, text: string): void {
  let lock: { packages?: Record<string, { version?: unknown } | null> };
  try {
    lock = JSON.parse(text) as typeof lock;
  } catch {
    return;
  }
  const lines = new Map(text.split("\n").map((line, index) => [line.trim(), index + 1]));
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    const name = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(key)?.[1];
    if (!name || typeof entry?.version !== "string" || reader.map.packages.length >= 5000) continue;
    reader.map.packages.push({ name, version: entry.version.slice(0, 100), file, line: lines.get(`${JSON.stringify(key)}: {`) ?? 1 });
  }
}

/**
 * Notes where the project sets headers, cookies and similar, so a problem on its website can be linked to a line.
 * `hide` removes the secrets that the secret scanner found. A file that cannot be read is left out.
 */
export async function readCodeMap(root: string, hide: (text: string) => string = (text) => text): Promise<CodeMap> {
  const reader: Reader = { map: { settings: [], routes: [], packages: [], publicFiles: [], files: [] }, hide, mounts: [], staticFolders: [] };
  const files: string[] = [];
  const visit = async (folder: string): Promise<void> => {
    const entries: Dirent[] = (await readdir(path.join(root, folder), { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      const file = path.posix.join(folder, entry.name);
      if (files.length >= MAX_FILES) return;
      if (entry.isDirectory() && !LEFT_OUT.has(entry.name)) await visit(file);
      else if (entry.isFile() && isSafeRelativePath(file) && !TEST_FILE.test(file)) files.push(file);
    }
  };
  await visit("");

  for (const file of files) {
    const name = path.posix.basename(file);
    const lockfile = name === "package-lock.json" || name === "npm-shrinkwrap.json";
    if (!CHOOSABLE.test(file)) continue;
    const text = await readProjectFile(root, file, lockfile ? 50 * MAX_FILE_BYTES : MAX_FILE_BYTES).catch(() => undefined);
    if (text === undefined) continue;
    if (reader.map.files.length < MAX_LISTED) reader.map.files.push({ file, lines: text.split("\n").length });
    if (lockfile) readPackages(reader, file, text);
    else if (name === "netlify.toml" || name === "_headers") readNetlify(reader, file, text);
    else if (name === "vercel.json") {
      readCode(reader, file, text);
      reader.map.settings.push({ kind: "hosting", ...placeOf(reader, file, text.split("\n"), 1, 1) });
    } else if (CODE_FILE.test(file) && !/\.min\.[cm]?js$/i.test(file)) {
      readCode(reader, file, text);
      const route = nextRoute(file);
      if (route) reader.map.routes.push({ method: "ALL", pattern: route, ...placeOf(reader, file, text.split("\n"), 1, 1) });
    }
  }

  for (const { file, prefix } of reader.mounts) {
    for (const route of reader.map.routes) {
      const own = route.file.replace(CODE_FILE, "");
      if (own === file || own === `${file}/index`) route.pattern = `${prefix}${route.pattern === "/" ? "" : route.pattern}` || "/";
    }
  }
  const folders = [...reader.staticFolders, ...["public", "static"].map((folder) => ({ folder, prefix: folder === "static" ? "/static" : "" }))];
  const addresses = new Set<string>();
  for (const { folder, prefix } of folders) {
    for (const file of files) {
      const start = file.startsWith(`${folder}/`) ? folder.length : file.indexOf(`/${folder}/`) + folder.length + 1;
      if (!file.startsWith(`${folder}/`) && !file.includes(`/${folder}/`)) continue;
      const address = `${prefix}${file.slice(start)}`;
      if (addresses.has(address) || reader.map.publicFiles.length >= MAX_LISTED) continue;
      addresses.add(address);
      reader.map.publicFiles.push({ address, file });
    }
  }
  return reader.map;
}
