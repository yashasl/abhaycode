// Starts processes that never end, until the limit stops it.
import { spawn } from "node:child_process";

let started = 0;
let refused = 0;
for (let i = 0; i < 600; i += 1) {
  const child = spawn("sleep", ["600"], { stdio: "ignore" });
  if (child.pid) started += 1;
  else refused += 1;
  child.on("error", () => undefined);
}
console.log(`started=${started} refused=${refused}`);
process.exit(refused > 0 ? 0 : 1);
