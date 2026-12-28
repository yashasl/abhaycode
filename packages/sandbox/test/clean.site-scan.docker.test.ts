import { expect, it } from "vitest";
import { practice } from "./practice-scan.ts";

it("finds nothing to fix on the clean site", async () => {
  const scan = await practice("clean");
  const { result, log, seconds } = await scan({ trusted: true, siteLimits: { requestsPerSecond: 10 } });
  console.info(`clean: ${seconds} s, ${result.requests} requests`);
  expect(result.stopReason).toBeUndefined();
  expect(result.findings.map((entry) => `${entry.check} ${entry.state}`)).toEqual(["technologies information"]);
  expect(result.checks.filter((entry) => !["passed", "information"].includes(entry.state)).map((entry) => [entry.check, entry.state])).toEqual([["end_of_support", "could_not_test"], ["dkim", "could_not_test"]]);
  expect(result.pagesChecked).toBe(3);
  expect(log.length).toBe(result.requests);
});
