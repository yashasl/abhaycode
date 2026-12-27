import { readFile } from "node:fs/promises";
import { createFixDiff } from "@abhay/ai";
import { AbhayError, COVERAGE_TEXT, editSchema, type Limits, VERIFIED_NOTICE } from "@abhay/core";
import { CHECK_LABELS, type VerificationReport, verifyFix } from "@abhay/sandbox";
import { scanProject } from "@abhay/scanners";
import { z } from "zod";
import { ask } from "./ai.ts";
import { indent, plain } from "./print.ts";
import { withProject } from "./project.ts";

/** What `abhay review --save` writes and `abhay verify` reads. */
const savedReviewSchema = z.object({
  commit: z.string(),
  fixes: z.array(
    z.object({
      finding: z.object({ rule: z.string(), title: z.string(), file: z.string(), startLine: z.number(), fingerprint: z.string(), matchHash: z.string() }),
      edits: z.array(editSchema),
      diffHash: z.string(),
    }),
  ),
});
export type SavedReview = z.infer<typeof savedReviewSchema>;

export async function verify(target: string, options: { fixes: string; finding?: string; approve?: string }, { limits, signal }: { limits: Limits; signal: AbortSignal }): Promise<void> {
  let saved: SavedReview;
  try {
    saved = savedReviewSchema.parse(JSON.parse(await readFile(options.fixes, "utf8")));
  } catch {
    throw new AbhayError("invalid_input", 'The file with fixes could not be read. Create it with "abhay review --save <file>".');
  }
  const matching = saved.fixes.filter(({ finding }) => finding.fingerprint.startsWith(options.finding ?? ""));
  const [fix, ...others] = matching;
  if (!fix || others.length > 0) {
    const list = saved.fixes.map(({ finding }) => `  ${finding.fingerprint.slice(0, 12)}  ${finding.title} in ${finding.file}:${finding.startLine}`);
    throw new AbhayError("invalid_input", plain(["Choose one fix with --finding <id>:", ...list].join("\n")));
  }

  await withProject(
    target,
    limits,
    signal,
    async ({ root }) => {
      const { finding, edits } = fix;
      const { diff, diffHash } = await createFixDiff(root, edits, [finding.file]);
      console.log(plain(`\n${finding.title} in ${finding.file}:${finding.startLine}\n\n${indent(diff)}\nDiff hash: ${diffHash}\n`));
      const approved = options.approve ?? ((await ask('Type "approve" to accept exactly this diff and test it: ', signal)) === "approve" ? diffHash : "");
      if (approved !== diffHash) throw new AbhayError("diff_mismatch", "This diff was not approved, so nothing was run.");

      console.error("Testing in a sandbox. This can take a few minutes.");
      const report = await verifyFix({
        root, finding, edits, approvedDiffHash: approved, limits, owner: "cli", signal,
        scan: (scan) => scanProject({ root, packages: false, limits, owner: "cli", ...scan }),
        onCheck: (check) => console.error(`  ${CHECK_LABELS[check.name]} (${check.code} code): ${check.result}`),
      });
      console.log(formatReport(report));
      if (report.result !== "verified") process.exitCode = 2;
    },
    saved.commit,
  );
}

function formatReport(report: VerificationReport): string {
  const lines = [`\nResult: ${report.result.toUpperCase()}`, report.reason, ""];
  if (report.noTests) lines.push("No tests found. The behaviour of the code was not tested.", "");
  else if (report.checks.some((check) => check.name === "tests" && check.code === "fixed" && check.result === "passed")) lines.push(COVERAGE_TEXT[report.coverage], "");
  lines.push("Checks:");
  for (const check of report.checks) lines.push(`  ${check.result.padEnd(7)}  ${CHECK_LABELS[check.name]} (${check.code} code), ${(check.durationMs / 1000).toFixed(1)} s`);
  if (report.notRun.length > 0) lines.push("", "Not checked:", ...report.notRun.map((check) => `  ${CHECK_LABELS[check.name]}: ${check.reason}`));
  for (const check of report.checks.filter((c) => c.result !== "passed")) {
    lines.push("", `Log of ${CHECK_LABELS[check.name]} (${check.code} code):`, indent(check.log.split("\n").slice(-60).join("\n")));
  }
  lines.push("", VERIFIED_NOTICE);
  return plain(lines.join("\n"));
}
