import { AbhayError, editSchema, publicErrorMessage } from "@abhay/core";
import { completeVerification, hasValidApproval, type Prisma } from "@abhay/db";
import { verifyFix } from "@abhay/sandbox";
import { scanProject } from "@abhay/scanners";
import { z } from "zod";
import type { ActiveJobs, WorkerContext } from "../context.ts";
import { downloadProject } from "../files.ts";

export async function runVerification(context: WorkerContext, active: ActiveJobs, id: string): Promise<void> {
  const { db, limits, owner } = context;
  const verification = await db.verification.findUnique({
    where: { id },
    include: { fix: { include: { finding: { include: { scan: { include: { project: true } } } } } } },
  });
  if (!verification || verification.status === "completed") return;
  const { fix } = verification;
  const { project } = fix.finding.scan;
  if (project.deletingAt) return;

  await active.run(project.id, async (signal) => {
    try {
      // The API checked this too. Check again right before the code runs.
      if (fix.status !== "verifying" || !(await hasValidApproval(db, fix))) {
        throw new AbhayError("diff_mismatch", "This exact diff was not approved, so nothing was run.");
      }
      // A repeated job starts from the beginning.
      await db.checkResult.deleteMany({ where: { verificationId: id } });
      await db.verification.update({ where: { id }, data: { status: "running", startedAt: new Date() } });
      const { root } = await downloadProject(context, project, signal, fix.baseCommit);
      const report = await verifyFix({
        root,
        finding: fix.finding,
        edits: z.array(editSchema).parse(fix.edits),
        approvedDiffHash: fix.diffHash,
        scan: (options) => scanProject({ root, packages: fix.finding.kind === "package", limits, owner, project: project.id, ...options }),
        limits,
        owner,
        project: project.id,
        signal,
        onCheck: async (check) => {
          if (!signal.aborted) await db.checkResult.create({ data: { ...check, verificationId: id } });
        },
      });
      if (signal.aborted) return;
      const { result, reason, noTests, coverage, notRun } = report;
      await completeVerification(db, id, { result, reason, noTests, coverage, notRun: notRun as unknown as Prisma.InputJsonValue });
    } catch (error) {
      if (signal.aborted) return;
      const reason = error instanceof AbhayError ? error.message : `The checks could not be completed. ${publicErrorMessage(error)}`;
      await completeVerification(db, id, { result: "inconclusive", reason, noTests: false, coverage: "unknown", notRun: [] });
      throw error;
    }
  });
}
