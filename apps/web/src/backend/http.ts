import { AbhayError, publicErrorMessage } from "@abhay/core";
import type { Database, JobQueue } from "@abhay/db";
import { z } from "zod";
import { getDatabase, getQueue } from "./connections.ts";
import { isLocalHost, isOwnOrigin } from "./origin.ts";

const MAX_BODY = 64 * 1024;
const idSchema = z.uuid();

interface Context {
  request: Request;
  id: string;
  db: Database;
  queue: () => Promise<JobQueue>;
}

const errorResponse = (error: AbhayError): Response => Response.json({ error: { code: error.code, message: error.message } }, { status: error.httpStatus });

/** Wraps every API function: checks where the request comes from and gives all errors one format. */
export function route(handler: (context: Context) => Promise<Response>) {
  return async (request: Request, options?: { params: Promise<{ id?: string }> }): Promise<Response> => {
    try {
      const allowed = request.method === "GET" ? isLocalHost(request.headers.get("host")) : isOwnOrigin(request.headers);
      if (!allowed) throw new AbhayError("forbidden_origin", "This request did not come from the Abhay web app.");
      const params = await options?.params;
      const id = params?.id ?? "";
      if (params && !idSchema.safeParse(id).success) throw new AbhayError("not_found", "The record was not found.");
      return await handler({ request, id, db: getDatabase(), queue: getQueue });
    } catch (error) {
      if (error instanceof AbhayError) return errorResponse(error);
      // Only the kind of error is logged. Messages could contain project content.
      console.error(`Request failed: ${error instanceof Error ? error.name : "unknown"}`);
      return errorResponse(new AbhayError("internal_error", publicErrorMessage(error)));
    }
  };
}

/** Reads and checks a JSON body. */
export async function readBody<T>(request: Request, schema: z.ZodType<T, unknown>): Promise<T> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new AbhayError("invalid_input", "Send the request as JSON.");
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) throw new AbhayError("invalid_input", "The request is too large.");
  const text = await request.text();
  if (text.length > MAX_BODY) throw new AbhayError("invalid_input", "The request is too large.");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new AbhayError("invalid_input", "The request is not valid JSON.");
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return parsed.data;
  const [issue] = parsed.error.issues;
  throw new AbhayError("invalid_input", issue ? `${issue.path.join(".") || "Request"}: ${issue.message}` : "The request is not valid.");
}

/** For slow work: the answer has the id of a record to check for progress. */
export const accepted = (body: object): Response => Response.json(body, { status: 202 });
