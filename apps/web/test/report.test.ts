import { expect, it } from "vitest";
import { buildReport } from "../src/backend/report.ts";

const time = new Date("2026-12-30T10:00:00Z");
const day = (date: Date) => date.toISOString().slice(0, 10);
const code = {
  endedAt: time, warnings: ["The packages could not be checked."],
  findings: [
    { title: "SQL injection", message: "Text becomes part of a query.", file: "src/a.js", startLine: 3, severity: "critical" as const, status: "open" as const, snippet: "PRIVATE CODE" },
    { title: "Weak hash", message: "M", file: "src/b.js", startLine: 9, severity: "medium" as const, status: "dismissed" as const },
  ],
};
const found = (change: object = {}) => ({ check: "csp", title: "Weak policy", detail: "All pages.", severity: "medium" as const, confidence: "confirmed" as const, status: "open" as const, evidence: { address: "/", extract: "PRIVATE EVIDENCE" }, goneAt: null, ...change });
const site = (findings: ReturnType<typeof found>[], reason: string | null = null) => ({ host: "shop.example", scans: [{ endedAt: time, createdAt: time, pagesChecked: 2, pagesSkipped: 1, reason, checks: [{ check: "dkim", note: "No selector." }], findings }] });

it("collects open results of the code and the websites, with advice", () => {
  const report = buildReport("Shop", time, code, [site([found()])], day);
  expect(report).toMatchObject({ name: "Shop", date: "2026-12-30", notTested: ["The packages could not be checked.", "Signed email (DKIM) (shop.example): No selector."] });
  expect(report.items).toMatchObject([{ title: "Weak policy", where: "shop.example/", why: expect.any(String), fix: expect.any(String) }, { title: "SQL injection", where: "src/a.js:3" }]);
  expect(report.sources[1]).toContain("2 pages checked, 1 skipped");
});

it("says what is not in the list, and why", () => {
  const report = buildReport("Shop", time, code, [site([found({ status: "dismissed" }), found({ goneAt: time })], "The site became slow.")], day);
  expect(report.items).toHaveLength(1);
  expect(report.leftOut).toEqual(["2 findings that you dismissed.", "1 website problem that a later live check no longer found."]);
  expect(report.sources[1]).toContain("did not finish: The site became slow.");
});

it("never holds code or evidence", () => {
  expect(JSON.stringify(buildReport("Shop", time, code, [site([found()])], day))).not.toContain("PRIVATE");
});

it("says when nothing was scanned", () => {
  expect(buildReport("Shop", time, null, [{ host: "shop.example", scans: [] }], day)).toMatchObject({ items: [], sources: ["Code: not scanned yet.", "shop.example: not scanned yet."] });
});

it("names what is new and what is gone since the scan before", () => {
  const changes = { previous: { endedAt: time, createdAt: time }, added: [{ title: "Weak policy" }], gone: [{ title: "Old problem" }], still: [{ title: "S" }, { title: "T" }], notCheckedBefore: [], notCheckedAgain: [{ title: "U" }] };
  expect(buildReport("Shop", time, null, [{ ...site([found()]), changes }, site([])], day).changes).toEqual([
    "shop.example, compared with 2026-12-30. New: 1, No longer found: 1, Still there: 2, Not checked again: 1.",
    "New on shop.example: Weak policy",
    "No longer found on shop.example: Old problem",
  ]);
});
