import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { isSetupFile } from "@abhay/core";
import { describe, expect, it } from "vitest";
import { adviceFor } from "../src/advice.ts";

describe("advice for the AI", () => {
  it("exists for every rule about code, in clear terms", async () => {
    const folder = path.join(import.meta.dirname, "../../scanners/rules");
    const rules = (await Promise.all((await readdir(folder)).map((file) => readFile(path.join(folder, file), "utf8")))).flatMap((text) => [...text.matchAll(/^ {2}- id: (\S+)/gm)].map((match) => match[1] ?? ""));
    expect(rules.length).toBeGreaterThan(40);
    // The AI does not change workflows and Dockerfiles.
    expect(rules.filter((rule) => !/^(workflow|docker)-/.test(rule) && !adviceFor(rule))).toEqual([]);
    expect(isSetupFile(".github/workflows/a.yml") && isSetupFile("api/Dockerfile") && isSetupFile("web.dockerfile")).toBe(true);
    expect(isSetupFile("src/dockerfile-parser.js") || isSetupFile("src/dockerfile.ts")).toBe(false);
  });

  it("knows nothing about other names", () => {
    expect(adviceFor("constructor")).toBeUndefined();
  });

  it("gives an escape for searches that really works", () => {
    const [, pattern, flags, replacement] = /value\.replace\(\/(.+)\/(g), ("[^"]+")\)/.exec(adviceFor("regex-injection") ?? "") ?? [];
    const escape = (value: string) => value.replace(new RegExp(pattern ?? "", flags), JSON.parse(replacement ?? '""') as string);
    const text = "a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o";
    expect(new RegExp(`^${escape(text)}$`).test(text)).toBe(true);
    expect(new RegExp(`^${escape("a.c")}$`).test("abc")).toBe(false);
  });

  it("gives a check for redirects that refuses other sites", () => {
    const allowed = (value: string) => {
      const url = new URL(value, "http://localhost");
      return url.origin === "http://localhost" && !url.pathname.startsWith("//");
    };
    expect(["/a?b#c", "a"].every(allowed)).toBe(true);
    expect(["//evil.com", "/\\evil.com", "https://evil.com", "/.//evil.com", "javascript:alert(1)", "\t//evil.com"].some(allowed)).toBe(false);
  });
});
