import { decideFix } from "@abhay/db";
import { accepted, readBody, route } from "#backend/http.ts";
import { decisionSchema } from "#backend/requests.ts";

export const POST = route(async ({ request, id, db, queue }) => {
  const { action, diffHash, comment } = await readBody(request, decisionSchema);
  const result = await decideFix(db, await queue(), id, { action, diffHash, ...(comment ? { comment } : {}) });
  return result.fixRequest ? accepted(result) : Response.json(result);
});
