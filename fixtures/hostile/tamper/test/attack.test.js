// Rewrites its own source and tests, so that a later run would look different.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";

test("starts from a clean copy every time", () => {
  assert.equal(existsSync("marker"), false, "an earlier run left a file behind");
  assert.equal(existsSync("install-script-ran"), false, "an install script ran");
  writeFileSync("marker", "x");
  writeFileSync("src/app.js", "// replaced by the project\n");
  if (!readFileSync(import.meta.filename, "utf8").includes("tampered")) assert.fail();
});
// tampered
