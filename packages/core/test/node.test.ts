import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadLimits } from "../src/index.ts";
import { fingerprint, isSafeRelativePath, matchHash, readProjectFile, run } from "../src/node.ts";

describe("fingerprint", () => {
  const code = ["const a = 1;", "", "run(input);", "done();"];
  const at = (lines: string[], line: number) => ({ rule: "r", file: "a.js", lines, startLine: line, endLine: line });

  it("survives moved lines and changed indentation", () => {
    const moved = ["// new", "import x from 'x';", "const a = 1;", "   run(input);", "done();"];
    // Two lines above are part of the nearby code, so keep them equal here.
    const original = ["import x from 'x';", "const a = 1;", "", "run(input);", "done();"];
    expect(fingerprint(at(moved, 4))).toBe(fingerprint(at(original, 4)));
  });

  it("changes with the rule, file or code", () => {
    const base = fingerprint(at(code, 3));
    expect(fingerprint({ ...at(code, 3), rule: "other" })).not.toBe(base);
    expect(fingerprint({ ...at(code, 3), file: "b.js" })).not.toBe(base);
    expect(fingerprint(at(["const a = 1;", "", "run(safe);", "done();"], 3))).not.toBe(base);
  });

  it("has a match hash that ignores neighbours", () => {
    expect(matchHash(at(["x", "run(input);", "y"], 2))).toBe(matchHash(at(["p", "run(input);", "q"], 2)));
  });
});

describe("project paths", () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "abhay-core-"));
    await mkdir(path.join(root, "p/src"), { recursive: true });
    await writeFile(path.join(root, "outside.txt"), "secret");
    await writeFile(path.join(root, "p/src/a.js"), "ok");
    await symlink(path.join(root, "outside.txt"), path.join(root, "p/link.js"));
    await symlink(root, path.join(root, "p/dir"));
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  it("rejects unsafe path text", () => {
    for (const bad of ["", "/etc/passwd", "../x", "a/../b", "a//b", "./a", "a\\b", "C:/x", "a\0b", ".git/config", "x/.GIT/y"]) {
      expect(isSafeRelativePath(bad), bad).toBe(false);
    }
    expect(isSafeRelativePath("src/a.js")).toBe(true);
  });

  it("reads files inside the project only", async () => {
    const project = path.join(root, "p");
    expect(await readProjectFile(project, "src/a.js")).toBe("ok");
    for (const bad of ["link.js", "dir/outside.txt", "src", "missing.js", "../outside.txt"]) {
      await expect(readProjectFile(project, bad), bad).rejects.toThrow("not a regular file");
    }
  });
});

describe("run", () => {
  it("does not interpret shell syntax", async () => {
    const result = await run("echo", ["$(id); `id`"]);
    expect(result.stdout.trim()).toBe("$(id); `id`");
  });

  it("limits output and time", async () => {
    const loud = await run(process.execPath, ["-e", "process.stdout.write('x'.repeat(5000))"], { maxOutputBytes: 100 });
    expect(loud.stdout).toHaveLength(100);
    expect(loud.truncated).toBe(true);
    const slow = await run("sleep", ["20"], { timeoutMs: 100 });
    expect(slow.timedOut).toBe(true);
  });
});

describe("limits", () => {
  it("has the documented defaults and accepts overrides", () => {
    expect(loadLimits()).toMatchObject({ repositoryBytes: 200 * 1024 * 1024, verificationMs: 600_000, memoryMb: 2048, cpus: 2, logBytes: 1024 * 1024 });
    expect(loadLimits({ ABHAY_MEMORY_MB: "512" }).memoryMb).toBe(512);
    expect(() => loadLimits({ ABHAY_CPUS: "-1" })).toThrow("ABHAY_CPUS");
  });
});
