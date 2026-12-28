import { randomBytes } from "node:crypto";
import type { ProofMethod } from "@abhay/core";
import { type ResolvedTarget, resolveTarget, type Resolver, type Target } from "./target.ts";

export const DNS_CHALLENGE_PREFIX = "_abhay-challenge";
export const PROOF_FILE_PATH = "/.well-known/abhay-verify.txt";
/** Longest the proof file may be. The token is short, so a large answer means something is wrong. */
const MAX_PROOF_BYTES = 1024;

/** A random token of 192 bits, safe to show in a URL or DNS record. */
export function createToken(): string {
  return randomBytes(24).toString("base64url");
}

export const dnsChallengeName = (host: string): string => `${DNS_CHALLENGE_PREFIX}.${host}`;
/** The exact text the user puts in the DNS record. */
export const dnsRecordValue = (token: string): string => `abhay-verify=${token}`;

export interface ProofCheck {
  verified: boolean;
  /** A short message for the user, without anything secret. */
  detail: string;
}

/** One request to a website, already pinned to the checked address. */
export interface FetchResult {
  status: number;
  body: string;
  /** The host of a redirect, if the answer was a redirect. */
  redirectHost?: string;
  truncated: boolean;
}

export interface Fetcher {
  /** Fetches one path from the resolved target. Never follows redirects. */
  fetch(target: ResolvedTarget, path: string, options: { maxBytes: number; timeoutMs: number }): Promise<FetchResult>;
}

export interface Probe extends Resolver, Fetcher {
  /** Returns the TXT records of a name, each already joined into one string. */
  resolveTxt(name: string): Promise<string[]>;
}

/** Checks the DNS proof: a TXT record at the challenge name must hold the token. */
export async function verifyDnsProof(host: string, token: string, probe: Pick<Probe, "resolveTxt">): Promise<ProofCheck> {
  const name = dnsChallengeName(host);
  let records: string[];
  try {
    records = await probe.resolveTxt(name);
  } catch {
    return { verified: false, detail: `No TXT record was found at ${name}. Add it and check again. New records can take a while to appear.` };
  }
  const wanted = dnsRecordValue(token);
  if (records.some((record) => record.trim() === wanted)) return { verified: true, detail: `The DNS record at ${name} matches.` };
  return { verified: false, detail: `A TXT record at ${name} was found, but none matched the expected value. Check that you copied it exactly.` };
}

/**
 * Checks the file proof: the proof file must hold the token, over the exact scheme, host and port,
 * with no redirect to another host. A random path is checked too, so a site that answers 200 to
 * everything cannot pass by accident.
 */
export async function verifyFileProof(target: ResolvedTarget, token: string, probe: Fetcher): Promise<ProofCheck> {
  const options = { maxBytes: MAX_PROOF_BYTES, timeoutMs: 15_000 };
  let main: FetchResult;
  try {
    main = await probe.fetch(target, PROOF_FILE_PATH, options);
  } catch {
    return { verified: false, detail: `The file at ${target.origin}${PROOF_FILE_PATH} could not be reached. Upload it and check again.` };
  }
  if (main.redirectHost && main.redirectHost !== target.host) {
    return { verified: false, detail: "The proof file redirects to another host, so it was not accepted." };
  }
  if (main.status !== 200) return { verified: false, detail: `The proof file returned status ${main.status}. It must return 200 with only the token inside.` };
  if (main.truncated || main.body.trim() !== token) {
    return { verified: false, detail: "The proof file does not contain exactly the token. Put only the token in the file, with nothing else." };
  }
  // A site that returns the token for any path has not proved anything.
  const randomPath = `/.well-known/abhay-verify-${randomBytes(8).toString("hex")}.txt`;
  try {
    const decoy = await probe.fetch(target, randomPath, options);
    if (decoy.status === 200 && decoy.body.trim() === token) {
      return { verified: false, detail: "The site returns the token for addresses that should not exist, so the proof was not accepted." };
    }
  } catch {
    // A failure here is fine: it means the made-up path does not answer, which is what we want.
  }
  return { verified: true, detail: "The proof file matches." };
}

export interface VerifyInput {
  method: ProofMethod;
  target: Target;
  token: string;
  probe: Probe;
}

/** Resolves the target safely, then runs the check for the chosen method. */
export async function verifyProof(input: VerifyInput): Promise<ProofCheck> {
  if (input.method === "dns") return verifyDnsProof(input.target.host, input.token, input.probe);
  const resolved = await resolveTarget(input.target, input.probe);
  return verifyFileProof(resolved, input.token, input.probe);
}
