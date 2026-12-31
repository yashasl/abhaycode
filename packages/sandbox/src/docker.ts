import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { AbhayError, type Limits } from "@abhay/core";
import { run, type RunResult } from "@abhay/core/node";

/** Images are pinned by digest, so the same bytes run every time. */
export const NODE_IMAGE = "node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214";
export const SEMGREP_VERSION = "1.190.0";
export const SEMGREP_IMAGE = `semgrep/semgrep:${SEMGREP_VERSION}-nonroot@sha256:450e7629f8bf35e13a25f1a0824c8cfebdebd08e7325823d8ac2cc8be189de45`;
export const GITLEAKS_VERSION = "8.30.1";
export const GITLEAKS_IMAGE = `ghcr.io/gitleaks/gitleaks:v${GITLEAKS_VERSION}@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f`;
export const OSV_VERSION = "2.8.1";
export const OSV_IMAGE = `ghcr.io/google/osv-scanner:v${OSV_VERSION}@sha256:d643fe87a1690564aad3675d994a2b602b03ac8284f54ee832b2222d0c0c2612`;

export const NUCLEI_VERSION = "3.11.1";
export const NUCLEI_IMAGE = `projectdiscovery/nuclei:v${NUCLEI_VERSION}@sha256:582d5546902e67052097cb2d07296c642d50a1afc5e44623cb038845df9a32eb`;
export const HTTPX_VERSION = "1.13.1";
export const HTTPX_IMAGE = `projectdiscovery/httpx:v${HTTPX_VERSION}@sha256:2dece1996bc88c191c0ec179c9fb4c8d04e3df5abb69584ee13a907ff0200360`;
export const TESTSSL_VERSION = "3.2.5";
export const TESTSSL_IMAGE = "ghcr.io/testssl/testssl.sh:3.2@sha256:58f2a1aeca252dbc41b2cac0b04ddda1819ffcadbc60bc873f27b29eb61692dd";
export const ZAP_VERSION = "2.17.1";
export const ZAP_IMAGE = `zaproxy/zap-stable:${ZAP_VERSION}@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c`;
/** Images that only the website check needs. Together they are about 6 GB. */
export const WEBSITE_IMAGES = [NODE_IMAGE, GITLEAKS_IMAGE, NUCLEI_IMAGE, HTTPX_IMAGE, TESTSSL_IMAGE, ZAP_IMAGE];

const LABEL = "abhay.owner";
const PROJECT_LABEL = "abhay.project";
/** The volume is mounted here. The folder belongs to user 1000 in the Node image, so new volumes do too. */
const VOLUME_PATH = "/home/node";

const docker = (args: readonly string[], timeoutMs = 60_000): Promise<RunResult> => run("docker", args, { timeoutMs });

async function dockerOk(args: readonly string[], timeoutMs?: number): Promise<string> {
  const result = await docker(args, timeoutMs);
  if (result.code !== 0) {
    throw new AbhayError("sandbox_failed", `Docker could not complete "${args[0]} ${args[1] ?? ""}". Check that Docker is running.`, {
      cause: new Error(result.stderr.slice(0, 2000)),
    });
  }
  return result.stdout.trim();
}

export async function ensureImage(image: string): Promise<void> {
  let present: RunResult;
  try {
    present = await docker(["image", "inspect", "--format", "{{.Id}}", image]);
  } catch (error) {
    throw new AbhayError("sandbox_failed", "The docker command was not found. Install Docker and try again.", { cause: error });
  }
  if (present.code === 0) return;
  await dockerOk(["pull", "--quiet", image], 15 * 60_000);
}

/** Whether a container with this label is running, whoever started it. */
export const isRunning = async (label: string): Promise<boolean> => (await dockerOk(["ps", "--quiet", "--filter", `label=${label}`])) !== "";

/** The "isolated" network mode came with Docker 28. An older version could leave the host reachable. */
export async function requireIsolatedNetworks(): Promise<void> {
  const version = await dockerOk(["version", "--format", "{{.Server.Version}}"]);
  if (!(Number.parseInt(version, 10) >= 28)) {
    throw new AbhayError("sandbox_failed", `Checking a website needs Docker 28 or newer. This computer has ${version}.`);
  }
}

/** Exit code of the size check when the disk limit is reached. */
const DISK_FULL = 42;

export type StopReason = "timeout" | "memory" | "disk" | "aborted";

export interface StepOptions {
  image: string;
  command: readonly string[];
  volumes?: readonly { name: string; path: string; readOnly?: boolean }[];
  workdir?: string;
  env?: Readonly<Record<string, string>>;
  /** Replaces the program that the image starts by itself. */
  entrypoint?: string;
  labels?: Readonly<Record<string, string>>;
  /** Name of a Docker network, or "container:" with a container to join its network. The default is no network at all. */
  network?: string;
  timeoutMs: number;
  maxOutputBytes?: number;
  input?: NodeJS.ReadableStream;
  /** For the platform's own maintenance commands only. Project code always runs as user 1000 with no capabilities. */
  trustedRoot?: { capability: string };
}

export interface StepResult {
  exitCode: number | null;
  output: string;
  stdout: string;
  truncated: boolean;
  durationMs: number;
  stopped?: StopReason;
}

/**
 * Owns every container, volume and network of one scan or verification.
 * Call `cleanup` in a `finally` block.
 */
export class DockerSession {
  readonly id = randomUUID().slice(0, 13);
  readonly #labels: string[];
  readonly #limits: Limits;
  readonly #signal: AbortSignal | undefined;
  readonly #background: Promise<unknown>[] = [];
  #counter = 0;
  #diskExceeded = false;
  #diskWatcher: string | undefined;

  constructor(options: { owner: string; project?: string; limits: Limits; signal?: AbortSignal }) {
    this.#labels = ["--label", `${LABEL}=${options.owner}`, "--label", `abhay.session=${this.id}`];
    if (options.project) this.#labels.push("--label", `${PROJECT_LABEL}=${options.project}`);
    this.#limits = options.limits;
    this.#signal = options.signal;
  }

  #name(kind: string): string {
    this.#counter += 1;
    return `abhay-${this.id}-${kind}-${this.#counter}`;
  }

  async createVolume(): Promise<string> {
    const name = this.#name("vol");
    await dockerOk(["volume", "create", ...this.#labels, name]);
    return name;
  }

  async createNetwork(options: { internal: boolean }): Promise<string> {
    const name = this.#name("net");
    const args = ["network", "create", ...this.#labels];
    if (options.internal) {
      // "isolated" also removes the host's own address from the network.
      args.push("--internal", "--opt", "com.docker.network.bridge.gateway_mode_ipv4=isolated");
    }
    await dockerOk([...args, name]);
    return name;
  }

  #containerArgs(name: string, options: StepOptions): string[] {
    const { memoryMb, cpus, pids } = this.#limits;
    const args = [
      "--name", name,
      ...this.#labels,
      ...Object.entries(options.labels ?? {}).flatMap(([key, value]) => ["--label", `${key}=${value}`]),
      "--user", options.trustedRoot ? "0:0" : "1000:1000",
      "--cap-drop", "ALL",
      "--security-opt", "no-new-privileges",
      "--read-only",
      "--tmpfs", "/tmp:rw,nosuid,nodev,size=256m",
      "--memory", `${memoryMb}m`,
      "--memory-swap", `${memoryMb}m`,
      "--cpus", String(cpus),
      "--pids-limit", String(pids),
      "--ulimit", "core=0",
      "--ulimit", "nofile=8192:8192",
      "--network", options.network ?? "none",
      // A container that shares the network of another one also has its name.
      ...(options.network?.startsWith("container:") ? [] : ["--hostname", "sandbox"]),
      "--log-driver", "none",
      "--init",
      "--pull", "never",
      "--workdir", options.workdir ?? "/tmp",
    ];
    if (options.entrypoint) args.push("--entrypoint", options.entrypoint);
    if (options.trustedRoot) args.push("--cap-add", options.trustedRoot.capability);
    for (const volume of options.volumes ?? []) {
      args.push("--mount", `type=volume,src=${volume.name},dst=${volume.path}${volume.readOnly ? ",readonly" : ""}`);
    }
    // Docker can copy proxy settings from the host into containers. Empty values prevent that.
    const env: Record<string, string> = {
      HOME: "/tmp",
      HTTP_PROXY: "", HTTPS_PROXY: "", NO_PROXY: "", FTP_PROXY: "", ALL_PROXY: "",
      http_proxy: "", https_proxy: "", no_proxy: "", ftp_proxy: "", all_proxy: "",
      ...options.env,
    };
    for (const [key, value] of Object.entries(env)) args.push("--env", `${key}=${value}`);
    return args;
  }

  /** Runs one short-lived container and always removes it. */
  async runStep(options: StepOptions): Promise<StepResult> {
    if (this.#signal?.aborted) return { exitCode: null, output: "", stdout: "", truncated: false, durationMs: 0, stopped: "aborted" };
    const name = this.#name("step");
    const started = performance.now();
    const args = ["run", ...(options.input ? ["--interactive"] : []), ...this.#containerArgs(name, options), options.image, ...options.command];
    const process = run("docker", args, { input: options.input, maxOutputBytes: options.maxOutputBytes ?? this.#limits.logBytes });

    let stopped: StopReason | undefined;
    let settled = false;
    const deadline = Date.now() + options.timeoutMs;
    const watch = (async () => {
      while (!settled) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (settled) return;
        if (!stopped) {
          if (this.#signal?.aborted) stopped = "aborted";
          else if (this.#diskExceeded) stopped = "disk";
          else if (Date.now() > deadline) stopped = "timeout";
        }
        // Repeat until the container is gone, because it may still be starting.
        if (stopped) await docker(["kill", name]);
      }
    })();

    try {
      const result = await process;
      settled = true;
      if (!stopped) {
        const oom = await docker(["inspect", "--format", "{{.State.OOMKilled}}", name]);
        // Data that waits to be written also uses memory, so a full disk can look like full memory. The disk goes first.
        if (options.volumes?.some((volume) => !volume.readOnly) && (await this.#diskIsFull())) stopped = "disk";
        else if (oom.stdout.trim() === "true") stopped = "memory";
      }
      // 125 means that Docker itself failed, for example because an image is missing.
      if (result.code === 125 && !stopped) {
        throw new AbhayError("sandbox_failed", "Docker could not start a sandbox container.", { cause: new Error(result.stderr.slice(0, 2000)) });
      }
      return {
        exitCode: result.code,
        output: result.output,
        stdout: result.stdout,
        truncated: result.truncated,
        durationMs: Math.round(performance.now() - started),
        ...(stopped ? { stopped } : {}),
      };
    } finally {
      settled = true;
      await watch;
      await docker(["rm", "--force", "--volumes", name]);
    }
  }

  /** Starts a container that keeps running until `cleanup`. */
  async startBackground(options: Omit<StepOptions, "timeoutMs" | "input">): Promise<string> {
    const name = this.#name("bg");
    await dockerOk(["run", "--detach", ...this.#containerArgs(name, { ...options, timeoutMs: 0 }), options.image, ...options.command]);
    return name;
  }

  async connect(network: string, container: string, alias?: string): Promise<void> {
    await dockerOk(["network", "connect", ...(alias ? ["--alias", alias] : []), network, container]);
  }

  /** Waits until a background container has written a file, or fails when it stopped or took too long. */
  async waitForFile(container: string, file: string): Promise<void> {
    const wait = 'for i in $(seq 100); do [ -e "$1" ] && exit 0; sleep 0.1; done; exit 1';
    const result = await docker(["exec", container, "sh", "-c", wait, "sh", file], 20_000);
    if (result.code !== 0) throw new AbhayError("sandbox_failed", "A sandbox container did not start.", { cause: new Error(result.stderr.slice(0, 2000)) });
  }

  /** Stops and removes one container at once, for the Stop button. */
  async stopContainer(name: string): Promise<void> {
    await docker(["rm", "--force", "--volumes", name]);
  }

  /** Stops the current step when the volumes together use more than the disk limit. */
  async watchDisk(volumes: readonly string[]): Promise<void> {
    const name = await this.startBackground({
      image: NODE_IMAGE,
      command: ["sh", "-c", `while sleep 1; do ${this.#measureDisk()}; done`],
      volumes: volumes.map((volume, index) => ({ name: volume, path: `/watch/${index}`, readOnly: true })),
      // Project code can make folders unreadable to its own user. This lets the size check read them anyway.
      trustedRoot: { capability: "DAC_READ_SEARCH" },
    });
    this.#diskWatcher = name;
    this.#background.push(
      docker(["wait", name], this.#limits.verificationMs * 2).then((result) => {
        if (result.stdout.trim() === String(DISK_FULL)) this.#diskExceeded = true;
      }),
    );
  }

  /** Shell code that ends with `DISK_FULL` when the volumes are over the limit. */
  #measureDisk(): string {
    return `used=$(du -smc /watch/* 2>/dev/null | tail -n 1 | cut -f 1); [ "\${used:-0}" -gt ${this.#limits.diskMb} ] && exit ${DISK_FULL}`;
  }

  /** Measures once more after a step, because a step can fill the disk and end before the next regular measurement. */
  async #diskIsFull(): Promise<boolean> {
    if (!this.#diskWatcher || this.#diskExceeded) return this.#diskExceeded;
    const { code } = await docker(["exec", this.#diskWatcher, "sh", "-c", `${this.#measureDisk()}; exit 0`]);
    if (code === DISK_FULL) this.#diskExceeded = true;
    if (code === 0 || code === DISK_FULL) return this.#diskExceeded;
    // The watcher ends when it finds a full disk itself. Its result can arrive a moment later.
    for (let wait = 0; wait < 25 && !this.#diskExceeded && !this.#signal?.aborted; wait += 1) await new Promise((resolve) => setTimeout(resolve, 200));
    if (this.#diskExceeded || this.#signal?.aborted) return this.#diskExceeded;
    throw new AbhayError("sandbox_failed", "The disk use of the sandbox could not be measured.");
  }

  /** Copies a host folder into `<volume>/<destination>` as a tar stream. Nothing on the host is mounted. */
  async copyIn(volume: string, source: string, destination: string): Promise<void> {
    const tar = spawn("tar", ["-C", source, "--exclude=./.git", "--exclude=./node_modules", "-cf", "-", "."], {
      stdio: ["ignore", "pipe", "ignore"],
      shell: false,
    });
    const tarExit = new Promise<number | null>((resolve, reject) => {
      tar.on("error", reject);
      tar.on("close", resolve);
    });
    tarExit.catch(() => undefined);
    const target = `${VOLUME_PATH}/${destination}`;
    const step = await this.runStep({
      image: NODE_IMAGE,
      command: ["sh", "-c", 'mkdir -p "$1" && tar -xf - -C "$1"', "sh", target],
      volumes: [{ name: volume, path: VOLUME_PATH }],
      input: tar.stdout,
      timeoutMs: 120_000,
    });
    if (step.exitCode !== 0) tar.kill("SIGKILL");
    if (step.stopped === "aborted") throw new AbhayError("sandbox_failed", "The run was cancelled.");
    if (step.exitCode !== 0 || (await tarExit) !== 0) {
      throw new AbhayError("sandbox_failed", "The project could not be copied into the sandbox.", { cause: new Error(step.output.slice(0, 2000)) });
    }
  }

  /** Copies everything from one volume to another without running project code. */
  async copyVolume(from: string, to: string): Promise<void> {
    const step = await this.runStep({
      image: NODE_IMAGE,
      command: ["cp", "-a", "/from/.", `${VOLUME_PATH}/`],
      volumes: [{ name: from, path: "/from", readOnly: true }, { name: to, path: VOLUME_PATH }],
      timeoutMs: 180_000,
    });
    if (step.stopped === "disk") throw new AbhayError("limit_reached", "The installed project is larger than the disk limit.");
    if (step.exitCode !== 0) {
      throw new AbhayError("sandbox_failed", "The installed project could not be copied.", { cause: new Error(step.output.slice(0, 2000)) });
    }
  }

  async cleanup(): Promise<void> {
    await removeByFilter(`label=abhay.session=${this.id}`);
    await Promise.allSettled(this.#background);
  }
}

const CLEANUP_PAUSES_MS = [500, 2_000, 5_000, 10_000, 20_000];

/** On a busy computer, Docker can need a moment before it lets go of a volume. So this tries again before it gives up. */
async function removeByFilter(filter: string): Promise<void> {
  const ids = async (args: string[]) => (await dockerOk([...args, "--quiet", "--filter", filter])).split("\n").filter(Boolean);
  const removeOnce = async (): Promise<number> => {
    const containers = await ids(["ps", "--all"]);
    if (containers.length > 0) await docker(["rm", "--force", "--volumes", ...containers]);
    const networks = await ids(["network", "ls"]);
    if (networks.length > 0) await docker(["network", "rm", ...networks]);
    const volumes = await ids(["volume", "ls"]);
    if (volumes.length > 0) await docker(["volume", "rm", "--force", ...volumes]);
    return [...(await ids(["ps", "--all"])), ...(await ids(["network", "ls"])), ...(await ids(["volume", "ls"]))].length;
  };
  for (const pause of CLEANUP_PAUSES_MS) {
    // When Docker itself does not answer, the last try below reports it.
    if ((await removeOnce().catch(() => 1)) === 0) return;
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
  if ((await removeOnce()) > 0) throw new AbhayError("sandbox_failed", "Some sandbox containers or volumes could not be removed.");
}

/** Removes everything that belongs to one project. */
export const removeProjectResources = (project: string): Promise<void> => removeByFilter(`label=${PROJECT_LABEL}=${project}`);
/** Removes what an earlier process of the same owner left behind, for example after a crash. */
export const removeOwnerResources = (owner: string): Promise<void> => removeByFilter(`label=${LABEL}=${owner}`);

/** Lists containers, networks and volumes that still exist for an owner. */
export async function listOwnerResources(owner: string): Promise<string[]> {
  const filter = ["--quiet", "--filter", `label=${LABEL}=${owner}`];
  const lists = await Promise.all([
    dockerOk(["ps", "--all", ...filter]),
    dockerOk(["network", "ls", ...filter]),
    dockerOk(["volume", "ls", ...filter]),
  ]);
  return lists.flatMap((text) => text.split("\n").filter(Boolean));
}
