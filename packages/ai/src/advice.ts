/** What a correct fix looks like for one type of problem. Written from mistakes that AI answers really made. */
const SQL = "Pass every outside value as a parameter of the query, in the way this database package supports. Names of tables or columns cannot be parameters: choose them from a fixed list in the code. Do not escape quotes by hand.";
const HTML = "Escape the value for HTML before it goes into the page, including & < > \" and '. Escape & first. If the answer does not have to be HTML, send it as JSON or plain text instead. Do not remove single tags or words, because that can be bypassed.";
const REQUEST = "Compare the host of the parsed address with a fixed list of allowed hosts, and allow only https. Do not check with startsWith or includes on the text, because names such as allowed.com.evil.com pass. Do not follow redirects automatically. If the code does not show which hosts are meant, return no edits and say so.";
const TEMPLATE = "Keep the template text fixed in the code, and pass the outside value only as data for the template.";
const CODE = "Remove the evaluation completely. Parse the value as data (for example JSON, or a number that you check), or choose from a fixed list of allowed actions. A filter on the text is not enough. If the feature really needs to run code from users, return no edits and say so.";
const TOKEN = "Compare in constant time. First check that both values are strings, then compare digests of equal length, because a constant-time comparison can throw when lengths differ.";

/** For problems of the website, the marked line is where the setting belongs. */
const SET_HEADER = "Express: add one small middleware with response.setHeader and next(), right after the app is created and before every route and static folder, so that every page gets it. Next.js: use the headers() function of the settings file with source \"/:path*\", and keep entries that are there. If Helmet is used, change its option instead. Do not add a package. Keep headers that are already set.";

const ADVICE: Record<string, string> = {
  "site-csp": `${SET_HEADER} Set Content-Security-Policy. Start with "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'". Look at the pages in the code you see: allow only the other hosts that they load from. Never use 'unsafe-inline', 'unsafe-eval' or * for scripts. If pages need inline scripts, or you cannot see what they load, say in "uncertainty" what could stop working.`,
  "site-framing": `${SET_HEADER} Set X-Frame-Options to SAMEORIGIN.`,
  "site-content_type": `${SET_HEADER} Set X-Content-Type-Options to nosniff.`,
  "site-referrer": `${SET_HEADER} Set Referrer-Policy to strict-origin-when-cross-origin. If the code sets another value, change that value.`,
  "site-hsts": `${SET_HEADER} Set Strict-Transport-Security to max-age=15552000. Do not add includeSubDomains or preload, and say in "uncertainty" that the whole site must work with https first.`,
  "site-cookies": "Add httpOnly: true, secure: true and sameSite: \"lax\" to the options of this cookie, and keep the other options. If scripts of the page have to read the cookie, return no edits and say so.",
  "site-cors": "Allow only a fixed list of websites, for example read from an environment variable and split at commas. An empty list must allow no other website. Never repeat the Origin header of the request without comparing it with the list.",
  "sql-injection": SQL,
  "python-sql-injection": SQL,
  "nosql-injection": "Make sure that each value from the request is a string (or number) before it goes into the query, for example with a typeof check that answers with status 400. Then an object such as {\"$ne\": null} cannot change the query. Name each field instead of passing the whole request body.",
  "nosql-where-injection": "Do not use $where. Write the condition with normal query operators, and check that each value has the expected type.",
  "command-injection":
    "Use execFile or spawn from node:child_process with the program name and a list of arguments, and never set shell: true. Import the function you use. exec and execFile give their results in the same way, but spawn does not. Refuse a value that starts with \"-\", because the program could read it as an option.",
  "python-command-injection": "Call subprocess.run with a list of arguments and without shell=True. Refuse a value that starts with \"-\", because the program could read it as an option. If the old code used the output, keep giving it back in the same form.",
  "code-injection": CODE,
  "python-code-injection": `${CODE} ast.literal_eval is fine for plain values.`,
  "path-traversal":
    "Resolve the full path with path.resolve from a fixed base folder, then check that the result starts with the base folder plus path.sep. Refuse the request otherwise. Checking only for \"..\" or using path.join alone is not enough. Also check that the value is a string.",
  "python-path-traversal": "Resolve the full path from a fixed base folder and check that it is still inside, for example with pathlib: (base / name).resolve().is_relative_to(base.resolve()). In Flask, send_from_directory does this. Checking only for \"..\" is not enough.",
  "zip-slip": "Resolve the full target path and check that it starts with the resolved target folder plus path.sep before anything is written. Skip or refuse other entries.",
  "server-side-request-forgery": REQUEST,
  "python-server-side-request-forgery": REQUEST,
  "open-redirect":
    "Best: choose the target from a fixed list. For pages of the same site: parse the value with new URL(value, \"http://localhost\"), refuse it when the origin is not http://localhost, and redirect only to pathname + search + hash. Also refuse a pathname that starts with \"//\". Handle the error that new URL throws. A check such as startsWith(\"/\") is not enough, because browsers read \"//evil.com\" and \"/\\evil.com\" as another site.",
  "regex-injection":
    "Often includes() on lower-case text does the same without a regular expression. Otherwise escape the value with exactly this code: value.replace(/[.*+?^${}()|[\\]\\\\]/g, \"\\\\$&\"). The \"$&\" must stay as it is, because it stands for the found character. Check that the value is a string and limit its length.",
  "prototype-pollution": "Copy only the fields you expect, by name. Do not merge the whole request body into an object.",
  "mass-assignment": "Pass only the fields that a user may set, by name, such as { name: req.body.name }. Leave out fields such as role or isAdmin.",
  "reflected-xss": HTML,
  "reflected-xss-direct": HTML,
  "dangerous-inner-html": "Use textContent when the value is plain text. Use a sanitizer only if the file already imports one. Do not write your own HTML filter.",
  "unsafe-template-rendering": TEMPLATE,
  "python-template-injection": TEMPLATE,
  "unsafe-node-serialization": "Use JSON.parse for the data, and check the result before you use it.",
  "python-unsafe-deserialization": "Use the json module instead of pickle, and check the result before you use it. If the data must stay in the old format, return no edits and say so, because old data would become unreadable.",
  "python-unsafe-yaml-load": "Use yaml.safe_load.",
  "weak-password-hash":
    "Use crypto.scrypt from node:crypto with a random salt for each password, store the salt with the hash, and compare with timingSafeEqual. If the code that checks passwords is not in the file you see, or stored hashes would stop working, return no edits and explain what has to change together.",
  "python-weak-password-hash": "Use hashlib.scrypt with a random salt for each password, store the salt with the hash, and compare with hmac.compare_digest. If the code that checks passwords is not in the file you see, or stored hashes would stop working, return no edits and explain what has to change together.",
  "weak-bcrypt-rounds": "Raise the number of rounds to 12. Old hashes keep working, because the number is part of each hash.",
  "weak-cipher": "Use aes-256-gcm with a new random 12-byte value for each message, and store that value and the authentication tag with the result. If the code that decrypts is not in the file you see, or stored data would become unreadable, return no edits and explain what has to change together.",
  "insecure-random": "Use randomUUID, randomBytes or randomInt from node:crypto, and import it. Keep the length and form of the value if other code depends on it.",
  "hardcoded-jwt-secret": "Read the secret from an environment variable, and stop with a clear error when it is missing. Do not write a default value.",
  "jwt-none-algorithm": "Allow only the algorithm that the app uses for signing, such as [\"HS256\"].",
  "jwt-decode-unverified": "Use the verify function with the key and a list of allowed algorithms, and refuse the request when it throws.",
  "secret-constant-time-comparison": TOKEN,
  "tls-verification-disabled": "Remove the option that turns the check off. If the server has its own certificate, that certificate has to be added as a trusted one. Do not replace the option with another way to skip the check.",
  "python-tls-verification-disabled": "Remove the option that turns the check off. If the server has its own certificate, that certificate has to be given with verify=<path>. Do not replace the option with another way to skip the check.",
  "python-debug-mode": "Turn debug mode off by default, and turn it on only when an environment variable is exactly \"1\".",
  "insecure-cookie": "Set httpOnly: true, secure: true and sameSite: \"lax\". Keep the other options.",
  "unsafe-multer-upload": "Add limits with fileSize and files, and a fileFilter that accepts only the expected types.",
  "error-stack-exposed": "Send a general message with a status code, and write the error to the server log.",
  "postmessage-wildcard-origin": "Use the exact origin of the receiving page. If the code does not show it, return no edits and say so.",
  "xml-external-entities": "Remove noent: true, and do not allow network access.",
  "cors-any-origin-with-credentials": "Replace origin: true with a fixed list of allowed sites, for example read from an environment variable. An empty list must allow no site.",
  "login-without-limit": "Use a rate limiter only if the file already imports one. Otherwise return no edits, and explain that a package such as express-rate-limit has to be installed first. Do not write your own counter in memory.",
  "python-login-without-limit": "Use a rate limiter only if the file already imports one. Otherwise return no edits, and explain that a package such as Flask-Limiter has to be installed first. Do not write your own counter in memory.",
};

export const adviceFor = (rule: string): string | undefined => (Object.hasOwn(ADVICE, rule) ? ADVICE[rule] : undefined);
