/** Keeps a scan gentle. Self-contained, because it also runs inside a scan container. */

const NORMAL_SAMPLES = 3;
/** Very fast sites vary a lot in percent, so shorter times than this count as this. */
const SMALLEST_NORMAL_MS = 100;
const SLOW_PAUSE_MS = 10_000;
const BUSY_PAUSE_MS = 5_000;
const LONGEST_PAUSE_MS = 120_000;
const BUSY_ANSWERS = 3;

const median = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Reads a Retry-After header, which holds seconds or a date. */
export function retryAfterMs(header: string | undefined, now: number): number | undefined {
  if (!header) return undefined;
  const time = /^\d+$/.test(header.trim()) ? Number(header) * 1000 : Date.parse(header) - now;
  return Number.isFinite(time) ? Math.max(0, time) : undefined;
}

export class Pace {
  readonly #gapMs: number;
  readonly #times: number[] = [];
  #busy = 0;
  #pauseMs = 0;
  #stopReason: string | undefined;
  #normalMs: number | undefined;

  constructor(options: { requestsPerSecond: number }) {
    this.#gapMs = 1000 / options.requestsPerSecond;
  }

  /** Why no more requests may be sent, if that is so. */
  get stopReason(): string | undefined {
    return this.#stopReason;
  }

  /** The site's normal response time, known after the first few answers. */
  get normalMs(): number | undefined {
    return this.#normalMs;
  }

  /** How long to wait before the next request. */
  get waitMs(): number {
    return Math.max(this.#gapMs, this.#pauseMs);
  }

  record(answer: { status: number; ms: number; retryAfter?: string | undefined }, now = Date.now()): void {
    this.#pauseMs = 0;
    if (answer.status === 429 || answer.status === 503) {
      this.#busy += 1;
      const pause = retryAfterMs(answer.retryAfter, now) ?? BUSY_PAUSE_MS;
      if (this.#busy >= BUSY_ANSWERS) this.#stopReason = "The site said three times in a row that it is too busy.";
      else if (pause > LONGEST_PAUSE_MS) this.#stopReason = "The site asked for a long pause.";
      this.#pauseMs = pause;
      return;
    }
    this.#busy = 0;
    this.#times.push(answer.ms);
    if (this.#normalMs === undefined) {
      if (this.#times.length === NORMAL_SAMPLES) this.#normalMs = median(this.#times);
      return;
    }
    const slower = median(this.#times.slice(-NORMAL_SAMPLES)) / Math.max(this.#normalMs, SMALLEST_NORMAL_MS);
    if (slower >= 3) this.#stopReason = "The site became three times slower than normal.";
    else if (slower >= 2) this.#pauseMs = SLOW_PAUSE_MS;
  }
}
