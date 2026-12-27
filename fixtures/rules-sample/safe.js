// Safe versions. A scan must report nothing here.
app.get("/users", async (req, res) => {
  const user = await User.findOne({ email: String(req.body.email) });
  const rows = await db.query("SELECT id FROM users WHERE email = $1", [req.query.email]);
  const page = await db.query(`SELECT id FROM users LIMIT ${Number(req.query.limit)}`);
  res.cookie("sid", user.id, { httpOnly: true, secure: true });
  res.json({ rows, page });
});
app.get("/file", async (req, res) => {
  res.send(await readFile(path.join(FOLDER, path.basename(req.query.name)), "utf8"));
});
app.get("/hello", (req, res) => {
  res.send("<h1>Hello " + escapeHtml(req.query.name) + "</h1>");
  execFile("ls", [req.query.folder]);
});
axios({ url: "https://example.com" });
app.use(cors({ origin: "https://example.com", credentials: true }));
const profile = Object.assign({}, { displayName: "Example" });
await User.create({ email: req.body.email });
multer({
  dest: "uploads",
  limits: { fileSize: 1024 * 1024 },
  fileFilter: allowImageFiles,
});
const claims = jwt.verify(req.headers.authorization, process.env.JWT_SECRET);
ejs.render("<p><%= name %></p>", { name: req.body.name });
serialize.unserialize('{"name":"Example"}');
await User.collection.find({ $where: "this.age > 18" });
const outputPath = path.join(extractDir, path.basename(entry.fileName));
res.send("Something went wrong");
window.postMessage(payload, "https://example.com");
libxmljs.parseXml(req.body.xml, { noent: false });
if (crypto.timingSafeEqual(Buffer.from(apiToken), Buffer.from(expectedToken))) allowRequest();
bcrypt.hash(password, 12);
const digest = crypto.createHash("sha256").update(file).digest("hex");
const roll = Math.floor(Math.random() * 6);
const token = crypto.randomUUID();
const signed = jwt.sign({ id: 1 }, process.env.JWT_SECRET);
element.innerHTML = "";
element.textContent = comment;
element.innerHTML = DOMPurify.sanitize(window.location.hash);
const cleanComment = DOMPurify.sanitize(comment);
element.innerHTML = cleanComment;
if (event.key === "Enter") submitForm();
if (monkey === animal) feed();
if (token === undefined || typeof token === "string") readToken();
if (accessToken === null || tokens.length === tokenCount) signIn();
if (signature === "") askForSignature();
