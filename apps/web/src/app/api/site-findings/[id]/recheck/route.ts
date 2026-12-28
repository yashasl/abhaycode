import { requestRecheck } from "@abhay/db";
import { accepted, route } from "#backend/http.ts";

export const POST = route(async ({ id, db, queue }) => accepted({ scan: await requestRecheck(db, await queue(), id) }));
