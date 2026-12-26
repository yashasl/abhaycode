import { notFound } from "@abhay/db";
import { route } from "#backend/http.ts";
import { getScan, listFindings } from "#backend/queries.ts";
import { findingFilterSchema } from "#backend/requests.ts";

export const GET = route(async ({ request, id, db }) => {
  if (!(await getScan(db, id))) throw notFound("scan");
  const filter = findingFilterSchema.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json({ findings: await listFindings(db, id, filter) });
});
