#!/usr/bin/env node
import { createInterface } from "node:readline";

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
const controls = createInterface({ input: process.stdin });
controls.on("line", (line) => {
  const event = JSON.parse(line);
  const jpeg = Buffer.from(JSON.stringify(event)).toString("base64");
  const size = event.type === "resize" ? {
    width: Math.floor(event.width * (event.pixelRatio ?? 1)),
    height: Math.floor(event.height * (event.pixelRatio ?? 1)),
    logicalWidth: event.width,
    logicalHeight: event.height,
  } : {};
  process.stdout.write(`${JSON.stringify({ type: "frame", jpeg, ...size })}\n`);
});
controls.on("close", () => process.exit(0));
setTimeout(() => process.exit(0), 20000).unref();
