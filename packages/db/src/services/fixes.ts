import {
  AbhayError,
  assertFixStatusChange,
  canProposeFix,
  DECISION_TARGET,
  type DecisionAction,
  type Edit,
  type FixStatus,
  LOCAL_USER,
  packageUpdate,
  statusesThatCanBecome,
} from "@abhay/core";
import { type Database, isDuplicate, type Transaction } from "../client.ts";
import type { Finding, Fix, FixRequest, Prisma } from "../generated/client.ts";
import type { JobQueue } from "../queue.ts";
import { audit, WORKER } from "./audit.ts";
import { activeProject, notFound } from "./projects.ts";

/** Changes a status only when the current status allows it, even if two requests arrive together. */
export async function changeFixStatus(tx: Transaction, fixId: string, to: FixStatus): Promise<void> {
  const { count } = await tx.fix.updateMany({ where: { id: fixId, status: { in: statusesThatCanBecome(to) } }, data: { status: to } });
  if (count === 1) return;
  const fix = await tx.fix.findUnique({ where: { id: fixId }, select: { status: true } });
  if (!fix) throw notFound("fix");
  assertFixStatusChange(fix.status, to);
  throw new AbhayError("invalid_status_change", "The fix changed at the same time. Reload the page.");
}

async function findingWithProject(db: Database | Transaction, id: string) {
  const finding = await db.finding.findUnique({ where: { id }, include: { scan: true } });
  if (!finding) throw notFound("finding");
  return { finding, project: await activeProject(db, finding.scan.projectId) };
}

export async function dismissFinding(db: Database, id: string, reason: string): Promise<Finding> {
  return db.$transaction(async (tx) => {
    const { project } = await findingWithProject(tx, id);
    const { count } = await tx.finding.updateMany({ where: { id, status: "open" }, data: { status: "dismissed", dismissReason: reason } });
    if (count === 0) throw new AbhayError("invalid_status_change", "The finding was already dismissed.");
    await audit(tx, project.id, "finding_dismissed", { detail: reason, related: { type: "finding", id } });
    return tx.finding.findUniqueOrThrow({ where: { id } });
  });
}

const UNFINISHED: FixStatus[] = ["verifying", "verified", "pr_opened"];

/** Queues an explanation and a fix. The first request of a project needs the user's agreement to send code. */
export async function requestFix(db: Database, queue: JobQueue, findingId: string, options: { consent: boolean; provider: string }): Promise<FixRequest> {
  let request: FixRequest;
  try {
    request = await db.$transaction(async (tx) => {
      const { finding, project } = await findingWithProject(tx, findingId);
      if (finding.status !== "open") throw new AbhayError("conflict", "The finding was dismissed.");
      // Checked before the agreement, so nothing about packages or secrets is ever sent.
      const update = packageUpdate(finding);
      if (!canProposeFix(finding) && !update) throw new AbhayError("conflict", "The AI proposes fixes only for problems in the code. Follow the advice in the finding.");
      if (!update && (!project.aiConsentAt || project.aiConsentTo !== options.provider)) {
        if (!options.consent) throw new AbhayError("ai_consent_required", `First agree to send code from this project to ${options.provider}.`);
        await tx.project.update({ where: { id: project.id }, data: { aiConsentAt: new Date(), aiConsentTo: options.provider } });
        await audit(tx, project.id, "ai_consent_given", { detail: options.provider });
      }
      if (await tx.fix.count({ where: { findingId, status: { in: UNFINISHED } } })) {
        throw new AbhayError("conflict", "The current fix is being verified or is already verified.");
      }
      const created = await tx.fixRequest.create({ data: { findingId } });
      await audit(tx, project.id, "fix_requested", { related: { type: "finding", id: findingId } });
      return created;
    });
  } catch (error) {
    if (isDuplicate(error)) throw new AbhayError("conflict", "A fix for this finding is already being prepared.");
    throw error;
  }
  await queue.send("fix", request.id);
  return request;
}

/** Saves the answer of the AI. A new fix replaces the older ones, and always starts without approval. */
export async function completeFixRequest(
  db: Database,
  requestId: string,
  answer: {
    model: string;
    promptVersion: string;
    attempts: Prisma.InputJsonValue;
    explanation?: { summary: string; impact: string; uncertainty: string };
    proposal?: { edits: Edit[]; diff: string; diffHash: string; reason: string };
    noFixReason?: string;
  },
): Promise<void> {
  await db.$transaction(async (tx) => {
    const request = await tx.fixRequest.findUniqueOrThrow({ where: { id: requestId }, include: { finding: { include: { scan: true } } } });
    if (request.status === "completed") return;
    const { finding } = request;
    const { model, promptVersion, attempts } = answer;
    if (answer.explanation) {
      await tx.explanation.create({ data: { ...answer.explanation, findingId: finding.id, fixRequestId: requestId, model, promptVersion } });
    }
    let message = answer.noFixReason ?? null;
    if (answer.proposal) {
      const older = await tx.fix.findMany({ where: { findingId: finding.id }, orderBy: { revision: "desc" } });
      if (older.some((fix) => UNFINISHED.includes(fix.status))) {
        message = "The new fix was not saved, because an earlier fix is being verified or is verified.";
      } else {
        for (const fix of older) if (statusesThatCanBecome("replaced").includes(fix.status)) await changeFixStatus(tx, fix.id, "replaced");
        const { edits, diff, diffHash, reason } = answer.proposal;
        const fix = await tx.fix.create({
          data: {
            findingId: finding.id,
            fixRequestId: requestId,
            revision: (older[0]?.revision ?? 0) + 1,
            baseCommit: finding.scan.commit ?? "",
            edits,
            diff,
            diffHash,
            reason,
          },
        });
        await audit(tx, finding.scan.projectId, "fix_proposed", { person: WORKER, detail: `Revision ${fix.revision}, model ${model}`, related: { type: "fix", id: fix.id } });
      }
    }
    if (message) await audit(tx, finding.scan.projectId, "fix_not_proposed", { person: WORKER, detail: message, related: { type: "finding", id: finding.id } });
    await tx.fixRequest.update({ where: { id: requestId }, data: { status: "completed", model, promptVersion, attempts, message, endedAt: new Date() } });
  });
}

export async function failFixRequest(db: Database, id: string, message: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const { finding } = await tx.fixRequest.update({
      where: { id },
      data: { status: "failed", message, endedAt: new Date() },
      include: { finding: { include: { scan: true } } },
    });
    await audit(tx, finding.scan.projectId, "fix_not_proposed", { person: WORKER, detail: message, related: { type: "finding", id: finding.id } });
  });
}

/** Records a decision on exactly the diff that the person saw. */
export async function decideFix(
  db: Database,
  queue: JobQueue,
  fixId: string,
  decision: { action: DecisionAction; diffHash: string; comment?: string },
): Promise<{ fix: Fix; fixRequest?: FixRequest }> {
  const { action, comment } = decision;
  if (action === "request_changes" && !comment) throw new AbhayError("invalid_input", "Describe the change you want.");
  const result = await db
    .$transaction(async (tx) => {
      const fix = await tx.fix.findUnique({ where: { id: fixId } });
      if (!fix) throw notFound("fix");
      const { finding, project } = await findingWithProject(tx, fix.findingId);
      if (fix.diffHash !== decision.diffHash || fix.baseCommit !== finding.scan.commit) {
        throw new AbhayError("diff_mismatch", "The fix is not the one you were shown. Reload the page and review it again.");
      }
      if (finding.status !== "open") throw new AbhayError("conflict", "The finding was dismissed.");
      if (action === "request_changes" && finding.kind === "package") throw new AbhayError("conflict", "npm prepared this update, so you can only approve or reject it.");
      await changeFixStatus(tx, fixId, DECISION_TARGET[action]);
      await tx.decision.create({ data: { fixId, action, comment: comment ?? null, diffHash: fix.diffHash, baseCommit: fix.baseCommit, person: LOCAL_USER } });
      await audit(tx, project.id, `fix_${action}`, { detail: comment ? `Revision ${fix.revision}: ${comment}` : `Revision ${fix.revision}`, related: { type: "fix", id: fixId } });
      const fixRequest = action === "request_changes" ? await tx.fixRequest.create({ data: { findingId: finding.id, feedback: comment ?? null, previousFixId: fixId } }) : undefined;
      return { fix: await tx.fix.findUniqueOrThrow({ where: { id: fixId } }), ...(fixRequest ? { fixRequest } : {}) };
    })
    .catch((error: unknown) => {
      if (isDuplicate(error)) throw new AbhayError("conflict", "A fix for this finding is already being prepared.");
      throw error;
    });
  if (result.fixRequest) await queue.send("fix", result.fixRequest.id);
  return result;
}

/** The newest approval, if it is for exactly this diff and commit. */
export async function hasValidApproval(db: Database | Transaction, fix: Pick<Fix, "id" | "diffHash" | "baseCommit">): Promise<boolean> {
  const decision = await db.decision.findFirst({ where: { fixId: fix.id }, orderBy: { createdAt: "desc" } });
  return decision?.action === "approve" && decision.diffHash === fix.diffHash && decision.baseCommit === fix.baseCommit;
}
