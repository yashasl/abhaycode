import { z } from "zod";

const positive = z.coerce.number().positive();

/** Limits can be changed with environment variables named ABHAY_<NAME>. */
const limitsSchema = z.object({
  REPOSITORY_MB: positive.default(200),
  VERIFICATION_MINUTES: positive.default(10),
  SCAN_MINUTES: positive.default(5),
  MEMORY_MB: positive.int().default(2048),
  CPUS: positive.default(2),
  PIDS: positive.int().default(256),
  DISK_MB: positive.int().default(4096),
  LOG_KB: positive.int().default(1024),
});

export interface Limits {
  repositoryBytes: number;
  verificationMs: number;
  scanMs: number;
  memoryMb: number;
  cpus: number;
  pids: number;
  diskMb: number;
  logBytes: number;
}

export function loadLimits(env: Record<string, string | undefined> = {}): Limits {
  const input: Record<string, string> = {};
  for (const key of Object.keys(limitsSchema.shape)) {
    const value = env[`ABHAY_${key}`];
    if (value) input[key] = value;
  }
  const parsed = limitsSchema.safeParse(input);
  if (!parsed.success) {
    const names = parsed.error.issues.map((issue) => `ABHAY_${String(issue.path[0])}`).join(", ");
    throw new Error(`These limits must be positive numbers: ${names}`);
  }
  const l = parsed.data;
  return {
    repositoryBytes: l.REPOSITORY_MB * 1024 * 1024,
    verificationMs: l.VERIFICATION_MINUTES * 60_000,
    scanMs: l.SCAN_MINUTES * 60_000,
    memoryMb: l.MEMORY_MB,
    cpus: l.CPUS,
    pids: l.PIDS,
    diskMb: l.DISK_MB,
    logBytes: l.LOG_KB * 1024,
  };
}
