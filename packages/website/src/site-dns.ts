import { randomInt } from "node:crypto";
import dgram from "node:dgram";
import dns from "node:dns";
import { isIP } from "node:net";
import { suffixInfo } from "./suffix.ts";
import { disallowedReason } from "./target.ts";

/** Reads DNS records. Each function returns an empty list when there is no record, and throws when the answer is not known. */
export interface DnsReader {
  txt: (name: string) => Promise<string[]>;
  mx: (name: string) => Promise<string[]>;
  caa: (name: string) => Promise<string[]>;
  /** Whether the parent zone holds a DS record, which means that the domain is signed. */
  signed: (name: string) => Promise<boolean>;
}

/** `undefined` always means "could not be read", never "missing". */
export interface DnsFacts {
  domain: string;
  receivesMail?: boolean;
  spf?: string[];
  dmarc?: string[];
  caa?: boolean;
  signed?: boolean;
}

const DS = 43;
const TIMEOUT_MS = 5000;

/** Node cannot ask for DS records, so Abhay writes this question itself. */
export function dsQuery(id: number, name: string): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(id, 0);
  header.writeUInt16BE(0x0100, 2); // One normal question, answered by the DNS server on our behalf.
  header.writeUInt16BE(1, 4);
  const labels = name.split(".").flatMap((label) => [Buffer.from([label.length]), Buffer.from(label, "ascii")]);
  return Buffer.concat([header, ...labels, Buffer.from([0, 0, DS, 0, 1])]);
}

/** Reads whether a DS answer has records. Throws when the server gave no usable answer. */
export function readDsAnswer(id: number, answer: Buffer): boolean {
  if (answer.length < 12 || answer.readUInt16BE(0) !== id || (answer.readUInt16BE(2) & 0x8000) === 0) throw new Error("Not an answer to this question.");
  const code = answer.readUInt16BE(2) & 0xf;
  if (code !== 0 && code !== 3) throw new Error(`The DNS server answered with code ${code}.`);
  return answer.readUInt16BE(6) > 0;
}

type RecordType = "TXT" | "MX" | "CAA" | "NS" | "CNAME" | "A";
/** Sends one question, to the computer's own DNS server or to a given address. Throws when no usable answer came. */
export interface DnsSource {
  ask: (type: RecordType, name: string, server?: string) => Promise<string[]>;
  askSigned: (name: string, server: string) => Promise<boolean>;
}

function askDs(name: string, server: string): Promise<boolean> {
  const id = randomInt(65_536);
  const socket = dgram.createSocket(isIP(server) === 6 ? "udp6" : "udp4");
  return new Promise<boolean>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The DNS server did not answer.")), TIMEOUT_MS);
    socket.once("close", () => clearTimeout(timer));
    socket.once("error", reject);
    socket.once("message", (message) => {
      try {
        resolve(readDsAnswer(id, message));
      } catch (error) {
        reject(error as Error);
      }
    });
    socket.connect(53, server, () => socket.send(dsQuery(id, name)));
  }).finally(() => socket.close());
}

const realSource: DnsSource = {
  async ask(type, name, server) {
    const resolver = new dns.promises.Resolver({ timeout: TIMEOUT_MS, tries: 2 });
    if (server) resolver.setServers([isIP(server) === 6 ? `[${server}]` : server]);
    try {
      if (type === "TXT") return (await resolver.resolveTxt(name)).map((chunks) => chunks.join(""));
      if (type === "MX") return (await resolver.resolveMx(name)).map((record) => record.exchange);
      if (type === "CAA") return (await resolver.resolveCaa(name)).map((record) => Object.keys(record).join(" "));
      if (type === "NS") return await resolver.resolveNs(name);
      if (type === "CNAME") return await resolver.resolveCname(name);
      return await resolver.resolve4(name);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENODATA" || code === "ENOTFOUND") return [];
      throw error;
    }
  },
  askSigned: askDs,
};

/**
 * Some networks have a DNS server that hides records or does not know newer types. So a record counts as missing
 * only when one of the domain's own name servers says so. Otherwise the answer is "not known".
 */
export function createDnsReader(source: DnsSource = realSource): DnsReader {
  /** Addresses of the servers that are responsible for a name. The owner chooses them, so private addresses are refused. */
  const ownServers = async (name: string): Promise<string[]> => {
    for (let zone = name; zone; zone = zone.includes(".") ? zone.slice(zone.indexOf(".") + 1) : "") {
      const names = await source.ask("NS", zone).catch(() => []);
      if (names.length === 0) continue;
      const addresses = (await Promise.all(names.slice(0, 3).map((server) => source.ask("A", server).catch(() => [])))).flatMap((found) => found.slice(0, 1));
      return addresses.filter((address) => disallowedReason(address) === undefined);
    }
    return [];
  };
  const first = async <T>(servers: string[], question: (server: string) => Promise<T>): Promise<T> => {
    for (const server of servers) {
      try {
        return await question(server);
      } catch {
        // The next server may answer.
      }
    }
    throw new Error("No name server of the domain gave a usable answer.");
  };
  const read = async (type: "TXT" | "MX" | "CAA", name: string): Promise<string[]> => {
    const near = await source.ask(type, name).catch(() => []);
    if (near.length > 0) return near;
    return first(await ownServers(name), async (server) => {
      const own = await source.ask(type, name, server);
      if (own.length === 0 && (await source.ask("CNAME", name, server)).length > 0) throw new Error("The record is kept under another name.");
      return own;
    });
  };
  return {
    txt: (name) => read("TXT", name),
    mx: (name) => read("MX", name),
    caa: (name) => read("CAA", name),
    // The zone above the domain holds this record.
    signed: async (name) => first(await ownServers(name.slice(name.indexOf(".") + 1)), (server) => source.askSigned(name, server)),
  };
}

/** Reads the email and certificate records of the domain that the host belongs to. */
export async function readDnsFacts(host: string, reader: DnsReader): Promise<DnsFacts | { unknown: string }> {
  if (isIP(host)) return { unknown: "The site is used by its number address, which has no such DNS records." };
  const info = suffixInfo(host);
  if (info.shared || info.isSuffixItself) return { unknown: "The domain belongs to your hosting provider, so you cannot change its DNS records." };
  const labels = host.split(".");
  const domain = labels.slice(labels.length - info.suffix.split(".").length - 1).join(".");
  const known = <T>(question: Promise<T>): Promise<T | undefined> => question.catch(() => undefined);
  const starting = (records: string[] | undefined, start: RegExp) => records?.filter((record) => start.test(record));

  // A CAA record of a parent name also counts for the names below it.
  const caa = async (): Promise<boolean> => {
    for (let name = host; name.length >= domain.length; name = name.slice(name.indexOf(".") + 1)) {
      if ((await reader.caa(name)).length > 0) return true;
      if (name === domain) break;
    }
    return false;
  };
  const [mail, txt, policy, certificates, signed] = await Promise.all([known(reader.mx(domain)), known(reader.txt(domain)), known(reader.txt(`_dmarc.${domain}`)), known(caa()), known(reader.signed(domain))]);
  const spf = starting(txt, /^v=spf1(\s|$)/i);
  const dmarc = starting(policy, /^v=DMARC1\s*(;|$)/i);
  return {
    domain,
    ...(mail ? { receivesMail: mail.some((name) => name !== "" && name !== ".") } : {}),
    ...(spf ? { spf } : {}),
    ...(dmarc ? { dmarc } : {}),
    ...(certificates === undefined ? {} : { caa: certificates }),
    ...(signed === undefined ? {} : { signed }),
  };
}
