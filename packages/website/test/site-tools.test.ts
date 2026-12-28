import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkExposedFiles, checkPageContent, checkTechnologies, checkTls } from "../src/site-checks.ts";
import { loadReviewedTemplates, readHttpx, readNuclei, readTestssl, readZap, TEMPLATE_FOLDER, templateGroups, type TestsslEntry } from "../src/site-tools.ts";

const ORIGIN = "https://a.example";
const { templates } = loadReviewedTemplates();

describe("reviewed templates", () => {
  const files = readdirSync(TEMPLATE_FOLDER).filter((file) => file.endsWith(".yaml"));
  it("has exactly the reviewed files", () => {
    expect(files.map((file) => file.replace(".yaml", "")).sort()).toEqual(templates.map((template) => template.id).sort());
    expect(templates.length).toBeGreaterThanOrEqual(15);
    expect(templates.length).toBeLessThanOrEqual(30);
  });

  it.each(files)("%s is signed, only reads and only asks the site itself", (file) => {
    const text = readFileSync(path.join(TEMPLATE_FOLDER, file), "utf8");
    expect(text).toMatch(new RegExp(`^id: ${file.replace(".yaml", "")}$`, "m"));
    expect(text).toMatch(/^# digest: [0-9a-f]+:[0-9a-f]{32}$/m);
    expect([...text.matchAll(/^\s*-?\s*method:\s*(\S+)/gm)].map((match) => match[1])).toEqual(["GET"]);
    expect(text).not.toMatch(/^\s*(?:raw|body|code|javascript|headless|dns|network|tcp|ssl|websocket|fuzzing|flow|attack):/m);
    expect(text).not.toMatch(/interactsh|https?:\/\/\{\{(?!BaseURL)/);
    for (const [, target] of text.matchAll(/^\s+- "?(\{\{\w+\}\})/gm)) expect(target).toBe("{{BaseURL}}");
  });

  it("splits them into small groups without losing one", () => {
    const groups = templateGroups(templates, 25);
    expect(groups.flat()).toEqual(templates);
    for (const group of groups) expect(group.reduce((sum, template) => sum + template.requests, 0)).toBeLessThanOrEqual(25);
  });
});

describe("Nuclei", () => {
  const group = templates.filter((template) => ["git-config", "docker-compose-config"].includes(template.id));
  const stats = (requests: number, total: number, errors = 0) => JSON.stringify({ requests: String(requests), total: String(total), errors: String(errors) });
  const match = (id: string, address: string) => JSON.stringify({ "template-id": id, "matched-at": address, "extracted-results": ["private-value"] });

  it("reads matches without their contents", () => {
    const result = readNuclei(match("git-config", `${ORIGIN}/.git/config`), stats(8, 8), ORIGIN, group);
    expect(result).toEqual({ matches: [{ id: "git-config", address: "/.git/config" }], requests: 8, complete: true });
    expect(checkExposedFiles(result.matches, templates, 8, "Nuclei").findings).toMatchObject([{ state: "must_fix", evidence: { address: "/.git/config" } }]);
  });
  it("accepts a template that stopped after its match", () => {
    expect(readNuclei(match("docker-compose-config", `${ORIGIN}/docker-compose.yml`), stats(2, 8), ORIGIN, group)).toMatchObject({ matches: [{ id: "docker-compose-config" }], complete: true });
  });
  it.each([
    ["no statistics", "", ""], ["a skipped template", "", stats(7, 7)], 
    ["another site", match("git-config", "https://b.example/.git/config"), stats(8, 8)], ["broken output", "{broken", stats(8, 8)],
  ])("never counts a run with %s as done", (_name, results, log) => {
    expect(() => readNuclei(results, log, ORIGIN, group)).toThrow();
  });
  it("keeps what it found in a run that is not complete, but never calls that run passed", () => {
    for (const log of [stats(5, 8), stats(8, 8, 4)]) expect(readNuclei("", log, ORIGIN, group).complete).toBe(false);
    const found = readNuclei(match("git-config", `${ORIGIN}/.git/config`), stats(8, 8, 4), ORIGIN, group);
    expect(found).toMatchObject({ complete: false, matches: [{ id: "git-config" }] });
    expect(checkExposedFiles(found.matches, templates, 8, "Nuclei", "Too busy.").checks).toMatchObject([{ state: "must_fix", note: expect.stringContaining("Too busy.") }]);
    expect(checkExposedFiles([], templates, 8, "Nuclei", "Too busy.").checks).toMatchObject([{ state: "could_not_test", note: "Too busy." }]);
  });
  it("ignores a template that nobody reviewed", () => {
    expect(checkExposedFiles([{ id: "unknown", address: "/" }], templates, 1, "Nuclei").findings).toEqual([]);
  });
});

describe("testssl.sh", () => {
  const good: Record<string, [string, string]> = {
    SSLv2: ["OK", "not offered"], SSLv3: ["OK", "not offered"], TLS1: ["INFO", "not offered"], TLS1_1: ["INFO", "not offered"], TLS1_2: ["OK", "offered"], TLS1_3: ["OK", "offered with final"],
    cipherlist_NULL: ["OK", "not offered"], cipherlist_aNULL: ["OK", "not offered"], cipherlist_EXPORT: ["OK", "not offered"], cipherlist_LOW: ["OK", "not offered"], cipherlist_3DES_IDEA: ["INFO", "not offered"], FS: ["OK", "offered"],
    cert_keySize: ["OK", "EC 256 bits"], cert_signatureAlgorithm: ["OK", "ECDSA with SHA256"], cert_trust: ["OK", "Ok via SAN"], cert_chain_of_trust: ["OK", "passed."], cert_expirationStatus: ["OK", "80 >= 60 days"], cert_notAfter: ["OK", "2027-03-01 10:00"],
  };
  const entries = (change: Record<string, [string, string]> = {}): TestsslEntry[] => Object.entries({ ...good, ...change }).map(([id, [severity, finding]]) => ({ id, severity, finding }));
  const states = (list: TestsslEntry[]) => Object.fromEntries(checkTls(list, "/", "testssl.sh").checks.map((entry) => [entry.check, entry.state]));

  it("passes good settings", () => expect(states(entries())).toEqual({ tls: "passed", certificate: "passed" }));
  it.each([
    ["tls", { SSLv3: ["CRITICAL", "offered"] }, "must_fix"], ["tls", { TLS1: ["LOW", "offered (deprecated)"] }, "recommended"], ["tls", { cipherlist_NULL: ["CRITICAL", "offered"] }, "must_fix"],
    ["tls", { FS: ["MEDIUM", "not offered"] }, "recommended"], ["tls", { TLS1_3: ["INFO", "not offered + downgraded to weaker protocol"] }, "information"],
    ["certificate", { cert_chain_of_trust: ["CRITICAL", "failed (self signed)."] }, "must_fix"], ["certificate", { cert_trust: ["HIGH", "certificate does not match supplied URI"] }, "must_fix"],
    ["certificate", { cert_expirationStatus: ["CRITICAL", "expired"] }, "must_fix"], ["certificate", { cert_expirationStatus: ["HIGH", "expires < 30 days (5)"] }, "recommended"], ["certificate", { cert_keySize: ["HIGH", "RSA 1024 bits"] }, "must_fix"],
  ] as [string, Record<string, [string, string]>, string][])("%s: %j is %s", (check, change, state) => expect(states(entries(change))[check]).toBe(state));
  it("never passes an answer that is not complete", () => expect(states([])).toEqual({ tls: "could_not_test", certificate: "could_not_test" }));
  it("reads several certificates and refuses broken output", () => {
    expect(readTestssl(JSON.stringify({ scanResult: [{ ip: "1.1.1.1", serverDefaults: [{ id: "cert_trust <cert#2>", severity: "OK", finding: "Ok" }] }] }))).toEqual([{ id: "cert_trust", severity: "OK", finding: "Ok" }]);
    for (const text of ["", "{}", '{"scanResult":[]}']) expect(() => readTestssl(text)).toThrow();
  });
});

describe("httpx and ZAP", () => {
  it("lists technologies as information only", () => {
    expect(readHttpx('{"failed":false,"tech":["PHP:7.4.3","jQuery","jQuery"]}')).toEqual(["PHP 7.4.3", "jQuery"]);
    expect(checkTechnologies(["PHP 7.4.3"], "httpx").findings).toMatchObject([{ state: "information" }]);
    for (const text of ["", '{"failed":true}', "[]"]) expect(() => readHttpx(text)).toThrow();
  });
  it("keeps useful rules, names ZAP beside our own checks and ignores the rest", () => {
    const alert = (pluginid: string, uri = `${ORIGIN}/p?x=private-value`) => ({ pluginid, instances: [{ uri }] });
    const alerts = readZap(JSON.stringify({ site: [{ alerts: [alert("90022"), alert("10038"), alert("10109"), alert("constructor")] }] }));
    const result = checkPageContent(alerts, ORIGIN, "ZAP");
    expect(result.findings).toMatchObject([{ check: "page_content", state: "recommended", evidence: { address: "/p" } }]);
    expect([...result.also]).toEqual(["csp"]);
    expect(JSON.stringify(result)).not.toContain("private-value");
    expect(() => readZap("")).toThrow();
  });
});
