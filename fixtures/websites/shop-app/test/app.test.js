import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app.js";

test("shows the start page and a product", async () => {
  const server = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  assert.match(await (await fetch(origin)).text(), /<h1>Shop<\/h1>/);
  assert.match(await (await fetch(`${origin}/products/7`)).text(), /Product 7/);
  server.close();
});
