import { z } from "zod";

/**
 * What the downloader reports from inside the scan container. It holds no page bodies, no cookie values
 * and no values from addresses. Everything in it was written by the website, so it is never trusted.
 */
const text = z.string().max(20_000);
const address = z.string().max(3000);

const pageSchema = z.object({
  address,
  status: z.number().int().min(100).max(999),
  html: z.boolean(),
  headers: z.record(z.string().max(100), z.array(text).max(20)),
  cookies: z.array(z.object({ name: z.string().max(200), secure: z.boolean(), httpOnly: z.boolean(), sameSite: z.string().max(50).optional() })).max(100),
  location: address.optional(),
  /** Name of the saved file, such as "page-001.html". */
  file: z.string().regex(/^page-\d{3}\.html$/).optional(),
  metaPolicies: z.array(text).max(20),
  generator: z.string().max(200).optional(),
  passwordField: z.boolean(),
  /** Scripts from other hosts. Only their addresses are used. */
  outsideScripts: z.array(z.object({ address, integrity: z.boolean() })).max(500),
  /** Scripts, styles and frames that are loaded without encryption. */
  insecureParts: z.array(address).max(500),
});
export type SitePage = z.infer<typeof pageSchema>;

const answerSchema = z.object({ address, status: z.number().int().min(0).max(999), location: address.optional() });

export const siteReportSchema = z.object({
  pages: z.array(pageSchema).max(1000),
  scripts: z.array(z.object({ address, file: z.string().regex(/^script-\d{3}\.js$/), complete: z.boolean() })).max(1000),
  skipped: z.array(z.object({ address, reason: z.string().max(200) })).max(500),
  skippedPages: z.number().int().nonnegative(),
  /** The same start page over the other scheme: http for an https site, and the reverse. */
  otherScheme: answerSchema.optional(),
  cors: z.array(z.object({ address, status: z.number().int().min(0).max(999), allowOrigin: z.string().max(1000).optional(), allowCredentials: z.boolean() })).max(20),
  securityTxt: z.enum(["good", "missing", "expired", "incomplete"]).optional(),
  /** Scripts whose source map can be downloaded. Nothing is kept from the map. */
  sourceMaps: z.array(address).max(100),
  sourceMapsTried: z.number().int().nonnegative(),
  requests: z.number().int().nonnegative(),
  normalMs: z.number().optional(),
  stopReason: z.string().max(300).optional(),
});
export type SiteReport = z.infer<typeof siteReportSchema>;

export const libraryReportSchema = z
  .array(
    z.object({
      source: z.string().max(3000),
      component: z.string().min(1).max(200),
      version: z.string().max(200),
      problems: z
        .array(z.object({ severity: z.enum(["critical", "high", "medium", "low"]).catch("low"), summary: z.string().max(5000), cves: z.array(z.string().max(50)).max(50), below: z.string().max(100).optional() }))
        .max(500),
    }),
  )
  .max(5000);
export type LibraryReport = z.infer<typeof libraryReportSchema>;

/** The made-up website that the CORS check pretends to be. ".invalid" can never exist. */
export const MADE_UP_ORIGIN = "https://abhay-check.invalid";
