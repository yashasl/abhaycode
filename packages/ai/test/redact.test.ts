import { describe, expect, it } from "vitest";
import { isSecretFile, Redactor } from "../src/index.ts";

// Assembled from parts, so scanners do not report this file.
const secrets = {
  github: `ghp_${"a1B2".repeat(9)}`,
  anthropic: `sk-ant-${"x9Y8".repeat(6)}`,
  aws: `AKIA${"ABCD1234".repeat(2)}`,
  jwt: `eyJ${"hbGciOi".repeat(2)}.eyJ${"zdWIiOi".repeat(2)}.${"abc123".repeat(4)}`,
};

describe("redaction", () => {
  it.each([
    ["a GitHub token", `const t = "${secrets.github}";`, secrets.github],
    ["an AI key", `call("${secrets.anthropic}")`, secrets.anthropic],
    ["an AWS key", `id: '${secrets.aws}'`, secrets.aws],
    ["a login token", `x = '${secrets.jwt}'`, secrets.jwt],
    ["a connection string", 'connect("postgres://admin:hunter2@db.internal:5432/app")', "hunter2"],
    ["a password value", 'const dbPassword = "hunter2";', "hunter2"],
    ["a typed value", 'const apiKey: string = "hunter2";', "hunter2"],
    ["an object field", '{ "client_secret": "hunter2" }', "hunter2"],
    ["a fallback value", 'const key = process.env.SESSION_SECRET || "hunter2";', "hunter2"],
    ["a signing key", 'jwt.sign({ id: user.id }, "hunter2-key", { expiresIn: 5 })', "hunter2"],
    ["a setting call", 'app.set("jwtSecret", "hunter2")', "hunter2"],
    ["a Python value", "DB_PASSWORD = 'hunter2'", "hunter2"],
    ["a Python value with a type", 'api_key: Optional[str] = "hunter2"', "hunter2"],
    ["Python bytes", 'SECRET_KEY = b"hunter2"', "hunter2"],
    ["a Python value in three quotes", 'password = """hunter2"""', "hunter2"],
    ["a Python setting", 'app.config["SECRET_KEY"] = "hunter2"', "hunter2"],
    ["a Python argument", 'connect(host="db", password="hunter2")', "hunter2"],
    ["a Python fallback value", 'os.environ.get("KEY", "hunter2")', "hunter2"],
    ["another Python fallback value", "os.getenv('SESSION_SALT', default='hunter2')", "hunter2"],
    ["a Python signing key", 'hmac.new(b"hunter2", body, "sha256")', "hunter2"],
    ["a Python token key", 'jwt.encode({"id": 1}, "hunter2-key", algorithm="HS256")', "hunter2"],
    ["a bearer header", "headers: { x: `Bearer abcdefghij0123456789` }", "abcdefghij0123456789"],
    ["long random text", `x("${"a1b2c3d4".repeat(5)}")`, "a1b2c3d4a1b2"],
  ])("removes %s", (_name, code, secret) => {
    const redactor = new Redactor();
    const { text } = redactor.redact(code);
    expect(text).not.toContain(secret);
    expect(text).toContain("[REDACTED_1]");
    expect(redactor.restore(text)).toBe(code);
  });

  it("removes private keys, even when cut off, and keeps line positions", () => {
    for (const end of ["\n-----END RSA PRIVATE KEY-----\nafter", ""]) {
      const key = `before\n-----BEGIN RSA PRIVATE KEY-----\nMIIabc\nMIIdef${end}`;
      const { text } = new Redactor().redact(key);
      expect(text).not.toContain("MII");
      expect(text.split("\n")).toHaveLength(key.split("\n").length);
    }
  });

  it("keeps ordinary code unchanged", () => {
    const code = 'const sql = `SELECT id FROM users WHERE email = \'${req.query.email}\'`;\nconst token = randomUUID();\nfetch("https://example.com/a/b");\nconst password = req.body.password;';
    expect(new Redactor().redact(code).text).toBe(code);
  });

  it("keeps ordinary Python code unchanged", () => {
    const code = 'name = request.args.get("name", "")\nhost = os.environ.get("HOST", "localhost")\npassword = request.form["password"]\ndigest = hmac.new(key, body, "sha256")\nrows = db.execute(f"SELECT id FROM users WHERE name = \'{name}\'")';
    expect(new Redactor().redact(code).text).toBe(code);
  });

  it("uses one placeholder for one secret", () => {
    const { text } = new Redactor().redact('const password = "hunter2"; const secret = "hunter2"; const token = "other-value";');
    expect(text.match(/\[REDACTED_1\]/g)).toHaveLength(2);
    expect(text).toContain("[REDACTED_2]");
  });

  it("knows files that hold secrets", () => {
    for (const file of [".env", "config/.env.production", "keys/server.pem", "id_rsa", ".npmrc", "credentials.json", "service-account-prod.json"]) expect(isSecretFile(file), file).toBe(true);
    for (const file of ["src/env.js", "src/secretary.js", "keyboard.ts"]) expect(isSecretFile(file), file).toBe(false);
  });
});
