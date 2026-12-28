import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_SITE_SCAN_LIMITS, loadLimits } from "@abhay/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DockerSession, ensureImage, listOwnerResources, NODE_IMAGE, openSiteGate, removeOwnerResources, type SiteGate } from "../src/index.ts";

const HOST = "practice.test";
const SITE_OWNER = "test-gate-site";
const limits = { ...DEFAULT_SITE_SCAN_LIMITS, connections: 10, requestsPerSecond: 50 };
const docker = (...args: string[]) => execFileSync("docker", args, { encoding: "utf8" }).trim();

/** A practice site that says its own name, over HTTP and HTTPS. */
const SITE = `
const fs = require("node:fs"), dir = "/home/node/site/";
const answer = (request, response) => {
  if (request.url === "/away") response.writeHead(302, { location: "http://" + process.env.OTHER + "/" });
  response.end(process.env.NAME);
};
require("node:http").createServer(answer).listen(80);
require("node:https").createServer({ key: fs.readFileSync(dir + "key.pem"), cert: fs.readFileSync(dir + "cert.pem") }, answer).listen(443, () => fs.writeFileSync("/tmp/ready", ""));
`;
/** Tries each address and prints the answer, or "failed". */
const CLIENT = `
Promise.all(JSON.parse(process.argv[1]).map((url) => fetch(url, { signal: AbortSignal.timeout(4000) }).then((r) => r.text(), () => "failed")))
  .then((answers) => console.log(JSON.stringify(answers)));
`;

const sites = new DockerSession({ owner: SITE_OWNER, limits: loadLimits() });
const hostServer = http.createServer((_request, response) => response.end("host"));
let siteIp: string;
let otherIp: string;
let hostPort: number;

beforeAll(async () => {
  await ensureImage(NODE_IMAGE);
  const folder = await mkdtemp(path.join(tmpdir(), "abhay-site-"));
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", `/CN=${HOST}`, "-keyout", `${folder}/key.pem`, "-out", `${folder}/cert.pem`], { stdio: "ignore" });
    await writeFile(`${folder}/site.cjs`, SITE);
    const volume = await sites.createVolume();
    await sites.copyIn(volume, folder, "site");
    const start = async (name: string, other: string) => {
      const container = await sites.startBackground({ image: NODE_IMAGE, command: ["node", "/home/node/site/site.cjs"], volumes: [{ name: volume, path: "/home/node", readOnly: true }], env: { NAME: name, OTHER: other }, network: "bridge" });
      await sites.waitForFile(container, "/tmp/ready");
      return docker("inspect", "--format", "{{.NetworkSettings.Networks.bridge.IPAddress}}", container);
    };
    otherIp = await start("other", "");
    siteIp = await start("practice", otherIp);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  await new Promise<void>((resolve) => hostServer.listen(0, "0.0.0.0", resolve));
  hostPort = (hostServer.address() as { port: number }).port;
});
afterAll(async () => {
  hostServer.close();
  await sites.cleanup();
});

const open = (session: DockerSession): Promise<SiteGate> => openSiteGate(session, { siteIp, siteHost: HOST }, limits, { allowedAddress: siteIp });

async function ask(session: DockerSession, network: string, urls: string[]): Promise<string[]> {
  // The practice certificate is self-signed.
  const step = await session.runStep({ image: NODE_IMAGE, command: ["node", "-e", CLIENT, JSON.stringify(urls)], network, env: { NODE_TLS_REJECT_UNAUTHORIZED: "0" }, timeoutMs: 30_000 });
  return JSON.parse(step.stdout) as string[];
}

describe("a scan container behind the site gate", () => {
  it("reaches the approved site and nothing else, and leaves nothing behind", async () => {
    const session = new DockerSession({ owner: "test-gate-reach", limits: loadLimits() });
    try {
      const gate = await open(session);
      const bridge = docker("network", "inspect", "bridge", "--format", "{{(index .IPAM.Config 0).Gateway}}");
      const gateIp = docker("inspect", "--format", `{{(index .NetworkSettings.Networks "${gate.network}").IPAddress}}`, gate.container);

      // First show that these addresses do answer when no gate is in the way.
      expect(await ask(session, "bridge", [`http://${siteIp}/`, `http://${otherIp}/`])).toEqual(["practice", "other"]);
      const fromHost = await fetch(`http://${bridge}:${hostPort}/`);
      expect(await fromHost.text()).toBe("host");

      expect(await ask(session, gate.network, [`http://${HOST}/`, `https://${HOST}/`])).toEqual(["practice", "practice"]);
      const refused = {
        "another site by name": "https://example.com/",
        "another site by address": `http://${otherIp}/`,
        "the site without the gate": `http://${siteIp}/`,
        "a redirect to another host": `http://${HOST}/away`,
        "another name over TLS": `https://${gateIp}/`,
        "another port": `http://${HOST}:${hostPort}/`,
        "the host": `http://${bridge}:${hostPort}/`,
        "the host by the network's first address": `http://${gateIp.replace(/\d+$/, "1")}:${hostPort}/`,
        "the host by name": `http://host.docker.internal:${hostPort}/`,
        "a private address": "http://192.168.0.1/",
        "cloud metadata": "http://169.254.169.254/latest/meta-data/",
        "Azure metadata": "http://168.63.129.16/",
      };
      const answers = await ask(session, gate.network, Object.values(refused));
      expect(Object.fromEntries(Object.keys(refused).map((name, index) => [name, answers[index]]))).toEqual(Object.fromEntries(Object.keys(refused).map((name) => [name, "failed"])));

      await gate.stop();
      expect(await ask(session, gate.network, [`http://${HOST}/`])).toEqual(["failed"]);
    } finally {
      await session.cleanup();
    }
    expect(await listOwnerResources("test-gate-reach")).toEqual([]);
  });

  it("refuses a private address when no test allows it", async () => {
    const session = new DockerSession({ owner: "test-gate-private", limits: loadLimits() });
    await expect(openSiteGate(session, { siteIp, siteHost: HOST }, limits)).rejects.toThrow("may not be scanned");
    expect(await listOwnerResources("test-gate-private")).toEqual([]);
  });

  it("stops a running step within seconds", async () => {
    const stop = new AbortController();
    const session = new DockerSession({ owner: "test-gate-stop", limits: loadLimits(), signal: stop.signal });
    try {
      const gate = await open(session);
      const running = session.runStep({ image: NODE_IMAGE, command: ["sleep", "120"], network: gate.network, timeoutMs: 120_000 });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const asked = performance.now();
      stop.abort();
      expect(await running).toMatchObject({ stopped: "aborted" });
      expect(performance.now() - asked).toBeLessThan(5000);
    } finally {
      await session.cleanup();
    }
    expect(await listOwnerResources("test-gate-stop")).toEqual([]);
  });

  it("removes what a killed worker left behind", async () => {
    const session = new DockerSession({ owner: "test-gate-killed", limits: loadLimits() });
    await open(session);
    expect((await listOwnerResources("test-gate-killed")).length).toBeGreaterThan(2);
    // A killed worker never calls cleanup. The next one does this when it starts.
    await removeOwnerResources("test-gate-killed");
    expect(await listOwnerResources("test-gate-killed")).toEqual([]);
  });
});
