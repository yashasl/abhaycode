import { notFound } from "@abhay/db";
import { route } from "#backend/http.ts";
import { getVerification } from "#backend/queries.ts";

export const GET = route(async ({ id, db }) => {
  const verification = await getVerification(db, id);
  if (!verification) throw notFound("verification");
  const { fix, ...rest } = verification;
  return Response.json({ verification: { ...rest, fix: { id: fix.id, status: fix.status, diffHash: fix.diffHash } } });
});
