import { describe, expect, it } from "vitest";
import {
  AbhayError,
  aiProviderFor,
  assertFixStatusChange,
  canChangeFixStatus,
  FIX_STATUSES,
  type FixStatus,
  statusesThatCanBecome,
} from "../src/index.ts";

// Written out separately from the implementation, straight from the specification.
const allowed: [FixStatus, FixStatus][] = [
  ["proposed", "approved"],
  ["proposed", "rejected"],
  ["proposed", "replaced"],
  ["approved", "verifying"],
  ["approved", "replaced"],
  ["verifying", "verified"],
  ["verifying", "failed"],
  ["verifying", "inconclusive"],
  ["verified", "pr_opened"],
  ["failed", "replaced"],
  ["inconclusive", "verifying"],
  ["inconclusive", "replaced"],
];

describe("fix status changes", () => {
  const isAllowed = (from: FixStatus, to: FixStatus) => allowed.some(([a, b]) => a === from && b === to);

  for (const from of FIX_STATUSES) {
    for (const to of FIX_STATUSES) {
      const ok = isAllowed(from, to);
      it(`${ok ? "allows" : "refuses"} ${from} -> ${to}`, () => {
        expect(canChangeFixStatus(from, to)).toBe(ok);
        if (ok) expect(() => assertFixStatusChange(from, to)).not.toThrow();
        else expect(() => assertFixStatusChange(from, to)).toThrow(AbhayError);
      });
    }
  }

  it("lists the statuses that can lead to another", () => {
    expect(statusesThatCanBecome("verifying")).toEqual(["approved", "inconclusive"]);
    expect(statusesThatCanBecome("pr_opened")).toEqual(["verified"]);
    expect(statusesThatCanBecome("proposed")).toEqual([]);
  });
});

describe("AI providers", () => {
  it("chooses the company by the name of the model", () => {
    for (const model of ["gemini-3.8-flash", " Gemini-x "]) expect(aiProviderFor(model).name).toBe("Google Gemini");
    for (const model of ["claude-opus-5-6", "my-gemini", "", undefined]) expect(aiProviderFor(model).name).toBe("Anthropic");
  });
});
