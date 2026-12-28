import { SITE_CHECK_IDS, SITE_CHECKS } from "@abhay/core";
import { describe, expect, it } from "vitest";
import { createDnsReader, type DnsSource, dsQuery, type DnsFacts, type DnsReader, MADE_UP_ORIGIN, maskSecret, readDnsFacts, readDsAnswer, readSiteSecrets, type SitePage, type SiteReport } from "../src/index.ts";
import { checkDns, checkLibraries, checkPages, checkSecrets, joinOutcomes, loadSupportData, notTested } from "../src/site-checks.ts";

const GOOD = {
  "strict-transport-security": ["max-age=31536000"], "content-security-policy": ["default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"],
  "x-content-type-options": ["nosniff"], "referrer-policy": ["no-referrer"], "content-type": ["text/html"],
};
const page = (change: Partial<SitePage> = {}): SitePage => ({ address: "/", status: 200, html: true, headers: GOOD, cookies: [], metaPolicies: [], passwordField: false, outsideScripts: [], insecureParts: [], ...change });
const report = (change: Partial<SiteReport> = {}): SiteReport => ({ pages: [page()], scripts: [], skipped: [], skippedPages: 0, otherScheme: { address: "http://a.example/", status: 301, location: "https://a.example/" }, cors: [{ address: "/", status: 200, allowCredentials: false }], sourceMaps: [], sourceMapsTried: 0, requests: 5, ...change });
const run = (value: SiteReport, origin = "https://a.example") => checkPages(value, origin, loadSupportData(), "2026-12-28");
const withHeaders = (headers: Record<string, string[]>) => report({ pages: [page({ headers: { ...GOOD, ...headers } })] });
const state = (result: ReturnType<typeof run>, check: string) => result.checks.find((entry) => entry.check === check)?.state;

it("explains every check in full", () => {
  for (const info of Object.values(SITE_CHECKS)) {
    expect(info.cwe).toMatch(/^CWE-\d+$/);
    expect(info.owasp).toMatch(/^A\d\d:2025 /);
    for (const text of [info.title, info.what, info.why, info.fix]) expect(text.length).toBeGreaterThan(10);
  }
});

describe("page checks", () => {
  it("passes a site with good settings", () => {
    const result = run(report());
    expect(result.findings).toEqual([]);
    expect(result.checks.filter((entry) => entry.state !== "passed").map((entry) => entry.check)).toEqual(["end_of_support"]);
  });

  it("never calls a check passed when no page could be read", () => {
    for (const value of [report({ pages: [], cors: [], stopReason: "Too busy." }), report({ pages: [page({ status: 500 })], cors: [] }), report({ pages: [page({ status: 301, html: false, location: "https://www.a.example/" })], cors: [] })]) {
      expect(run(value).checks.filter((entry) => entry.state === "passed").map((entry) => entry.check)).toEqual(["https"]);
    }
    expect(run(report({ pages: [page({ status: 301, html: false, location: "https://www.a.example/" })] })).checks.find((entry) => entry.check === "csp")?.note).toContain("www.a.example");
  });

  it.each([
    ["https", report({ otherScheme: { address: "http://a.example/", status: 200 } }), "must_fix"],
    ["https", report({ otherScheme: { address: "http://a.example/", status: 302, location: "http://a.example/x" } }), "must_fix"],
    ["https", report({ otherScheme: { address: "http://a.example/", status: 0 } }), "could_not_test"],
    ["hsts", withHeaders({ "strict-transport-security": ["max-age=0"] }), "recommended"],
    ["hsts", withHeaders({ "strict-transport-security": ["max-age=3600"] }), "recommended"],
    ["framing", withHeaders({ "content-security-policy": ["default-src 'self'"] }), "recommended"],
    ["framing", withHeaders({ "content-security-policy": [], "x-frame-options": ["DENY"] }), "passed"],
    ["framing", withHeaders({ "content-security-policy": [], "x-frame-options": ["ALLOWALL"] }), "recommended"],
    ["content_type", withHeaders({ "x-content-type-options": ["yes"] }), "recommended"],
    ["referrer", withHeaders({ "referrer-policy": ["unsafe-url"] }), "recommended"],
    ["referrer", withHeaders({ "referrer-policy": [] }), "information"],
    ["csp", withHeaders({ "content-security-policy": ["script-src * 'unsafe-inline'"] }), "recommended"],
    ["csp", report({ pages: [page({ headers: { ...GOOD, "content-security-policy": [] }, metaPolicies: ["default-src 'self'; object-src 'none'; base-uri 'none'"] })] }), "passed"],
    ["cookies", report({ pages: [page({ cookies: [{ name: "PHPSESSID", secure: false, httpOnly: false }] })] }), "must_fix"],
    ["cookies", report({ pages: [page({ cookies: [{ name: "XSRF-TOKEN", secure: true, httpOnly: false }, { name: "theme", secure: true, httpOnly: false }] })] }), "passed"],
    ["cors", report({ cors: [{ address: "/", status: 200, allowOrigin: MADE_UP_ORIGIN, allowCredentials: true }] }), "must_fix"],
    ["cors", report({ cors: [{ address: "/", status: 200, allowOrigin: MADE_UP_ORIGIN, allowCredentials: false }, { address: "/a", status: 200, allowOrigin: "*", allowCredentials: true }] }), "passed"],
    ["mixed_content", report({ pages: [page({ insecureParts: ["http://b.example/a.js"] })] }), "must_fix"],
    ["integrity", report({ pages: [page({ outsideScripts: [{ address: "https://b.example/a.js", integrity: false }] })] }), "recommended"],
    ["end_of_support", withHeaders({ server: ["Apache/2.2.15 (CentOS)"] }), "recommended"],
    ["end_of_support", withHeaders({ server: ["Apache/2.4.72"] }), "passed"],
    ["end_of_support", withHeaders({ server: ["Unknown/1.2.3"] }), "could_not_test"],
  ])("%s", (check, value, expected) => expect(state(run(value), check)).toBe(expected));

  it("lists one CORS problem for all pages that have it", () => {
    const answer = (address: string) => ({ address, status: 200, allowOrigin: MADE_UP_ORIGIN, allowCredentials: true });
    const { findings } = run(report({ cors: [answer("/"), answer("/account")] }));
    expect(findings).toMatchObject([{ check: "cors", evidence: { address: "/", pages: 2 }, detail: expect.stringContaining("/, /account") }]);
  });

  it("reports a password form on a site without encryption as serious", () => {
    const result = run(report({ pages: [page({ passwordField: true })], otherScheme: { address: "https://a.example/", status: 0 } }), "http://a.example");
    expect(result.findings[0]).toMatchObject({ check: "https", state: "must_fix", severity: "high" });
    expect(state(result, "hsts")).toBe("could_not_test");
  });

  it("hides nonces, and keeps hostile text short and visible", () => {
    const policy = "script-src 'nonce-c2VjcmV0' 'unsafe-inline' https: ; report-uri /r?key=private";
    const text = JSON.stringify(run(withHeaders({ "content-security-policy": [policy.replace("'nonce-c2VjcmV0'", "'nonce-c2VjcmV0' *")], server: [`x\u202e 1.0 ${"y".repeat(9000)}`] })));
    expect(text).not.toMatch(/c2VjcmV0|private|\u202e/);
    expect(text.length).toBeLessThan(8000);
  });

  it("keeps the same fingerprint when the order or number of pages changes", () => {
    const bare = { "content-type": ["text/html"] };
    const prints = (pages: SitePage[]) => run(report({ pages })).findings.map((entry) => entry.fingerprint).sort();
    expect(prints([page({ headers: bare }), page({ address: "/b", headers: bare })])).toEqual(prints([page({ address: "/b", headers: bare })]));
  });
});

describe("secrets", () => {
  const secret = "sk_" + "live_9aQ2xT7bLm4VnR8kWc3ZpY6d";
  const output = (entries: object[]) => JSON.stringify(entries.map((entry) => ({ RuleID: "stripe-access-token", StartLine: 1, File: "/files/site/script-001.js", Secret: secret, Match: secret, ...entry })));
  it("shows only the first characters, and hides the value everywhere", () => {
    const { secrets, hide } = readSiteSecrets(output([{}, { File: "/files/site/page-002.html" }]));
    expect(secrets).toEqual([{ rule: "stripe-access-token", file: "script-001.js", line: 1, masked: "sk_l…(hidden)" }]);
    expect(hide(`a ${secret} b`)).toBe("a (hidden) b");
    expect(maskSecret("hunter2")).toBe("(hidden)");
  });
  it("leaves out tokens against false forms, and is unsure about browser keys", () => {
    const { secrets } = readSiteSecrets(output([{ RuleID: "generic-api-key", Match: 'csrf_token" value="9f8b"' }, { RuleID: "gcp-api-key", Secret: "AIza-other" }]));
    const result = checkSecrets(report({ scripts: [{ address: "/js/main.8f3a2c1b.js", file: "script-001.js", complete: true }] }), secrets, "G");
    expect(result.findings).toMatchObject([{ state: "recommended", confidence: "needs_checking" }]);
  });
  it("gives an error without the output when it cannot be read", () => {
    for (const text of [`{"${secret}`, output([{ File: "/etc/passwd" }])]) {
      let message = "";
      try {
        readSiteSecrets(text);
      } catch (error) {
        message = String(error) + JSON.stringify(error);
      }
      expect(message).toMatch(/secret scanner/);
      expect(message).not.toContain(secret);
    }
  });
  it("keeps the fingerprint when a build changes the file name", () => {
    const print = (address: string) => checkSecrets(report({ scripts: [{ address, file: "script-001.js", complete: true }] }), readSiteSecrets(output([{}])).secrets, "G").findings[0]?.fingerprint;
    expect(print("/js/main.8f3a2c1b.js")).toBe(print("/js/main.77aa00ff.js"));
    expect(print("/js/main.8f3a2c1b.js")).not.toBe(print("/js/other.8f3a2c1b.js"));
  });
});

it("never calls an old library confirmed", () => {
  const result = checkLibraries(report({ scripts: [{ address: "/jq.js", file: "script-001.js", complete: true }] }), [{ source: "script-001.js", component: "jquery", version: "1.2", problems: [{ severity: "medium", summary: "Bad", cves: ["CVE-1"], below: "1.9.0" }, { severity: "low", summary: "", cves: [], below: "1.10.0" }] }], "R");
  expect(result.findings).toMatchObject([{ state: "recommended", severity: "medium", confidence: "likely", evidence: { address: "/jq.js" }, detail: "Use version 1.10.0 or newer. Bad" }]);
  expect(checkLibraries(report(), [], "R").checks[0]?.state).toBe("could_not_test");
});

describe("DNS", () => {
  const facts = (change: Partial<DnsFacts> = {}): DnsFacts => ({ domain: "a.example", receivesMail: true, spf: ["v=spf1 -all"], dmarc: ["v=DMARC1; p=reject; rua=mailto:me@a.example"], caa: true, signed: true, ...change });
  const states = (value: Parameters<typeof checkDns>[0]) => Object.fromEntries(checkDns(value).checks.map((entry) => [entry.check, entry.state]));
  it("reads each record", () => {
    expect(states(facts())).toEqual({ spf: "passed", dmarc: "passed", dkim: "could_not_test", caa: "passed", dnssec: "passed" });
    expect(states(facts({ spf: ["v=spf1 +all"], dmarc: ["v=DMARC1; p=none"], caa: false, signed: false }))).toEqual({ spf: "must_fix", dmarc: "recommended", dkim: "could_not_test", caa: "recommended", dnssec: "information" });
    expect(states(facts({ spf: ["v=spf1 a", "v=spf1 b"], dmarc: [] }))).toMatchObject({ spf: "recommended", dmarc: "recommended" });
    expect(JSON.stringify(checkDns(facts({ dmarc: ["v=DMARC1; p=none; rua=mailto:me@a.example"] })))).not.toContain("me@");
  });
  it("says could not test when an answer is missing", () => {
    expect(new Set(Object.values(states({ domain: "a.example" })))).toEqual(new Set(["could_not_test"]));
    expect(new Set(Object.values(states({ unknown: "x" })))).toEqual(new Set(["could_not_test"]));
  });
  it("asks for the right names, and tells no record from no answer", async () => {
    const asked: string[] = [];
    const reader: DnsReader = {
      txt: async (name) => (asked.push(`txt ${name}`), name.startsWith("_dmarc") ? Promise.reject(new Error("timeout")) : ["other", "v=spf1 -all"]),
      mx: async (name) => (asked.push(`mx ${name}`), []),
      caa: async (name) => (asked.push(`caa ${name}`), []),
      signed: async () => true,
    };
    expect(await readDnsFacts("www.shop.example.co.uk", reader)).toEqual({ domain: "example.co.uk", receivesMail: false, spf: ["v=spf1 -all"], caa: false, signed: true });
    expect(asked.sort()).toEqual(["caa example.co.uk", "caa shop.example.co.uk", "caa www.shop.example.co.uk", "mx example.co.uk", "txt _dmarc.example.co.uk", "txt example.co.uk"]);
    expect(await readDnsFacts("name.github.io", reader)).toHaveProperty("unknown");
  });
  it("believes that a record is missing only when the domain's own servers say so", async () => {
    const source = (own: Partial<Record<string, string[]>>, address = "198.51.45.8"): DnsSource => ({
      // The nearby server hides every record of the name itself.
      ask: async (type, name, server) => {
        if (type === "NS") return name === "a.example" ? ["ns.host.example"] : [];
        if (type === "A") return [address];
        if (!server) return [];
        return own[type] ?? [];
      },
      askSigned: async () => true,
    });
    expect(await createDnsReader(source({ TXT: ["v=spf1 -all"] })).txt("a.example")).toEqual(["v=spf1 -all"]);
    expect(await createDnsReader(source({})).txt("_dmarc.a.example")).toEqual([]);
    await expect(createDnsReader(source({ CNAME: ["other.example"] })).txt("a.example")).rejects.toThrow();
    await expect(createDnsReader(source({}, "192.168.0.1")).txt("a.example")).rejects.toThrow();
    const silent: DnsSource = { ask: async (_type, _name, server) => (server ? Promise.reject(new Error("timeout")) : []), askSigned: async () => true };
    await expect(createDnsReader(silent).mx("a.example")).rejects.toThrow();
  });
  it("reads DS answers", () => {
    const query = dsQuery(7, "a.example");
    expect(query.subarray(12).toString("latin1")).toBe("\x01a\x07example\0\0\x2b\0\x01");
    const answer = (code: number, count: number, id = 7) => {
      const copy = Buffer.from(query);
      copy.writeUInt16BE(id, 0);
      copy.writeUInt16BE(0x8180 | code, 2);
      copy.writeUInt16BE(count, 6);
      return copy;
    };
    expect([readDsAnswer(7, answer(0, 1)), readDsAnswer(7, answer(0, 0)), readDsAnswer(7, answer(3, 0))]).toEqual([true, false, false]);
    for (const bad of [answer(2, 0), answer(0, 1, 8), Buffer.alloc(3), query]) expect(() => readDsAnswer(7, bad)).toThrow();
  });
});

it("orders results by importance and joins the same problem", () => {
  const result = joinOutcomes([run(withHeaders({ "x-content-type-options": [] })), run(report({ otherScheme: { address: "http://a.example/", status: 200 } })), run(withHeaders({ "x-content-type-options": [] })), notTested("dkim", "x")]);
  expect(result.findings.map((entry) => entry.check)).toEqual(["https", "content_type"]);
  expect(SITE_CHECK_IDS).toContain("dkim");
});
