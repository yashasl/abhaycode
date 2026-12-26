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
app.use(cors({ origin: "https://example.com", credentials: true }));
const digest = crypto.createHash("sha256").update(file).digest("hex");
const roll = Math.floor(Math.random() * 6);
const token = crypto.randomUUID();
const signed = jwt.sign({ id: 1 }, process.env.JWT_SECRET);
element.innerHTML = "";
element.textContent = comment;
