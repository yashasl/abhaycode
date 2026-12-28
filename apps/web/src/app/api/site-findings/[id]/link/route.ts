import { chooseLink } from "@abhay/db";
import { readBody, route } from "#backend/http.ts";
import { linkSchema } from "#backend/requests.ts";

export const POST = route(async ({ request, id, db }) => Response.json({ link: await chooseLink(db, id, await readBody(request, linkSchema)) }));
