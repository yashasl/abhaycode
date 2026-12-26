import { requestPullRequest } from "@abhay/db";
import { accepted, readBody, route } from "#backend/http.ts";
import { pullRequestSchema } from "#backend/requests.ts";

export const POST = route(async ({ request, id, db, queue }) => {
  await readBody(request, pullRequestSchema);
  return accepted({ pullRequest: await requestPullRequest(db, await queue(), id) });
});
