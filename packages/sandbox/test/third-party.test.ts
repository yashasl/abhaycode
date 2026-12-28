import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { REPOSITORY_ROOT } from "@abhay/core/node";
import { loadReviewedTemplates } from "@abhay/website/tools";
import { expect, it } from "vitest";
import * as docker from "../src/docker.ts";

const read = (file: string) => readFileSync(path.join(REPOSITORY_ROOT, file), "utf8");
const rows = read("THIRD_PARTY.md").split("\n").filter((line) => line.startsWith("| ")).map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));
const rowOf = (name: string) => rows.find(([first = ""]) => first.toLowerCase().replace(/[^a-z0-9]/g, "") === name.toLowerCase().replace(/[^a-z0-9]/g, ""));
/** Names in the list for the constants in docker.ts. A new image without a name here fails the test. */
const NAMES: Record<string, string> = { NODE: "Node.js", SEMGREP: "Semgrep", GITLEAKS: "Gitleaks", OSV: "OSV-Scanner", NUCLEI: "Nuclei", HTTPX: "httpx", TESTSSL: "testssl.sh", ZAP: "ZAP" };

it("lists every container image with its exact version, licence and source", () => {
  const constants = Object.entries(docker).flatMap(([key, value]): [string, string][] => (typeof value === "string" ? [[key, value]] : []));
  const images = constants.filter(([key]) => key.endsWith("_IMAGE"));
  expect(images.length).toBeGreaterThanOrEqual(8);
  for (const [key, image] of images) {
    const id = key.replace("_IMAGE", "");
    expect(image).toMatch(/@sha256:[0-9a-f]{64}$/);
    const [, version, licence, source] = rowOf(NAMES[id] ?? key) ?? [];
    expect(version, key).toBe(constants.find(([name]) => name === `${id}_VERSION`)?.[1] ?? /:(\d+)/.exec(image)?.[1]);
    expect(licence, key).toBeTruthy();
    expect(source, key).toMatch(/^https:\/\//);
  }
});

it("lists the npm tools and every data file", () => {
  for (const [name, file, dependency] of [["Retire.js", "packages/sandbox/package.json", "retire"], ["CSP Evaluator", "packages/website/package.json", "csp_evaluator"]] as const) {
    expect(rowOf(name)?.[1]).toBe((JSON.parse(read(file)) as { dependencies: Record<string, string> }).dependencies[dependency]);
  }
  for (const file of readdirSync(path.join(REPOSITORY_ROOT, "packages/website/data")).filter((name) => !["README.md", "nuclei-reviewed.json"].includes(name))) expect(rowOf(file)?.[2], file).toBeTruthy();
  expect(rowOf("nuclei/")).toBeDefined();
  const reviewed = loadReviewedTemplates();
  const templates = rows.find(([first]) => first === "`nuclei/`");
  expect(templates?.[1]).toBe(reviewed.version);
  expect(templates?.[4]).toContain(`${reviewed.templates.length} reviewed`);
});
