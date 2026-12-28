import { AbhayError } from "@abhay/core";
import pg from "pg";
import { PgBoss } from "pg-boss";

export const JOB_NAMES = ["scan", "fix", "verification", "pull-request", "delete-project", "site-proof", "site-scan", "site-explanation"] as const;
export type JobName = (typeof JOB_NAMES)[number];

/** A job holds only the id of a database record. The record holds all state, so a job is safe to repeat. */
export interface JobQueue {
  send(name: JobName, id: string): Promise<void>;
}

export interface QueueConnection extends JobQueue {
  /** Runs jobs one at a time for each name. */
  work(name: JobName, handler: (id: string) => Promise<void>): Promise<void>;
  close(): Promise<void>;
}

export async function connectQueue(url: string, options: { worker: boolean; onError: (error: Error) => void }): Promise<QueueConnection> {
  const boss = new PgBoss({ connectionString: url, schedule: false, supervise: options.worker });
  boss.on("error", options.onError);
  await boss.start();
  for (const name of JOB_NAMES) await boss.createQueue(name, { retryLimit: 2, retryDelay: 5, expireInSeconds: 3600 });
  return {
    async send(name, id) {
      await boss.send(name, { id });
    },
    async work(name, handler) {
      await boss.work<{ id: string }>(name, { batchSize: 1, pollingIntervalSeconds: 0.5 }, async (jobs) => {
        for (const job of jobs) await handler(job.data.id);
      });
    },
    close: () => boss.stop({ graceful: false }),
  };
}

/** Makes sure that only one worker uses a database. PostgreSQL frees the lock when the worker ends, even after a crash. */
export async function lockWorker(url: string, onLost: () => void): Promise<{ release: () => Promise<void> }> {
  const client = new pg.Client({ connectionString: url, keepAlive: true });
  await client.connect();
  const { rows } = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock(2243, 1) AS locked");
  if (!rows[0]?.locked) {
    await client.end();
    throw new AbhayError("conflict", "Another worker is already running for this database. Stop it first.");
  }
  client.on("error", onLost);
  return {
    release: () => {
      client.off("error", onLost);
      client.on("error", () => undefined);
      return client.end();
    },
  };
}
