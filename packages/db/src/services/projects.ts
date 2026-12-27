import { AbhayError } from "@abhay/core";
import { type Database, isDuplicate, type Transaction } from "../client.ts";
import type { Project } from "../generated/client.ts";
import type { JobQueue } from "../queue.ts";
import { audit } from "./audit.ts";

export type NewProject = { kind: "sample" } | { kind: "github"; owner: string; name: string; url: string };

export const notFound = (what: string): AbhayError => new AbhayError("not_found", `The ${what} was not found.`);

/** Finds a project that is not being deleted. */
export async function activeProject(db: Database | Transaction, id: string): Promise<Project> {
  const project = await db.project.findUnique({ where: { id } });
  if (!project) throw notFound("project");
  if (project.deletingAt) throw new AbhayError("conflict", "The project is being deleted.");
  return project;
}

/** Adds a project, or gives the one that was added before with the same address. */
export async function addProject(db: Database, input: NewProject): Promise<{ project: Project; added: boolean }> {
  const data =
    input.kind === "sample"
      ? { kind: input.kind, name: "Sample project", sourceKey: "sample" }
      : { kind: input.kind, name: `${input.owner}/${input.name}`, sourceKey: input.url.toLowerCase(), repositoryUrl: input.url };
  try {
    return await db.$transaction(async (tx) => {
      const project = await tx.project.create({ data });
      await audit(tx, project.id, "project_added");
      return { project, added: true };
    });
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    const { id } = await db.project.findUniqueOrThrow({ where: { sourceKey: data.sourceKey }, select: { id: true } });
    return { project: await activeProject(db, id), added: false };
  }
}

/** Marks the project. The worker stops running jobs, removes files and containers, and deletes the records last. */
export async function requestProjectDeletion(db: Database, queue: JobQueue, id: string): Promise<void> {
  const { count } = await db.project.updateMany({ where: { id, deletingAt: null }, data: { deletingAt: new Date() } });
  if (count === 0 && !(await db.project.findUnique({ where: { id } }))) throw notFound("project");
  await queue.send("delete-project", id);
}
