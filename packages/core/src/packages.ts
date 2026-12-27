import type { Finding } from "./types.ts";

const numbers = (version: string): number[] => (/^\D*(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(version)?.slice(1) ?? []).map((part) => Number(part || 0));
/** Compares the three main numbers of two versions. */
export function compareVersions(a: string, b: string): number {
  const [left, right] = [numbers(a), numbers(b)];
  return [0, 1, 2].map((index) => (left[index] ?? 0) - (right[index] ?? 0)).find((difference) => difference !== 0) ?? 0;
}

export interface PackageUpdate {
  name: string;
  /** The installed version with the known problems. */
  version: string;
  /** The first version in which all of them are fixed. */
  target: string;
}

/**
 * What to update for a finding about a package, or nothing when Abhay cannot prepare it.
 * It reads the texts that the package scanner writes. A test keeps both in step.
 */
export function packageUpdate(finding: Pick<Finding, "kind" | "rule" | "title" | "message" | "file">): PackageUpdate | undefined {
  if (finding.kind !== "package" || finding.rule !== "vulnerable-package") return undefined;
  // Verification installs only npm projects with a lockfile in the main folder.
  if (!["package-lock.json", "npm-shrinkwrap.json"].includes(finding.file)) return undefined;
  // An update would not remove a problem without a fixed version.
  if (finding.message.includes("No fixed version is known")) return undefined;
  const [, name, version] = /^Vulnerable package: ((?:@[a-z0-9~][\w.~-]*\/)?[a-z0-9~][\w.~-]*) (\d[\w.+-]*)$/i.exec(finding.title) ?? [];
  const target = /Update it to version (\d[\w.+-]*) or later\./.exec(finding.message)?.[1];
  return name && version && target ? { name, version, target } : undefined;
}
