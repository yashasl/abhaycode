import path from "node:path";
import { createFixDiff } from "@abhay/ai";
import { type Edit, type Limits, loadLimits } from "@abhay/core";
import { scanProject } from "@abhay/scanners";
import { type VerificationReport, verifyFix } from "../src/index.ts";

export const FIXTURES = path.join(import.meta.dirname, "../../../fixtures");

/** Runs a real verification with the real scanner. */
export async function verifyFixture(name: string, rule: string, edits: Edit[], options: { owner: string; limits?: Partial<Limits>; root?: string }): Promise<VerificationReport> {
  const root = options.root ?? path.join(FIXTURES, name);
  const limits = { ...loadLimits(), ...options.limits };
  const { owner } = options;
  const { findings } = await scanProject({ root, packages: false, limits, owner });
  const finding = findings.find((f) => f.rule === rule);
  if (!finding) throw new Error(`No ${rule} finding`);
  const { diffHash } = await createFixDiff(root, edits, [finding.file]);
  return verifyFix({
    root, finding, edits, approvedDiffHash: diffHash, limits, owner,
    scan: ({ overlay, signal }) => scanProject({ root, packages: false, limits, owner, signal, ...(overlay ? { overlay } : {}) }),
  });
}

export const sqlFix: Edit[] = [
  { file: "src/users.js", find: "const sql = `SELECT id, name FROM users WHERE email = '${req.query.email}'`;", replace: 'const sql = "SELECT id, name FROM users WHERE email = ?";' },
  { file: "src/users.js", find: "db.prepare(sql).all()", replace: "db.prepare(sql).all(String(req.query.email))" },
];
