#!/usr/bin/env node
// Synthetic test renderer: hello frame, then a terminal error event after a
// short delay so the hello frame stays observable.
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
setTimeout(() => {
  process.stdout.write(
    `${JSON.stringify({ type: "error", message: "Synthetic renderer failure." })}\n`,
  );
}, 300);
process.stdin.on("end", () => process.exit(0));
setTimeout(() => process.exit(0), 20000).unref();
