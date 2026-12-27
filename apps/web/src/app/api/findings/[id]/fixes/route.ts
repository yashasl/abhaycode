import { requestFix } from "@abhay/db";
import { getAiProvider } from "#backend/connections.ts";
import { accepted, readBody, route } from "#backend/http.ts";
import { fixRequestSchema } from "#backend/requests.ts";

export const POST = route(async ({ request, id, db, queue }) => {
  const { consent } = await readBody(request, fixRequestSchema);
  return accepted({ fixRequest: await requestFix(db, await queue(), id, { consent, provider: getAiProvider().name }) });
});
