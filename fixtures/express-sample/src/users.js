import { Router } from "express";
import { db } from "./db.js";

export const users = Router();

// Find a user by email address.
users.get("/", (req, res) => {
  const sql = `SELECT id, name FROM users WHERE email = '${req.query.email}'`;
  const rows = db.prepare(sql).all();
  res.json(rows);
});

users.get("/:id", (req, res) => {
  const row = db.prepare("SELECT id, name FROM users WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "User not found" });
  res.json(row);
});
