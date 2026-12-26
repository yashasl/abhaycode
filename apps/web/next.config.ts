import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import type { NextConfig } from "next";

const root = path.join(import.meta.dirname, "../..");

// The web app gets only the database address. The AI and GitHub keys in .env are for the worker.
const envFile = path.join(root, ".env");
if (!process.env.DATABASE_URL && existsSync(envFile)) {
  const value = parseEnv(readFileSync(envFile, "utf8")).DATABASE_URL;
  if (value) process.env.DATABASE_URL = value;
}

export default {
  turbopack: { root },
  transpilePackages: ["@abhay/core", "@abhay/db", "@abhay/github"],
  serverExternalPackages: ["pg-boss", "pg", "@prisma/client", "@prisma/adapter-pg"],
  poweredByHeader: false,
  devIndicators: false,
} satisfies NextConfig;
