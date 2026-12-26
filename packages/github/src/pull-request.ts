import { createHash } from "node:crypto";
import { AbhayError } from "@abhay/core";
import { z } from "zod";
import type { Repository } from "./url.ts";

export interface PullRequestInput {
  repository: Pick<Repository, "owner" | "name">;
  token: string;
  /** The scanned commit. The new branch starts here. */
  baseCommit: string;
  branch: string;
  title: string;
  body: string;
  files: { path: string; before: string; after: string; executable: boolean }[];
  signal?: AbortSignal;
  fetch?: typeof globalThis.fetch;
}

const shaSchema = z.object({ sha: z.string() });
const repositorySchema = z.object({ default_branch: z.string(), archived: z.boolean().default(false), permissions: z.object({ push: z.boolean() }).optional() });
const pullSchema = z.object({ html_url: z.url({ protocol: /^https$/, hostname: /^github\.com$/ }) });
const commitSchema = z.object({ sha: z.string(), tree: shaSchema, parents: z.array(shaSchema) });

/** The hash that Git gives to a file with this content. */
export function gitBlobHash(content: string): string {
  const bytes = Buffer.from(content, "utf8");
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

const conflict = (message: string) => new AbhayError("conflict", message);

/**
 * Creates a branch with one commit and opens a pull request, using only the GitHub API.
 * It never merges and never changes an existing branch. It can be repeated: work that is already done is reused.
 */
export async function openPullRequest(input: PullRequestInput): Promise<{ url: string }> {
  const { repository, branch, baseCommit, files } = input;
  const base = `/repos/${repository.owner}/${repository.name}`;

  const call = async (method: "GET" | "POST", path: string, body?: object): Promise<{ status: number; json: unknown }> => {
    let response: Response;
    try {
      response = await (input.fetch ?? fetch)(`https://api.github.com${path}`, {
        method,
        redirect: "error",
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${input.token}`,
          "user-agent": "abhay",
          "x-github-api-version": "2022-11-28",
          ...(body ? { "content-type": "application/json" } : {}),
        },
        signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(input.signal ? [input.signal] : [])]),
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (error) {
      throw new AbhayError("github_failed", "GitHub could not be reached. Try again later.", { cause: error });
    }
    if (response.status === 401) throw new AbhayError("github_permission", "GitHub did not accept GITHUB_TOKEN. It may be wrong or expired.");
    if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
      throw new AbhayError("github_failed", "GitHub is limiting requests. Try again later.");
    }
    if (response.status === 403) {
      throw new AbhayError("github_permission", "GITHUB_TOKEN may not do this. For this repository, it needs write access to contents and pull requests.");
    }
    if (response.status >= 500) throw new AbhayError("github_failed", "GitHub has a problem at the moment. Try again later.");
    return { status: response.status, json: await response.json().catch(() => undefined) };
  };
  const read = <T>(result: { status: number; json: unknown }, schema: z.ZodType<T>, action: string): T => {
    const parsed = result.status < 300 ? schema.safeParse(result.json) : undefined;
    if (!parsed?.success) throw new AbhayError("github_failed", `GitHub could not ${action} (status ${result.status}).`);
    return parsed.data;
  };

  const found = await call("GET", base);
  if (found.status === 404) throw new AbhayError("github_permission", "GITHUB_TOKEN cannot see this repository. Add the repository to the token.");
  const info = read(found, repositorySchema, "read the repository");
  if (info.archived) throw new AbhayError("github_permission", "The repository is archived, so it cannot be changed.");
  if (!info.permissions?.push) throw new AbhayError("github_permission", "You cannot write to this repository with this GITHUB_TOKEN.");

  const findExisting = async (): Promise<string | undefined> => {
    const query = new URLSearchParams({ head: `${repository.owner}:${branch}`, state: "all" });
    return read(await call("GET", `${base}/pulls?${query}`), z.array(pullSchema), "list pull requests")[0]?.html_url;
  };
  const existing = await findExisting();
  if (existing) return { url: existing };

  // The fix was tested on the scanned version. Stop when someone has changed the same file since then.
  for (const file of files) {
    const path = file.path.split("/").map(encodeURIComponent).join("/");
    const current = await call("GET", `${base}/contents/${path}?${new URLSearchParams({ ref: info.default_branch })}`);
    if (current.status === 404) throw conflict(`${file.path} no longer exists in the newest version. Scan the project again.`);
    if (read(current, shaSchema, "read a file").sha !== gitBlobHash(file.before)) {
      throw conflict(`${file.path} changed after the scan. Scan the project again and review a new fix.`);
    }
  }

  const start = await call("GET", `${base}/git/commits/${baseCommit}`);
  if (start.status === 404 || start.status === 422) throw conflict("The scanned commit is no longer in the repository. Scan the project again.");
  const { tree: baseTree } = read(start, commitSchema, "read the scanned commit");
  const tree = read(
    await call("POST", `${base}/git/trees`, {
      base_tree: baseTree.sha,
      tree: files.map((file) => ({ path: file.path, mode: file.executable ? "100755" : "100644", type: "blob", content: file.after })),
    }),
    shaSchema,
    "save the change",
  );

  const refPath = `${base}/git/ref/heads/${branch}`;
  let ref = await call("GET", refPath);
  if (ref.status === 404) {
    const commit = read(await call("POST", `${base}/git/commits`, { message: input.title, tree: tree.sha, parents: [baseCommit] }), shaSchema, "create a commit");
    const created = await call("POST", `${base}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha });
    // 422 means that the branch appeared in the meantime. It is checked below.
    if (created.status !== 422) read(created, z.object({}), "create a branch");
    ref = await call("GET", refPath);
  }
  const head = read(ref, z.object({ object: shaSchema }), "read the branch").object.sha;
  const current = read(await call("GET", `${base}/git/commits/${head}`), commitSchema, "read the branch");
  if (current.tree.sha !== tree.sha || current.parents.length !== 1 || current.parents[0]?.sha !== baseCommit) {
    throw conflict(`The branch ${branch} already exists with other content. Delete or rename it on GitHub, then try again.`);
  }

  const opened = await call("POST", `${base}/pulls`, { title: input.title, body: input.body, head: branch, base: info.default_branch });
  if (opened.status === 422) {
    const url = await findExisting();
    if (url) return { url };
    throw conflict("GitHub refused the pull request. The change may already be in the main branch.");
  }
  return { url: read(opened, pullSchema, "open the pull request").html_url };
}
