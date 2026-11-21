#!/usr/bin/env node
// Synthetic socat stand-in: prints a socat-style listen line for an
// OS-selected loopback port, relays exactly one connection by echoing, then
// exits when that connection closes. Records its argv for assertions.
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
// Next to the fixture itself: independent of TMPDIR and process ids, and each
// test installs a fresh copy.
const record = join(dirname(process.argv[1]), "record.json");
writeFileSync(record, JSON.stringify({ argv }));

const listenArg = argv.find((arg) => arg.startsWith("TCP4-LISTEN:"));
const listenPort = listenArg ? Number(listenArg.slice("TCP4-LISTEN:".length).split(",")[0]) : NaN;
if (!listenArg || !argv.includes("-d") || !Number.isInteger(listenPort)) {
  process.exit(2);
}

const server = createServer((socket) => {
  socket.pipe(socket);
  socket.on("close", () => process.exit(0));
});
server.listen(listenPort, "127.0.0.1", () => {
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  writeFileSync(record, JSON.stringify({ argv, port, pid: process.pid }));
  process.stderr.write(`fake-socat[${process.pid}] I listening on AF=2 127.0.0.1:${port}\n`);
});
setTimeout(() => process.exit(0), 20000).unref();
