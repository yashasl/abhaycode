import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { loadLimits } from "@abhay/core";
import { describe, expect, it } from "vitest";
import { scanProject } from "../src/index.ts";

const FIXTURES = path.join(import.meta.dirname, "../../../fixtures");
const scan = (name: string) => scanProject({ root: path.join(FIXTURES, name), limits: loadLimits(), owner: "test" });

describe.concurrent("scanning the sample projects", () => {
  it.each(["express-sample", "ts-sample"])("finds exactly the expected issues in %s", async (name) => {
    const expected = JSON.parse(await readFile(path.join(FIXTURES, name, "expected-findings.json"), "utf8")) as { rule: string; severity: string; file: string; line: number }[];
    const { findings } = await scan(name);
    const key = (f: { rule: string; severity: string; file: string }, line: number) => `${f.file}:${line} ${f.rule} ${f.severity}`;
    expect(findings.map((f) => key(f, f.startLine)).sort()).toEqual(expected.map((f) => key(f, f.line)).sort());
  });

  it("covers every other rule, ignores suppression comments and accepts safe code", async () => {
    const folder = path.join(FIXTURES, "rules-sample");
    const expected: string[] = [];
    for (const file of await readdir(folder)) {
      const lines = (await readFile(path.join(folder, file), "utf8")).split("\n");
      lines.forEach((line, index) => {
        const rule = /expect: (\S+)/.exec(line)?.[1];
        if (rule) expected.push(`${file}:${index + 1} ${rule}`);
      });
    }
    const { findings } = await scan("rules-sample");
    expect(findings.map((f) => `${f.file}:${f.startLine} ${f.rule}`).sort()).toEqual(expected.sort());
  });
});
