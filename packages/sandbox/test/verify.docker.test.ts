import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadLimits } from "@abhay/core";
import { afterAll, describe, expect, it } from "vitest";
import { listOwnerResources, verifyFix } from "../src/index.ts";
import { FIXTURES, sqlFix, verifyFixture } from "./helpers.ts";

const owner = "test-verify";

describe.concurrent("verification", () => {
  afterAll(async () => expect(await listOwnerResources(owner)).toEqual([]));

  it("verifies a good fix", async () => {
    const report = await verifyFixture("express-sample", "sql-injection", sqlFix, { owner });
    expect(report.reason).toContain("Every check that could run passed");
    expect(report.result).toBe("verified");
    expect(report.checks.map((c) => `${c.name} ${c.code} ${c.result}`).sort()).toEqual([
      "apply fixed passed", "install original passed", "names fixed passed", "rescan fixed passed", "tests fixed passed", "tests original passed",
    ]);
    expect(report.notRun.map((c) => c.name).sort()).toEqual(["build", "typecheck"]);
    expect(report).toMatchObject({ noTests: false, coverage: "all" });
  });

  it("verifies a TypeScript project with build and type check", async () => {
    const report = await verifyFixture("ts-sample", "insecure-random", [
      { file: "src/session.ts", find: "export interface Session", replace: 'import { randomUUID } from "node:crypto";\n\nexport interface Session' },
      { file: "src/session.ts", find: "Math.random().toString(36).slice(2)", replace: "randomUUID()" },
    ], { owner });
    expect(report).toMatchObject({ result: "verified", notRun: [] });
    expect(report.checks).toHaveLength(10);
  });

  it("is inconclusive for Python code, but still scans the change again", async () => {
    const report = await verifyFixture("python-sample", "python-sql-injection", [
      { file: "shop/app.py", find: `f"SELECT id, name FROM products WHERE name = '{name}'"`, replace: '"SELECT id, name FROM products WHERE name = ?", (name,)' },
    ], { owner });
    expect(report.result).toBe("inconclusive");
    expect(report.reason).toContain("Python code cannot be tested");
    expect(report.checks.map((c) => `${c.name} ${c.result}`)).toEqual(["rescan passed"]);
  });

  it("fails a change that uses something it never imported, before any project code runs", async () => {
    const report = await verifyFixture("express-sample", "sql-injection", [{ file: "src/users.js", find: "db.prepare(sql).all()", replace: "db.prepare(clean(sql)).all()" }], { owner });
    expect(report).toMatchObject({ result: "failed" });
    expect(report.reason).toContain('"clean" is used but never declared or imported');
    expect(report.checks.map((c) => c.name)).not.toContain("install");
  });

  it("says when no test runs the changed lines", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "abhay-test-"));
    try {
      await cp(path.join(FIXTURES, "express-sample"), root, { recursive: true });
      await writeFile(path.join(root, "test/app.test.js"), 'import test from "node:test";\nimport "../src/app.js";\ntest("loads", () => {});\n');
      expect(await verifyFixture("", "sql-injection", sqlFix, { owner, root })).toMatchObject({ result: "verified", noTests: false, coverage: "none" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("fails a fix that breaks a test", async () => {
    const report = await verifyFixture("express-sample", "code-injection", [{ file: "src/account.js", find: "eval(req.query.formula)", replace: "Number(req.query.formula)" }], { owner });
    expect(report).toMatchObject({ result: "failed", reason: "Tests passes on the original code but fails with the fix." });
  });

  it("fails a change that leaves the finding", async () => {
    const report = await verifyFixture("express-sample", "sql-injection", [{ file: "src/users.js", find: "// Find a user by email address.", replace: "// Find a user." }], { owner });
    expect(report).toMatchObject({ result: "failed", reason: "The original finding is still reported." });
  });

  it("fails a change that breaks the syntax, even without tests", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "abhay-test-"));
    try {
      await cp(path.join(FIXTURES, "express-sample"), root, { recursive: true });
      const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")) as { scripts: object };
      manifest.scripts = {};
      await writeFile(path.join(root, "package.json"), JSON.stringify(manifest));
      const report = await verifyFixture("", "code-injection", [{ file: "src/account.js", find: "const total = eval(req.query.formula);", replace: "const total = = ((;" }], { owner, root });
      expect(report.result).toBe("failed");
      expect(report.reason).toContain("cannot fully read");
      expect(report.noTests).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("is inconclusive when the original project already fails", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "abhay-test-"));
    try {
      await cp(path.join(FIXTURES, "express-sample"), root, { recursive: true });
      await writeFile(path.join(root, "test/broken.test.js"), 'throw new Error("already broken");');
      const report = await verifyFixture("", "sql-injection", sqlFix, { owner, root });
      expect(report.result).toBe("inconclusive");
      expect(report.reason).toContain("already fails on the original code");
      expect(report.notRun.map((c) => c.name)).toContain("tests");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("runs nothing when the diff is not the approved one", async () => {
    await expect(
      verifyFix({
        root: path.join(FIXTURES, "express-sample"), finding: { rule: "sql-injection", file: "src/users.js", matchHash: "x" }, edits: sqlFix, approvedDiffHash: "0".repeat(64),
        limits: loadLimits(), owner, scan: () => Promise.reject(new Error("must not scan")),
      }),
    ).rejects.toMatchObject({ code: "diff_mismatch" });
  });
});
