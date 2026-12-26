import { AbhayError, assertFixStatusChange } from "@abhay/core";
import { type Database, isDuplicate } from "../client.ts";
import type { PullRequest } from "../generated/client.ts";
import type { JobQueue } from "../queue.ts";
import { audit, WORKER } from "./audit.ts";
import { changeFixStatus, hasValidApproval } from "./fixes.ts";
import { activeProject, notFound } from "./projects.ts";

/** Queues a pull request for a verified fix. A failed one can be tried again. */
export async function requestPullRequest(db: Database, queue: JobQueue, fixId: string): Promise<PullRequest> {
  let pullRequest: PullRequest;
  try {
    pullRequest = await db.$transaction(async (tx) => {
      const fix = await tx.fix.findUnique({ where: { id: fixId }, include: { finding: { include: { scan: true } }, pullRequest: true } });
      if (!fix) throw notFound("fix");
      const project = await activeProject(tx, fix.finding.scan.projectId);
      assertFixStatusChange(fix.status, "pr_opened");
      if (!(await hasValidApproval(tx, fix))) throw new AbhayError("diff_mismatch", "This exact diff was not approved.");
      if (project.kind !== "github") throw new AbhayError("conflict", "The sample project is not on GitHub, so it cannot have a pull request.");
      if (fix.pullRequest) {
        const { count } = await tx.pullRequest.updateMany({ where: { fixId, status: "failed" }, data: { status: "queued", error: null } });
        if (count === 0) throw new AbhayError("conflict", "A pull request for this fix is already being opened.");
      } else {
        await tx.pullRequest.create({ data: { fixId, branch: `abhay/update-${fixId.slice(0, 13)}` } });
      }
      await audit(tx, project.id, "pull_request_requested", { related: { type: "fix", id: fixId } });
      return tx.pullRequest.findUniqueOrThrow({ where: { fixId } });
    });
  } catch (error) {
    if (isDuplicate(error)) throw new AbhayError("conflict", "A pull request for this fix is already being opened.");
    throw error;
  }
  await queue.send("pull-request", pullRequest.id);
  return pullRequest;
}

export async function completePullRequest(db: Database, id: string, projectId: string, url: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const { fixId } = await tx.pullRequest.update({ where: { id }, data: { status: "completed", url, error: null } });
    await changeFixStatus(tx, fixId, "pr_opened");
    await audit(tx, projectId, "pull_request_opened", { person: WORKER, detail: url, related: { type: "fix", id: fixId } });
  });
}

export async function failPullRequest(db: Database, id: string, projectId: string, message: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const { fixId } = await tx.pullRequest.update({ where: { id }, data: { status: "failed", error: message } });
    await audit(tx, projectId, "pull_request_failed", { person: WORKER, detail: message, related: { type: "fix", id: fixId } });
  });
}
