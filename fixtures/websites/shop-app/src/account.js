import { Router } from "express";

const router = Router();

router.get("/", (_request, response) => {
  response.cookie("sessionid", "practice", { path: "/" });
  response.send("<!doctype html><html><head><title>Account</title></head><body><h1>Account</h1></body></html>");
});

export default router;
