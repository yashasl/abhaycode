import { addSite, createDatabase, createProof, type Database, recordProofResult } from "@abhay/db";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestDatabase } from "../../../tests/support/database.ts";
import { api } from "./api.ts";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Database;
let siteId: string;

beforeAll(async () => {
  database = await createTestDatabase("abhay_test_staging");
  process.env.DATABASE_URL = database.url;
  db = createDatabase(database.url);
  const { id } = await db.project.create({ data: { kind: "github", name: "Shop", sourceKey: "https://github.com/owner/shop" } });
  siteId = (await addSite(db, { projectId: id, address: "https://copy.example.com" })).site.id;
  await recordProofResult(db, (await createProof(db, siteId, "file")).id, { verified: true, detail: "" });
});
afterAll(async () => {
  await db.$disconnect();
  await database.drop();
});

it("marks a staging copy only with the statement, and can take it back", async () => {
  const url = `/api/sites/${siteId}`;
  for (const body of [{ environment: "staging" }, { environment: "staging", confirmed: false }, { environment: "staging", confirmed: "yes" }, { environment: "test" }, { environment: "production", keepDays: 7 }, {}]) expect((await api("PATCH", url, body)).status).toBe(400);
  expect((await db.site.findUniqueOrThrow({ where: { id: siteId } })).stagingConfirmedAt).toBeNull();
  expect((await api("PATCH", url, { environment: "staging", confirmed: true })).status).toBe(200);
  expect(await db.site.findUniqueOrThrow({ where: { id: siteId } })).toMatchObject({ environment: "staging", stagingConfirmedAt: expect.any(Date) });
  expect((await api("PATCH", url, { environment: "production" })).status).toBe(200);
  expect(await db.site.findUniqueOrThrow({ where: { id: siteId } })).toMatchObject({ environment: "production", stagingConfirmedAt: null });
});

it("offers no way to start active tests", async () => {
  await api("PATCH", `/api/sites/${siteId}`, { environment: "staging", confirmed: true });
  for (const level of ["active", "active_changes"]) {
    const refused = await api("POST", `/api/sites/${siteId}/scans`, { level, confirmed: true });
    expect(refused).toMatchObject({ status: 400, body: { error: { message: expect.stringContaining("not available yet") } } });
    expect((await api("POST", `/api/sites/${siteId}/scans`, { level, confirmed: true, changesConfirmed: true })).status).toBe(400);
  }
  expect(await db.siteScan.count()).toBe(0);
});
