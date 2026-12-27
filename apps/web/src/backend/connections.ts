import { AbhayError, type AiProviderInfo, aiProviderFor } from "@abhay/core";
import { connectQueue, createDatabase, type Database, type JobQueue } from "@abhay/db";

// Development reloads modules, so the connections are kept outside of them.
const shared = globalThis as { abhayDatabase?: Database; abhayQueue?: Promise<JobQueue> };

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new AbhayError("not_configured", "The setting DATABASE_URL is missing. Add it to the .env file and start Abhay again.");
  return url;
}

/** The company that the worker sends code to. The web app knows the name of the model, but never the key. */
export const getAiProvider = (): AiProviderInfo => aiProviderFor(process.env.AI_MODEL);

export const getDatabase = (): Database => (shared.abhayDatabase ??= createDatabase(databaseUrl()));

export function getQueue(): Promise<JobQueue> {
  shared.abhayQueue ??= connectQueue(databaseUrl(), { worker: false, onError: (error) => console.error(`Queue error: ${error.name}`) }).catch((error: unknown) => {
    // Try again with the next request.
    delete shared.abhayQueue;
    throw error;
  });
  return shared.abhayQueue;
}
