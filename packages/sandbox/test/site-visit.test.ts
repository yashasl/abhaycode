import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { readPage, readRobots } from "../src/index.ts";
import { findLibraries } from "../src/site-libraries.ts";
import { actionLink, maskAddress, readCookie } from "../src/site-visit.ts";

it("reads links, scripts and settings of a page, and ignores text that only looks like HTML", () => {
  const page = readPage(`<!-- <a href="/comment"> --><base href="/shop/"><META http-equiv="Content-Security-Policy" content="default-src 'self'">
<meta name=generator content='WordPress 5.2'><a href=/one>1</a><A HREF='/two?a=1&amp;b=2'>2</a><script>var x = '<a href="/in-script">';</script>
<script src="/a.js" integrity="sha384-x"></script><script src=//cdn.example/b.js></script><link rel="stylesheet" href="http://x.example/s.css"><link rel=icon href=/i.png>
<iframe src="http://x.example/f"></iframe><input type=PASSWORD><textarea><a href="/in-text"></textarea><a href="/last">`);
  expect(page).toEqual({
    links: ["/one", "/two?a=1&b=2", "/last"], scripts: [{ src: "/a.js", integrity: true }, { src: "//cdn.example/b.js", integrity: false }],
    parts: ["http://x.example/s.css", "http://x.example/f"], metaPolicies: ["default-src 'self'"], generator: "WordPress 5.2", base: "/shop/", passwordField: true,
  });
});

it("reads broken and hostile pages quickly", () => {
  const started = performance.now();
  for (const text of ["<a ".repeat(500_000), "<textarea>".repeat(200_000), `<a href="${"x".repeat(2_000_000)}`, "<!--".repeat(500_000), "<".repeat(2_000_000), "<a a=".repeat(400_000)]) readPage(text);
  expect(performance.now() - started).toBeLessThan(4000);
});

it("follows robots.txt", () => {
  const allowed = readRobots("User-agent: other\nDisallow: /\n\nUser-agent: *\nDisallow: /private # comment\nAllow: /private/open\nDisallow: /*.pdf$\nDisallow:\n");
  expect(["/", "/private/x", "/private/open/x", "/a.pdf", "/a.pdf?x"].map(allowed)).toEqual([true, false, true, false, true]);
  const own = readRobots("User-agent: *\nDisallow: /\nUser-agent: Abhay\nUser-agent: Other\nDisallow: /only\n");
  expect(["/", "/only"].map(own)).toEqual([true, false]);
  expect(readRobots("<html>not found</html>")("/")).toBe(true);
  const started = performance.now();
  readRobots(`User-agent: *\nDisallow: /${"*a".repeat(5000)}b$`)(`/${"a".repeat(5000)}`);
  expect(performance.now() - started).toBeLessThan(500);
});

it("keeps private values out of addresses and cookies", () => {
  expect(maskAddress(new URL("https://a.example/reset?token=abc&x=1#part"), "https://a.example")).toBe("/reset?token=…&x=…");
  expect(maskAddress(new URL("https://b.example/x?token=abc"), "https://a.example")).toBe("https://b.example/x?token=…");
  expect(readCookie("sid=s3cret; Path=/; secure; HttpOnly; SameSite=None")).toEqual({ name: "sid", secure: true, httpOnly: true, sameSite: "None" });
  expect(readCookie("nonsense")).toBeUndefined();
});

it("recognizes links that may do something", () => {
  const action = (path: string) => actionLink(new URL(path, "https://a.example"));
  expect(["/logout", "/user/sign-out", "/cart?add-to-cart=5", "/x?action=delete", "/post/5/delete", "/logout.php"].map(action)).toEqual(Array(6).fill(true));
  expect(["/", "/blog/how-to-delete-files", "/address", "/products?page=2"].map(action)).toEqual(Array(4).fill(false));
});

it("recognizes libraries by their text and by their address", () => {
  const retire = createRequire(import.meta.url)("retire") as Parameters<typeof findLibraries>[0];
  const data = readFileSync(new URL("../../website/data/jsrepository.json", import.meta.url), "utf8");
  const found = findLibraries(retire, data, [{ name: "script-001.js", content: "/*! jQuery v1.12.4 | (c) jQuery Foundation */" }, { name: "script-002.js", content: "/*! jQuery v99.0.0 | */" }], ["https://ajax.googleapis.com/ajax/libs/jquery/1.8.0/jquery.min.js", "https://cdn.example/app.js"]);
  expect(found.map(({ source, component, version, problems }) => [source, component, version, problems.length > 0])).toEqual([
    ["script-001.js", "jquery", "1.12.4", true],
    ["script-002.js", "jquery", "99.0.0", false],
    ["https://ajax.googleapis.com/ajax/libs/jquery/1.8.0/jquery.min.js", "jquery", "1.8.0", true],
  ]);
});
