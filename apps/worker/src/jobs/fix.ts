import { type AiAttempt, generateFix } from "@abhay/ai";
import { editSchema, publicErrorMessage } from "@abhay/core";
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
  // Nothing is sent without the user's agreement.
  if (project.deletingAt || !project.aiConsentAt) return;

  await active.run(project.id, async (signal) => {
    const attempts = z.array(z.custom<AiAttempt>()).parse(request.attempts);
    try {
      await db.fixRequest.update({ where: { id }, data: { status: "running" } });
      const provider = context.aiProvider();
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
