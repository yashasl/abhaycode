import { requestProofCheck } from "@abhay/db";
import { accepted, route } from "#backend/http.ts";

export const POST = route(async ({ id, db, queue }) => {
  await requestProofCheck(db, await queue(), id);
  return accepted({ proof: { id } });
});
