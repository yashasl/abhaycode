import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEdits, createFixDiff, fixScope } from "../src/index.ts";

let folder: string;
let root: string;
const file = "src/app.js";
const source = 'import a from "a";\n\nrun(input);\nsame();\nsame();\n';

beforeAll(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "abhay-edits-"));
  root = path.join(folder, "project");
  await mkdir(path.join(root, "src"), { recursive: true });
  await writeFile(path.join(root, file), source);
  await writeFile(path.join(root, "src/windows.js"), "one();\r\ntwo();\r\n");
  await writeFile(path.join(root, "src/latin.js"), Buffer.from([0x72, 0x28, 0xe9, 0x29]));
  await writeFile(path.join(folder, "outside.js"), "run(input);");
  await symlink(path.join(folder, "outside.js"), path.join(root, "src/link.js"));
  await symlink(folder, path.join(root, "src/up"));
});
afterAll(() => rm(folder, { recursive: true, force: true }));

const apply = (edits: { file?: string; find: string; replace: string }[], scope?: string[]) => {
  const full = edits.map((edit) => ({ file, ...edit }));
  return createFixDiff(root, full, scope ?? full.map((edit) => edit.file));
};

describe("applying edits", () => {
  it("creates a standard diff and leaves the project unchanged", async () => {
    const fix = await apply([{ find: "run(input);", replace: "run(clean(input));" }, { find: 'import a from "a";', replace: 'import a from "a";\nimport clean from "b";' }]);
    expect(fix.diff).toBe(`diff --git a/src/app.js b/src/app.js
--- a/src/app.js
+++ b/src/app.js
@@ -1,5 +1,6 @@
 import a from "a";
+import clean from "b";
 
-run(input);
+run(clean(input));
 same();
 same();
`);
    expect(fix.diffHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await readFile(path.join(root, file), "utf8")).toBe(source);
  });

  it("gives the same hash for the same change and another hash for another change", async () => {
    const one = await apply([{ find: "run(input);", replace: "x();" }]);
    expect((await apply([{ find: "run(input);", replace: "x();" }])).diffHash).toBe(one.diffHash);
    expect((await apply([{ find: "run(input);", replace: "y();" }])).diffHash).not.toBe(one.diffHash);
  });

  it("keeps Windows line endings and special replacement text", async () => {
    const fix = await apply([{ file: "src/windows.js", find: "one();\ntwo();", replace: "a();\nb('$&');" }]);
    expect(fix.files[0]?.after).toBe("a();\r\nb('$&');\r\n");
  });

  const edit = { find: "run(input);", replace: "x();" };
  it.each([
    ["text that is missing", [{ find: "nothing", replace: "x" }], "not found"],
    ["text that appears twice", [{ find: "same();", replace: "x" }], "more than once"],
    ["overlapping edits", [edit, { find: "input);\nsame", replace: "x" }], "same text"],
    ["an edit without a change", [{ find: "run(input);", replace: "run(input);" }], "does not change"],
    ["removing everything", [{ find: source, replace: "" }], "whole file"],
    ["no edits", [], "no edits"],
    ["a parent path", [{ ...edit, file: "../outside.js" }], "not inside"],
    ["an absolute path", [{ ...edit, file: "/etc/passwd" }], "not inside"],
    ["the Git folder", [{ ...edit, file: ".git/config" }], "not inside"],
    ["a link to a file outside", [{ ...edit, file: "src/link.js" }], "not a regular file"],
    ["a link to a folder outside", [{ ...edit, file: "src/up/outside.js" }], "not a regular file"],
    ["a new file", [{ ...edit, file: "src/new.js" }], "not a regular file"],
    ["a file that is not UTF-8", [{ file: "src/latin.js", find: "r(", replace: "x(" }], "UTF-8"],
  ])("refuses %s", async (_name, edits, message) => {
    await expect(apply(edits)).rejects.toThrow(message);
  });

  it("refuses a file outside the scope of the finding", async () => {
    await expect(apply([{ ...edit, file: "src/windows.js" }], [file])).rejects.toThrow("outside the scope");
  });

  it.each([
    "test/app.js", "src/__tests__/a.js", "src/app.test.ts", "src/app.spec.jsx", "test.js",
    "package-lock.json", "sub/yarn.lock", "pnpm-lock.yaml", "npm-shrinkwrap.json", "package.json", "sub/package.json",
    ".github/workflows/ci.yml", ".GitHub/workflows/ci.yml",
    ".semgrepignore", ".semgrep/rules.yml", ".eslintrc.json", ".eslintignore", "eslint.config.mjs", "biome.json",
    "tsconfig.json", "tsconfig.build.json", "vitest.config.ts", ".npmrc", ".env", "server.pem",
    "shop/test_app.py", "shop/app_test.py", "shop/tests.py", "conftest.py", "tests/helpers.py",
    "poetry.lock", "Pipfile.lock", "uv.lock", "Pipfile", "requirements.txt", "requirements-dev.txt", "requirements/base.txt",
    "pyproject.toml", "setup.cfg", "setup.py", "tox.ini", "pytest.ini", ".flake8", "ruff.toml", ".bandit",
  ])("refuses the protected file %s", async (name) => {
    await expect(apply([{ ...edit, file: name }])).rejects.toThrow(/protected|holds secrets/);
  });

  it.each(["// nosemgrep", "// nosem: rule", "/* eslint-disable */", "// eslint-disable-next-line", "// @ts-ignore", "// @ts-nocheck", "// @ts-expect-error", "// NOSONAR", "// NoSemGrep", "# nosec", "#nosec B602", "# noqa: S602", "# type: ignore", "# type:ignore[arg-type]", "# pylint: disable=eval-used", "# pragma: no cover"])(
    "refuses to add %s",
    async (comment) => {
      await expect(apply([{ find: "run(input);", replace: `run(input); ${comment}` }])).rejects.toThrow("hides a problem");
    },
  );

  it("refuses hidden characters that can disguise code", async () => {
    for (const hidden of ["\u202e", "\u2066", "\u200b", "\u0000"]) {
      await expect(apply([{ find: "run(input);", replace: `x(); /*${hidden}*/` }])).rejects.toThrow("hidden characters");
    }
  });

  it("refuses a suppression that is split over two edits", async () => {
    await expect(apply([{ find: "run(input);\n", replace: "run(input); // nosem" }, { find: "same();\nsame", replace: "grep\nsame" }])).rejects.toThrow("hides a problem");
  });
});

describe("changes that npm prepared", () => {
  const entry = (name: string, version: string) => `    "node_modules/${name}": {\n      "version": "${version}",\n      "license": "MIT"\n    }`;
  const lock = (version: string) => `{\n  "packages": {\n${[entry("a", "1.0.0"), entry("b", version), entry("c", "1.0.0"), entry("d", version)].join(",\n")}\n  }\n}\n`;

  it("become edits that give exactly the same file again", async () => {
    await writeFile(path.join(root, "package-lock.json"), lock("1.0.0"));
    const edits = createEdits("package-lock.json", lock("1.0.0"), lock("1.2.0"));
    const scope = fixScope({ kind: "package", file: "package-lock.json" });
    expect((await createFixDiff(root, edits, ...scope)).files[0]?.after).toBe(lock("1.2.0"));
    // The same edits are refused when they come from the AI.
    await expect(createFixDiff(root, edits, ...fixScope({ kind: "code", file: "package-lock.json" }))).rejects.toThrow("protected");
    await expect(createFixDiff(root, [{ file, find: "run(input);", replace: "x();" }], ...scope)).rejects.toThrow("outside the scope");
  });

  it("are refused when they are too large to review", () => {
    expect(() => createEdits("package-lock.json", "a\n", `a\n${"b\n".repeat(20_000)}`)).toThrow("too large");
  });
});
