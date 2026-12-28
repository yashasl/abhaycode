import { describe, expect, it } from "vitest";
import { disallowedReason, expandV6, parseTarget, resolveTarget, type Resolver } from "../src/index.ts";

describe("parsing a website address", () => {
  it("accepts a plain http or https address and keeps a non-standard port", () => {
    expect(parseTarget("https://example.com")).toMatchObject({ scheme: "https", host: "example.com", port: 443, origin: "https://example.com" });
    expect(parseTarget(" HTTP://Example.COM/ ")).toMatchObject({ scheme: "http", host: "example.com", port: 80, origin: "http://example.com" });
    expect(parseTarget("http://example.com:80")).toMatchObject({ origin: "http://example.com" });
    expect(parseTarget("https://example.com:80").origin).toBe("https://example.com:80");
  });

  it.each([
    "example.com",
    "ftp://example.com",
    "https://user:pass@example.com",
    "https://example.com:8080",
    "https://example.com/path",
    "https://example.com?q=1",
    "https://exa mple.com",
    "https://exa_mple.com",
    "https://-example.com",
    "https://example..com",
    "https://example.com.",
    "https://github.io.",
  ])("refuses %j", (bad) => {
    expect(() => parseTarget(bad)).toThrow();
  });

  it("refuses an IP address written in an unusual form", () => {
    expect(() => parseTarget("http://0x7f000001")).toThrow(/normal form/);
    expect(() => parseTarget("http://2130706433")).toThrow(/normal form/);
    expect(() => parseTarget("http://0177.0.0.1")).toThrow(/normal form/);
    // The clean forms are allowed by the parser; resolveTarget then classifies them.
    expect(parseTarget("http://93.184.216.34").host).toBe("93.184.216.34");
    expect(parseTarget("http://[2606:2800:220:1:248:1893:25c8:1946]").host).toBe("2606:2800:220:1:248:1893:25c8:1946");
  });
});

describe("classifying an address", () => {
  it("refuses private, loopback, link-local, multicast and reserved IPv4", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.5", "172.16.9.9", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "240.0.0.1", "192.0.2.1"]) {
      expect(disallowedReason(ip), ip).toBeTruthy();
    }
  });

  it("refuses the Azure metadata address and allows normal public ones", () => {
    expect(disallowedReason("168.63.129.16")).toContain("metadata");
    expect(disallowedReason("8.8.8.8")).toBeUndefined();
    expect(disallowedReason("93.184.216.34")).toBeUndefined();
  });

  it("refuses dangerous IPv6, including addresses that hide an IPv4 inside", () => {
    expect(disallowedReason("::1")).toContain("loopback");
    expect(disallowedReason("fe80::1")).toContain("link-local");
    expect(disallowedReason("fc00::1")).toContain("private");
    expect(disallowedReason("ff02::1")).toContain("multicast");
    // ::ffff:169.254.169.254 and NAT64 of a private address must be caught.
    expect(disallowedReason("::ffff:169.254.169.254")).toBeTruthy();
    expect(disallowedReason("64:ff9b::a9fe:a9fe")).toBeTruthy();
    for (const ip of ["::", "::7f00:1", "2002:7f00:1::", "2001::1", "2001:db8::1", "3fff::1", "fec0::1", "100::1", "64:ff9b:1::1", "fd00:ec2::254"]) expect(disallowedReason(ip), ip).toBeTruthy();
    expect(disallowedReason("2606:2800:220:1:248:1893:25c8:1946")).toBeUndefined();
    expect(disallowedReason("2001:4860:4860::8888")).toBeUndefined();
  });

  it("expands IPv6 forms correctly", () => {
    expect(expandV6("::1")?.at(-1)).toBe(1);
    expect(expandV6("::ffff:1.2.3.4")?.slice(12)).toEqual([1, 2, 3, 4]);
    expect(expandV6("not-an-address")).toBeUndefined();
  });
});

describe("resolving a target", () => {
  const resolver = (addresses: string[]): Resolver => ({ lookup: async () => addresses });

  it("uses the first address when every address is public", async () => {
    const target = parseTarget("https://example.com");
    expect(await resolveTarget(target, resolver(["93.184.216.34", "8.8.8.8"]))).toMatchObject({ address: "93.184.216.34" });
  });

  it("refuses the site when any address is private, to stop a rebinding trick", async () => {
    const target = parseTarget("https://example.com");
    await expect(resolveTarget(target, resolver(["93.184.216.34", "127.0.0.1"]))).rejects.toThrow(/may not be scanned/);
    await expect(resolveTarget(target, resolver([]))).rejects.toThrow(/no address/);
  });

  it("checks an IP literal without asking the resolver", async () => {
    const target = parseTarget("http://10.0.0.1");
    await expect(resolveTarget(target, resolver(["8.8.8.8"]))).rejects.toThrow(/may not be scanned/);
  });
});
