import { createHash } from "node:crypto";
import { gitBlobHash } from "@abhay/github";

interface Commit { sha: string; tree: { sha: string }; parents: { sha: string }[] }

/** A small copy of the parts of GitHub that pull requests need. It keeps its state between calls. */
export class FakeGitHub {
  readonly commits = new Map<string, Commit>();
  readonly branches = new Map<string, string>();
  readonly pulls: { html_url: string; head: string; title: string; body: string; base: string }[] = [];
  readonly calls: string[] = [];
  readonly authorizations = new Set<string | null>();
  trees: { path: string; mode: string; content: string }[][] = [];
  permissions = { push: true };
  /** Newest content on the main branch. */
  files: Record<string, string>;
  /** Lets a test answer a call itself, for example with an error. */
  intercept: (call: string) => Response | undefined = () => undefined;

  constructor(readonlyBase: string, files: Record<string, string>) {
    this.files = files;
    this.commits.set(readonlyBase, { sha: readonlyBase, tree: { sha: "base-tree" }, parents: [] });
  }

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = decodeURIComponent(url.pathname.replace("/repos/o/r", "")) || "/";
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const call = `${method} ${path}`;
    this.calls.push(call);
    this.authorizations.add(new Headers(init?.headers).get("authorization"));
    const reply = (json: unknown, status = 200) => Response.json(json, { status });
    const missing = () => reply({ message: "Not Found" }, 404);
    const special = this.intercept(call);
    if (special) return special;
    if (url.origin !== "https://api.github.com" || !url.pathname.startsWith("/repos/o/r")) return missing();
    const hash = (value: unknown) => createHash("sha1").update(JSON.stringify(value)).digest("hex");

    if (call === "GET /") return reply({ default_branch: "main", archived: false, permissions: this.permissions });
    if (call === "GET /pulls") return reply(this.pulls.filter((pull) => `o:${pull.head}` === url.searchParams.get("head")));
    if (path.startsWith("/contents/")) {
      const content = this.files[path.slice("/contents/".length)];
      return content === undefined ? missing() : reply({ sha: gitBlobHash(content) });
    }
    if (path.startsWith("/git/commits/")) return this.commits.has(path.slice(13)) ? reply(this.commits.get(path.slice(13))) : missing();
    if (call === "POST /git/trees") {
      this.trees.push(body.tree);
      return reply({ sha: hash(body) }, 201);
    }
    if (call === "POST /git/commits") {
      // Real commits contain the time, so the same content gives a new hash each time.
      const commit = { sha: hash([body, this.commits.size]), tree: { sha: body.tree }, parents: body.parents.map((sha: string) => ({ sha })) };
      this.commits.set(commit.sha, commit);
      return reply(commit, 201);
    }
    if (call === "POST /git/refs") {
      const name = body.ref.replace("refs/heads/", "");
      if (this.branches.has(name)) return reply({ message: "Reference already exists" }, 422);
      this.branches.set(name, body.sha);
      return reply({}, 201);
    }
    if (path.startsWith("/git/ref/heads/")) {
      const sha = this.branches.get(path.slice(15));
      return sha ? reply({ object: { sha } }) : missing();
    }
    if (call === "POST /pulls") {
      const pull = { html_url: `https://github.com/o/r/pull/${this.pulls.length + 1}`, head: body.head, title: body.title, body: body.body, base: body.base };
      this.pulls.push(pull);
      return reply(pull, 201);
    }
    return missing();
  };
}
