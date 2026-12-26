import { PgBoss } from "pg-boss";

export const JOB_NAMES = ["scan", "fix", "verification", "pull-request", "delete-project"] as const;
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
