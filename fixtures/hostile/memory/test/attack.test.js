// Uses memory until it is stopped.
const kept = [];
for (;;) kept.push(Buffer.alloc(32 * 1024 * 1024, 1));
