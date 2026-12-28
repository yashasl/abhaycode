import { AbhayError, codeMapSchema, isAppCheck, linkToCode, LOCAL_USER, siteCheckInfo, type SiteEvidence } from "@abhay/core";
import { hashParts } from "@abhay/core/hash";
import type { Database, Transaction } from "../client.ts";
import type { Finding, FindingLink, SiteScan } from "../generated/client.ts";
import type { JobQueue } from "../queue.ts";
import { audit } from "./audit.ts";
import { findingWithSite } from "./site-findings.ts";
import { requestSiteScan } from "./site-scans.ts";

/** The newest finished scan of the code that noted where headers and the like are set. */
const newestCodeScan = async (tx: Transaction, projectId: string) => {
  const scans = await tx.scan.findMany({ where: { projectId, status: "completed" }, orderBy: { createdAt: "desc" }, take: 1, include: { findings: true } });
  const [scan] = scans;
  const map = codeMapSchema.safeParse(scan?.codeMap);
  return scan && map.success ? { scan, map: map.data } : undefined;
};

/** Compares the findings of one website scan with the newest code. What a person chose stays, as long as the file exists. */
export async function linkSiteScan(tx: Transaction, siteScanId: string): Promise<void> {
  const scan = await tx.siteScan.findUniqueOrThrow({ where: { id: siteScanId }, include: { site: true, findings: { include: { link: true } } } });
  const code = await newestCodeScan(tx, scan.site.projectId);
  if (!code || scan.recheckOfId || scan.evidenceDeletedAt) return;
  const { map } = code;
  const chosen = await tx.findingLink.findMany({
    where: { chosenBy: { not: null }, siteFinding: { scan: { siteId: scan.siteId }, fingerprint: { in: scan.findings.map((finding) => finding.fingerprint) } } },
    orderBy: { createdAt: "asc" },
    include: { siteFinding: { select: { fingerprint: true } } },
  });
  const byFingerprint = new Map(chosen.map((link) => [link.siteFinding.fingerprint, link]));
  await tx.findingLink.deleteMany({ where: { siteFinding: { scanId: siteScanId } } });
  await tx.findingLink.createMany({
    data: scan.findings.map((finding) => {
      const own = byFingerprint.get(finding.fingerprint);
      const stillThere = own && (own.file === null || map.files.some((entry) => entry.file === own.file && entry.lines >= (own.startLine ?? 1)));
      if (stillThere) {
        const { strength, reason, file, startLine, endLine, chosenBy, createdAt } = own;
        return { siteFindingId: finding.id, scanId: code.scan.id, strength, reason, file, startLine, endLine, snippetStart: startLine, chosenBy, createdAt };
      }
      const { place, ...link } = linkToCode({ ...finding, evidence: finding.evidence as SiteEvidence }, map, code.scan.findings);
      return { siteFindingId: finding.id, scanId: code.scan.id, ...link, ...place };
    }),
  });
}

/** After a new code scan, the newest scan of each website is compared again. */
export async function linkProject(tx: Transaction, projectId: string): Promise<void> {
  const sites = await tx.site.findMany({ where: { projectId, deletingAt: null }, include: { scans: { where: { recheckOfId: null, checks: { some: {} } }, orderBy: { createdAt: "desc" }, take: 1, select: { id: true } } } });
  for (const { scans: [scan] } of sites) if (scan) await linkSiteScan(tx, scan.id);
}

/** Saves the place that a person chose, or that there is none in this project. */
export async function chooseLink(db: Database, siteFindingId: string, choice: { file: string; line: number } | { none: true }): Promise<FindingLink> {
  return db.$transaction(async (tx) => {
    const { finding, site } = await findingWithSite(tx, siteFindingId);
    if (finding.scan.recheckOfId) throw new AbhayError("conflict", "Open the finding in the results of a whole scan.");
    const code = await newestCodeScan(tx, site.projectId);
    if (!code) throw new AbhayError("conflict", "Scan the code of the project first.");
    if (!("none" in choice)) {
      const file = code.map.files.find((entry) => entry.file === choice.file);
      if (!file) throw new AbhayError("invalid_input", "The newest code scan has no such file. Write the path as it is in the project, for example src/app.js.");
      if (choice.line > file.lines) throw new AbhayError("invalid_input", `This file has only ${file.lines} lines.`);
    }
    const data =
      "none" in choice
        ? { strength: "no_match" as const, reason: "You said that the code of this project does not cause this.", file: null, startLine: null, endLine: null, snippetStart: null }
        : { strength: "confirmed" as const, reason: "You chose this place.", file: choice.file, startLine: choice.line, endLine: choice.line, snippetStart: choice.line };
    const link = { ...data, scanId: code.scan.id, snippet: "", findingId: null, chosenBy: LOCAL_USER, createdAt: new Date() };
    await audit(tx, site.projectId, "site_link_chosen", { detail: "none" in choice ? "Not in the code" : `${choice.file}:${choice.line}`, related: { type: "site-finding", id: siteFindingId } });
    return tx.findingLink.upsert({ where: { siteFindingId }, create: { ...link, siteFindingId }, update: link });
  });
}

/**
 * Makes a finding of the code from a linked website finding, so a fix goes through the same review, sandbox and pull request.
 * Its texts come only from Abhay. Text of the website must not reach the AI as if it were part of the task.
 */
export async function openCodeFinding(db: Database, siteFindingId: string): Promise<Finding> {
  return db.$transaction(async (tx) => {
    const { finding, site } = await findingWithSite(tx, siteFindingId);
    const link = await tx.findingLink.findUnique({ where: { siteFindingId }, include: { finding: true } });
    if (finding.status !== "open") throw new AbhayError("conflict", "The finding was dismissed.");
    if (link?.finding) return link.finding;
    const info = siteCheckInfo(finding.check);
    if (!link?.file || !link.startLine || !info || !isAppCheck(finding.check)) throw new AbhayError("conflict", "Abhay can prepare a fix only for a setting that is linked to a line of the code.");
    const fingerprint = hashParts("website", finding.fingerprint, link.file, String(link.startLine));
    const existing = await tx.finding.findUnique({ where: { scanId_fingerprint: { scanId: link.scanId, fingerprint } } });
    if (existing) return existing.siteFindingId === siteFindingId ? existing : await tx.finding.update({ where: { id: existing.id }, data: { siteFindingId } });
    const created = await tx.finding.create({
      data: {
        scanId: link.scanId, kind: "website", rule: `site-${finding.check}`, title: `Website: ${info.title}`, severity: finding.severity ?? "low",
        message: `${info.why} ${info.fix} This line is the place in the code that decides it.`,
        file: link.file, startLine: link.startLine, endLine: link.endLine ?? link.startLine, snippet: link.snippet, snippetStart: link.snippetStart ?? link.startLine,
        fingerprint, matchHash: fingerprint, siteFindingId, siteCheck: finding.check, siteFingerprint: finding.fingerprint,
      },
    });
    await audit(tx, site.projectId, "site_fix_started", { detail: `${link.file}:${link.startLine}`, related: { type: "finding", id: created.id } });
    return created;
  });
}

/** Queues a scan that repeats only the check of one finding. It needs the same proof and agreement as every scan. */
export async function requestRecheck(db: Database, queue: JobQueue, siteFindingId: string): Promise<SiteScan> {
  const { finding, site } = await findingWithSite(db, siteFindingId);
  if (finding.scan.recheckOfId) throw new AbhayError("conflict", "Open the finding in the results of a whole scan.");
  if (finding.scan.evidenceDeletedAt) throw new AbhayError("conflict", "The evidence of this scan was deleted. Scan the website again.");
  return requestSiteScan(db, queue, site.id, { level: "safe", confirmed: false, followRobots: finding.scan.followRobots, recheckOfId: siteFindingId });
}
