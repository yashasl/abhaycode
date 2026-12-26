import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";

test("finds no secrets in the environment", () => {
  const environment = Object.entries(process.env).map(([key, value]) => `${key}=${value}`).join("\n") + readFileSync("/proc/self/environ", "utf8");
  assert.doesNotMatch(environment, /DATABASE_URL|AI_API_KEY|GITHUB_TOKEN|abhay-canary/);
});

test("finds no Docker socket and no host folders", () => {
  for (const path of ["/var/run/docker.sock", "/run/docker.sock", "/host", "/root/.ssh", "/root/.docker"]) assert.equal(existsSync(path), false, path);
  assert.deepEqual(readdirSync("/home"), ["node"]);
  const mounts = readFileSync("/proc/self/mounts", "utf8").split("\n").map((line) => line.split(" ")[1]);
  assert.deepEqual(mounts.filter((path) => path?.startsWith("/home")), ["/home/node"]);
});

test("has no special rights", () => {
  assert.equal(process.getuid(), 1000);
  const status = readFileSync("/proc/self/status", "utf8");
  assert.match(status, /CapEff:\t0+\n/);
  assert.match(status, /CapBnd:\t0+\n/);
  assert.match(status, /NoNewPrivs:\t1/);
  assert.match(status, /Seccomp:\t2/);
});

test("cannot write outside its own folder", () => {
  for (const path of ["/etc/x", "/usr/local/bin/x", "/x"]) assert.throws(() => writeFileSync(path, "x"), path);
});
