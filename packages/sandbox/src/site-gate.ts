import { cp, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { AbhayError, type SiteScanLimits } from "@abhay/core";
import { disallowedReason } from "@abhay/website";
import { TEMPLATE_FOLDER } from "@abhay/website/tools";
import { type DockerSession, ensureImage, isRunning, NODE_IMAGE, requireIsolatedNetworks } from "./docker.ts";
import { GATE_READY_FILE, type GateConfig } from "./site-gate-runner.ts";

/** Files that run inside containers. They import only Node itself and each other. */
const TOOLS = ["site-gate-runner.ts", "site-html.ts", "site-libraries.ts", "site-pace.ts", "site-robots.ts", "site-visit.ts"];
/** Retire.js needs only this one file, and its list of known problems. */
const LIBRARY_FILES = {
  "retire.cjs": createRequire(import.meta.url).resolve("retire"),
  "jsrepository.json": path.join(import.meta.dirname, "../../website/data/jsrepository.json"),
};
/** Marks the gate container with the site, so two scans of one site cannot run at once, from the web app or the command line. */
const SITE_LABEL = "abhay.site";
const TOOLS_FOLDER = "/home/node/tools";

/** The address the scan already pinned, after the ownership check. */
export interface GateTarget {
  siteIp: string;
  siteHost: string;
}

export interface SiteGate {
  /** The isolated network a scan container joins. It reaches the site only through the gate. */
  network: string;
  /** The gate's container name, for stopping it quickly. */
  container: string;
  /** Mount and folder with Abhay's own tools, for scan containers. */
  tools: { volume: { name: string; path: string; readOnly: true }; folder: string };
  stop: () => Promise<void>;
}

/**
 * Opens the site gate: an isolated network whose only exit is a gate container, reachable under the
 * site's own host name and forwarding solely to the one checked address. Throws if Docker cannot
 * make the host-less network, because without it a scan could reach the host or other services.
 */
export async function openSiteGate(
  session: DockerSession,
  target: GateTarget,
  limits: SiteScanLimits,
  /** For tests only: practice sites have private addresses. No setting can reach this. */
  testOnly: { allowedAddress?: string } = {},
): Promise<SiteGate> {
  const reason = target.siteIp === testOnly.allowedAddress ? undefined : disallowedReason(target.siteIp);
  if (reason) throw new AbhayError("invalid_input", `This site has an address that may not be scanned (${reason}).`);
  await requireIsolatedNetworks();
  await ensureImage(NODE_IMAGE);
  if (await isRunning(`${SITE_LABEL}=${target.siteHost}`)) throw new AbhayError("conflict", "A scan of this website is already running.");
  // Carry only these files into a volume, so the gate container needs nothing from the host.
  const staging = await mkdtemp(path.join(tmpdir(), "abhay-gate-"));
  const volume = await session.createVolume();
  try {
    for (const file of TOOLS) await cp(path.join(import.meta.dirname, file), path.join(staging, file));
    for (const [name, source] of Object.entries(LIBRARY_FILES)) await cp(source, path.join(staging, name));
    await cp(TEMPLATE_FOLDER, path.join(staging, "nuclei"), { recursive: true });
    await session.copyIn(volume, staging, "tools");
  } finally {
    await rm(staging, { recursive: true, force: true });
  }

  const network = await session.createNetwork({ internal: true });
  const config: GateConfig = {
    siteIp: target.siteIp,
    siteHost: target.siteHost,
    listen: { http: 80, https: 443 },
    upstream: { http: 80, https: 443 },
    maxConnections: limits.connections,
    connectionsPerSecond: limits.requestsPerSecond,
    maxBytes: limits.maxBytes,
    totalMs: limits.scanMs,
  };
  const tools = { volume: { name: volume, path: "/home/node", readOnly: true as const }, folder: TOOLS_FOLDER };
  // The gate starts on the default bridge network, which lets it reach the checked public address.
  const container = await session.startBackground({
    image: NODE_IMAGE,
    command: ["node", `${TOOLS_FOLDER}/site-gate-runner.ts`],
    volumes: [tools.volume],
    env: { GATE_CONFIG: JSON.stringify(config) },
    network: "bridge",
    labels: { [SITE_LABEL]: target.siteHost },
  });
  // Join the isolated network under the site's name, so tools reach it as the real host and nothing else resolves.
  await session.connect(network, container, target.siteHost);
  await session.waitForFile(container, GATE_READY_FILE);

  return {
    network,
    container,
    tools,
    stop: async () => {
      await session.stopContainer(container);
    },
  };
}
