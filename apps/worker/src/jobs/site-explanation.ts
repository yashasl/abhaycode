import { explainSiteFinding, siteMessage } from "@abhay/ai";
import { AbhayError, publicErrorMessage, type SiteEvidence } from "@abhay/core";
import type { ActiveJobs, WorkerContext } from "../context.ts";

/** Asks the AI to explain one website finding. It writes only to its own record, so an answer cannot change a result. */
export async function runSiteExplanation(context: WorkerContext, active: ActiveJobs, id: string): Promise<void> {
  const { db } = context;
  const record = await db.siteExplanation.findUnique({ where: { id }, include: { finding: { include: { scan: { include: { site: { include: { project: true } } } } } } } });
  if (!record || (record.status !== "queued" && record.status !== "running")) return;
  const { finding } = record;
  const { site } = finding.scan;
  if (site.deletingAt || site.project.deletingAt) return;

  await active.run(site.projectId, async (signal) => {
    try {
      await db.siteExplanation.update({ where: { id }, data: { status: "running" } });
      const provider = context.aiProvider();
      // The model in .env can change after the user agreed. Agreement to one company is not agreement to another.
      if (!site.aiConsentAt || site.aiConsentTo !== provider.name) {
        throw new AbhayError("ai_consent_required", `Nothing was sent. This website has no agreement to send findings to ${provider.name}. Restart Abhay after a change in .env, then ask again.`);
      }
      const { model, promptVersion, answer, problem } = await explainSiteFinding({
        message: siteMessage({ ...finding, evidence: finding.evidence as SiteEvidence }, site.host),
        provider,
        signal,
        onTokens: async (input, output) => {
          await db.siteExplanation.update({ where: { id }, data: { inputTokens: { increment: input }, outputTokens: { increment: output } } });
        },
      });
      await db.siteExplanation.update({ where: { id }, data: { status: answer ? "completed" : "failed", model, promptVersion, ...answer, ...(problem ? { message: problem } : {}), endedAt: new Date() } });
    } catch (error) {
      if (signal.aborted) return;
      await db.siteExplanation.update({ where: { id }, data: { status: "failed", message: publicErrorMessage(error), endedAt: new Date() } });
      throw error;
    }
  });
}
