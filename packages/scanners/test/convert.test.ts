import { describe, expect, it } from "vitest";
import { convertSemgrepOutput } from "../src/index.ts";

const source = ["const q = req.query.q;", "run(q);", "", "run(q);"].join("\n");
const convert = (value: unknown) =>
  convertSemgrepOutput(typeof value === "string" ? value : JSON.stringify(value), { rulesVersion: "test", read: async () => source });

const result = (line: number, extra: object = {}, path = "src/a.js") => ({
  check_id: "scan.rules.my-rule",
  path,
  start: { line },
  end: { line },
  extra: { message: "Message", severity: "ERROR", metadata: {}, ...extra },
});
const output = (results: unknown[], errors: unknown[] = []) => ({ version: "1.0.0", results, errors, paths: { scanned: ["src/a.js"] } });

describe("Semgrep conversion", () => {
  it("converts, sorts and removes repeated matches", async () => {
    const scan = await convert(output([result(4, { severity: "WARNING" }), result(2, { metadata: { title: "Title", level: "critical" } }), result(2)]));
    expect(scan.findings.map((f) => [f.rule, f.title, f.severity, f.startLine])).toEqual([
      ["my-rule", "Title", "critical", 2],
      ["my-rule", "my-rule", "medium", 4],
    ]);
    expect(scan.findings[0]?.matchHash).toBe(scan.findings[1]?.matchHash);
    expect(scan.findings[0]?.snippet).toBe(source);
    expect(scan.scannerVersion).toBe("Semgrep 1.0.0");
  });

  it("gives identical code in one file different fingerprints", async () => {
    const same = Array.from({ length: 9 }, () => "run(q);").join("\n");
    const scan = await convertSemgrepOutput(JSON.stringify(output([result(4), result(5), result(6)])), { rulesVersion: "t", read: async () => same });
    expect(new Set(scan.findings.map((f) => f.fingerprint)).size).toBe(3);
  });

  it("makes hidden characters visible in the snippet", async () => {
    const scan = await convertSemgrepOutput(JSON.stringify(output([result(1)])), { rulesVersion: "t", read: async () => "a\u202eb\u0000" });
    expect(scan.findings[0]?.snippet).toBe("a[U+202E]b[U+0000]");
  });

  it("reports files that could not be read", async () => {
    const scan = await convert(output([], [{ level: "warn", message: "Syntax error", path: "src/b.js" }]));
    expect(scan.unparsedFiles).toEqual(["src/b.js"]);
  });

  it.each([
    ["empty output", ""],
    ["cut off JSON", '{"version": "1.0.0", "results": ['],
    ["a different shape", { results: "none" }],
    ["a missing line", output([{ ...result(1), start: {} }])],
    ["a line that does not exist", output([result(99)])],
    ["an end before the start", output([{ ...result(3), end: { line: 1 } }])],
    ["a path outside the project", output([result(1, {}, "../../etc/passwd")])],
    ["an absolute path", output([result(1, {}, "/etc/passwd")])],
    ["a failed scan", output([], [{ level: "error", message: "invalid rule" }])],
  ])("refuses %s", async (_name, value) => {
    await expect(convert(value)).rejects.toMatchObject({ code: "scanner_failed" });
  });
});
