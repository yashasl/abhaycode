import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { LibraryReport } from "@abhay/website";

/**
 * Runs Retire.js on the downloaded scripts, inside a container without a network. The scripts are only read,
 * never run. A hostile script can make the search slow, so the container has its own time limit.
 */

interface Retire {
  replaceVersion: (text: string) => string;
  scanFileContent: (content: string, repository: unknown, hasher: { sha1: (text: string) => string }) => Match[];
  scanUri: (address: string, repository: unknown) => Match[];
  scanFileName: (name: string, repository: unknown) => Match[];
}
interface Match {
  component: string;
  version: string;
  vulnerabilities?: { severity?: string; below?: string; identifiers?: { summary?: string; CVE?: string[] } }[];
}

export function findLibraries(retire: Retire, repositoryText: string, scripts: { name: string; content: string }[], addresses: string[]): LibraryReport {
  const repository = JSON.parse(retire.replaceVersion(repositoryText)) as Record<string, unknown>;
  delete repository["retire-example"];
  const hasher = { sha1: (text: string) => createHash("sha1").update(text).digest("hex") };
  const convert = (source: string, matches: Match[]): LibraryReport =>
    matches.map(({ component, version, vulnerabilities = [] }) => ({
      source,
      component,
      version: version.slice(0, 200),
      problems: vulnerabilities.map(({ severity = "low", below, identifiers }) => ({ severity: severity as "low", summary: (identifiers?.summary ?? "").slice(0, 1000), cves: identifiers?.CVE ?? [], ...(below ? { below } : {}) })),
    }));
  return [
    ...scripts.flatMap(({ name, content }) => convert(name, retire.scanFileContent(content, repository, hasher))),
    ...addresses.flatMap((address) => convert(address, [...retire.scanUri(address, repository), ...retire.scanFileName(address.split("?")[0] ?? "", repository)])),
  ];
}

if (import.meta.main) {
  const { folder, addresses } = JSON.parse(process.env.LIBRARY_CONFIG ?? "{}") as { folder: string; addresses: string[] };
  const names = readdirSync(folder).filter((name) => /^script-\d{3}\.js$/.test(name)).sort();
  const retire = createRequire(import.meta.url)("./retire.cjs") as Retire;
  const repository = readFileSync(path.join(import.meta.dirname, "jsrepository.json"), "utf8");
  console.log(JSON.stringify(findLibraries(retire, repository, names.map((name) => ({ name, content: readFileSync(path.join(folder, name), "utf8") })), addresses)));
}
