import type { AiProvider } from "@abhay/ai";
import type { Limits } from "@abhay/core";
import type { Database } from "@abhay/db";
import type { DnsReader, Probe } from "@abhay/website";

export interface WorkerContext {
  db: Database;
  limits: Limits;
  /** Folder for downloaded projects. */
  dataFolder: string;
  /** Label for containers and volumes, so leftovers can be found after a crash. */
  owner: string;
  /** Look for packages with known problems at osv.dev. Tests turn this off, because the answers change over time. */
  checkPackages: boolean;
  /** Creates the AI provider. Throws a clear error when a setting is missing. */
  aiProvider: () => AiProvider;
  /** Returns the token, or throws a clear error when the setting is missing. */
  githubToken: () => string;
  /** Tests replace this to avoid real requests to GitHub. */
  fetch?: typeof globalThis.fetch;
  /** Creates the probe that checks a site's DNS and files. Tests replace it to avoid the network. */
  siteProbe?: () => Probe;
  /** Reads the email and certificate records of a domain. Tests replace it to avoid the network. */
  siteDns?: () => DnsReader;
  /** For tests only: practice sites have private addresses. main.ts never sets this. */
  testOnlySiteAddress?: string;
  /** Requests each second to a practice site, so tests that are not about speed end sooner. */
  testOnlySiteSpeed?: number;
  log: (message: string) => void;
  /** Called when the worker cannot continue. */
  onFatal?: () => void;
}

/** Lets the deletion of a project stop everything that is running for it. */
export class ActiveJobs {
  readonly #jobs = new Map<string, Set<{ stop: AbortController; done: Promise<unknown> }>>();

  async run<T>(projectId: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const stop = new AbortController();
    const done = work(stop.signal);
    const job = { stop, done };
    const jobs = this.#jobs.get(projectId) ?? new Set();
    this.#jobs.set(projectId, jobs.add(job));
    try {
      return await done;
    } finally {
      jobs.delete(job);
      if (jobs.size === 0) this.#jobs.delete(projectId);
    }
  }

  async stopProject(projectId: string): Promise<void> {
    const jobs = [...(this.#jobs.get(projectId) ?? [])];
    for (const job of jobs) job.stop.abort();
    await Promise.allSettled(jobs.map((job) => job.done));
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.#jobs.keys()].map((id) => this.stopProject(id)));
  }
}
