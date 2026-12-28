import { isIP } from "node:net";
import { AbhayError } from "@abhay/core";

/** A website address that passed the first, text-only checks. */
export interface Target {
  scheme: "http" | "https";
  /** Lowercase host, without a port. */
  host: string;
  port: number;
  /** scheme://host[:port], without a trailing slash. */
  origin: string;
}

const DEFAULT_PORT: Record<string, number> = { "http:": 80, "https:": 443 };

const invalid = (message: string): never => {
  throw new AbhayError("invalid_input", message);
};

/**
 * Parses a website address and allows only the safe shapes: http or https,
 * the standard ports, no user name or password, and a plain host.
 * It does not touch the network. Resolving the host happens in `resolveTarget`.
 */
export function parseTarget(input: string): Target {
  const text = input.trim();
  if (text === "" || /\s/.test(text)) invalid("Enter one web address, such as https://example.com.");
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return invalid("Enter a valid web address, such as https://example.com.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") invalid("The address must start with http:// or https://.");
  if (url.username !== "" || url.password !== "") invalid("The address must not contain a user name or password.");
  if (url.search !== "" || url.hash !== "") invalid("Leave out anything after the host, such as ? or #.");
  if (url.pathname !== "/" && url.pathname !== "") invalid("Enter only the address of the site, without a path.");

  const scheme = url.protocol === "http:" ? "http" : "https";
  const port = url.port === "" ? (DEFAULT_PORT[url.protocol] ?? 443) : Number(url.port);
  if (port !== 80 && port !== 443) invalid("Only the standard ports 80 and 443 are allowed.");

  // url.hostname is lowercase but keeps the brackets around an IPv6 address.
  const host = url.hostname.startsWith("[") && url.hostname.endsWith("]") ? url.hostname.slice(1, -1) : url.hostname;
  if (host === "") invalid("The address has no host.");
  assertPlainHost(host, text);

  const shown = isIP(host) === 6 ? `[${host}]` : host;
  const origin = `${scheme}://${shown}${(scheme === "http" && port === 80) || (scheme === "https" && port === 443) ? "" : `:${port}`}`;
  return { scheme, host, port, origin };
}

/** Refuses an IP address written in an unusual form, so that it cannot slip past a later check. */
function assertPlainHost(host: string, rawUrl: string): void {
  const kind = isIP(host);
  if (kind === 0) {
    // A normal host name: letters, digits, hyphens and single dots. A dot at the end is refused,
    // because "github.io." is the same place as "github.io" but would not match the suffix list.
    if (!/^(?!-)[a-z0-9-]+(\.(?!-)[a-z0-9-]+)*$/.test(host)) {
      invalid("The host contains characters that are not allowed.");
    }
    return;
  }
  // An IP literal. Browsers and the URL parser accept octal, decimal and hex forms
  // and quietly turn them into one address. We refuse anything but the clean form,
  // because the unusual forms are a common way to hide a private address.
  const rawHost = rawUrl.slice(rawUrl.indexOf("//") + 2).replace(/^[^@]*@/, "").replace(/[/?#].*$/, "").replace(/:\d+$/, "");
  const clean = kind === 6 ? `[${host}]` : host;
  if (rawHost.toLowerCase() !== clean.toLowerCase()) invalid("Write an IP address in its normal form, or use a host name.");
}

/** Rebuilds a target from parts already stored after parsing. The parts are trusted. */
export function targetFromParts(parts: { scheme: "http" | "https"; host: string; port: number }): Target {
  const shown = isIP(parts.host) === 6 ? `[${parts.host}]` : parts.host;
  const standard = (parts.scheme === "http" && parts.port === 80) || (parts.scheme === "https" && parts.port === 443);
  return { scheme: parts.scheme, host: parts.host, port: parts.port, origin: `${parts.scheme}://${shown}${standard ? "" : `:${parts.port}`}` };
}

/** A reason why an address must not be reached, or undefined when it is a public address. */
export function disallowedReason(ip: string): string | undefined {
  const kind = isIP(ip);
  if (kind === 4) return disallowedV4(ip.split(".").map(Number));
  if (kind === 6) {
    const bytes = expandV6(ip);
    if (!bytes) return "the address could not be read";
    // IPv4-mapped (::ffff:a.b.c.d) and NAT64 (64:ff9b::/96) carry an IPv4 address inside.
    const mapped = mappedV4(bytes);
    if (mapped) return disallowedV4(mapped);
    return disallowedV6(bytes);
  }
  return "the address could not be read";
}

/** Packs four octets into one 32-bit number, treating a missing octet as 0. */
function v4Value(parts: readonly number[]): number {
  return ((parts[0] ?? 0) * 0x1000000 + (parts[1] ?? 0) * 0x10000 + (parts[2] ?? 0) * 0x100 + (parts[3] ?? 0)) >>> 0;
}

function disallowedV4(parts: number[]): string | undefined {
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return "the address could not be read";
  const value = v4Value(parts);
  const match = (cidr: string): boolean => {
    const [net = "", lengthText = "0"] = cidr.split("/");
    const length = Number(lengthText);
    const netValue = v4Value(net.split(".").map(Number));
    const mask = length === 0 ? 0 : (0xffffffff << (32 - length)) >>> 0;
    return ((value & mask) >>> 0) === ((netValue & mask) >>> 0);
  };
  // These ranges are not for the public internet, or are used to reach a server's own cloud settings.
  for (const cidr of [
    "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
    "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15",
    "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
  ]) {
    if (match(cidr)) return `${parts.join(".")} is not a public address`;
  }
  // Cloud metadata addresses. 169.254.169.254 is already covered above; 168.63.129.16 is a public
  // address that Azure uses inside its network, so it must be named on its own.
  if (parts[0] === 168 && parts[1] === 63 && parts[2] === 129 && parts[3] === 16) return "this is a cloud metadata address";
  return undefined;
}

/** Expands an IPv6 address into 16 bytes, or undefined when it cannot be read. */
export function expandV6(ip: string): number[] | undefined {
  let text = ip;
  // An embedded IPv4 part, as in ::ffff:1.2.3.4.
  const dotted = /:(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted) {
    const v4 = (dotted[1] ?? "").split(".").map(Number);
    if (v4.length !== 4 || v4.some((n) => n < 0 || n > 255)) return undefined;
    const [w = 0, x = 0, y = 0, z = 0] = v4;
    text = `${text.slice(0, dotted.index)}:${((w << 8) + x).toString(16)}:${((y << 8) + z).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const toGroups = (part: string) => (part === "" ? [] : part.split(":"));
  const head = toGroups(halves[0] ?? "");
  const rest = halves.length === 2 ? toGroups(halves[1] ?? "") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 2 ? missing < 0 : missing !== 0) return undefined;
  const groups = [...head, ...Array<string>(Math.max(0, missing)).fill("0"), ...rest];
  if (groups.length !== 8) return undefined;
  const bytes: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) return undefined;
    const value = Number.parseInt(group, 16);
    bytes.push((value >> 8) & 0xff, value & 0xff);
  }
  return bytes;
}

/** The IPv4 address inside an IPv4-mapped or NAT64 IPv6 address, if there is one. */
function mappedV4(bytes: number[]): number[] | undefined {
  const starts = (prefix: number[]) => prefix.every((byte, index) => bytes[index] === byte);
  // ::ffff:0:0/96
  if (starts([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff])) return bytes.slice(12, 16);
  // 64:ff9b::/96 (NAT64)
  if (starts([0, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0])) return bytes.slice(12, 16);
  return undefined;
}

function disallowedV6(bytes: number[]): string | undefined {
  const at = (index: number): number => bytes[index] ?? 0;
  if (bytes.every((byte) => byte === 0)) return "the address is not a public address";
  if (bytes.slice(0, 15).every((byte) => byte === 0) && at(15) === 1) return "this is a loopback address";
  const first = at(0);
  if ((first & 0xfe) === 0xfc) return "this is a private address"; // fc00::/7
  if (first === 0xfe && (at(1) & 0xc0) === 0x80) return "this is a link-local address"; // fe80::/10
  if (first === 0xff) return "this is a multicast address"; // ff00::/8
  if ((first & 0xe0) !== 0x20) return "this is a reserved address"; // only 2000::/3 is public
  if (first === 0x20 && at(1) === 0x01 && at(2) < 0x02) return "this is a reserved address"; // 2001::/23, with Teredo
  if (first === 0x20 && at(1) === 0x01 && at(2) === 0x0d && at(3) === 0xb8) return "this is a documentation address"; // 2001:db8::/32
  if (first === 0x3f && at(1) === 0xff && at(2) < 0x10) return "this is a documentation address"; // 3fff::/20
  if (first === 0x20 && at(1) === 0x02) return "this is a reserved address"; // 2002::/16 (6to4) hides an IPv4 address
  return undefined;
}

export interface Resolver {
  /** Returns every A and AAAA address of a host. */
  lookup(host: string): Promise<string[]>;
}

export interface ResolvedTarget extends Target {
  /** The one address that the whole scan must use. */
  address: string;
}

/**
 * Looks up the host once and refuses the site when any of its addresses is not public.
 * The returned address is the only one a scan may contact.
 */
export async function resolveTarget(
  target: Target,
  resolver: Resolver,
  /** For tests only: practice sites have private addresses. No setting can reach this. */
  testOnly: { allowedAddress?: string } = {},
): Promise<ResolvedTarget> {
  const literal = isIP(target.host);
  const addresses = literal ? [target.host] : await resolver.lookup(target.host);
  const [first] = addresses;
  if (first === undefined) throw new AbhayError("invalid_input", `The host ${target.host} has no address.`);
  for (const address of addresses) {
    const reason = address === testOnly.allowedAddress ? undefined : disallowedReason(address);
    if (reason) throw new AbhayError("invalid_input", `This site resolves to an address that may not be scanned (${reason}).`);
  }
  // One address for the whole scan, so the answer cannot change. IPv4 first, because Docker networks often have no IPv6.
  return { ...target, address: addresses.find((address) => isIP(address) === 4) ?? first };
}
