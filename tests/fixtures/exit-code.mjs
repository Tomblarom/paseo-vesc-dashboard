#!/usr/bin/env node
// Synthetic test renderer: hello frame, then an unexpected exit (disconnect).
const hello = {
  tag: "hello",
  pid: process.pid,
  argv: process.argv.slice(2),
  env: { ...process.env },
};
process.stdout.write(
  `${JSON.stringify({ type: "frame", jpeg: Buffer.from(JSON.stringify(hello)).toString("base64") })}\n`,
);
// stdin keeps the loop alive so the delayed exit fires instead of exiting 0.
process.stdin.resume();
setTimeout(() => process.exit(3), 50);
