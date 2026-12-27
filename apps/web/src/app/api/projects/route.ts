import { addProject } from "@abhay/db";
import { parseRepositoryUrl } from "@abhay/github/url";
import { readBody, route } from "#backend/http.ts";
import { newProjectSchema } from "#backend/requests.ts";

export const POST = route(async ({ request, db }) => {
  const body = await readBody(request, newProjectSchema);
  const { project, added } = await addProject(db, "sample" in body ? { kind: "sample" } : { kind: "github", ...parseRepositoryUrl(body.repositoryUrl) });
  return Response.json({ project }, { status: added ? 201 : 200 });
});
