#!/usr/bin/env node
// Synthetic test renderer: hello frame, then ignores SIGTERM too (SIGKILL fallback).
process.on("SIGTERM", () => {});
const hello = {
  tag: "hello",
  pid: process.pid,
  argv: process.argv.slice(2),
  env: { ...process.env },
};
process.stdout.write(
  `${JSON.stringify({ type: "frame", jpeg: Buffer.from(JSON.stringify(hello)).toString("base64") })}\n`,
);
process.stdin.resume();
// Ref'd keepalive: the process must survive stdin EOF and SIGTERM so the
// manager escalates to SIGKILL.
setInterval(() => {}, 1000);
setTimeout(() => process.exit(0), 20000).unref();
