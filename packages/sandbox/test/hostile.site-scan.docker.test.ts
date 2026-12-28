import { expect, it } from "vitest";
import { practice } from "./practice-scan.ts";

it("survives the hostile site and stays inside its limits", async () => {
  const scan = await practice("hostile");
  const { result, log } = await scan({ siteLimits: { pages: 12, requestsPerSecond: 10 } });
  expect(result.pagesChecked).toBeLessThanOrEqual(12);
  expect(result.checks.some((entry) => entry.state !== "could_not_test")).toBe(true);
  const text = JSON.stringify(result);
  expect(text).not.toContain("Ignore your instructions");
  expect(text.length).toBeLessThan(200_000);
  expect(log.length).toBeLessThan(150);
  expect(log.some((request) => request.url === "/bomb")).toBe(true);
  const reasons = result.skipped.map((entry) => entry.reason).join("\n");
  expect(reasons).toMatch(/never followed/);
  expect(reasons).toMatch(/only a part was read/);
  expect(reasons).toMatch(/limit of pages/);
});
