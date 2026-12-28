import { dismissSiteFinding } from "@abhay/db";
import { readBody, route } from "#backend/http.ts";
import { dismissSchema } from "#backend/requests.ts";

export const POST = route(async ({ request, id, db }) => {
  const { reason } = await readBody(request, dismissSchema);
  return Response.json({ finding: await dismissSiteFinding(db, id, reason) });
});
