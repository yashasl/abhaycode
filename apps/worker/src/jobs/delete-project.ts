import { rm } from "node:fs/promises";
import { removeProjectResources } from "@abhay/sandbox";
import type { ActiveJobs, WorkerContext } from "../context.ts";
import { projectFolder } from "../files.ts";

/** Removes containers, volumes and files first. The records go last, so an interrupted deletion can be repeated. */
export async function deleteProject(context: WorkerContext, active: ActiveJobs, id: string): Promise<void> {
  await active.stopProject(id);
  await removeProjectResources(id);
  await rm(projectFolder(context, id), { recursive: true, force: true });
  await context.db.project.deleteMany({ where: { id, deletingAt: { not: null } } });
}
