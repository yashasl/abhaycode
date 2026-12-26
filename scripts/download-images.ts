import { ensureImage, NODE_IMAGE, SEMGREP_IMAGE } from "@abhay/sandbox/docker";

/** Downloads the container images before they are needed, so that the first scan starts at once. */
await Promise.all([NODE_IMAGE, SEMGREP_IMAGE].map(ensureImage));
console.log("The container images are ready.");
