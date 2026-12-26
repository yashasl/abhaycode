import assert from "node:assert/strict";
import { test } from "node:test";
import { createSession } from "../dist/session.js";

test("creates different sessions", () => {
  const a = createSession("asha");
  assert.equal(a.user, "asha");
  assert.notEqual(a.id, createSession("asha").id);
});
