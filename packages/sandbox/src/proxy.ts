import { type DockerSession, NODE_IMAGE } from "./docker.ts";

export const REGISTRY_HOST = "registry.npmjs.org";
const PORT = 8080;

/** Forwards encrypted connections to one host and refuses everything else. */
const proxyScript = (host: string) => `
const net = require("node:net");
const server = require("node:http").createServer((_request, response) => response.writeHead(403).end());
server.on("connect", (request, client, head) => {
  client.on("error", () => client.destroy());
  if (request.url !== "${host}:443") return client.end("HTTP/1.1 403 Forbidden\\r\\n\\r\\n");
  const upstream = net.connect(443, "${host}", () => {
    client.write("HTTP/1.1 200 OK\\r\\n\\r\\n");
    if (head.length > 0) upstream.write(head);
    upstream.pipe(client).pipe(upstream);
  });
  upstream.on("error", () => client.destroy());
  client.on("close", () => upstream.destroy());
});
server.listen(${PORT}, "0.0.0.0");
`;

/** Starts the proxy and returns a network on which only the proxy can be reached. */
export async function startProxy(session: DockerSession, host: string): Promise<{ network: string; url: string }> {
  const [network, uplink] = await Promise.all([session.createNetwork({ internal: true }), session.createNetwork({ internal: false })]);
  const container = await session.startBackground({ image: NODE_IMAGE, command: ["node", "-e", proxyScript(host)], network: uplink });
  await session.connect(network, container);
  return { network, url: `http://${container}:${PORT}` };
}

/** Options for npm. They win over the project's own .npmrc file. */
export const npmOptions = (proxyUrl: string): string[] => [
  "--ignore-scripts", "--no-audit", "--no-fund", "--no-update-notifier", "--no-progress",
  `--registry=https://${REGISTRY_HOST}/`, `--https-proxy=${proxyUrl}`, `--proxy=${proxyUrl}`, "--noproxy=",
  "--cache=/home/node/.npm", "--logs-max=0",
];
