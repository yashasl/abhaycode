import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { codeMapSchema, linkToCode, matchRoute, type SiteEvidence } from "@abhay/core";
import { expect, it } from "vitest";
import { nextRoute, readCodeMap } from "../src/index.ts";

async function link(files: Record<string, string>, check: string, evidence: SiteEvidence = {}, title = "T") {
  const root = await mkdtemp(path.join(tmpdir(), "abhay-map-"));
  try {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), text);
    }
    const map = codeMapSchema.parse(await readCodeMap(root));
    const { strength, place } = linkToCode({ check, title, evidence }, map, []);
    return `${strength} ${place ? `${place.file}:${place.startLine}` : "-"}`;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
const header = (name: string, value: string): SiteEvidence => ({ address: "/", headers: [{ name, value }] });

it("finds the place of a header in Express, with and without Helmet", async () => {
  const plain = 'const express = require("express");\n\nconst app = express();\nconst api = express.Router();\n';
  expect(await link({ "server.js": plain }, "csp")).toBe("likely server.js:3");
  expect(await link({ "server.js": plain, "test/server.js": plain, "node_modules/x/index.js": plain }, "csp")).toBe("likely server.js:3");
  expect(await link({ "server.js": plain, "admin.js": plain }, "csp")).toBe("no_match -");
  const helmet = 'import helmet from "helmet";\nimport express from "express";\nconst app = express();\napp.use(helmet({\n  contentSecurityPolicy: false,\n  referrerPolicy: { policy: "unsafe-url" },\n}));\n';
  expect(await link({ "app.mjs": helmet }, "csp")).toBe("confirmed app.mjs:5");
  expect(await link({ "app.mjs": helmet }, "referrer", header("referrer-policy", "unsafe-url"))).toBe("confirmed app.mjs:6");
  expect(await link({ "app.mjs": helmet }, "framing")).toBe("likely app.mjs:4");
  // The website sends a value that this code does not set.
  expect(await link({ "server.js": plain }, "referrer", header("referrer-policy", "unsafe-url"))).toBe("no_match -");
});

it("finds the place of a header in Next.js and in the files of hosting providers", async () => {
  const next = 'import type { NextConfig } from "next";\n\nconst config: NextConfig = {\n  reactStrictMode: true,\n};\nexport default config;\n';
  expect(await link({ "next.config.ts": next }, "hsts")).toBe("likely next.config.ts:3");
  const headers = 'module.exports = {\n  productionBrowserSourceMaps: true,\n  async headers() {\n    return [{ source: "/:path*", headers: [\n      { key: "X-Frame-Options", value: "ALLOWALL" },\n    ] }];\n  },\n};\n';
  expect(await link({ "next.config.js": headers }, "csp")).toBe("likely next.config.js:3");
  expect(await link({ "next.config.js": headers }, "framing", header("x-frame-options", "allowall"))).toBe("confirmed next.config.js:5");
  expect(await link({ "next.config.js": headers }, "source_maps")).toBe("confirmed next.config.js:2");
  expect(await link({ "vercel.json": '{\n  "headers": [{ "source": "/(.*)", "headers": [\n    { "key": "Referrer-Policy", "value": "unsafe-url" }\n  ] }]\n}\n' }, "referrer", header("referrer-policy", "unsafe-url"))).toBe("confirmed vercel.json:3");
  const netlify = '[build]\n  publish = "site"\n\n[[headers]]\n  for = "/*"\n  [headers.values]\n    X-Frame-Options = "ALLOWALL"\n';
  expect(await link({ "netlify.toml": netlify }, "framing", header("x-frame-options", "ALLOWALL"))).toBe("confirmed netlify.toml:7");
  expect(await link({ "netlify.toml": netlify }, "csp")).toBe("likely netlify.toml:4");
});

it("finds cookies and the setting for other websites", async () => {
  const cookie = (name: string): SiteEvidence => ({ address: "/", extract: `${name}: Secure no, HttpOnly no, SameSite not set` });
  const code = 'import express from "express";\nimport session from "express-session";\nconst LOGIN = "login_token";\nconst app = express();\napp.use(session({ secret: process.env.S }));\napp.get("/a", (req, res) => {\n  res.cookie(LOGIN, "x");\n  res.setHeader("Set-Cookie", [`theme=${req.query.t}; Path=/`]);\n});\n';
  expect(await link({ "app.js": code }, "cookies", cookie("login_token"))).toBe("confirmed app.js:7");
  expect(await link({ "app.js": code }, "cookies", cookie("theme"))).toBe("confirmed app.js:8");
  expect(await link({ "app.js": code }, "cookies", cookie("connect.sid"))).toBe("confirmed app.js:5");
  expect(await link({ "app.js": code }, "cookies", cookie("other"))).toBe("no_match -");
  expect(await link({ "app/api/login/route.ts": 'import { cookies } from "next/headers";\nexport async function POST() {\n  (await cookies()).set("sid", "x");\n}\n' }, "cookies", cookie("sid"))).toBe("confirmed app/api/login/route.ts:3");
  expect(await link({ "app.js": 'app.use((req, res, next) => {\n  res.setHeader("Access-Control-Allow-Origin", req.headers.origin);\n  next();\n});\n' }, "cors")).toBe("confirmed app.js:2");
  expect(await link({ "app.js": 'import cors from "cors";\napp.use(cors({ origin: ["https://a.example"], credentials: true }));\n' }, "cors")).toBe("no_match -");
});

it("finds libraries by their version, also as a copied file", async () => {
  const lock = JSON.stringify({ packages: { "": {}, "node_modules/jquery": { version: "3.4.0" } } }, null, 2);
  const at: SiteEvidence = { address: "/js/jquery.js" };
  expect(await link({ "package-lock.json": lock }, "libraries", at, "jquery 3.4.0 has 2 known problems")).toBe("confirmed package-lock.json:4");
  expect(await link({ "package-lock.json": lock }, "libraries", at, "jquery 1.12.4 has a known problem")).toBe("likely package-lock.json:4");
  expect(await link({ "package-lock.json": lock, "public/js/jquery.js": "x" }, "libraries", at, "jquery 1.12.4 has a known problem")).toBe("confirmed public/js/jquery.js:1");
  expect(await link({ "package.json": "{}" }, "libraries", at, "jquery 1.12.4 has a known problem")).toBe("no_match -");
});

it("finds the code that answers an address", async () => {
  const files = {
    "src/index.js": 'const express = require("express");\nconst shop = require("./shop");\nconst app = express();\napp.use("/shop", shop);\napp.get("/shop/new", (q, s) => s.send(""));\n',
    "src/shop.js": 'const router = require("express").Router();\nrouter.get("/:id", (q, s) => s.send(""));\nrouter.post("/:id", (q, s) => s.send(""));\nmodule.exports = router;\n',
  };
  expect(await link(files, "page_content", { address: "/shop/7?x=…", method: "GET" })).toBe("likely src/shop.js:2");
  expect(await link(files, "page_content", { address: "/shop/new", method: "GET" })).toBe("likely src/index.js:5");
  expect(await link(files, "page_content", { address: "/other" })).toBe("no_match -");
  expect(await link({ "src/app/(site)/blog/[slug]/page.tsx": "export default () => null;\n" }, "mixed_content", { address: "/blog/first" })).toBe("likely src/app/(site)/blog/[slug]/page.tsx:1");
  for (const check of ["certificate", "tls", "dmarc", "https"]) expect(await link(files, check, { address: "/shop/7" })).toBe("no_match -");
  expect([nextRoute("app/page.tsx"), nextRoute("pages/index.js"), nextRoute("pages/a/[id].tsx"), nextRoute("pages/_app.tsx"), nextRoute("src/lib/page.ts")]).toEqual(["/", "/", "/a/[id]", undefined, undefined]);
  expect([matchRoute("/a/:id", "/a"), matchRoute("/a/[...rest]", "/a/b/c") > 0, matchRoute("/", "/"), matchRoute("/", "/a")]).toEqual([0, true, 1, 0]);
});

it("reads broken files and very odd names without failing, and hides secrets", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "abhay-map-"));
  try {
    await writeFile(path.join(root, "broken.js"), 'const app = = express((; res.setHeader("X-Frame-Options"');
    await writeFile(path.join(root, "package-lock.json"), "{ not json");
    await writeFile(path.join(root, "app.js"), 'const key = "hidden-value";\nres.setHeader("Referrer-Policy", "hidden-value");\n');
    const map = await readCodeMap(root, (text) => text.replaceAll("hidden-value", "[X]"));
    expect(map.settings.length).toBeGreaterThan(0);
    expect(JSON.stringify(map)).not.toContain("hidden-value");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
