import type { Severity } from "./types.ts";

/** The result of one check, and of one finding (which is never "passed" or "could_not_test"). */
export const CHECK_STATES = ["must_fix", "recommended", "information", "passed", "could_not_test"] as const;
export type CheckState = (typeof CHECK_STATES)[number];
export type SiteFindingState = Extract<CheckState, "must_fix" | "recommended" | "information">;

export const CONFIDENCES = ["confirmed", "likely", "needs_checking"] as const;
export type Confidence = (typeof CONFIDENCES)[number];
export const CONFIDENCE_LABELS: Record<Confidence, string> = {
  confirmed: "Confirmed: seen directly on the site",
  likely: "Likely: the signs are clear, but not proof",
  needs_checking: "Needs checking: Abhay cannot tell for sure",
};

export interface SiteCheckInfo {
  title: string;
  what: string;
  why: string;
  fix: string;
  /** Related weakness, as "CWE-…". */
  cwe: string;
  /** Related category of the OWASP Top 10:2025. */
  owasp: string;
}

const ACCESS = "A01:2025 Broken Access Control";
const CONFIG = "A02:2025 Security Misconfiguration";
const SUPPLY = "A03:2025 Software Supply Chain Failures";
const CRYPTO = "A04:2025 Cryptographic Failures";
const INJECTION = "A05:2025 Injection";
const AUTH = "A07:2025 Authentication Failures";
const INTEGRITY = "A08:2025 Software or Data Integrity Failures";

/** Every website check with its built-in explanation, so results are useful without an AI key. */
export const SITE_CHECKS = {
  https: {
    title: "Encrypted connection (HTTPS)",
    what: "Checks that visitors who use the unencrypted http:// address are sent to https://.",
    why: "Without encryption, anyone on the same network can read or change what a visitor sees and types.",
    fix: "Send every http:// address to the same address with https://, using a permanent redirect (301 or 308). Most hosting providers have a setting for this.",
    cwe: "CWE-319",
    owasp: CRYPTO,
  },
  certificate: {
    title: "HTTPS certificate",
    what: "Checks that the certificate belongs to the site, is trusted by browsers and has not expired.",
    why: "With a bad certificate, browsers show visitors a warning, and nobody can be sure that they reached the real site.",
    fix: "Get a new certificate for the exact name of the site. Most hosting providers and Let's Encrypt offer this for free and renew it by themselves.",
    cwe: "CWE-295",
    owasp: CRYPTO,
  },
  tls: {
    title: "Encryption settings",
    what: "Checks which versions of the encryption (TLS) and which methods the server accepts. It does not try to break them.",
    why: "Old versions and weak methods have known faults, which can let an attacker on the network read the traffic.",
    fix: "Allow only TLS 1.2 and TLS 1.3 in the settings of your server or hosting provider. Mozilla's SSL Configuration Generator writes good settings for most servers.",
    cwe: "CWE-326",
    owasp: CRYPTO,
  },
  hsts: {
    title: "Always use HTTPS (HSTS)",
    what: "Checks the Strict-Transport-Security header, which tells browsers to use only HTTPS for this site.",
    why: "Without it, a visitor's first request can still be unencrypted, and an attacker on the network can catch it.",
    fix: "Send the header Strict-Transport-Security: max-age=31536000. Start with a short time, such as one day, to be sure that everything works over HTTPS.",
    cwe: "CWE-319",
    owasp: CRYPTO,
  },
  csp: {
    title: "Content Security Policy",
    what: "Checks the Content-Security-Policy header, which lists where scripts and other content may come from.",
    why: "If an attacker manages to put their own script into a page, a good policy can stop the browser from running it.",
    fix: "Start with Content-Security-Policy-Report-Only to see what would break. Then send a policy such as: default-src 'self'; object-src 'none'; base-uri 'none'. Avoid 'unsafe-inline' for scripts; use nonces or hashes.",
    cwe: "CWE-693",
    owasp: INJECTION,
  },
  framing: {
    title: "Protection against hidden frames",
    what: "Checks whether other websites may show your pages inside theirs.",
    why: "An attacker can put your page invisibly over their own, so visitors click your buttons without knowing it.",
    fix: "Add frame-ancestors 'self' to your Content-Security-Policy, or send the header X-Frame-Options: SAMEORIGIN.",
    cwe: "CWE-1021",
    owasp: CONFIG,
  },
  content_type: {
    title: "No guessing of file types",
    what: "Checks the X-Content-Type-Options header.",
    why: "Without it, a browser may treat an uploaded file as a script, even when the site says it is something else.",
    fix: "Send the header X-Content-Type-Options: nosniff with every answer.",
    cwe: "CWE-693",
    owasp: CONFIG,
  },
  referrer: {
    title: "Addresses shared with other sites",
    what: "Checks the Referrer-Policy header, which decides how much of your page's address other sites get to see.",
    why: "Page addresses can contain private details, such as search words or reset links.",
    fix: "Send the header Referrer-Policy: strict-origin-when-cross-origin.",
    cwe: "CWE-200",
    owasp: CONFIG,
  },
  cookies: {
    title: "Cookie protection",
    what: "Checks the Secure, HttpOnly and SameSite settings of cookies that the site sets for a visitor who is not signed in.",
    why: "A login cookie without these settings is easier to steal or misuse, and it can give access to someone's account.",
    fix: "Set login cookies with Secure, HttpOnly and SameSite=Lax (or Strict).",
    cwe: "CWE-614",
    owasp: AUTH,
  },
  cors: {
    title: "Which other sites can read your data (CORS)",
    what: "Asks a few pages for an answer as if the request came from a made-up website.",
    why: "If the site trusts any website and also allows login cookies, a bad website can read a signed-in visitor's private data.",
    fix: "Allow only a fixed list of websites that you know. Never copy the Origin header of the request into Access-Control-Allow-Origin.",
    cwe: "CWE-942",
    owasp: ACCESS,
  },
  mixed_content: {
    title: "Unencrypted parts in encrypted pages",
    what: "Looks for scripts, styles and frames that an https:// page loads over http://.",
    why: "An attacker on the network can change such a part. Browsers block most of them, so the page may also be broken.",
    fix: "Change the addresses to https://, or host the files yourself.",
    cwe: "CWE-319",
    owasp: CRYPTO,
  },
  integrity: {
    title: "Scripts from other websites",
    what: "Looks for scripts from other hosts that are loaded without an integrity value.",
    why: "If that other host is broken into, its changed script runs on your site with full access to the page.",
    fix: "Host the file yourself, or add integrity and crossorigin to the script tag. Some services change their script often. Then this is not possible, and you decide if you trust them.",
    cwe: "CWE-353",
    owasp: INTEGRITY,
  },
  libraries: {
    title: "Old JavaScript libraries",
    what: "Recognizes known libraries in the site's scripts and compares their versions with a list of known problems.",
    why: "Attackers know these problems too, and can look for sites that still use the old version.",
    fix: "Update the library to the version named in the result or newer, then test your site.",
    cwe: "CWE-1395",
    owasp: SUPPLY,
  },
  secrets: {
    title: "Secret keys in public files",
    what: "Looks for passwords, keys and tokens in the pages and scripts that every visitor can download.",
    why: "Everyone who opens the site can copy such a key and use the service behind it in your name.",
    fix: "First replace the key at the service that issued it, because it must be treated as stolen. Then keep the new key on the server, and never in code that is sent to the browser.",
    cwe: "CWE-798",
    owasp: CRYPTO,
  },
  exposed_files: {
    title: "Private files that everyone can open",
    what: "Asks for about 80 well-known addresses of private files, such as .env, .git and database copies.",
    why: "Such files can hold passwords, source code or customer data. Attackers look for them all the time.",
    fix: "Remove the file from the public folder, or block its address in the server settings. If it held passwords or keys, treat them as stolen and replace them.",
    cwe: "CWE-552",
    owasp: CONFIG,
  },
  source_maps: {
    title: "Original source code of scripts",
    what: "Looks for source maps, which turn packed scripts back into the original code.",
    why: "This is not a problem by itself, but it shows your comments and the structure of your code to everyone.",
    fix: "Turn off source maps for the public build, or upload them only to your error reporting service.",
    cwe: "CWE-540",
    owasp: CONFIG,
  },
  page_content: {
    title: "Signs of problems inside pages",
    what: "Reads the downloaded pages for error messages, personal data, unprotected forms and similar signs.",
    why: "Such signs can show private details, or a place where an attack is easier.",
    fix: "Follow the advice in the result. For errors, show visitors a short message and keep the details in your own log.",
    cwe: "CWE-209",
    owasp: CONFIG,
  },
  end_of_support: {
    title: "Software without security updates",
    what: "Compares version numbers that the site shows with the dates when their security updates end.",
    why: "New security problems in such software are no longer repaired.",
    fix: "Update to a supported version. If your hosting or system provider still repairs the old version itself, you can ignore this.",
    cwe: "CWE-1104",
    owasp: SUPPLY,
  },
  versions: {
    title: "Version numbers shown to everyone",
    what: "Looks for exact version numbers of server software in the site's answers.",
    why: "This is not a problem by itself, but it saves an attacker some work.",
    fix: "Turn off the version in the Server and X-Powered-By headers. Keeping the software up to date matters more.",
    cwe: "CWE-200",
    owasp: CONFIG,
  },
  technologies: {
    title: "Recognized software",
    what: "Lists the software that the start page gives away.",
    why: "This is not a problem. The list helps you to check that everything is still needed and up to date.",
    fix: "Nothing to do, unless the list has something that you do not use any more.",
    cwe: "CWE-200",
    owasp: CONFIG,
  },
  security_txt: {
    title: "Contact for security reports",
    what: "Looks for the file /.well-known/security.txt.",
    why: "Someone who finds a problem on your site can then tell you, and not only others.",
    fix: 'Add the text file /.well-known/security.txt with the lines "Contact: mailto:you@example.com" and "Expires: " with a date within a year.',
    cwe: "CWE-1059",
    owasp: CONFIG,
  },
  spf: {
    title: "Who may send email for your domain (SPF)",
    what: "Checks the DNS record that lists the servers which may send email for your domain.",
    why: "Without it, it is easier to send false email that seems to come from you.",
    fix: 'Add a TXT record with the servers that you use, such as "v=spf1 include:_spf.example.com -all". If the domain never sends email, use "v=spf1 -all".',
    cwe: "CWE-290",
    owasp: CONFIG,
  },
  dmarc: {
    title: "What happens to false email (DMARC)",
    what: "Checks the DNS record that tells other mail servers what to do with false email from your domain.",
    why: "Without it, other servers may deliver false email that uses your name.",
    fix: 'Add a TXT record at _dmarc.<your domain>. Start with "v=DMARC1; p=none; rua=mailto:you@example.com" to get reports, then change p to quarantine or reject.',
    cwe: "CWE-290",
    owasp: CONFIG,
  },
  dkim: {
    title: "Signed email (DKIM)",
    what: "DKIM signs email, so others can see that it was not changed.",
    why: "It works together with SPF and DMARC against false email.",
    fix: "Turn on DKIM in the settings of your email provider.",
    cwe: "CWE-290",
    owasp: CONFIG,
  },
  caa: {
    title: "Who may issue certificates (CAA)",
    what: "Checks the DNS record that lists which companies may issue HTTPS certificates for your domain.",
    why: "It makes it harder for someone else to get a certificate for your site.",
    fix: 'Add a CAA record for the company that issues your certificates, such as 0 issue "letsencrypt.org". Check first which one your hosting provider uses, or renewal can fail.',
    cwe: "CWE-295",
    owasp: CONFIG,
  },
  dnssec: {
    title: "Signed DNS (DNSSEC)",
    what: "Checks whether the DNS answers for your domain are signed.",
    why: "Signed answers cannot be changed on the way to send visitors to a false site.",
    fix: "Turn on DNSSEC at the company where you manage the DNS of your domain, if it offers this. A mistake can make the site unreachable, so follow its guide.",
    cwe: "CWE-345",
    owasp: CONFIG,
  },
} as const satisfies Record<string, SiteCheckInfo>;

export type SiteCheckId = keyof typeof SITE_CHECKS;
export const SITE_CHECK_IDS = Object.keys(SITE_CHECKS) as SiteCheckId[];
export const siteCheckInfo = (id: string): SiteCheckInfo | undefined => (Object.hasOwn(SITE_CHECKS, id) ? SITE_CHECKS[id as SiteCheckId] : undefined);

export interface SiteEvidence {
  /** The address, with values after "?" removed. */
  address?: string;
  method?: string;
  status?: number;
  headers?: { name: string; value: string }[];
  /** A short text without secrets. */
  extract?: string;
  /** On how many checked pages this was seen. */
  pages?: number;
}

export interface SiteFindingResult {
  check: SiteCheckId;
  state: SiteFindingState;
  /** Only for "must_fix" and "recommended". */
  severity?: Severity;
  confidence: Confidence;
  title: string;
  detail: string;
  evidence: SiteEvidence;
  tools: string[];
  /** Stays the same between scans of an unchanged site. */
  fingerprint: string;
  /** Only for secrets: a keyed hash, to recognize the same secret in the code. */
  secretHash?: string;
}

export interface SiteCheckResult {
  check: SiteCheckId;
  state: CheckState;
  tool: string;
  /** Always set for "could_not_test". */
  note?: string;
}

export interface SkippedAddress {
  address: string;
  reason: string;
}

export interface SiteScanResult {
  checks: SiteCheckResult[];
  findings: SiteFindingResult[];
  pagesChecked: number;
  pagesSkipped: number;
  /** The first skipped addresses, with the reason. */
  skipped: SkippedAddress[];
  tools: string[];
  requests: number;
  normalMs?: number;
  /** Set when the scan had to stop before it was finished. */
  stopReason?: string;
}

/** Must be on every results page. */
export const siteResultNotice = (date: string, checked: number, skipped: number): string =>
  `Checked on ${date} with Abhay 2.0. ${checked} ${checked === 1 ? "page" : "pages"} checked, ${skipped} skipped. Automatic checks can miss problems and can be wrong. The site may have changed since then.`;
export const NO_SITE_PROBLEMS = "We found no problems in the checks we ran. This does not mean the site is secure.";
