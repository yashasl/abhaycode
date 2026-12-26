import { existsSync } from "node:fs";
import path from "node:path";
import { AbhayError } from "./errors.ts";

export const REPOSITORY_ROOT = path.join(import.meta.dirname, "../../..");

/** Loads `.env` from the root of this repository. Values that are already set win. */
export function loadEnvFile(): void {
  const file = path.join(REPOSITORY_ROOT, ".env");
  if (existsSync(file)) process.loadEnvFile(file);
}

export const readSetting = (name: string): string | undefined => process.env[name]?.trim() || undefined;

export function requireSetting(name: string, purpose: string): string {
  const value = readSetting(name);
  if (!value) throw new AbhayError("not_configured", `The setting ${name} is missing. It is needed ${purpose}. Add it to the .env file.`);
  return value;
}
