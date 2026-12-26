import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../../../tests/support/database.ts";
import { api } from "./api.ts";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
beforeAll(async () => {
  database = await createTestDatabase("abhay_test_requests");
  process.env.DATABASE_URL = database.url;
});
afterAll(() => database.drop());

describe("request checks", () => {
  const sample = { sample: true };
  it.each([
    ["another website", { origin: "https://evil.example" }],
    ["another local port", { origin: "http://127.0.0.1:9999" }],
    ["no origin", { origin: "" }],
    ["a hostile name for this computer", { host: "evil.example:3000", origin: "http://evil.example:3000" }],
  ])("refuses changes from %s", async (_name, headers) => {
    expect(await api("POST", "/api/projects", sample, headers)).toMatchObject({ status: 403, body: { error: { code: "forbidden_origin" } } });
  });

  it("refuses reading through another host name", async () => {
    expect((await api("GET", `/api/projects/${crypto.randomUUID()}`, undefined, { host: "evil.example" })).status).toBe(403);
  });

  it.each([
    ["another content type", "{}", { "content-type": "text/plain" }],
    ["broken JSON", "{", {}],
    ["unknown fields", { sample: true, extra: 1 }, {}],
    ["a very large body", { repositoryUrl: "x".repeat(70_000) }, {}],
    ["another website's repository", { repositoryUrl: "https://gitlab.com/a/b" }, {}],
  ])("refuses %s", async (_name, body, headers) => {
    const result = await api("POST", "/api/projects", body, headers as Record<string, string>);
    expect(result.status).toBe(400);
    expect(Object.keys(result.body.error).sort()).toEqual(["code", "message"]);
  });

  it("answers 404 for unknown and invalid ids", async () => {
    for (const id of [crypto.randomUUID(), "1", "' OR 1=1"]) {
      expect((await api("GET", `/api/projects/${encodeURIComponent(id)}`)).status).toBe(404);
      expect((await api("POST", `/api/fixes/${encodeURIComponent(id)}/verifications`)).status).toBe(404);
    }
  });
});
