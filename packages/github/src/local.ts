import { createHash } from "node:crypto";
import { cp, lstat, readdir, readFile, readlink, stat } from "node:fs/promises";
import path from "node:path";
import { AbhayError } from "@abhay/core";
import { folderSize } from "./clone.ts";

const SKIPPED = [".git", "node_modules"];

/** Identifies the exact content of a folder that is not a Git clone. */
export async function hashFolder(root: string): Promise<string> {
  const hash = createHash("sha256");
  const visit = async (folder: string): Promise<void> => {
    const entries = await readdir(path.join(root, folder), { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      if (folder === "" && SKIPPED.includes(entry.name)) continue;
      const file = path.posix.join(folder, entry.name);
      const full = path.join(root, file);
      if (entry.isDirectory()) {
        await visit(file);
      } else if (entry.isSymbolicLink()) {
        hash.update(JSON.stringify(["link", file, await readlink(full)]));
      } else if (entry.isFile()) {
        const content = createHash("sha256").update(await readFile(full)).digest("hex");
        hash.update(JSON.stringify(["file", file, ((await lstat(full)).mode & 0o111) !== 0, content]));
      }
    }
  };
  await visit("");
  return `local-${hash.digest("hex").slice(0, 40)}`;
}

/** Copies a local project, so later changes to the original do not affect a scan. */
export async function copyLocalProject(source: string, destination: string, maxBytes: number): Promise<{ commit: string }> {
  const info = await stat(source).catch(() => undefined);
  if (!info?.isDirectory()) throw new AbhayError("invalid_input", "The folder does not exist.");
  if ((await folderSize(source, { stopAt: maxBytes, skip: SKIPPED })) > maxBytes) {
    throw new AbhayError("repository_too_large", `The project is larger than the limit of ${Math.round(maxBytes / 1024 / 1024)} MB.`);
  }
  const root = path.resolve(source);
  await cp(root, destination, {
    recursive: true,
    verbatimSymlinks: true,
    filter: async (file) => {
      if (SKIPPED.some((name) => file === path.join(root, name))) return false;
      const entry = await lstat(file);
      return entry.isFile() || entry.isDirectory() || entry.isSymbolicLink();
    },
  });
  return { commit: await hashFolder(destination) };
}
