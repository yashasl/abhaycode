import net from "node:net";
import tls from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import { type GateConfig, type GateHandle, parseSni, runGate } from "../src/site-gate-runner.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
});

async function serve(handler: (socket: net.Socket) => void): Promise<number> {
  const server = net.createServer((socket) => {
    socket.on("error", () => socket.destroy());
    handler(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => server.close());
  return (server.address() as net.AddressInfo).port;
}

/** The first bytes of a real TLS client. */
async function helloFor(servername: string): Promise<Buffer> {
  return new Promise((resolve) => {
    void serve((socket) => {
      let data = Buffer.alloc(0);
      socket.on("data", (chunk: Buffer) => {
        data = Buffer.concat([data, chunk]);
        if (data.length < 5 || data.length < 5 + data.readUInt16BE(3)) return;
        resolve(data);
        socket.destroy();
      });
    }).then((port) => tls.connect({ port, host: "127.0.0.1", servername }).on("error", () => undefined));
  });
}

async function gate(upstream: number, limits: Partial<GateConfig> = {}): Promise<{ http: number; https: number; handle: GateHandle }> {
  const handle = runGate({
    siteIp: "127.0.0.1", siteHost: "practice.test", listen: { http: 0, https: 0 }, upstream: { http: upstream, https: upstream },
    maxConnections: 10, connectionsPerSecond: 10, maxBytes: 1_000_000, totalMs: 60_000, ...limits,
  });
  cleanups.push(handle.close);
  return { ...(await handle.ready), handle };
}

/** Sends chunks, then returns what came back until `size` bytes arrived or the connection closed. */
function talk(port: number, chunks: Buffer[], size: number): Promise<{ data: Buffer; closed: boolean }> {
  return new Promise((resolve) => {
    let data = Buffer.alloc(0);
    const socket = net.connect(port, "127.0.0.1", () => {
      void (async () => {
        for (const chunk of chunks) {
          socket.write(chunk);
          await new Promise((next) => setTimeout(next, 30));
        }
      })();
    });
    cleanups.push(() => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.on("close", () => resolve({ data, closed: true }));
    socket.on("data", (chunk: Buffer) => {
      data = Buffer.concat([data, chunk]);
      if (data.length >= size) resolve({ data, closed: false });
    });
  });
}
const echo = () => serve((socket) => socket.pipe(socket));

describe("reading the name in a TLS greeting", () => {
  it("reads a real greeting and never throws on a damaged one", async () => {
    const hello = await helloFor("practice.test");
    expect(parseSni(hello)).toBe("practice.test");
    for (let length = 0; length < hello.length; length += 1) expect([undefined, "practice.test"]).toContain(parseSni(hello.subarray(0, length)));
    expect(parseSni(Buffer.from("GET / HTTP/1.1\r\n\r\n"))).toBeUndefined();
  });
});

describe("the gate", () => {
  it("forwards plain HTTP in both directions", async () => {
    const { http } = await gate(await echo());
    expect((await talk(http, [Buffer.from("hello")], 5)).data.toString()).toBe("hello");
  });

  it("forwards TLS for the site's name, also when the greeting arrives in pieces", async () => {
    const { https } = await gate(await echo());
    const hello = await helloFor("practice.test");
    const answer = await talk(https, [hello.subarray(0, 3), hello.subarray(3, 90), hello.subarray(90)], hello.length);
    expect(answer.data.equals(hello)).toBe(true);
  });

  it("refuses TLS for another name and data that is not TLS", async () => {
    let reached = 0;
    const { https } = await gate(await serve(() => (reached += 1)));
    expect(await talk(https, [await helloFor("other.test")], 1)).toMatchObject({ closed: true });
    expect(await talk(https, [Buffer.from("GET / HTTP/1.1\r\nHost: practice.test\r\n\r\n".padEnd(30_000))], 1)).toMatchObject({ closed: true });
    expect(reached).toBe(0);
  });

  it("lets connections above the limit wait instead of opening them", async () => {
    let open = 0;
    let most = 0;
    const upstream = await serve((socket) => {
      open += 1;
      most = Math.max(most, open);
      socket.on("close", () => (open -= 1));
      socket.on("data", () => setTimeout(() => socket.end("done"), 50));
    });
    const { http } = await gate(upstream, { maxConnections: 2 });
    const answers = await Promise.all(Array.from({ length: 6 }, () => talk(http, [Buffer.from("x")], 4)));
    expect(answers.map((answer) => answer.data.toString())).toEqual(Array(6).fill("done"));
    expect(most).toBe(2);
  });

  it("limits new connections per second", async () => {
    const { http } = await gate(await echo(), { connectionsPerSecond: 1 });
    const started = performance.now();
    await Promise.all([1, 2, 3].map(() => talk(http, [Buffer.from("x")], 1)));
    expect(performance.now() - started).toBeGreaterThan(1500);
  });

  it("cuts every connection at the data limit and at the time limit", async () => {
    const upstream = await echo();
    const small = await gate(upstream, { maxBytes: 100 });
    expect(await talk(small.http, [Buffer.alloc(5000)], 5000)).toMatchObject({ closed: true });
    const short = await gate(upstream, { totalMs: 200 });
    expect(await talk(short.http, [Buffer.from("x")], 99)).toMatchObject({ closed: true });
  });
});
