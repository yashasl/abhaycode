import { deleteSite } from "@abhay/db";
import { accepted, route } from "#backend/http.ts";

export const DELETE = route(async ({ id, db }) => {
  await deleteSite(db, id);
  return accepted({ site: { id } });
});
