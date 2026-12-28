import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import type { FetchResult, Probe } from "./proof.ts";
import type { ResolvedTarget } from "./target.ts";

/** The name Abhay gives for itself. It never hides what it is. */
const USER_AGENT = "Abhay/2.0 (+https://github.com/yashasl/abhaycode)";

/**
 * The real probe: it uses the network. It resolves names, reads TXT records, and fetches a single
 * path while forcing the connection to the one address that was already checked. It never follows
 * a redirect, so it can report where a redirect points without going there.
 */
export function createProbe(): Probe {
  return {
    async lookup(host: string): Promise<string[]> {
      const records = await dns.promises.lookup(host, { all: true, verbatim: true }).catch(() => []);
      return records.map((record) => record.address);
    },
    async resolveTxt(name: string): Promise<string[]> {
      const records = await dns.promises.resolveTxt(name);
      return records.map((chunks) => chunks.join(""));
    },
    fetch(target: ResolvedTarget, path: string, options: { maxBytes: number; timeoutMs: number }): Promise<FetchResult> {
      return pinnedFetch(target, path, options);
    },
  };
}

function pinnedFetch(target: ResolvedTarget, path: string, options: { maxBytes: number; timeoutMs: number }): Promise<FetchResult> {
  const agent = target.scheme === "https" ? https : http;
  const family = isIP(target.address);
  return new Promise<FetchResult>((resolve, reject) => {
    const request = agent.request(
      {
        host: target.address,
        port: target.port,
        path,
        method: "GET",
        servername: target.scheme === "https" && isIP(target.host) === 0 ? target.host : undefined,
        headers: { host: hostHeader(target), "user-agent": USER_AGENT, accept: "text/plain", connection: "close" },
        // Force the connection to the one checked address, whatever the host name says.
        lookup: (_hostname, _opts, callback) => callback(null, target.address, family || 4),
        timeout: options.timeoutMs,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        let redirectHost: string | undefined;
        if (location) {
          try {
            redirectHost = new URL(location, target.origin).hostname;
          } catch {
            redirectHost = undefined;
          }
        }
        let size = 0;
        let truncated = false;
        const parts: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > options.maxBytes) {
            truncated = true;
            response.destroy();
            return;
          }
          parts.push(chunk);
        });
        response.on("end", () => resolve({ status, body: Buffer.concat(parts).toString("utf8"), ...(redirectHost ? { redirectHost } : {}), truncated }));
        response.on("close", () => resolve({ status, body: Buffer.concat(parts).toString("utf8"), ...(redirectHost ? { redirectHost } : {}), truncated }));
      },
    );
    request.on("error", reject);
    request.on("timeout", () => request.destroy(new Error("The request timed out.")));
    request.end();
  });
}

function hostHeader(target: ResolvedTarget): string {
  const standard = (target.scheme === "http" && target.port === 80) || (target.scheme === "https" && target.port === 443);
  const host = isIP(target.host) === 6 ? `[${target.host}]` : target.host;
  return standard ? host : `${host}:${target.port}`;
}
