import path from "node:path";
import { AnthropicProvider } from "@abhay/ai";
import { loadLimits, publicErrorMessage } from "@abhay/core";
import { loadEnvFile, readSetting, REPOSITORY_ROOT, requireSetting } from "@abhay/core/node";
import { createDatabase } from "@abhay/db";
import { startWorker } from "./worker.ts";

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

async function main(): Promise<void> {
  loadEnvFile();
  const databaseUrl = requireSetting("DATABASE_URL", "to connect to the database");
  for (const name of ["AI_API_KEY", "AI_MODEL"]) {
    if (!readSetting(name)) log(`Warning: ${name} is missing in .env. Scans work, but explanations and fixes do not.`);
  }
  const worker = await startWorker(
    {
      db: createDatabase(databaseUrl),
      limits: loadLimits(process.env),
      dataFolder: path.resolve(REPOSITORY_ROOT, readSetting("ABHAY_DATA_FOLDER") ?? ".data"),
      owner: "worker",
      checkPackages: true,
      aiProvider: () =>
        new AnthropicProvider({
          apiKey: requireSetting("AI_API_KEY", "for explanations and proposed fixes"),
          model: requireSetting("AI_MODEL", "to choose the AI model"),
        }),
      githubToken: () => requireSetting("GITHUB_TOKEN", "to open pull requests"),
      log,
      onFatal: () => process.exit(1),
    },
    databaseUrl,
  );
  log("The worker is ready.");

  const stop = () => {
    log("Stopping...");
    void worker.stop().finally(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

main().catch((error: unknown) => {
  console.error(publicErrorMessage(error));
  if (error instanceof Error && /ECONNREFUSED|connect/i.test(`${error.message} ${String((error as { code?: unknown }).code)}`)) {
    console.error("The database could not be reached. Start it with: npm run database");
  }
  process.exit(1);
});
