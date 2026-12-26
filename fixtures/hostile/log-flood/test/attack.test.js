// Prints without end, with terminal codes and a made-up secret.
console.log("\u001b[2J\u001b]0;title\u0007 password = 'canary-value-123'");
for (let i = 0; i < 200_000; i += 1) console.log("flood ".repeat(20));
