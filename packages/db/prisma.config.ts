import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Creating the client needs no database, so a missing setting is not an error here.
  datasource: { url: process.env.DATABASE_URL ?? "" },
});
