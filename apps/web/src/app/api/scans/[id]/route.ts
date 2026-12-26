import { notFound } from "@abhay/db";
import { route } from "#backend/http.ts";
import { getScan } from "#backend/queries.ts";

export const GET = route(async ({ id, db }) => {
  const scan = await getScan(db, id);
  if (!scan) throw notFound("scan");
  return Response.json({ scan });
});
