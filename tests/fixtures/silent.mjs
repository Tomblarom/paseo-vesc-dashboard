#!/usr/bin/env node
// Synthetic test renderer: never emits (startup timeout), exits on stdin EOF.
process.stdin.resume();
process.stdin.on("end", () => process.exit(0));
setTimeout(() => process.exit(0), 20000).unref();
