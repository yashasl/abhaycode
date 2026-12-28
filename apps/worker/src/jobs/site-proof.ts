import { publicErrorMessage } from "@abhay/core";
import { recordProofResult } from "@abhay/db";
import { createProbe, targetFromParts, verifyProof } from "@abhay/website";
import type { ActiveJobs, WorkerContext } from "../context.ts";

/** Checks one proof of website ownership. It reaches the site, so it runs in the worker. */
export async function runSiteProof(context: WorkerContext, active: ActiveJobs, id: string): Promise<void> {
  const { db } = context;
  const proof = await db.siteProof.findUnique({ where: { id }, include: { site: true } });
  if (!proof || proof.site.deletingAt || proof.status === "expired" || proof.status === "lost") return;
  if (proof.status === "waiting" && proof.expiresAt < new Date()) {
    await db.siteProof.update({ where: { id }, data: { status: "expired", detail: "The token expired before it was verified. Create a new one.", lastCheckedAt: new Date() } });
    return;
  }
  await active.run(proof.site.projectId, async () => {
    const probe = (context.siteProbe ?? createProbe)();
    const target = targetFromParts({ scheme: proof.site.scheme === "http" ? "http" : "https", host: proof.site.host, port: proof.site.port });
    let result: { verified: boolean; detail: string };
    try {
      result = await verifyProof({ method: proof.method, target, token: proof.token, probe });
    } catch (error) {
      // A refused address or an unreachable host becomes a plain message, never a crash.
      result = { verified: false, detail: publicErrorMessage(error) };
    }
    await recordProofResult(db, id, result);
  });
}
