// Never ends and ignores polite requests to stop.
process.on("SIGTERM", () => undefined);
for (;;);
