import { stat } from "node:fs/promises";
import path from "node:path";
import { createFixDiff, fixScope } from "@abhay/ai";
import { AbhayError, type Coverage, COVERAGE, editSchema, publicErrorMessage } from "@abhay/core";
import { completePullRequest, failPullRequest, hasValidApproval } from "@abhay/db";
import { openPullRequest, parseRepositoryUrl } from "@abhay/github";
import { z } from "zod";
import type { ActiveJobs, WorkerContext } from "../context.ts";
import { downloadProject } from "../files.ts";

const CHECKS: Record<string, string> = { install: "install", build: "build", typecheck: "type check", tests: "tests" };

const coverageSchema = z.enum(COVERAGE).catch("unknown");
const PULL_REQUEST_COVERAGE: Record<Coverage, string> = {
  all: " The tests ran every changed line.",
  some: " The tests ran only some of the changed lines.",
  none: " No test ran the changed lines, so please try the change yourself.",
  unknown: " It was not measured whether the tests ran the changed lines.",
};

export async function runPullRequest(context: WorkerContext, active: ActiveJobs, id: string): Promise<void> {
  const { db } = context;
  const record = await db.pullRequest.findUnique({
    where: { id },
    include: {
      fix: {
        include: {
          finding: { include: { scan: { include: { project: true } } } },
          verifications: { where: { status: "completed" }, orderBy: { createdAt: "desc" }, take: 1, include: { checks: true } },
        },
      },
    },
  });
  if (!record || record.status === "completed" || record.status === "failed") return;
  const { fix } = record;
  const { project } = fix.finding.scan;
  if (project.deletingAt) return;

  await active.run(project.id, async (signal) => {
    try {
      const [verification] = fix.verifications;
      if (fix.status !== "verified" || verification?.result !== "verified" || !(await hasValidApproval(db, fix))) {
        throw new AbhayError("invalid_status_change", "Only an approved and verified fix can become a pull request.");
      }
      await db.pullRequest.update({ where: { id }, data: { status: "running" } });
      const { root } = await downloadProject(context, project, signal, fix.baseCommit);
      const { diffHash, files } = await createFixDiff(root, z.array(editSchema).parse(fix.edits), ...fixScope(fix.finding));
      if (diffHash !== fix.diffHash) throw new AbhayError("diff_mismatch", "The diff is not the one that was approved.");

      const names = files.map((file) => file.path);
      const passed = Object.entries(CHECKS).flatMap(([name, label]) => (verification.checks.some((check) => check.name === name && check.result === "passed") ? [label] : []));
      const { url } = await openPullRequest({
        repository: parseRepositoryUrl(project.repositoryUrl ?? ""),
        token: context.githubToken(),
        baseCommit: fix.baseCommit,
        branch: record.branch,
        // Pull requests can be public, so the text does not mention a security problem.
        title: `Update ${names.map((name) => path.posix.basename(name)).join(", ")}`,
        body: [
          `This changes ${names.map((name) => `\`${name}\``).join(", ")}.`,
          `It is based on commit ${fix.baseCommit}. A person reviewed and approved the change before it was opened.`,
          `Checks that passed in an isolated environment: ${passed.join(", ") || "none"}.${verification.noTests ? " No tests were found." : passed.includes("tests") && fix.finding.kind !== "package" ? PULL_REQUEST_COVERAGE[coverageSchema.parse(verification.coverage)] : ""}`,
          "Please review it before you merge it.",
        ].join("\n\n"),
        files: await Promise.all(files.map(async (file) => ({ ...file, executable: ((await stat(path.join(root, file.path))).mode & 0o111) !== 0 }))),
        signal,
        ...(context.fetch ? { fetch: context.fetch } : {}),
      });
      await completePullRequest(db, id, project.id, url);
    } catch (error) {
      if (signal.aborted) return;
      await failPullRequest(db, id, project.id, publicErrorMessage(error));
      throw error;
    }
  });
}
