import type { Finding } from "@abhay/core";
import { describe, expect, it } from "vitest";
import { scoreSheet } from "../src/eval.ts";
import { formatFinding, plain } from "../src/print.ts";

const finding: Finding = { kind: "code",
  rule: "r", title: "Title", severity: "high", message: "Message", file: "=cmd().js", startLine: 2, endLine: 2,
  fingerprint: "f".repeat(32), matchHash: "m", snippet: "one\n\u001b[2Jtwo\nthree", snippetStart: 1,
};

describe("printing", () => {
  it("removes characters that control the terminal", () => {
    expect(plain("a\u001b[31mb\u202ec\td\n")).toBe("a\uFFFD[31mb\uFFFDc\td\n");
    expect(formatFinding(finding, 1)).not.toContain("\u001b");
    expect(formatFinding(finding, 1)).toContain(">    2 | ");
  });

  it("does not let a spreadsheet run project text as a formula", () => {
    const sheet = scoreSheet([{ project: "p", finding }], [{ promptVersion: "fix-1", model: "m", attempts: [] }]);
    expect(sheet).toContain(`"'=cmd().js"`);
    expect(sheet.split("\n")).toHaveLength(3);
  });
});
