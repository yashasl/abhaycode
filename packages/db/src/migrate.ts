import { spawnSync } from "node:child_process";
import path from "node:path";
import { AbhayError } from "@abhay/core";
import { loadEnvFile, requireSetting } from "@abhay/core/node";

/** Creates or updates the tables. Reads the address from `.env`. */
try {
  loadEnvFile();
  const DATABASE_URL = requireSetting("DATABASE_URL", "to connect to the database");
  const result = spawnSync("npx", ["prisma", "migrate", "deploy"], { cwd: path.join(import.meta.dirname, ".."), env: { ...process.env, DATABASE_URL }, stdio: "inherit" });
  process.exitCode = result.status ?? 1;
} catch (error) {
  if (!(error instanceof AbhayError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
