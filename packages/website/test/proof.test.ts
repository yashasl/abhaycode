import { describe, expect, it } from "vitest";
import {
  createToken,
  dnsChallengeName,
  type FetchResult,
  type Probe,
  parseTarget,
  PROOF_FILE_PATH,
  proofMethodsFor,
  type ResolvedTarget,
  verifyDnsProof,
  verifyFileProof,
  verifyProof,
} from "../src/index.ts";

const token = "test-token-value";
const resolved: ResolvedTarget = { ...parseTarget("https://example.com"), address: "93.184.216.34" };

/** A probe that answers from fixed data, so no network is used. */
function fakeProbe(options: { txt?: string[]; files?: Record<string, Partial<FetchResult>>; addresses?: string[] }): Probe {
  return {
    lookup: async () => options.addresses ?? ["93.184.216.34"],
    resolveTxt: async (name) => {
      if (!options.txt) throw new Error(`no record for ${name}`);
      return options.txt;
    },
    fetch: async (_target, path) => ({ status: 404, body: "", truncated: false, ...options.files?.[path] }),
  };
}

describe("tokens and methods", () => {
  it("makes a long random token each time", () => {
    const [a, b] = [createToken(), createToken()];
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(32);
  });

  it("allows both methods for an owned domain, only the file for shared hosting, and refuses a bare suffix", () => {
    expect(proofMethodsFor("shop.example.com")).toEqual(["dns", "file"]);
    expect(proofMethodsFor("example.co.uk")).toEqual(["dns", "file"]);
    expect(proofMethodsFor("myapp.github.io")).toEqual(["file"]);
    expect(() => proofMethodsFor("co.uk")).toThrow(/public suffix/);
    expect(() => proofMethodsFor("github.io")).toThrow(/public suffix/);
    expect(() => proofMethodsFor(parseTarget("https://公司.cn").host)).toThrow(/public suffix/);
    expect(proofMethodsFor("www.ck")).toEqual(["dns", "file"]);
    expect(() => proofMethodsFor("anything.ck")).toThrow(/public suffix/);
  });
});

describe("DNS proof", () => {
  it("passes only on an exact matching record", async () => {
    expect(await verifyDnsProof("example.com", token, fakeProbe({ txt: [`abhay-verify=${token}`] }))).toMatchObject({ verified: true });
    expect(await verifyDnsProof("example.com", token, fakeProbe({ txt: ["abhay-verify=other"] }))).toMatchObject({ verified: false });
    expect(await verifyDnsProof("example.com", token, fakeProbe({}))).toMatchObject({ verified: false });
  });

  it("looks at the challenge name", () => {
    expect(dnsChallengeName("example.com")).toBe("_abhay-challenge.example.com");
  });
});

describe("file proof", () => {
  const good = { [PROOF_FILE_PATH]: { status: 200, body: `${token}\n` } };

  it("passes when the file holds the token and nothing odd happens", async () => {
    expect(await verifyFileProof(resolved, token, fakeProbe({ files: good }))).toMatchObject({ verified: true });
  });

  it("fails on a wrong body, a non-200 status, a truncated file or a redirect to another host", async () => {
    expect(await verifyFileProof(resolved, token, fakeProbe({ files: { [PROOF_FILE_PATH]: { status: 200, body: "nope" } } }))).toMatchObject({ verified: false });
    expect(await verifyFileProof(resolved, token, fakeProbe({ files: { [PROOF_FILE_PATH]: { status: 404 } } }))).toMatchObject({ verified: false });
    expect(await verifyFileProof(resolved, token, fakeProbe({ files: { [PROOF_FILE_PATH]: { status: 200, body: token, truncated: true } } }))).toMatchObject({ verified: false });
    expect(await verifyFileProof(resolved, token, fakeProbe({ files: { [PROOF_FILE_PATH]: { status: 301, body: "", redirectHost: "evil.example" } } }))).toMatchObject({ verified: false });
  });

  it("fails when the site answers the token for any path (a catch-all site)", async () => {
    const probe: Probe = { ...fakeProbe({}), fetch: async () => ({ status: 200, body: token, truncated: false }) };
    expect(await verifyFileProof(resolved, token, probe)).toMatchObject({ verified: false });
  });

  it("resolves safely through verifyProof and refuses a private address", async () => {
    const privateProbe = fakeProbe({ files: good, addresses: ["127.0.0.1"] });
    await expect(verifyProof({ method: "file", target: parseTarget("https://example.com"), token, probe: privateProbe })).rejects.toThrow(/may not be scanned/);
  });
});
