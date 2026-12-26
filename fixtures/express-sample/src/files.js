import { execFile, exec } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Router } from "express";

export const files = Router();

const FOLDER = path.join(import.meta.dirname, "..", "public");

// Return a text file from the public folder.
files.get("/read", async (req, res) => {
  try {
    const text = await readFile(path.join(FOLDER, req.query.name), "utf8");
    res.type("text/plain").send(text);
  } catch {
    res.status(404).json({ error: "File not found" });
  }
});

// Count the lines of a file in the public folder.
files.get("/count", (req, res) => {
  exec(`wc -l ${req.query.name}`, { cwd: FOLDER }, (error, stdout) => {
    if (error) return res.status(400).json({ error: "Could not count lines" });
    res.json({ lines: Number.parseInt(stdout, 10) });
  });
});

// The safe way to run a program: fixed arguments and no shell.
files.get("/list", (_req, res) => {
  execFile("ls", [FOLDER], (error, stdout) => {
    if (error) return res.status(500).json({ error: "Could not list files" });
    res.json(stdout.trim().split("\n"));
  });
});
