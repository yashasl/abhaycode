import { spawn } from "node:child_process";
import path from "node:path";
import { loadEnvFile, readSetting, REPOSITORY_ROOT } from "@abhay/core/node";

/** Starts the web app and the worker together. Ctrl+C stops both. */
const before = { ...process.env };
loadEnvFile();
if (!readSetting("DATABASE_URL")) {
  console.error("The setting DATABASE_URL is missing. Copy .env.example to .env and follow the README.");
  process.exit(1);
}

// The web app never gets the AI and GitHub keys. The worker reads them from .env itself.
const { AI_API_KEY: _key, GITHUB_TOKEN: _token, ...webEnvironment } = before;

const port = readSetting("PORT") ?? "3000";
const programs = [
  spawn(process.execPath, [path.join(REPOSITORY_ROOT, "node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", port], {
    cwd: path.join(REPOSITORY_ROOT, "apps/web"),
    env: { ...webEnvironment, DATABASE_URL: process.env.DATABASE_URL, AI_MODEL: process.env.AI_MODEL ?? "", NEXT_TELEMETRY_DISABLED: "1" } as unknown as NodeJS.ProcessEnv,
    stdio: "inherit",
  }),
  spawn(process.execPath, [path.join(REPOSITORY_ROOT, "apps/worker/src/main.ts")], { env: before, stdio: "inherit" }),
];

let stopping = false;
const stop = () => {
  stopping = true;
  for (const program of programs) program.kill("SIGTERM");
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const program of programs) {
  program.on("exit", (code) => {
    if (!stopping) {
      process.exitCode = code || 1;
      stop();
    }
  });
}
