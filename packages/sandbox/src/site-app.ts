import { readFileSync } from "node:fs";
import http from "node:http";
import { readSite, type VisitConfig } from "./site-visit.ts";

/**
 * Runs next to a started app, in the same closed network. It finds the port that the app opened,
 * and reads the pages in the same way as on a live website. It has no way to the internet.
 */

/** Ports with a waiting program, from the table that Linux keeps. */
export function openPorts(table: string): number[] {
  const ports = table.split("\n").slice(1).flatMap((line) => {
    const [, local = "", , state] = line.trim().split(/\s+/);
    return state === "0A" ? [Number.parseInt(local.split(":").at(-1) ?? "", 16)] : [];
  });
  return [...new Set(ports)].filter((port) => port > 0).sort((a, b) => a - b);
}

const listening = (): number[] =>
  ["/proc/net/tcp", "/proc/net/tcp6"].flatMap((file) => {
    try {
      return openPorts(readFileSync(file, "utf8"));
    } catch {
      return [];
    }
  });

const answers = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const request = http.get({ host: "localhost", port, path: "/", agent: false, signal: AbortSignal.timeout(15_000) }, (response) => {
      response.destroy();
      resolve(true);
    });
    request.on("error", () => resolve(false));
  });

if (import.meta.main) {
  const { waitMs, ...config } = JSON.parse(process.env.APP_CONFIG ?? "{}") as Omit<VisitConfig, "origin" | "host"> & { waitMs: number };
  let port: number | undefined;
  for (const end = Date.now() + waitMs; port === undefined && Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 250))) {
    for (const open of new Set(listening())) if (port === undefined && (await answers(open))) port = open;
  }
  console.log(JSON.stringify(port === undefined ? null : await readSite({ ...config, origin: `http://localhost:${port}`, host: "localhost" })));
}
