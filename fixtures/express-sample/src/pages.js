import { Router } from "express";

export const pages = Router();

// Greet the visitor by name.
pages.get("/hello", (req, res) => {
  res.send("<h1>Hello " + req.query.name + "</h1>");
});

// Send the visitor back to where they came from.
pages.get("/continue", (req, res) => {
  res.redirect(req.query.next);
});
