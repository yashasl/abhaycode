import cors from "cors";
import express from "express";
import account from "./account.js";
import products from "./products.js";

export function createApp() {
  const app = express();

  app.use((_request, response, next) => {
    response.setHeader("Referrer-Policy", "unsafe-url");
    next();
  });
  app.use(
    cors({
      origin: true,
      credentials: true,
    }),
  );
  app.use(express.static("public"));
  app.use("/account", account);
  app.use("/products", products);

  app.get("/", (_request, response) => {
    response.send(
      '<!doctype html><html><head><title>Shop</title><script src="/js/jquery.min.js"></script><script src="/js/pay.js"></script></head>' +
        '<body><h1>Shop</h1><a href="/products/7">Tea</a> <a href="/account">Account</a></body></html>',
    );
  });
  return app;
}
