import { writeFile } from "node:fs/promises";
import path from "node:path";
import { REPOSITORY_ROOT } from "@abhay/core/node";

/** Refreshes the data files of the website check. Run by hand now and then, and read the difference before you keep it. */
const folder = path.join(REPOSITORY_ROOT, "packages/website/data");
const PRODUCTS = ["apache-http-server", "drupal", "joomla", "nginx", "openssl", "php", "tomcat", "wordpress"];

async function download(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Could not download ${url}: ${response.status}`);
  return response.text();
}

const suffixes = await download("https://publicsuffix.org/list/public_suffix_list.dat");
if (!suffixes.includes("github.io") || suffixes.length < 100_000) throw new Error("The downloaded suffix list looks wrong.");

const libraries = await download("https://raw.githubusercontent.com/RetireJS/retire.js/master/repository/jsrepository-v5.json");
if (!("jquery" in (JSON.parse(libraries) as object))) throw new Error("The downloaded library list looks wrong.");

const products: Record<string, { cycle: string; eol: string | boolean }[]> = {};
for (const product of PRODUCTS) {
  const cycles = JSON.parse(await download(`https://endoflife.date/api/${product}.json`)) as { cycle: string; eol: string | boolean }[];
  products[product] = cycles.map(({ cycle, eol }) => ({ cycle, eol }));
}

await writeFile(path.join(folder, "public-suffix-list.dat"), suffixes);
await writeFile(path.join(folder, "jsrepository.json"), libraries);
await writeFile(path.join(folder, "end-of-support.json"), `${JSON.stringify({ updated: new Date().toISOString().slice(0, 10), products }, null, 1)}\n`);
console.log(`Updated the data files in ${folder}`);
