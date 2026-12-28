import { deleteSite, setKeepDays } from "@abhay/db";
import { accepted, readBody, route } from "#backend/http.ts";
import { siteSettingsSchema } from "#backend/requests.ts";

export const PATCH = route(async ({ request, id, db }) => {
  const { keepDays } = await readBody(request, siteSettingsSchema);
  await setKeepDays(db, id, keepDays);
  return Response.json({ site: { id, keepDays } });
});

export const DELETE = route(async ({ id, db }) => {
  await deleteSite(db, id);
  return accepted({ site: { id } });
});
