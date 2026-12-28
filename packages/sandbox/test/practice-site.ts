import { execFileSync } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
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
  /** Every request the site received since the last call. */
  log: () => LoggedRequest[];
  stop: () => Promise<void>;
}

/** Starts one of the sites in fixtures/sites. */
export async function startPracticeSite(name: "clean" | "vulnerable" | "hostile", owner: string): Promise<PracticeSite> {
  await ensureImage(NODE_IMAGE);
  const session = new DockerSession({ owner, limits: loadLimits() });
  const folder = await mkdtemp(path.join(tmpdir(), "abhay-practice-"));
  try {
    await cp(path.join(REPOSITORY_ROOT, "fixtures/sites"), folder, { recursive: true });
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=practice.test", "-keyout", `${folder}/${name}/key.pem`, "-out", `${folder}/${name}/cert.pem`], { stdio: "ignore" });
    const volume = await session.createVolume();
    await session.copyIn(volume, folder, "sites");
    const container = await session.startBackground({ image: NODE_IMAGE, command: ["node", `/home/node/sites/${name}/server.cjs`], volumes: [{ name: volume, path: "/home/node", readOnly: true }], network: "bridge" });
    await session.waitForFile(container, "/tmp/ready");
    return {
      address: execFileSync("docker", ["inspect", "--format", "{{.NetworkSettings.Networks.bridge.IPAddress}}", container], { encoding: "utf8" }).trim(),
      log: () => execFileSync("docker", ["exec", container, "sh", "-c", "cat /tmp/log 2>/dev/null; rm -f /tmp/log"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter(Boolean).map((line) => JSON.parse(line) as LoggedRequest),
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
