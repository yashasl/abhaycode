import { ensureImage, GITLEAKS_IMAGE, NODE_IMAGE, OSV_IMAGE, SEMGREP_IMAGE, WEBSITE_IMAGES } from "@abhay/sandbox/docker";

/**
 * Downloads the container images before they are needed, so that the first scan starts at once.
 * Add "website" to also download the scanners of the website check, about 6 GB.
 */
await Promise.all([NODE_IMAGE, SEMGREP_IMAGE, GITLEAKS_IMAGE, OSV_IMAGE, ...(process.argv.includes("website") ? WEBSITE_IMAGES : [])].map(ensureImage));
console.log("The container images are ready.");
