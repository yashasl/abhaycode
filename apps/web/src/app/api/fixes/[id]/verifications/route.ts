import { requestVerification } from "@abhay/db";
import { accepted, route } from "#backend/http.ts";

export const POST = route(async ({ id, db, queue }) => accepted({ verification: await requestVerification(db, await queue(), id) }));
