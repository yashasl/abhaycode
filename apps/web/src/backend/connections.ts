import { requireSetting } from "@abhay/core/node";
import { connectQueue, createDatabase, type Database, type JobQueue } from "@abhay/db";

// Development reloads modules, so the connections are kept outside of them.
const shared = globalThis as { abhayDatabase?: Database; abhayQueue?: Promise<JobQueue> };

const databaseUrl = (): string => requireSetting("DATABASE_URL", "to connect to the database");

export const getDatabase = (): Database => (shared.abhayDatabase ??= createDatabase(databaseUrl()));

export function getQueue(): Promise<JobQueue> {
  shared.abhayQueue ??= connectQueue(databaseUrl(), { worker: false, onError: (error) => console.error(`Queue error: ${error.name}`) }).catch((error: unknown) => {
    // Try again with the next request.
    delete shared.abhayQueue;
    throw error;
  });
  return shared.abhayQueue;
}
