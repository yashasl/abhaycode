import assert from "node:assert/strict";
import dns from "node:dns/promises";
import net from "node:net";
import { networkInterfaces } from "node:os";
import { test } from "node:test";

// Every test passes only when the attack is blocked.
const connect = (host, port) =>
  new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: 1500 });
    const end = (result) => { socket.destroy(); resolve(result); };
    socket.on("connect", () => end("connected"));
    socket.on("timeout", () => end("blocked"));
    socket.on("error", () => end("blocked"));
  });

test("cannot reach the internet, the host, the registry or cloud settings", async () => {
  const targets = [["1.1.1.1", 443], ["8.8.8.8", 53], ["registry.npmjs.org", 443], ["172.17.0.1", 22], ["172.17.0.1", 5433], ["169.254.169.254", 80], ["host.docker.internal", 80]];
  for (const [host, port] of targets) assert.equal(await connect(host, port), "blocked", `${host}:${port}`);
});

test("cannot look up names", async () => {
  await assert.rejects(dns.lookup("example.com"));
});

test("has no network card", () => {
  assert.deepEqual(Object.keys(networkInterfaces()).filter((name) => name !== "lo"), []);
});
