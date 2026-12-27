import { describe, expect, it } from "vitest";
import { changedPositions, judgeCoverage } from "../src/index.ts";

const line = (run: boolean, inFunction = true) => ({ run, inFunction });
const measured = (lines: ReturnType<typeof line>[], extra: object = {}) => ({ any: true, files: [{ loaded: true, exact: true, lines, ...extra }] });

describe("coverage of changed lines", () => {
  it("finds the start of changed code lines", () => {
    const after = "a();\n  b();\n  // note\n}\nc();\n";
    expect(changedPositions("a();\nc();\n", after)).toEqual([after.indexOf("b()")]);
    expect(changedPositions("a();\nb();\nc();\n", "a();\nc();\n")).toEqual([5]);
  });

  it("compares lines inside functions first", () => {
    expect(judgeCoverage(measured([line(true), line(true)]), true)).toBe("all");
    expect(judgeCoverage(measured([line(true), line(false)]), true)).toBe("some");
    expect(judgeCoverage(measured([line(true, false), line(false)]), true)).toBe("none");
    expect(judgeCoverage(measured([line(true, false)]), true)).toBe("all");
  });

  it("does not guess when the measurement is not reliable", () => {
    expect(judgeCoverage({ any: false, files: [] }, true)).toBe("unknown");
    expect(judgeCoverage(measured([line(false)], { exact: false }), true)).toBe("unknown");
    expect(judgeCoverage(measured([line(false, false)], { loaded: false, exact: false }), false)).toBe("unknown");
    expect(judgeCoverage(measured([line(false, false)], { loaded: false, exact: false }), true)).toBe("none");
  });
});
