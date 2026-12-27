import { createEdits, createFixDiff, type FixDiff, fixScope } from "@abhay/ai";
import { AbhayError, compareVersions, type Edit, type Limits, type PackageUpdate, publicErrorMessage } from "@abhay/core";
import { readProjectFile } from "@abhay/core/node";
import { z } from "zod";
import { DockerSession, ensureImage, NODE_IMAGE } from "./docker.ts";
import { npmOptions, REGISTRY_HOST, startProxy } from "./proxy.ts";

const MAX_BYTES = 20 * 1024 * 1024;
const PROJECT = "/home/node/project";
const MAX_PARENTS = 40;

const names = z.record(z.string(), z.unknown()).default({});
const lockSchema = z.object({
  lockfileVersion: z.number().int().min(2).max(3),
  packages: z.record(z.string(), z.object({ version: z.string().optional(), dependencies: names, optionalDependencies: names, peerDependencies: names }).loose()),
});
type Lock = z.infer<typeof lockSchema>;
const manifestSchema = z.object({ dependencies: names, devDependencies: names, optionalDependencies: names }).loose();

export interface UpdateOptions {
  root: string;
  finding: { kind: "package"; file: string };
  update: PackageUpdate;
  limits: Limits;
  owner: string;
  project?: string;
  signal?: AbortSignal;
}

export type UpdateResult = { proposal: Pick<FixDiff, "diff" | "diffHash"> & { edits: Edit[]; reason: string } } | { noFixReason: string };

const nameOf = (location: string): string => location.slice(location.lastIndexOf("node_modules/") + "node_modules/".length);
export const installedVersions = (lock: Lock, name: string): string[] =>
  Object.entries(lock.packages).flatMap(([location, item]) => (location.includes("node_modules/") && nameOf(location) === name && item.version ? [item.version] : []));

/** Every package that needs this one, directly or through others. */
export function packagesThatNeed(lock: Lock, name: string): string[] {
  const found = new Set<string>();
  const pending = [name];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    for (const [location, item] of Object.entries(lock.packages)) {
      if (!location.includes("node_modules/")) continue;
      const parent = nameOf(location);
      if (parent === name || found.has(parent) || ![item.dependencies, item.optionalDependencies, item.peerDependencies].some((list) => Object.hasOwn(list, current))) continue;
      found.add(parent);
      pending.push(parent);
    }
  }
  return [...found].sort();
}

/** The old version is gone, and no copy has a new version that still has the problem. */
export function isUpdated(before: Lock, after: Lock, { name, version, target }: PackageUpdate): boolean {
  const old = installedVersions(before, name);
  const now = installedVersions(after, name);
  return old.includes(version) && !now.includes(version) && now.every((item) => old.includes(item) || compareVersions(item, target) >= 0);
}

/**
 * Lets npm change only the lockfile, and package.json when it must, in a container without install scripts.
 * It tries the smallest change first. The project itself stays as it is.
 */
export async function proposePackageUpdate(options: UpdateOptions): Promise<UpdateResult> {
  const { root, finding, update, limits } = options;
  const { name, version, target } = update;
  const files = [...new Set([finding.file, "package.json"])];
  const read = async (file: string) => (await readProjectFile(root, file, MAX_BYTES)).toString();
  const before = new Map(await Promise.all(files.map(async (file) => [file, await read(file)] as const)));
  const parseLock = (text: string | undefined) => lockSchema.safeParse(JSON.parse(text ?? "null"));

  let lock: Lock;
  let manifest: z.infer<typeof manifestSchema>;
  try {
    const parsed = parseLock(before.get(finding.file));
    if (!parsed.success) return { noFixReason: "The lockfile is too old or has an unknown format. Run npm install with a current version of npm, commit the lockfile and scan again." };
    lock = parsed.data;
    manifest = manifestSchema.parse(JSON.parse(before.get("package.json") ?? ""));
  } catch {
    return { noFixReason: "The package.json file or the lockfile could not be read." };
  }

  const session = new DockerSession(options);
  try {
    await ensureImage(NODE_IMAGE);
    const proxy = await startProxy(session, REGISTRY_HOST);
    const deadline = Date.now() + limits.scanMs;

    const attempt = async (command: string[]): Promise<Map<string, string> | undefined> => {
      // Every attempt starts from the original files.
      const volume = await session.createVolume();
      await session.copyIn(volume, root, "project");
      const run = (args: string[], network?: string) =>
        session.runStep({
          image: NODE_IMAGE,
          command: args,
          volumes: [{ name: volume, path: "/home/node" }],
          workdir: PROJECT,
          env: { HTTPS_PROXY: proxy.url, https_proxy: proxy.url },
          ...(network ? { network } : {}),
          timeoutMs: Math.max(1, deadline - Date.now()),
          maxOutputBytes: MAX_BYTES,
        });
      const step = await run(["npm", ...command, "--package-lock-only", `--lockfile-version=${lock.lockfileVersion}`, ...npmOptions(proxy.url)], proxy.network);
      if (step.stopped === "aborted") throw new AbhayError("sandbox_failed", "The run was cancelled.");
      if (step.stopped) throw new AbhayError("limit_reached", "Preparing the update reached a limit.");
      if (step.exitCode !== 0) return undefined;
      const changed = new Map<string, string>();
      for (const file of files) {
        const { exitCode, stdout, truncated } = await run(["cat", file]);
        if (exitCode !== 0 || truncated) return undefined;
        changed.set(file, stdout);
      }
      const after = parseLock(changed.get(finding.file));
      return after.success && isUpdated(lock, after.data, update) ? changed : undefined;
    };

    const wanted = [manifest.dependencies, manifest.devDependencies, manifest.optionalDependencies].map((list) => list[name]).find((range) => typeof range === "string");
    const parents = packagesThatNeed(lock, name).slice(0, MAX_PARENTS);
    const attempts = [
      ["update", name],
      // An exact version in package.json stays exact.
      ...(typeof wanted === "string" ? [["install", `${name}@^${target}`, ...(/^\d/.test(wanted) ? ["--save-exact"] : [])]] : []),
      ...(parents.length > 0 ? [["update", name, ...parents]] : []),
    ];
    for (const command of attempts) {
      const after = await attempt(command);
      if (!after) continue;
      const edits = files.flatMap((file) => createEdits(file, before.get(file) ?? "", after.get(file) ?? ""));
      const { diff, diffHash } = await createFixDiff(root, edits, ...fixScope(finding));
      const newLock = parseLock(after.get(finding.file));
      const versions = newLock.success ? [...new Set(installedVersions(newLock.data, name))].filter((item) => item !== version) : [];
      const major = versions.some((item) => compareVersions(`${item.split(".")[0]}.0.0`, `${version.split(".")[0]}.0.0`) > 0);
      const reason = [
        versions.length > 0 ? `npm updates ${name} from ${version} to ${versions.join(" and ")}.` : `The project no longer needs ${name} after this update.`,
        command.length > 2 && command[0] === "update" ? "Packages that need it are updated too, within the versions that package.json allows." : "",
        major ? "This is a new main version, so parts of it can work differently. Read its release notes." : "",
        "No AI was used.",
      ];
      return { proposal: { edits, diff, diffHash, reason: reason.filter(Boolean).join(" ") } };
    }
    return {
      noFixReason:
        typeof wanted === "string"
          ? `npm could not update ${name} to version ${target} or later, for example because another package does not allow it.`
          : `Another package brings in ${name} and does not allow version ${target} or later yet. "npm ls ${name}" shows which one. Update or replace that package.`,
    };
  } catch (error) {
    if (options.signal?.aborted) throw error;
    // For example, the change is too large to review.
    if (error instanceof AbhayError && error.code === "ai_answer_refused") return { noFixReason: `The update could not be prepared. ${publicErrorMessage(error)}` };
    throw error;
  } finally {
    await session.cleanup();
  }
}
