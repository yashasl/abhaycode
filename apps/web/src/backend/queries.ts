import type { Database } from "@abhay/db";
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

export const getSiteScan = (db: Database, id: string) => db.siteScan.findUnique({ where: { id }, include: { site: { include: { project: true } }, checks: true, findings: { orderBy: { position: "asc" } } } });
