import { notFound } from "next/navigation";
import { z } from "zod";
import type { Database } from "@abhay/db";
import { getDatabase } from "./connections.ts";

/** Loads one record for a page, or shows "not found". */
export async function loadRecord<T>(params: Promise<{ id: string }>, query: (db: Database, id: string) => Promise<T | null>): Promise<T> {
  const { id } = await params;
  const record = z.uuid().safeParse(id).success ? await query(getDatabase(), id) : null;
  return record ?? notFound();
}
