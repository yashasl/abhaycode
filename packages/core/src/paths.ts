import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { AbhayError } from "./errors.ts";

/** Accepts only plain relative paths written with forward slashes. */
export function isSafeRelativePath(file: string): boolean {
  if (file === "" || file.includes("\0") || file.includes("\\")) return false;
  if (path.posix.isAbsolute(file) || /^[a-zA-Z]:/.test(file)) return false;
  return file.split("/").every((part) => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}

/**
 * Turns a path from a scanned project into a host path.
 * Refuses paths that leave the project, including through a symbolic link.
 */
export async function resolveProjectFile(root: string, file: string): Promise<string> {
  const refuse = (): never => {
    throw new AbhayError("invalid_input", "The path is not a regular file inside the project.");
  };
  if (!isSafeRelativePath(file)) return refuse();
  const realRoot = await realpath(root);
  const target = path.join(realRoot, file);
  try {
    const info = await lstat(target);
    if (!info.isFile()) return refuse();
    // Any symbolic link in a parent folder makes the real path differ.
    if ((await realpath(target)) !== target) return refuse();
  } catch (error) {
    if (error instanceof AbhayError) throw error;
    return refuse();
  }
  return target;
}

export async function readProjectFile(root: string, file: string, maxBytes = 5 * 1024 * 1024): Promise<string> {
  const target = await resolveProjectFile(root, file);
  if ((await lstat(target)).size > maxBytes) {
    throw new AbhayError("limit_reached", "The file is too large to process.");
  }
  return readFile(target, "utf8");
}
