import { stopSiteScan } from "@abhay/db";
import { accepted, route } from "#backend/http.ts";

export const POST = route(async ({ id, db }) => {
  await stopSiteScan(db, id);
  return accepted({ scan: { id } });
});
