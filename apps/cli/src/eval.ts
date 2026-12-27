import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { generateFix, type GeneratedFix, providerFromSettings } from "@abhay/ai";
import { canProposeFix, type Finding, type Limits } from "@abhay/core";
import { REPOSITORY_ROOT } from "@abhay/core/node";
import { cloneRepository, parseRepositoryUrl } from "@abhay/github";
import { scanProject } from "@abhay/scanners";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { z } from "zod";
import { confirmSending } from "./ai.ts";
import { plain } from "./print.ts";

const corpusSchema = z.array(
  z.object({ name: z.string(), path: z.string().optional(), url: z.string().optional(), commit: z.string().optional(), skip: z.array(z.string()).default([]) }),
);

interface Item {
  project: string;
  root: string;
  finding: Finding;
}

export async function evaluate(options: { list: boolean; sendCode: boolean; limits: Limits; signal: AbortSignal }): Promise<void> {
  const { limits, signal } = options;
  // Fail before the scans when a setting is missing.
  const provider = options.list ? undefined : providerFromSettings();
  const corpus = corpusSchema.parse(JSON.parse(await readFile(path.join(REPOSITORY_ROOT, "evals/corpus.json"), "utf8")));
  const temporary = await mkdtemp(path.join(tmpdir(), "abhay-eval-"));
  try {
    console.error(`Scanning ${corpus.length} projects...`);
    const items: Item[] = (
      await inParallel(corpus, 3, async (entry) => {
        let root = path.join(REPOSITORY_ROOT, entry.path ?? "");
        if (entry.url) {
          root = path.join(temporary, entry.name);
          await cloneRepository(parseRepositoryUrl(entry.url), { destination: root, maxBytes: limits.repositoryBytes, signal, ...(entry.commit ? { commit: entry.commit } : {}) });
        }
        const { findings } = await scanProject({ root, packages: false, limits, owner: "cli", signal });
        return findings.filter((f) => canProposeFix(f) && !entry.skip.some((prefix) => f.file.startsWith(prefix))).map((finding) => ({ project: entry.name, root, finding }));
      })
    ).flat();
    items.forEach(({ project, finding }, index) => console.log(plain(`${index + 1}. ${project}  ${finding.file}:${finding.startLine}  ${finding.rule}`)));
    console.error(`${items.length} findings.`);
    if (!provider) return;

    await confirmSending(items.length, options.sendCode, signal);
    let done = 0;
    const fixes = await inParallel(items, 3, async ({ root, finding }) => {
      const fix = await generateFix({ root, finding, provider, signal });
      done += 1;
      console.error(`${done}/${items.length} answered`);
      return fix;
    });
    const folder = path.join(REPOSITORY_ROOT, "evals/results", new Date().toISOString().replace(/[:.]/g, "-"));
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "review.md"), reviewSheet(items, fixes));
    await writeFile(path.join(folder, "scores.csv"), scoreSheet(items, fixes));
    console.error(`Scoring sheet: ${folder}`);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/** Spreadsheets run cells that start with these characters as formulas. */
const cell = (value: string | number): string => {
  const text = String(value);
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};

export function scoreSheet(items: readonly Pick<Item, "project" | "finding">[], fixes: readonly GeneratedFix[]): string {
  const header = ["number", "project", "rule", "file", "line", "model", "prompt", "attempts", "has_fix", "fix_correct", "explanation_clear", "notes"];
  const rows = items.map(({ project, finding }, index) => {
    const fix = fixes[index];
    return [index + 1, project, finding.rule, finding.file, finding.startLine, fix?.model ?? "", fix?.promptVersion ?? "", fix?.attempts.length ?? 0, fix?.proposal ? "yes" : "no", "", "", ""];
  });
  return `${[header, ...rows].map((row) => row.map(cell).join(",")).join("\n")}\n`;
}

function reviewSheet(items: readonly Item[], fixes: readonly GeneratedFix[]): string {
  const block = (text: string, language = "") => {
    const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((match) => match[0].length + 1)));
    return `${fence}${language}\n${text}\n${fence}`;
  };
  return items
    .map(({ project, finding }, index) => {
      const fix = fixes[index];
      return [
        `## ${index + 1}. ${finding.title}`,
        `${project}, rule ${finding.rule}`,
        block(`${finding.file}:${finding.startLine}\n\n${finding.snippet}`),
        "AI-generated:",
        block(fix?.explanation ? `${fix.explanation.summary}\n\nImpact: ${fix.explanation.impact}\n\nUncertain: ${fix.explanation.uncertainty}` : "No explanation."),
        fix?.proposal ? block(fix.proposal.diff, "diff") : block(`No proposed fix. ${fix?.noFixReason ?? ""}`),
      ].join("\n\n");
    })
    .join("\n\n");
}

async function inParallel<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  const queue = items.entries();
  await Promise.all(
    Array.from({ length: limit }, async () => {
      for (const [index, item] of queue) results[index] = await work(item);
    }),
  );
  return results;
}
