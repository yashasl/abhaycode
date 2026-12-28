import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import type { NextConfig } from "next";

const root = path.join(import.meta.dirname, "../..");

// The Public Suffix List is a data file the bundler cannot locate on its own, so point to it.
process.env.ABHAY_SUFFIX_FILE ??= path.join(root, "packages/website/data/public-suffix-list.dat");

// The web app gets only the database address and the name of the AI model. The AI and GitHub keys in .env are for the worker.
const envFile = path.join(root, ".env");
if (existsSync(envFile)) {
  const settings = parseEnv(readFileSync(envFile, "utf8"));
  for (const name of ["DATABASE_URL", "AI_MODEL"]) {
    const value = settings[name];
    if (!process.env[name] && value) process.env[name] = value;
  }
}

export default {
  turbopack: { root },
  transpilePackages: ["@abhay/ai", "@abhay/core", "@abhay/db", "@abhay/github", "@abhay/website"],
  serverExternalPackages: ["pg-boss", "pg", "@prisma/client", "@prisma/adapter-pg"],
  poweredByHeader: false,
  devIndicators: false,
} satisfies NextConfig;
