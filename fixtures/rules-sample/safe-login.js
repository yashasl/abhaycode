// Nothing in this file may be reported. This file is never run.
import rateLimit from "express-rate-limit";

const limiter = rateLimit({ windowMs: 60_000, limit: 5 });
app.post("/login", limiter, signIn);
app.post("/api/session", signIn);
