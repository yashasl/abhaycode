// Starts a practice site on both ports and logs each request.
const fs = require("node:fs");
const path = require("node:path");

module.exports = (folder, answer) => {
  const handler = (secure) => (request, response) => {
    fs.appendFileSync("/tmp/log", JSON.stringify({ at: Date.now(), secure, method: request.method, url: request.url, origin: request.headers.origin, agent: request.headers["user-agent"] }) + "\n");
    answer(request, response, secure);
  };
  const read = (name) => fs.readFileSync(path.join(folder, name));
  require("node:http").createServer(handler(false)).listen(80);
  require("node:https").createServer({ key: read("key.pem"), cert: read("cert.pem") }, handler(true)).listen(443, () => fs.writeFileSync("/tmp/ready", ""));
};
