import { describe, expect, it } from "vitest";
import { findNewNameProblems } from "../src/index.ts";

const check = (after: string, before = "", file = "src/a.js") => findNewNameProblems(file, before, after);

describe("names in changed code", () => {
  it("finds a function that was never imported", () => {
    const before = 'import { exec } from "node:child_process";\nexec("ls");';
    expect(check('import { exec } from "node:child_process";\nexecFile("ls", []);', before)).toEqual(['"execFile" is used but never declared or imported']);
    expect(check('import { execFile } from "node:child_process";\nexecFile("ls", []);', before)).toEqual([]);
  });

  it("accepts names of Node.js, browsers and CommonJS", () => {
    expect(check('const fs = require("fs"); module.exports = [process.env.A, Buffer.from(""), __dirname, structuredClone({}), document.title, URL, crypto, setImmediate, globalThis.x];')).toEqual([]);
  });

  it("ignores problems that were there before, also in files that belong together", () => {
    expect(check("$(page).text(escapeHtml(x));", "$(page).html(escapeHtml(x));")).toEqual([]);
  });

  it("finds names that are declared twice and constants that change", () => {
    expect(check("const a = 1; const a = 2;")).toEqual(['"a" is declared twice']);
    expect(check("const a = 1; a = 2;")).toEqual(['"a" is a constant and gets a new value']);
  });

  it("reads TypeScript and JSX, and does not complain about types or unknown packages", () => {
    expect(check('import type { B } from "b"; import { z } from "z"; export const a = (b: B): string => z.string(b.x) satisfies string;', "", "a.ts")).toEqual([]);
    expect(check('export const A = ({ text }) => <p title={clean(text)}>{text}</p>;', "", "a.jsx")).toEqual(['"clean" is used but never declared or imported']);
  });

  it("leaves broken syntax and other languages to the other checks", () => {
    expect(check("const = ((;")).toEqual([]);
    expect(check("undefined_name()", "", "a.py")).toEqual([]);
  });
});
