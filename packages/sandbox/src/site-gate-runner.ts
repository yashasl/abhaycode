import { writeFileSync } from "node:fs";
import net from "node:net";

/**
 * The site gate. It runs in its own container on an isolated Docker network, under the website's
 * own host name, and is the only way out of that network. It forwards TCP to the one checked
 * address and to nothing else; for TLS it refuses a connection whose requested name is not the
 * site's, so sites that share an address stay apart.
 *
 * This file is self-contained (it imports only Node itself) so it can be copied into the gate
 * container and run with `node site-gate-runner.ts`. The same code is unit-tested in process.
 */

export interface GateConfig {
  /** The one address every connection is forwarded to. */
  siteIp: string;
  /** The only name a TLS connection may ask for. */
  siteHost: string;
  listen: { http: number; https: number };
  upstream: { http: number; https: number };
  maxConnections: number;
  connectionsPerSecond: number;
  maxBytes: number;
  totalMs: number;
}

/** Written inside the gate container when both ports are open. */
export const GATE_READY_FILE = "/tmp/gate-ready";

const MAX_HELLO_BYTES = 5 + 16_384;
const HELLO_TIMEOUT_MS = 10_000;
/** Connections that wait for their turn. More than this are refused. */
const MAX_WAITING = 100;

/** Reads the server name from a complete TLS ClientHello record, or undefined when there is none. */
export function parseSni(data: Buffer): string | undefined {
  try {
    // Record: type 22 (handshake), version (2), length (2). Then the message: type 1 (ClientHello), length (3).
    if (data[0] !== 22 || data[5] !== 1) return undefined;
    let p = 9 + 2 + 32; // client version and random
    p += 1 + data.readUInt8(p); // session id
    p += 2 + data.readUInt16BE(p); // cipher suites
    p += 1 + data.readUInt8(p); // compression methods
    const end = p + 2 + data.readUInt16BE(p);
    p += 2;
    while (p < end) {
      const type = data.readUInt16BE(p);
      const size = data.readUInt16BE(p + 2);
      if (type === 0) {
        // server_name: list length (2), name type (1, 0 = host name), name length (2), name.
        if (data.readUInt8(p + 6) !== 0) return undefined;
        const length = data.readUInt16BE(p + 7);
        const name = data.subarray(p + 9, p + 9 + length);
        return name.length === length ? name.toString("latin1") : undefined;
      }
      p += 4 + size;
    }
    return undefined;
  } catch (error) {
    // Lengths that point past the end of the data.
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

export interface GateHandle {
  close: () => void;
  /** Resolves once both listeners accept connections, with the ports they bound to. */
  ready: Promise<{ http: number; https: number }>;
}

/** Starts the gate's two listeners. Connections above the limits wait for their turn. */
export function runGate(config: GateConfig): GateHandle {
  const servers: net.Server[] = [];
  const sockets = new Set<net.Socket>();
  const waiting: { client: net.Socket; isTls: boolean }[] = [];
  let active = 0;
  let bytes = 0;
  let tokens = config.connectionsPerSecond;

  const refill = setInterval(() => {
    tokens = config.connectionsPerSecond;
    startWaiting();
  }, 1000);
  const deadline = setTimeout(close, config.totalMs);

  /** Stops listening and cuts every open connection. */
  function close(): void {
    clearInterval(refill);
    clearTimeout(deadline);
    for (const server of servers) server.close();
    for (const socket of sockets) socket.destroy();
  }

  function track(socket: net.Socket): void {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => sockets.delete(socket));
  }

  function count(chunk: Buffer): void {
    bytes += chunk.length;
    if (bytes > config.maxBytes) close();
  }

  function forward(client: net.Socket, port: number): void {
    const upstream = net.connect(port, config.siteIp);
    track(upstream);
    upstream.once("close", () => client.destroy());
    client.once("close", () => upstream.destroy());
    client.on("data", count);
    upstream.on("data", count);
    client.pipe(upstream);
    upstream.pipe(client);
  }

  /** Collects the whole greeting first, because it can arrive in several packets. */
  function checkName(client: net.Socket): void {
    let hello = Buffer.alloc(0);
    const timer = setTimeout(() => client.destroy(), HELLO_TIMEOUT_MS);
    client.once("close", () => clearTimeout(timer));
    const read = (chunk: Buffer): void => {
      hello = Buffer.concat([hello, chunk]);
      if (hello.length < 5 || hello.length < 5 + hello.readUInt16BE(3)) {
        if (hello.length > MAX_HELLO_BYTES) client.destroy();
        return;
      }
      clearTimeout(timer);
      client.off("data", read);
      client.pause();
      if (parseSni(hello)?.toLowerCase() !== config.siteHost.toLowerCase()) {
        client.destroy();
        return;
      }
      client.unshift(hello);
      forward(client, config.upstream.https);
    };
    client.on("data", read);
    client.resume();
  }

  function startWaiting(): void {
    while (waiting.length > 0 && active < config.maxConnections && tokens > 0) {
      const next = waiting.shift();
      if (!next || next.client.destroyed) continue;
      tokens -= 1;
      active += 1;
      next.client.once("close", () => {
        active -= 1;
        startWaiting();
      });
      if (next.isTls) checkName(next.client);
      else forward(next.client, config.upstream.http);
    }
  }

  const listen = (isTls: boolean, port: number): Promise<number> =>
    new Promise((resolve, reject) => {
      const server = net.createServer({ pauseOnConnect: true }, (client) => {
        track(client);
        if (waiting.length >= MAX_WAITING) {
          client.destroy();
          return;
        }
        waiting.push({ client, isTls });
        startWaiting();
      });
      servers.push(server);
      server.once("error", reject);
      server.listen(port, "0.0.0.0", () => {
        const address = server.address();
        resolve(typeof address === "object" && address ? address.port : port);
      });
    });
  const ready = Promise.all([listen(false, config.listen.http), listen(true, config.listen.https)]).then(([http, https]) => ({ http, https }));
  return { close, ready };
}

// True only when Node runs this file itself, never when another file imports it.
if (import.meta.main) {
  await runGate(JSON.parse(process.env.GATE_CONFIG ?? "{}") as GateConfig).ready;
  writeFileSync(GATE_READY_FILE, "");
  process.on("SIGTERM", () => process.exit(0));
}
