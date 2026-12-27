import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cloneFromRemote, copyLocalProject, downloadHistoryFromRemote, hashFolder, parseRepositoryUrl } from "../src/index.ts";

const MB = 1024 * 1024;

describe("repository addresses", () => {
  it("accepts and normalizes GitHub addresses", () => {
    for (const good of ["https://github.com/expressjs/express", "https://github.com/expressjs/express.git", " https://github.com/expressjs/express/ "]) {
      expect(parseRepositoryUrl(good)).toEqual({ owner: "expressjs", name: "express", url: "https://github.com/expressjs/express" });
    }
  });

  it.each([
    "",
    "http://github.com/a/b",
    "https://gitlab.com/a/b",
    "https://github.com.evil.com/a/b",
    "https://user:pass@github.com/a/b",
    "https://github.com:444/a/b",
    "https://github.com/a",
    "https://github.com/a/b/tree/main",
    "https://github.com/a/..",
    "https://github.com/-a/b",
    "https://github.com/a/b?x=1",
    "https://github.com/a/b;id",
    "https://github.com/a/$(id)",
    "https://github.com/a/b\nhttps://github.com/c/d",
    "git@github.com:a/b.git",
    "ssh://git@github.com/a/b",
    "file:///etc",
    "ext::sh -c id",
    "--upload-pack=id",
  ])("refuses %j", (bad) => {
    expect(() => parseRepositoryUrl(bad)).toThrow("Enter a public GitHub address");
  });
});

describe("cloning", () => {
  let folder: string;
  let remote: string;
  let first: string;
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
      cwd: path.join(folder, "source"),
      encoding: "utf8",
      // Personal or system settings, such as Git LFS, must not change the test repository.
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    }).trim();

  beforeAll(async () => {
    folder = await mkdtemp(path.join(tmpdir(), "abhay-clone-"));
    const source = path.join(folder, "source");
    await mkdir(source);
    git("init", "-q", "-b", "trunk");
    git("config", "uploadpack.allowAnySHA1InWant", "true");
    await writeFile(path.join(source, "a.js"), "one\n");
    await writeFile(path.join(source, ".gitattributes"), "*.bin filter=lfs\n");
    await writeFile(path.join(source, "big.bin"), "x".repeat(2 * MB));
    git("add", "-A");
    git("commit", "-qm", "one");
    first = git("rev-parse", "HEAD");
    await writeFile(path.join(source, "a.js"), "two\n");
    git("commit", "-qam", "two");
    remote = pathToFileURL(source).href;
  });
  afterAll(() => rm(folder, { recursive: true, force: true }));

  it("gets the newest commit, or a fixed one, without the .git folder", async () => {
    const latest = path.join(folder, "latest");
    const result = await cloneFromRemote(remote, { destination: latest, maxBytes: 10 * MB, protocol: "file" });
    expect(result.defaultBranch).toBe("trunk");
    expect(result.commit).toBe(git("rev-parse", "HEAD"));
    expect(await readFile(path.join(latest, "a.js"), "utf8")).toBe("two\n");
    expect(await readdir(latest)).not.toContain(".git");

    const older = path.join(folder, "older");
    expect((await cloneFromRemote(remote, { destination: older, maxBytes: 10 * MB, protocol: "file", commit: first })).commit).toBe(first);
    expect(await readFile(path.join(older, "a.js"), "utf8")).toBe("one\n");
  });

  it("refuses an oversized repository and removes the files", async () => {
    const destination = path.join(folder, "large");
    await expect(cloneFromRemote(remote, { destination, maxBytes: MB, protocol: "file" })).rejects.toMatchObject({ code: "repository_too_large" });
    await expect(readdir(destination)).rejects.toThrow();
  });

  it("gets older versions without files, and says when some are left out", async () => {
    const commit = git("rev-parse", "HEAD");
    const all = path.join(folder, "history");
    expect(await downloadHistoryFromRemote(remote, { destination: all, commit, maxBytes: 10 * MB, protocol: "file" })).toEqual({ complete: true });
    expect(await readdir(all)).not.toContain("a.js");
    const part = path.join(folder, "part");
    expect(await downloadHistoryFromRemote(remote, { destination: part, commit, maxBytes: 10 * MB, protocol: "file", commits: 1 })).toEqual({ complete: false });
    await expect(downloadHistoryFromRemote(remote, { destination: path.join(folder, "bad"), commit: "--help", maxBytes: MB })).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("refuses other protocols and bad commits", async () => {
    const destination = path.join(folder, "refused");
    await expect(cloneFromRemote(remote, { destination, maxBytes: MB })).rejects.toMatchObject({ code: "repository_unavailable" });
    await expect(cloneFromRemote(remote, { destination, maxBytes: MB, commit: "--help" })).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("local projects", () => {
  it("copies files, keeps links as links and identifies the content", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "abhay-local-"));
    try {
      const source = path.join(folder, "source");
      await mkdir(path.join(source, "node_modules/x"), { recursive: true });
      await writeFile(path.join(source, "a.js"), "one");
      await symlink("/etc/passwd", path.join(source, "link"));
      const { commit } = await copyLocalProject(source, path.join(folder, "copy"), MB);
      expect((await readdir(path.join(folder, "copy"))).sort()).toEqual(["a.js", "link"]);
      expect(await hashFolder(source)).toBe(commit);
      await chmod(path.join(source, "a.js"), 0o755);
      expect(await hashFolder(source)).not.toBe(commit);
      await expect(copyLocalProject(source, path.join(folder, "small"), 2)).rejects.toMatchObject({ code: "repository_too_large" });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
