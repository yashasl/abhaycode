import { compareSiteScans, type Report, type SiteChanges } from "@abhay/core";
import type { Database, SiteFinding } from "@abhay/db";
import { formatTime } from "#frontend/lib/format.ts";
import { buildReport } from "./report.ts";
import { mergeResults, type ProjectResults } from "./results.ts";
import type { FindingFilter } from "./requests.ts";

/** Read-only queries, shared by the pages and the API. */

export const listProjects = (db: Database) =>
  db.project.findMany({
    orderBy: { createdAt: "desc" },
    include: { scans: { orderBy: { createdAt: "desc" }, take: 1, include: { _count: { select: { findings: { where: { status: "open" } } } } } } },
  });

export const getProject = (db: Database, id: string) =>
  db.project.findUnique({
    where: { id },
    include: { scans: { orderBy: { createdAt: "desc" }, include: { _count: { select: { findings: true } } } } },
  });

export const getScan = (db: Database, id: string) => db.scan.findUnique({ where: { id }, include: { project: true, _count: { select: { findings: true } } } });

/** PostgreSQL sorts severities in the order of the enum, most severe first. */
export const listFindings = (db: Database, scanId: string, filter: FindingFilter) =>
  db.finding.findMany({
    where: { scanId, ...(filter.kind ? { kind: filter.kind } : {}), ...(filter.severity ? { severity: filter.severity } : {}), ...(filter.status ? { status: filter.status } : {}) },
    orderBy: [{ severity: "asc" }, { kind: "asc" }, { file: "asc" }, { startLine: "asc" }],
    include: {
      explanations: { orderBy: { createdAt: "desc" }, take: 1 },
      fixes: { orderBy: { revision: "desc" }, take: 1 },
      fixRequests: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, status: true, message: true } },
    },
  });

export const getFinding = (db: Database, id: string) =>
  db.finding.findUnique({
    where: { id },
    include: {
      siteFinding: { select: { id: true, title: true, goneAt: true, scan: { select: { host: true } } } },
      scan: { include: { project: true } },
      explanations: { orderBy: { createdAt: "desc" }, take: 1 },
      fixes: {
        orderBy: { revision: "desc" },
        include: { decisions: { orderBy: { createdAt: "asc" } }, verifications: { orderBy: { createdAt: "desc" } }, pullRequest: true },
      },
      fixRequests: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });

export const getVerification = (db: Database, id: string) =>
  db.verification.findUnique({
    where: { id },
    include: { checks: { orderBy: { createdAt: "asc" } }, fix: { include: { finding: { include: { scan: { include: { project: true } } } } } } },
  });

export const listHistory = (db: Database, projectId: string) => db.auditEvent.findMany({ where: { projectId }, orderBy: { createdAt: "desc" }, take: 500 });

export const listProjectSites = (db: Database, projectId: string) =>
  db.site.findMany({
    where: { projectId, deletingAt: null },
    orderBy: { createdAt: "asc" },
    include: { proofs: { orderBy: { createdAt: "desc" }, take: 1 } },
  });

export const getSite = (db: Database, id: string) =>
  db.site.findUnique({
    where: { id },
    include: { project: true, proofs: { orderBy: { createdAt: "desc" } }, scans: { orderBy: { createdAt: "desc" }, take: 20 } },
  });

export const getSiteScan = (db: Database, id: string) => db.siteScan.findUnique({ where: { id }, include: { recheckOf: true, site: { include: { project: true } }, checks: true, findings: { orderBy: { position: "asc" } } } });

export const getSiteFinding = (db: Database, id: string) =>
  db.siteFinding.findUnique({
    where: { id },
    include: { scan: { include: { site: { include: { project: true } } } }, explanations: { orderBy: { createdAt: "desc" }, take: 5 }, link: { include: { finding: true } }, rechecks: { orderBy: { createdAt: "desc" }, take: 1, include: { checks: true, findings: true } } },
  });

export interface ChangesSince extends SiteChanges<SiteFinding> {
  previous: { id: string; endedAt: Date | null; createdAt: Date };
}

/** Compares a scan with the one before it that has results. Checks of a single problem do not count as scans. */
export async function getSiteChanges(db: Database, scanId: string): Promise<ChangesSince | null> {
  const include = { checks: true, findings: { orderBy: { position: "asc" } } } as const;
  const newer = await db.siteScan.findUnique({ where: { id: scanId, recheckOfId: null, checks: { some: {} } }, include });
  const older = newer && (await db.siteScan.findFirst({ where: { siteId: newer.siteId, recheckOfId: null, checks: { some: {} }, createdAt: { lt: newer.createdAt } }, orderBy: { createdAt: "desc" }, include }));
  if (!newer || !older) return null;
  const compared = (scan: typeof newer) => ({ ...scan, finished: scan.status === "completed" && !scan.reason });
  return { previous: { id: older.id, endedAt: older.endedAt, createdAt: older.createdAt }, ...compareSiteScans(compared(older), compared(newer)) };
}

/** The newest finished scan of the code and of each website. */
const newestScans = (db: Database, projectId: string) =>
  Promise.all([
    db.scan.findFirst({ where: { projectId, status: "completed" }, orderBy: { createdAt: "desc" }, include: { findings: { where: { kind: { not: "website" } }, orderBy: [{ severity: "asc" }, { file: "asc" }, { startLine: "asc" }] } } }),
    db.site.findMany({
      where: { projectId, deletingAt: null },
      orderBy: { createdAt: "asc" },
      // A scan that had to stop early also has results.
      include: { scans: { where: { recheckOfId: null, checks: { some: {} } }, orderBy: { createdAt: "desc" }, take: 1, include: { findings: { orderBy: { position: "asc" } }, checks: { where: { state: "could_not_test" } } } } },
    }),
  ]);

/** All results of a project as one list. */
export const getProjectResults = async (db: Database, projectId: string): Promise<ProjectResults> => mergeResults(...(await newestScans(db, projectId)));

/** The open results of a project as a report that can be saved. */
export async function getProjectReport(db: Database, projectId: string): Promise<Report | null> {
  const project = await db.project.findUnique({ where: { id: projectId } });
  if (!project) return null;
  const [codeScan, sites] = await newestScans(db, projectId);
  const compared = await Promise.all(sites.map(async (site) => ({ ...site, changes: site.scans[0] ? await getSiteChanges(db, site.scans[0].id) : null })));
  return buildReport(project.name, new Date(), codeScan, compared, formatTime);
}
