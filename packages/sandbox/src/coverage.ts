import type { FixDiff } from "@abhay/ai";
import { type Coverage } from "@abhay/core";
import { diffLines } from "diff";
import { z } from "zod";
import { type DockerSession, NODE_IMAGE } from "./docker.ts";

/** Node.js writes here which parts of the code ran. The folder is outside the project. */
export const COVERAGE_FOLDER = "/home/node/.abhay-coverage";

/** The start of each added line that holds code. For lines that were only removed, the line that follows. */
export function changedPositions(before: string, after: string): number[] {
  const positions: number[] = [];
  let offset = 0;
  const parts = diffLines(before, after);
  parts.forEach((part, index) => {
    if (part.removed) {
      if (!parts[index + 1]?.added) positions.push(offset + (/^\s*/.exec(after.slice(offset))?.[0].length ?? 0));
      return;
    }
    if (part.added) {
      let start = offset;
      for (const line of part.value.split("\n")) {
        // Comments and lone brackets are never run.
        if (/[\w$]/.test(line) && !/^\s*(\/\/|\/\*|\*)/.test(line)) positions.push(start + line.length - line.trimStart().length);
        start += line.length + 1;
      }
    }
    offset += part.value.length;
  });
  return [...new Set(positions)].filter((position) => position < after.length);
}

/** Runs in a container, because the files were written while project code ran. It must stay plain JavaScript. */
const READER = `
const fs = require("node:fs"), path = require("node:path"), { pathToFileURL } = require("node:url");
const [folder, input] = process.argv.slice(1);
const files = JSON.parse(input).map((file) => ({ ...file, url: pathToFileURL(file.path).href, loaded: false, exact: false, lines: file.positions.map(() => ({ run: false, inFunction: false })) }));
let names = [];
try { names = fs.readdirSync(folder).slice(0, 500); } catch {}
let any = false;
for (const name of names) {
  let data;
  try {
    const file = path.join(folder, name);
    if (!fs.lstatSync(file).isFile() || fs.statSync(file).size > 64 * 1024 * 1024) continue;
    data = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch { continue; }
  if (!Array.isArray(data.result)) continue;
  any = true;
  for (const script of data.result) {
    const file = files.find((item) => item.url === script.url || item.path === script.url);
    if (!file) continue;
    file.loaded = true;
    // Tools can rewrite code before they run it. Then the positions do not match. Node.js itself only adds a last line.
    const end = script.functions[0]?.ranges[0]?.endOffset;
    if (end !== file.length && end !== file.length + ("\\n\\n//# sourceURL=" + file.url).length) continue;
    file.exact = true;
    file.positions.forEach((position, index) => {
      let best;
      script.functions.forEach((item, order) => {
        for (const range of item.ranges) {
          if (range.startOffset <= position && position < range.endOffset && (!best || range.endOffset - range.startOffset <= best.size)) best = { size: range.endOffset - range.startOffset, count: range.count, inFunction: order > 0 };
        }
      });
      if (!best) return;
      if (best.count > 0) file.lines[index].run = true;
      if (best.inFunction) file.lines[index].inFunction = true;
    });
  }
}
process.stdout.write(JSON.stringify({ any, files: files.map(({ loaded, exact, lines }) => ({ loaded, exact, lines })) }));
`;
const measuredSchema = z.object({
  any: z.boolean(),
  files: z.array(z.object({ loaded: z.boolean(), exact: z.boolean(), lines: z.array(z.object({ run: z.boolean(), inFunction: z.boolean() })) })),
});
export type Measured = z.infer<typeof measuredSchema>;

/** Decides carefully: "none" is only said when the measurement is reliable. */
export function judgeCoverage(measured: Measured, directTests: boolean): Coverage {
  if (!measured.any) return "unknown";
  if (measured.files.some((file) => (file.loaded ? !file.exact : !directTests))) return "unknown";
  const lines = measured.files.flatMap((file) => file.lines);
  // Lines outside functions run as soon as the file is loaded, so they say little.
  const inFunctions = lines.filter((line) => line.inFunction);
  const relevant = inFunctions.length > 0 ? inFunctions : lines;
  if (relevant.length === 0) return "unknown";
  const run = relevant.filter((line) => line.run).length;
  return run === relevant.length ? "all" : run === 0 ? "none" : "some";
}

export async function measureCoverage(session: DockerSession, options: { volume: string; workspace: string; files: FixDiff["files"]; directTests: boolean; timeoutMs: number }): Promise<Coverage> {
  const files = options.files.map((file) => ({ path: `${options.workspace}/${file.path}`, length: file.after.length, positions: changedPositions(file.before, file.after).slice(0, 500) }));
  const step = await session.runStep({
    image: NODE_IMAGE,
    command: ["node", "-e", READER, COVERAGE_FOLDER, JSON.stringify(files)],
    volumes: [{ name: options.volume, path: "/home/node", readOnly: true }],
    timeoutMs: Math.min(options.timeoutMs, 60_000),
  });
  if (step.exitCode !== 0 || step.stopped) return "unknown";
  try {
    return judgeCoverage(measuredSchema.parse(JSON.parse(step.stdout)), options.directTests);
  } catch {
    return "unknown";
  }
}
