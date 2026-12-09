#!/usr/bin/env node
// Synthetic test renderer: hello frame, then an oversized frame.
const hello = {
  tag: "hello",
  pid: process.pid,
  argv: process.argv.slice(2),
  env: { ...process.env },
};
process.stdout.write(
  `${JSON.stringify({ type: "frame", jpeg: Buffer.from(JSON.stringify(hello)).toString("base64") })}\n`,
);
process.stdout.write(`${JSON.stringify({ type: "frame", jpeg: "A".repeat(4 * 1024 * 1024 + 4) })}\n`);
process.stdin.resume();
process.stdin.on("end", () => process.exit(0));
setTimeout(() => process.exit(0), 20000).unref();
