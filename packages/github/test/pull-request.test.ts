import { beforeEach, describe, expect, it } from "vitest";
import { FakeGitHub } from "../../../tests/support/fake-github.ts";
import { gitBlobHash, openPullRequest } from "../src/index.ts";

const baseCommit = "a".repeat(40);
let github: FakeGitHub;
const open = () =>
  openPullRequest({
    repository: { owner: "o", name: "r" }, token: "test-token", baseCommit, branch: "abhay/update-1", title: "Update a.js", body: "Text",
    files: [{ path: "src/a.js", before: "old", after: "new", executable: false }], fetch: github.fetch,
  });
beforeEach(() => { github = new FakeGitHub(baseCommit, { "src/a.js": "old" }); });

describe("opening a pull request", () => {
  it("uses the same file hashes as Git", () => {
    expect(gitBlobHash("hello\n")).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });

  it("creates one commit on the scanned commit and never merges", async () => {
    expect(await open()).toEqual({ url: "https://github.com/o/r/pull/1" });
    expect(github.trees).toEqual([[{ path: "src/a.js", mode: "100644", type: "blob", content: "new" }]]);
    expect(github.commits.get(github.branches.get("abhay/update-1") ?? "")?.parents).toEqual([{ sha: baseCommit }]);
    expect(github.pulls[0]).toMatchObject({ base: "main", head: "abhay/update-1" });
    expect(github.calls.filter((call) => /merge|PATCH|PUT|DELETE/.test(call))).toEqual([]);
    expect([...github.authorizations]).toEqual(["Bearer test-token"]);
  });

  it("does not create a second pull request when it is repeated", async () => {
    const first = await open();
    expect(await open()).toEqual(first);
    expect(github.pulls).toHaveLength(1);
  });

  it("continues after an interruption at any step", async () => {
    for (const step of ["POST /git/trees", "POST /git/commits", "POST /git/refs", "GET /git/ref/heads/abhay/update-1", "POST /pulls"]) {
      github = new FakeGitHub(baseCommit, { "src/a.js": "old" });
      github.intercept = (call) => (call === step ? new Response("{}", { status: 502 }) : undefined);
      await expect(open(), step).rejects.toMatchObject({ code: "github_failed" });
      github.intercept = () => undefined;
      await open();
      expect(github.pulls, step).toHaveLength(1);
      expect(github.branches.size, step).toBe(1);
    }
  });

  it("does not touch an existing branch with other content", async () => {
    github.commits.set("other", { sha: "other", tree: { sha: "x" }, parents: [{ sha: baseCommit }] });
    github.branches.set("abhay/update-1", "other");
    await expect(open()).rejects.toThrow("already exists with other content");
    expect(github.branches.get("abhay/update-1")).toBe("other");
    expect(github.pulls).toHaveLength(0);
  });

  it("stops when newer code conflicts, before anything is written", async () => {
    github.files = { "src/a.js": "changed by someone" };
    await expect(open()).rejects.toThrow("changed after the scan");
    github.files = {};
    await expect(open()).rejects.toThrow("no longer exists");
    github.files = { "src/a.js": "old" };
    github.commits.clear();
    await expect(open()).rejects.toThrow("no longer in the repository");
    expect(github.calls.filter((call) => call.startsWith("POST"))).toEqual([]);
  });

  it("explains missing permission", async () => {
    github.permissions = { push: false };
    await expect(open()).rejects.toThrow("cannot write to this repository");
    for (const [status, text] of [[401, "did not accept"], [404, "cannot see this repository"], [403, "write access"]] as const) {
      github.intercept = () => new Response("{}", { status });
      await expect(open()).rejects.toThrow(text);
    }
  });
});
