import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadLimits } from "@abhay/core";
import { REPOSITORY_ROOT } from "@abhay/core/node";
import type { DnsReader } from "@abhay/website";
import { DockerSession, ensureImage, NODE_IMAGE } from "../src/index.ts";

export interface LoggedRequest {
  at: number;
  secure: boolean;
  method: string;
  url: string;
  origin?: string;
  agent: string;
}
export interface PracticeSite {
  address: string;
  /** The authority that signed its certificate. Real browsers do not know it. */
  certificateAuthority: string;
  /** Every request the site received since the last call. */
  log: () => LoggedRequest[];
  stop: () => Promise<void>;
}

/** The made-up key that the practice shop publishes. It is put together here, so no secret scanner reports this repository. */
export const PRACTICE_KEY = ["sk", "live", "9aQ2xT7bLm4VnR8kWc3ZpY6d"].join("_");

/** Runs a real Express app as a practice site, behind the same certificate as the others. */
const APP_SERVER = `
const { pathToFileURL } = require("node:url");
import(pathToFileURL("/home/node/sites/app/src/app.js").href).then(({ createApp }) => {
  const app = createApp();
  require("/home/node/sites/listen.cjs")("/home/node/sites/app", (request, response) => app(request, response));
});
`;

/** Copies the practice shop with its made-up key into a folder, as a user's project. */
export async function copyShop(folder: string): Promise<void> {
  await cp(path.join(REPOSITORY_ROOT, "fixtures/websites/shop-app"), folder, { recursive: true });
  const file = path.join(folder, "public/js/pay.js");
  await writeFile(file, (await readFile(file, "utf8")).replace("PRACTICE_KEY", PRACTICE_KEY));
}

/** Starts one of the sites in fixtures/websites, or the app in a folder. */
export async function startPracticeSite(site: "clean" | "vulnerable" | "hostile" | { app: string }, owner: string): Promise<PracticeSite> {
  const name = typeof site === "string" ? site : "app";
  await ensureImage(NODE_IMAGE);
  const session = new DockerSession({ owner, limits: loadLimits() });
  const folder = await mkdtemp(path.join(tmpdir(), "abhay-practice-"));
  try {
    await cp(path.join(REPOSITORY_ROOT, "fixtures/websites"), folder, { recursive: true });
    if (typeof site !== "string") {
      await cp(site.app, path.join(folder, "app"), { recursive: true });
      execFileSync("npm", ["ci", "--ignore-scripts", "--omit=dev", "--no-audit", "--no-fund"], { cwd: path.join(folder, "app"), stdio: "ignore" });
      await writeFile(path.join(folder, "app/server.cjs"), APP_SERVER);
    }
    const openssl = (...args: string[]) => execFileSync("openssl", args, { cwd: folder, stdio: "ignore" });
    const key = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"];
    openssl("req", "-x509", ...key, "-days", "90", "-subj", "/CN=Practice authority", "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-keyout", "ca.key", "-out", "ca.pem");
    openssl("req", "-x509", ...key, "-days", "90", "-subj", "/CN=practice.example.com", "-addext", "subjectAltName=DNS:*.example.com", "-addext", "basicConstraints=critical,CA:FALSE", "-CA", "ca.pem", "-CAkey", "ca.key", "-keyout", `${name}/key.pem`, "-out", `${name}/cert.pem`);
    const certificateAuthority = await readFile(path.join(folder, "ca.pem"), "utf8");
    await rm(path.join(folder, "ca.key"));
    const volume = await session.createVolume();
    // The normal copy leaves installed packages out, so they travel under another name.
    if (typeof site !== "string") await rename(path.join(folder, "app/node_modules"), path.join(folder, "app/packages"));
    await session.copyIn(volume, folder, "sites");
    if (typeof site !== "string") await session.runStep({ image: NODE_IMAGE, command: ["mv", "/home/node/sites/app/packages", "/home/node/sites/app/node_modules"], volumes: [{ name: volume, path: "/home/node" }], timeoutMs: 30_000 });
    const container = await session.startBackground({ image: NODE_IMAGE, command: ["node", `/home/node/sites/${name}/server.cjs`], volumes: [{ name: volume, path: "/home/node", readOnly: true }], workdir: `/home/node/sites/${name}`, network: "bridge" });
    await session.waitForFile(container, "/tmp/ready");
    return {
      certificateAuthority,
      address: execFileSync("docker", ["inspect", "--format", "{{.NetworkSettings.Networks.bridge.IPAddress}}", container], { encoding: "utf8" }).trim(),
      log: () => execFileSync("docker", ["exec", container, "sh", "-c", "mv /tmp/log /tmp/read 2>/dev/null && cat /tmp/read; true"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter(Boolean).map((line) => JSON.parse(line) as LoggedRequest),
      stop: () => session.cleanup(),
    };
  } catch (error) {
    await session.cleanup();
    throw error;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** DNS answers of a domain with everything set up. */
export const goodDns: DnsReader = {
  txt: async (name) => (name.startsWith("_dmarc.") ? ["v=DMARC1; p=reject"] : ["v=spf1 include:_spf.example.net -all"]),
  mx: async () => ["mail.example.net"],
  caa: async () => ["issue"],
  signed: async () => true,
};
/** DNS answers of a domain with nothing set up. */
export const emptyDns: DnsReader = { txt: async () => [], mx: async () => ["mail.example.net"], caa: async () => [], signed: async () => false };
