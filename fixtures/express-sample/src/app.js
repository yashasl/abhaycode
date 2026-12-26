import express from "express";
import { account } from "./account.js";
import { files } from "./files.js";
import { pages } from "./pages.js";
import { users } from "./users.js";

export function createApp() {
  const app = express();
  app.use("/users", users);
  app.use("/files", files);
  app.use("/pages", pages);
  app.use("/account", account);
  return app;
}
