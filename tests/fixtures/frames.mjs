#!/usr/bin/env node
// Synthetic test renderer: JSON frames (each carries pid/argv/env), then exits
// on stdin EOF.
const base = { pid: process.pid, argv: process.argv.slice(2), env: { ...process.env } };
const frames = [
  { ...base, tag: "hello", n: 0 },
  { ...base, tag: "frame", n: 1 },
  { ...base, tag: "frame", n: 2 },
  { ...base, tag: "frame", n: 3 },
];
for (const payload of frames) {
  process.stdout.write(
    `${JSON.stringify({ type: "frame", jpeg: Buffer.from(JSON.stringify(payload)).toString("base64") })}\n`,
  );
}
process.stdin.resume();
process.stdin.on("end", () => process.exit(0));
setTimeout(() => process.exit(0), 20000).unref();
