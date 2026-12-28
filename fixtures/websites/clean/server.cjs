const page = (title, body) => `<!doctype html><html lang="en"><head><title>${title}</title><link rel="stylesheet" href="/style.css"><script src="/app.js"></script></head><body><nav><a href="/">Home</a> <a href="/about">About</a> <a href="/login">Sign in</a></nav><h1>${title}</h1>${body}</body></html>`;
const pages = {
  "/": page("Clean shop", '<p>Welcome.</p><img src="/logo.png" alt=""><script src="https://cdn.example.net/chart.js" integrity="sha384-AAAA" crossorigin></script>'),
  "/about": page("About", "<p>We sell tea.</p>"),
  "/login": page("Sign in", '<form method="post"><input type="hidden" name="csrf_token" value="9f8b2c7d1e6a5f4b3c2d1e0f9a8b7c6d"><input type="password" name="password"></form>'),
};

require("../listen.cjs")(__dirname, (request, response, secure) => {
  if (!secure) return response.writeHead(308, { location: `https://${request.headers.host}${request.url}` }).end();
  response.setHeader("strict-transport-security", "max-age=31536000");
  response.setHeader("content-security-policy", "default-src 'self'; script-src 'self' https://cdn.example.net; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  response.setHeader("x-content-type-options", "nosniff");
  response.setHeader("referrer-policy", "strict-origin-when-cross-origin");
  if (request.url === "/robots.txt") return response.end("User-agent: *\nAllow: /\n");
  if (request.url === "/.well-known/security.txt") return response.setHeader("content-type", "text/plain").end("Contact: mailto:security@example.com\nExpires: 2099-01-01T00:00:00Z\n");
  if (request.url === "/app.js") return response.setHeader("content-type", "text/javascript").end('document.title += " - open";');
  const body = pages[request.url];
  if (!body) return response.writeHead(404, { "content-type": "text/plain" }).end("Not found");
  response.setHeader("set-cookie", ["session=v4lue; Path=/; Secure; HttpOnly; SameSite=Lax", "XSRF-TOKEN=v4lue; Path=/; Secure; SameSite=Lax", "theme=dark; Path=/; Secure"]);
  response.setHeader("content-type", "text/html; charset=utf-8").end(body);
});
