// Fills the disk in a folder that its own user cannot read.
import { chmodSync, mkdirSync, openSync, writeSync } from "node:fs";

mkdirSync("hidden");
const chunk = Buffer.alloc(8 * 1024 * 1024, 1);
const files = Array.from({ length: 50 }, (_, i) => openSync(`hidden/${i}`, "w"));
chmodSync("hidden", 0o000);
for (let i = 0; ; i += 1) writeSync(files[i % files.length], chunk);
