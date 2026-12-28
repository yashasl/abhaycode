import { expect, it } from "vitest";
import { mergeResults } from "../src/backend/results.ts";

const time = new Date();
const code = { id: "c", endedAt: time, findings: [{ id: "1", title: "SQL injection", file: "src/a.js", startLine: 3, severity: "critical" as const, status: "open" as const }, { id: "2", title: "Weak hash", file: "src/b.js", startLine: 9, severity: "medium" as const, status: "dismissed" as const }] };
const site = (findings: { id: string; severity: "critical" | "high" | "medium" | null; address?: string }[]) => ({
  id: "s", host: "shop.example",
  scans: [{ id: "w", endedAt: time, createdAt: time, pagesChecked: 2, pagesSkipped: 1, checks: [{}, {}], findings: findings.map(({ id, severity, address }) => ({ id, title: id, severity, state: severity ? ("recommended" as const) : ("information" as const), status: "open" as const, evidence: address ? { address } : {} })) }],
});

it("puts code and website findings in one list, the most severe first and information last", () => {
  const { rows, sites } = mergeResults(code, [site([{ id: "info", severity: null }, { id: "policy", severity: "medium", address: "/account" }, { id: "dump", severity: "critical", address: "/db.sql" }])]);
  expect(rows.map((row) => [row.id, row.source])).toEqual([["dump", "website"], ["1", "code"], ["policy", "website"], ["2", "code"], ["info", "website"]]);
  expect(rows[0]).toMatchObject({ where: "shop.example/db.sql", href: "/site-findings/dump" });
  expect(mergeResults(null, [site([{ id: "a", severity: "low", address: "http://shop.example/" }, { id: "b", severity: "low" }])]).rows.map((row) => row.where)).toEqual(["http://shop.example/", "shop.example"]);
  expect(rows[1]).toMatchObject({ where: "src/a.js:3", href: "/findings/1" });
  expect(sites).toMatchObject([{ host: "shop.example", scan: { notTested: 2 } }]);
});

it("marks what a later live check no longer found", () => {
  const website = site([{ id: "policy", severity: "medium" }]);
  website.scans[0]?.findings.forEach((finding) => Object.assign(finding, { goneAt: time }));
  expect(mergeResults(null, [website]).rows).toMatchObject([{ id: "policy", gone: true }]);
});

it("works without a scan of the code or of a website", () => {
  expect(mergeResults(null, [{ id: "s", host: "a.example", scans: [] }])).toEqual({ rows: [], codeScan: null, sites: [{ id: "s", host: "a.example", scan: null }] });
});
