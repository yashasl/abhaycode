import { addSite } from "@abhay/db";
import { readBody, route } from "#backend/http.ts";
import { newSiteSchema } from "#backend/requests.ts";

export const POST = route(async ({ id, db, request }) => {
  const body = await readBody(request, newSiteSchema);
  const { site, methods } = await addSite(db, { projectId: id, address: body.address, environment: body.environment });
  return Response.json({ site: { id: site.id }, methods });
});
