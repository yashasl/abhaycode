# Practice websites

Small websites for testing the website check. They run only inside Docker, never on the internet.

| Folder | What it is |
|---|---|
| `clean` | Correct settings. A scan must find nothing that must be fixed. |
| `vulnerable` | Problems that were put there on purpose. `planted.json` lists each one and the check that must find it. |
| `hostile` | Tries to trap, overload or mislead a scanner. |
| `shop-app` | A real Express app with its code. `planted-links.json` lists the line that causes each problem. |

Each of the first three servers needs only Node. It reads `key.pem` and `cert.pem` from its own folder, listens on ports 80 and 443,
and writes every request to `/tmp/log`, so a test can see what the scanner really did.
The key in the vulnerable site is made up and works nowhere. It is put together when the server starts, so no
secret scanner reports this repository.
