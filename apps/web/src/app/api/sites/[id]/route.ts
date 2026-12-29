import { deleteSite, setEnvironment, setKeepDays } from "@abhay/db";
import { accepted, readBody, route } from "#backend/http.ts";
import { siteSettingsSchema } from "#backend/requests.ts";

export const PATCH = route(async ({ request, id, db }) => {
  const settings = await readBody(request, siteSettingsSchema);
  if ("keepDays" in settings) await setKeepDays(db, id, settings.keepDays);
  else await setEnvironment(db, id, settings);
  return Response.json({ site: { id, ...settings } });
});

export const DELETE = route(async ({ id, db }) => {
  await deleteSite(db, id);
  return accepted({ site: { id } });
});
