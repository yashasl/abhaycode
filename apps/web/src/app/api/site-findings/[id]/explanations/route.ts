import { requestSiteExplanation } from "@abhay/db";
import { getAiProvider } from "#backend/connections.ts";
import { accepted, readBody, route } from "#backend/http.ts";
import { siteExplanationSchema } from "#backend/requests.ts";

export const POST = route(async ({ request, id, db, queue }) => {
  const { consent } = await readBody(request, siteExplanationSchema);
  return accepted({ explanation: await requestSiteExplanation(db, await queue(), id, { consent, provider: getAiProvider().name }) });
});
