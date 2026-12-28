import { openCodeFinding } from "@abhay/db";
import { route } from "#backend/http.ts";

/** Opens the finding of the code in which a fix is prepared, reviewed and tested. */
export const POST = route(async ({ id, db }) => Response.json({ finding: await openCodeFinding(db, id) }));
