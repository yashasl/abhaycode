import { Router } from "express";

const router = Router();

router.get("/:id", (request, response) => {
  const id = Number(request.params.id);
  response.send(
    `<!doctype html><html><head><title>Product ${id}</title><script src="http://old.example.net/counter.js"></script></head><body><h1>Product ${id}</h1></body></html>`,
  );
});

export default router;
