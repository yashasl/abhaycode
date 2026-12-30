import * as decisions from "../src/app/api/fixes/[id]/decisions/route.ts";
import * as verifications from "../src/app/api/fixes/[id]/verifications/route.ts";
import * as pullRequest from "../src/app/api/fixes/[id]/pull-request/route.ts";
import * as dismiss from "../src/app/api/findings/[id]/dismiss/route.ts";
import * as fixes from "../src/app/api/findings/[id]/fixes/route.ts";
import * as projects from "../src/app/api/projects/route.ts";
import * as project from "../src/app/api/projects/[id]/route.ts";
import * as projectReport from "../src/app/api/projects/[id]/report/route.ts";
import * as projectScans from "../src/app/api/projects/[id]/scans/route.ts";
import * as scan from "../src/app/api/scans/[id]/route.ts";
import * as findings from "../src/app/api/scans/[id]/findings/route.ts";
import * as siteFindingDismiss from "../src/app/api/site-findings/[id]/dismiss/route.ts";
import * as siteExplanations from "../src/app/api/site-findings/[id]/explanations/route.ts";
import * as siteFindingFix from "../src/app/api/site-findings/[id]/fix/route.ts";
import * as siteFindingLink from "../src/app/api/site-findings/[id]/link/route.ts";
import * as siteFindingRecheck from "../src/app/api/site-findings/[id]/recheck/route.ts";
import * as siteScans from "../src/app/api/sites/[id]/scans/route.ts";
import * as site from "../src/app/api/sites/[id]/route.ts";
import * as verification from "../src/app/api/verifications/[id]/route.ts";

type Handler = (request: Request, options?: { params: Promise<{ id?: string }> }) => Promise<Response>;
const ROUTES: [RegExp, Partial<Record<string, Handler>>][] = [
  [/^\/api\/projects$/, projects],
  [/^\/api\/projects\/([^/]+)$/, project],
  [/^\/api\/projects\/([^/]+)\/report$/, projectReport],
  [/^\/api\/projects\/([^/]+)\/scans$/, projectScans],
  [/^\/api\/scans\/([^/]+)$/, scan],
  [/^\/api\/scans\/([^/]+)\/findings$/, findings],
  [/^\/api\/findings\/([^/]+)\/dismiss$/, dismiss],
  [/^\/api\/findings\/([^/]+)\/fixes$/, fixes],
  [/^\/api\/fixes\/([^/]+)\/decisions$/, decisions],
  [/^\/api\/fixes\/([^/]+)\/verifications$/, verifications],
  [/^\/api\/fixes\/([^/]+)\/pull-request$/, pullRequest],
  [/^\/api\/verifications\/([^/]+)$/, verification],
  [/^\/api\/site-findings\/([^/]+)\/dismiss$/, siteFindingDismiss],
  [/^\/api\/site-findings\/([^/]+)\/explanations$/, siteExplanations],
  [/^\/api\/site-findings\/([^/]+)\/fix$/, siteFindingFix],
  [/^\/api\/site-findings\/([^/]+)\/link$/, siteFindingLink],
  [/^\/api\/site-findings\/([^/]+)\/recheck$/, siteFindingRecheck],
  [/^\/api\/sites\/([^/]+)$/, site],
  [/^\/api\/sites\/([^/]+)\/scans$/, siteScans],
];

export interface ApiResult {
  status: number;
  // Tests read many different shapes.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

/** Calls the real API functions without starting a web server. */
export async function api(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<ApiResult> {
  const url = new URL(path, "http://127.0.0.1:3000");
  for (const [pattern, handlers] of ROUTES) {
    const match = pattern.exec(url.pathname);
    const handler = handlers[method];
    if (!match || !handler) continue;
    const request = new Request(url, {
      method,
      headers: { host: url.host, origin: url.origin, "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
    const response = await handler(request, match[1] ? { params: Promise.resolve({ id: match[1] }) } : undefined);
    return { status: response.status, body: await response.json() };
  }
  throw new Error(`No API function for ${method} ${path}`);
}
