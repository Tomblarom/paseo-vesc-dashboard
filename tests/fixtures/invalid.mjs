#!/usr/bin/env node
// Synthetic test renderer: emits a garbage line (protocol violation).
process.stdout.write("not-json{{{\n");
process.stdin.resume();
process.stdin.on("end", () => process.exit(0));
setTimeout(() => process.exit(0), 20000).unref();
