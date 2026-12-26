import { describe, expect, it } from "vitest";
import { convertGitleaksOutput } from "../src/index.ts";

const folder = "/scan/code/project";
const secret = "example-value-1234567890";
const result = (extra: object = {}) => ({ RuleID: "github-pat", StartLine: 2, EndLine: 2, File: `${folder}/src/a.js`, Secret: secret, ...extra });
const convert = (results: unknown, source = `const a = 1;\nconst key = "${secret}";\nlog("${secret}");`) => convertGitleaksOutput(JSON.stringify(results), { folder, read: async () => source });

describe("Gitleaks conversion", () => {
  it("never puts the secret in a finding", async () => {
    const { findings, hide } = await convert([result()]);
    expect(findings).toMatchObject([{ kind: "secret", rule: "github-pat", severity: "high", file: "src/a.js", startLine: 2 }]);
    expect(findings[0]?.snippet).toBe('const a = 1;\nconst key = "[SECRET HIDDEN]";\nlog("[SECRET HIDDEN]");');
    expect(JSON.stringify(findings)).not.toContain(secret);
    expect(hide(`x ${secret} y`)).toBe("x [SECRET HIDDEN] y");
  });

  it("hides every line of a key with several lines", async () => {
    const key = ["-----BEGIN KEY-----", "abcdefgh", "ijklmnop", "-----END KEY-----"];
    const { findings } = await convert([result({ RuleID: "private-key", StartLine: 1, EndLine: 4, Secret: key.join("\n") })], key.join("\r\n"));
    expect(findings[0]?.snippet.split(/\r?\n/)).toEqual(Array(4).fill("[SECRET HIDDEN]"));
  });

  it("hides the whole line when the secret is written in another form", async () => {
    const { findings } = await convert([result({ Secret: "decoded-value-of-line-two" })]);
    expect(findings[0]?.snippet.split("\n")[1]).toBe("[SECRET HIDDEN]");
  });

  it("reports a secret that two rules recognize once, and marks general matches as less certain", async () => {
    const { findings } = await convert([result({ RuleID: "generic-api-key" }), result()]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ severity: "medium" });
  });

  it("recognizes a secret again after its line changes", async () => {
    const [before] = (await convert([result()])).findings;
    const [after] = (await convert([result({ StartLine: 1, EndLine: 1 })], `let k = "${secret}"; // moved`)).findings;
    expect(after?.matchHash).toBe(before?.matchHash);
  });

  it("refuses broken output without repeating it", async () => {
    await expect(convertGitleaksOutput(`[{"Secret": "${secret}"`, { folder, read: async () => "" })).rejects.toThrow(/^The secret scanner returned output that could not be read\.$/);
    await expect(convert([result({ File: "/etc/passwd" })])).rejects.toMatchObject({ code: "scanner_failed" });
    expect((await convert([])).findings).toEqual([]);
  });
});
