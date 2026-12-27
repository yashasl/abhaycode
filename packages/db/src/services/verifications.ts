import { AbhayError, type Coverage, type VerificationResult } from "@abhay/core";
import { type Database, isDuplicate } from "../client.ts";
import type { Prisma, Verification } from "../generated/client.ts";
import type { JobQueue } from "../queue.ts";
import { audit, WORKER } from "./audit.ts";
import { changeFixStatus, hasValidApproval } from "./fixes.ts";
import { activeProject, notFound } from "./projects.ts";

export async function requestVerification(db: Database, queue: JobQueue, fixId: string): Promise<Verification> {
  let verification: Verification;
  try {
    verification = await db.$transaction(async (tx) => {
      const fix = await tx.fix.findUnique({ where: { id: fixId }, include: { finding: { include: { scan: true } } } });
      if (!fix) throw notFound("fix");
      const project = await activeProject(tx, fix.finding.scan.projectId);
      await changeFixStatus(tx, fixId, "verifying");
      if (!(await hasValidApproval(tx, fix))) throw new AbhayError("diff_mismatch", "This exact diff was not approved. Review it again.");
      const created = await tx.verification.create({ data: { fixId } });
      await audit(tx, project.id, "verification_requested", { related: { type: "verification", id: created.id } });
      return created;
    });
  } catch (error) {
    if (isDuplicate(error)) throw new AbhayError("conflict", "This fix is already being verified.");
    throw error;
  }
  await queue.send("verification", verification.id);
  return verification;
}

export async function completeVerification(
  db: Database,
  id: string,
  report: { result: VerificationResult; reason: string; noTests: boolean; coverage: Coverage; notRun: Prisma.InputJsonValue },
): Promise<void> {
  await db.$transaction(async (tx) => {
    const verification = await tx.verification.findUniqueOrThrow({ where: { id }, include: { fix: { include: { finding: { include: { scan: true } } } } } });
    if (verification.status === "completed") return;
    await tx.verification.update({ where: { id }, data: { ...report, status: "completed", endedAt: new Date() } });
    await changeFixStatus(tx, verification.fixId, report.result);
    await audit(tx, verification.fix.finding.scan.projectId, "verification_completed", {
      person: WORKER,
      detail: `${report.result}: ${report.reason}`,
      related: { type: "verification", id },
    });
  });
}
