import { notFound, requestProjectDeletion } from "@abhay/db";
import { accepted, route } from "#backend/http.ts";
import { getProject } from "#backend/queries.ts";

export const GET = route(async ({ id, db }) => {
  const project = await getProject(db, id);
  if (!project) throw notFound("project");
  return Response.json({ project });
});

export const DELETE = route(async ({ id, db, queue }) => {
  await requestProjectDeletion(db, await queue(), id);
  return accepted({ project: { id } });
});
