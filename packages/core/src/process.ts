import { spawn } from "node:child_process";

export interface RunOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  input?: NodeJS.ReadableStream;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Output beyond this size is discarded, not buffered. */
  maxOutputBytes?: number;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  /** Both streams in the order they arrived. */
  output: string;
  truncated: boolean;
  timedOut: boolean;
  aborted: boolean;
}

/** Runs a program with an argument list. Never uses a shell. */
export function run(command: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
  const max = options.maxOutputBytes ?? 1024 * 1024;
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: (options.env ?? process.env) as NodeJS.ProcessEnv,
      stdio: [options.input ? "pipe" : "ignore", "pipe", "pipe"],
      shell: false,
    });
    const chunks: { stream: "out" | "err"; data: Buffer }[] = [];
    let size = 0;
    let truncated = false;
    let timedOut = false;
    let aborted = false;
    const collect = (stream: "out" | "err") => (data: Buffer) => {
      const room = max - size;
      if (data.length > room) truncated = true;
      if (room > 0) {
        const kept = data.subarray(0, room);
        size += kept.length;
        chunks.push({ stream, data: kept });
      }
    };
    child.stdout?.on("data", collect("out"));
    child.stderr?.on("data", collect("err"));

    const kill = () => child.kill("SIGKILL");
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          kill();
        }, options.timeoutMs)
      : undefined;
    const onAbort = () => {
      aborted = true;
      kill();
    };
    if (options.signal?.aborted) onAbort();
    options.signal?.addEventListener("abort", onAbort, { once: true });

    if (options.input && child.stdin) {
      // The program may exit before reading everything.
      child.stdin.on("error", () => undefined);
      options.input.pipe(child.stdin);
    }
    const finish = () => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    };
    child.on("error", (error) => {
      finish();
      reject(error);
    });
    child.on("close", (code) => {
      finish();
      const text = (stream?: "out" | "err") =>
        Buffer.concat(chunks.filter((c) => !stream || c.stream === stream).map((c) => c.data)).toString("utf8");
      resolve({ code, stdout: text("out"), stderr: text("err"), output: text(), truncated, timedOut, aborted });
    });
  });
}
