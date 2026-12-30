import { describe, expect, it } from "vitest";
import { countSeverities, NOTHING_FOUND, REPORT_NOTICE, type Report, reportToHtml, sortItems } from "../src/index.ts";

export const HOSTILE = `</p><script>alert(1)</script><img src=x onerror="alert(1)"> [open](https://bad.example) ![x](https://bad.example/x.png) \u202e`;
const report: Report = {
  name: "Shop",
  date: "30 Dec 2026",
  items: [
    { title: "Shown software", source: "website", where: "shop.example/", detail: "Express" },
    { title: "Weak policy", source: "website", where: "shop.example/", severity: "medium", detail: "All pages.", why: "Scripts.", fix: "Send a policy.", confidence: "Confirmed" },
    { title: "SQL injection", source: "code", where: "src/a.js:3", severity: "critical", detail: "Text becomes part of a query." },
  ],
  sources: ["Code, 30 Dec 2026"],
  notTested: ["Signed email (DKIM): no selector"],
  leftOut: ["1 finding that you dismissed"],
};
const hostile: Report = { name: HOSTILE, date: HOSTILE, items: [{ title: HOSTILE, source: "website", where: HOSTILE, severity: "low", detail: HOSTILE, why: HOSTILE, fix: HOSTILE, confidence: HOSTILE }], sources: [HOSTILE], notTested: [HOSTILE], leftOut: [HOSTILE] };

it("puts the most severe results first and counts them", () => {
  expect(sortItems(report.items).map((item) => item.title)).toEqual(["SQL injection", "Weak policy", "Shown software"]);
  expect(countSeverities(report.items)).toBe("1 critical, 1 medium, 1 information");
  expect(countSeverities([])).toBe("none");
});

describe("HTML report", () => {
  it("shows every part", () => {
    const html = reportToHtml(report);
    for (const text of ["Security report: Shop", "1 critical, 1 medium, 1 information", "src/a.js:3", "<strong>How to fix it:</strong> Send a policy.", "Could not be checked", "no selector", "1 finding that you dismissed", REPORT_NOTICE]) expect(html).toContain(text);
    expect(html.indexOf("SQL injection")).toBeLessThan(html.indexOf("Weak policy"));
  });

  it("never lets text of a website become part of the page", () => {
    const html = reportToHtml(hostile);
    expect(html).not.toMatch(/<(?:script|img|a|iframe|form|link)\b/i);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("[U+202E]");
    expect(html.match(/<\/p>/g)?.length).toBe(html.match(/<p[ >]/g)?.length);
    expect(html).toContain("default-src 'none'");
  });

  it("does not call an empty report secure", () => {
    const html = reportToHtml({ ...report, items: [], notTested: [], leftOut: [] });
    expect(html).toContain(NOTHING_FOUND);
    expect(html).not.toContain("Could not be checked");
  });
});
