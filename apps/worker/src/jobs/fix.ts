import { proposePackageUpdate } from "@abhay/sandbox";
import { type AiAttempt, generateFix } from "@abhay/ai";
import { AbhayError, canProposeFix, editSchema, packageUpdate, publicErrorMessage } from "@abhay/core";
import { completeFixRequest, failFixRequest, type Prisma } from "@abhay/db";
import { z } from "zod";
import type { ActiveJobs, WorkerContext } from "../context.ts";
import { downloadProject } from "../files.ts";

export async function runFix(context: WorkerContext, active: ActiveJobs, id: string): Promise<void> {
  const { db } = context;
  const request = await db.fixRequest.findUnique({ where: { id }, include: { finding: { include: { scan: { include: { project: true } } } } } });
  if (!request || request.status === "completed" || request.status === "failed") return;
  const { finding } = request;
  const { project } = finding.scan;
  if (project.deletingAt) return;

  const update = packageUpdate(finding);
  if (update) {
    // npm prepares updates of packages. Nothing goes to the AI.
    await active.run(project.id, async (signal) => {
      try {
        await db.fixRequest.update({ where: { id }, data: { status: "running" } });
        const { root } = await downloadProject(context, project, signal, finding.scan.commit ?? undefined);
        const result = await proposePackageUpdate({ root, finding: { kind: "package", file: finding.file }, update, limits: context.limits, owner: context.owner, project: project.id, signal });
        await completeFixRequest(db, id, { ...result, model: "npm", promptVersion: "none", attempts: [] });
      } catch (error) {
        if (signal.aborted) return;
        await failFixRequest(db, id, publicErrorMessage(error));
        throw error;
      }
    });
    return;
  }
  // Nothing is sent without the user's agreement.
  if (!canProposeFix(finding) || !project.aiConsentAt) return;

  await active.run(project.id, async (signal) => {
    const attempts = z.array(z.custom<AiAttempt>()).parse(request.attempts);
    try {
      await db.fixRequest.update({ where: { id }, data: { status: "running" } });
      const provider = context.aiProvider();
      // The model in .env can change after the user agreed. Agreement to one company is not agreement to another.
      if (project.aiConsentTo !== provider.name) {
        throw new AbhayError("ai_consent_required", `Nothing was sent. This project has no agreement to send code to ${provider.name}. Restart Abhay after a change in .env, then ask the AI again.`);
      }
      const files = await downloadProject(context, project, signal, finding.scan.commit ?? undefined);
      const previous = request.previousFixId ? await db.fix.findUnique({ where: { id: request.previousFixId } }) : null;
      const answer = await generateFix({
        root: files.root,
        finding,
        provider,
        signal,
        ...(previous ? { revision: { feedback: request.feedback ?? "", previousEdits: z.array(editSchema).parse(previous.edits) } } : {}),
        // Save token use at once, so it is not lost if a later step fails.
        onAttempt: async (attempt) => {
          attempts.push(attempt);
          await db.fixRequest.update({ where: { id }, data: { attempts: attempts as unknown as Prisma.InputJsonValue } });
        },
      });
      await completeFixRequest(db, id, { ...answer, attempts: attempts as unknown as Prisma.InputJsonValue });
    } catch (error) {
      if (signal.aborted) return;
      await failFixRequest(db, id, publicErrorMessage(error));
      throw error;
    }
  });
}
