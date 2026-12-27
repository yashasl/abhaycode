// One example per rule that the other samples do not cover. Used only by the scanner tests.
app.post("/login", async (req, res) => { // expect: login-without-limit
  const user = await User.findOne(req.body); // expect: nosql-injection
  res.cookie("sid", user.id, { httpOnly: false }); // expect: insecure-cookie
});
app.get("/proxy", async (req, res) => {
  const reply = await fetch(req.query.url); // expect: server-side-request-forgery
  const axiosReply = axios({ url: req.query.target }); // expect: server-side-request-forgery
  res.send(req.query.message); // expect: reflected-xss-direct
  const html = `<p>${req.query.title}</p>`;
  res.send(html); // expect: reflected-xss
});
app.get("/search", (req, res) => {
  const match = new RegExp(req.query.q); // expect: regex-injection
  res.json(items.filter((item) => match.test(item)));
});
app.use(cors({ origin: true, credentials: true })); // expect: cors-any-origin-with-credentials
const profile = Object.assign({}, req.body); // expect: prototype-pollution
await User.create(req.body); // expect: mass-assignment
multer({ dest: "uploads" }); // expect: unsafe-multer-upload
const claimsFromUnverifiedToken = jwt.decode(req.headers.authorization); // expect: jwt-decode-unverified
ejs.render(req.body.template); // expect: unsafe-template-rendering
serialize.unserialize(req.body.payload); // expect: unsafe-node-serialization
await User.collection.find({ $where: req.query.where }); // expect: nosql-where-injection
const outputPath = path.join(extractDir, entry.fileName); // expect: zip-slip
res.send(error.stack); // expect: error-stack-exposed
window.postMessage(payload, "*"); // expect: postmessage-wildcard-origin
libxmljs.parseXml(req.body.xml, { noent: true }); // expect: xml-external-entities
if (apiToken === expectedToken) allowRequest(); // expect: secret-constant-time-comparison
if (req.query.token !== process.env.WEBHOOK_TOKEN) refuseRequest(); // expect: secret-constant-time-comparison
bcrypt.hash(password, 8); // expect: weak-bcrypt-rounds
const cipher = crypto.createCipheriv("aes-128-ecb", key, null); // expect: weak-cipher
const session = jwt.sign({ id: 1 }, "example-signing-key"); // expect: hardcoded-jwt-secret
const claims = jwt.verify(input, key, { algorithms: ["none"] }); // expect: jwt-none-algorithm
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // expect: tls-verification-disabled
element.innerHTML = window.location.hash; // expect: dangerous-inner-html
element.innerHTML = comment; // expect: dangerous-inner-html
fetch("/comment").then((r) => r.json()).then((data) => {
  element.innerHTML = data.text; // expect: dangerous-inner-html
});
eval(req.query.x); // nosemgrep expect: code-injection
