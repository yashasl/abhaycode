import { expect, it } from "vitest";
import { practice } from "./practice-scan.ts";

it("lists the checks of a failing tool as not completed, and finishes the others", async () => {
  const scan = await practice("clean", "failing");
  // ZAP needs far more memory than this. The other tools do not.
  const { result } = await scan({ trusted: true, memoryMb: 300, siteLimits: { requestsPerSecond: 10 } });
  const state = Object.fromEntries(result.checks.map((entry) => [entry.check, entry]));
  expect(state["page_content"]).toMatchObject({ state: "could_not_test", tool: "ZAP 2.17.1", note: expect.stringMatching(/ZAP/) });
  for (const check of ["exposed_files", "tls", "certificate", "libraries", "secrets", "csp"]) expect(state[check]?.state).toBe("passed");
  expect(result.findings.flatMap((entry) => entry.tools)).not.toContain("ZAP 2.17.1");
});
