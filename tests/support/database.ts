import { execFileSync } from "node:child_process";
import path from "node:path";
import { REPOSITORY_ROOT } from "@abhay/core/node";
import pg from "pg";

const SERVER = process.env.ABHAY_TEST_DATABASE_SERVER ?? "postgresql://abhay:abhay@127.0.0.1:5433";

/** The address of a database that a test created, for another process of the same test. */
export const testDatabaseUrl = (name: `abhay_test_${string}`): string => `${SERVER}/${name}`;

/** Creates an empty database for one test run. Never touches the normal "abhay" database. */
export async function createTestDatabase(name: string): Promise<{ url: string; drop: () => Promise<void> }> {
  if (!/^abhay_test_[a-z0-9_]+$/.test(name)) throw new Error("Not a test database name");
  const admin = async (sql: string) => {
    const client = new pg.Client({ connectionString: `${SERVER}/postgres` });
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  };
  const drop = () => admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await drop();
  await admin(`CREATE DATABASE ${name}`);
  const url = `${SERVER}/${name}`;
  execFileSync("npx", ["prisma", "migrate", "deploy"], { cwd: path.join(REPOSITORY_ROOT, "packages/db"), env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  return { url, drop };
}
