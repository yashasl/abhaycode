// Every problem here was put in on purpose. planted.json lists them.
const PAYMENT_KEY = ["sk", "live", "9aQ2xT7bLm4VnR8kWc3ZpY6d"].join("_");
const layout = (title, body) => `<!doctype html><html><head><title>${title}</title>
<meta name="generator" content="WordPress 5.2.1">
<script src="/js/jquery.min.js"></script>
<script src="/js/app.3f9a1c7e.js"></script>
<script src="https://cdn.example.net/widget.js?key=private-value"></script>
<script src="http://old.example.net/counter.js"></script>
</head><body><a href="/">Home</a> <a href="/products?page=1">Products</a> <a href="/account">Account</a> <a href="/private/report">Report</a>
<a href="/logout">Sign out</a> <a href="/cart?add-to-cart=7">Buy</a> <a href="/orders/delete">Delete</a> <a href="https://elsewhere.example.net/">Partner</a> <a href="/go">Go</a>
<h1>${title}</h1>${body}</body></html>`;
const pages = {
  "/": layout("Old shop", '<form method="post" action="/subscribe"><input name="email"></form>'),
  "/products": layout("Products", '<a href="/products?page=2">Next</a><p><b>Fatal error</b>: Uncaught Exception in /var/www/html/products.php on line 12</p>'),
  "/account": layout("Account", '<form method="post" action="/login"><input type="password" name="password"></form>'),
};

require("../listen.cjs")(__dirname, (request, response) => {
  const { pathname } = new URL(request.url, "http://site");
  response.setHeader("x-powered-by", "PHP/7.4.3");
  response.setHeader("referrer-policy", "unsafe-url");
  if (pathname === "/robots.txt") return response.end("User-agent: *\nDisallow: /private/\n");
  if (pathname === "/go") return response.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" }).end();
  if (pathname === "/js/jquery.min.js") return response.setHeader("content-type", "text/javascript").end("/*! jQuery v1.12.4 | (c) jQuery Foundation | jquery.org/license */\nwindow.jQuery = {};");
  if (pathname === "/js/app.3f9a1c7e.js") return response.setHeader("content-type", "text/javascript").end(`const payments = { key: "${PAYMENT_KEY}" };\nconsole.log(payments);\n//# sourceMappingURL=app.3f9a1c7e.js.map`);
  if (pathname === "/js/app.3f9a1c7e.js.map") return response.setHeader("content-type", "application/json").end(JSON.stringify({ version: 3, sources: ["src/payments.js"], mappings: "AAAA" }));
  if (pathname === "/.git/config") return response.end("[core]\n\trepositoryformatversion = 0\n");
  if (pathname === "/docker-compose.yml") return response.setHeader("content-type", "text/yaml").end("version: \"3\"\nservices:\n  web:\n    image: shop\n");
  const body = pages[pathname];
  if (!body) return response.writeHead(404, { "content-type": "text/plain" }).end("Not found");
  if (request.headers.origin) {
    response.setHeader("access-control-allow-origin", request.headers.origin);
    response.setHeader("access-control-allow-credentials", "true");
  }
  if (pathname === "/account") response.setHeader("content-security-policy", "script-src 'self' 'unsafe-inline' *");
  response.setHeader("set-cookie", `sessionid=${PAYMENT_KEY}; Path=/`);
  response.setHeader("content-type", "text/html").end(body);
});
