import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createResetToken, hashPassword } from "../src/account.js";
import { createApp } from "../src/app.js";

let server;
let base;

before(async () => {
  await new Promise((resolve) => {
    server = createApp().listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test("finds a user by email", async () => {
  const response = await fetch(`${base}/users?email=asha@example.com`);
  assert.deepEqual(await response.json(), [{ id: 1, name: "Asha" }]);
});

test("returns an empty list for an unknown email", async () => {
  const response = await fetch(`${base}/users?email=nobody@example.com`);
  assert.deepEqual(await response.json(), []);
});

test("finds a user by id", async () => {
  const response = await fetch(`${base}/users/2`);
  assert.deepEqual(await response.json(), { id: 2, name: "Ravi" });
});

test("reads a public file", async () => {
  const response = await fetch(`${base}/files/read?name=notes.txt`);
  assert.equal(await response.text(), "one\ntwo\nthree\n");
});

test("counts lines", async () => {
  const response = await fetch(`${base}/files/count?name=notes.txt`);
  assert.deepEqual(await response.json(), { lines: 3 });
});

test("greets by name", async () => {
  const response = await fetch(`${base}/pages/hello?name=Asha`);
  assert.match(await response.text(), /Hello Asha/);
});

test("redirects within the site", async () => {
  const response = await fetch(`${base}/pages/continue?next=/pages/hello`, { redirect: "manual" });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "/pages/hello");
});

test("hashes passwords and creates tokens", () => {
  assert.notEqual(hashPassword("a"), "a");
  assert.notEqual(createResetToken(), createResetToken());
});

test("calculates a formula", async () => {
  const response = await fetch(`${base}/account/calculate?formula=${encodeURIComponent("2 * 3")}`);
  assert.deepEqual(await response.json(), { total: 6 });
});
