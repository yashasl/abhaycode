import { notFound } from "@abhay/db";
import { route } from "#backend/http.ts";
import { getSiteScan } from "#backend/queries.ts";

export const GET = route(async ({ id, db }) => {
  const scan = await getSiteScan(db, id);
  if (!scan) throw notFound("scan");
  const { site: _site, ...rest } = scan;
  return Response.json({ scan: rest });
});
