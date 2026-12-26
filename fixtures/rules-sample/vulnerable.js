// One example per rule that the other samples do not cover. Used only by the scanner tests.
app.post("/login", async (req, res) => {
  const user = await User.findOne(req.body); // expect: nosql-injection
  res.cookie("sid", user.id, { httpOnly: false }); // expect: insecure-cookie
});
app.get("/proxy", async (req, res) => {
  const reply = await fetch(req.query.url); // expect: server-side-request-forgery
  const html = `<p>${req.query.title}</p>`;
  res.send(html); // expect: reflected-xss
});
app.get("/search", (req, res) => {
  const match = new RegExp(req.query.q); // expect: regex-injection
  res.json(items.filter((item) => match.test(item)));
});
app.use(cors({ origin: true, credentials: true })); // expect: cors-any-origin-with-credentials
const cipher = crypto.createCipheriv("aes-128-ecb", key, null); // expect: weak-cipher
const session = jwt.sign({ id: 1 }, "example-signing-key"); // expect: hardcoded-jwt-secret
const claims = jwt.verify(input, key, { algorithms: ["none"] }); // expect: jwt-none-algorithm
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // expect: tls-verification-disabled
element.innerHTML = comment; // expect: dangerous-inner-html
eval(req.query.x); // nosemgrep expect: code-injection
