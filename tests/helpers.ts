import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

export interface HelloPayload {
  tag: string;
  pid: number;
  argv: string[];
  env: Record<string, string | undefined>;
}

/**
 * Install a fixture renderer into a temp dir with an absolute node shebang so
 * it runs under the manager's minimal PATH. Tests run from the package root.
 */
export async function installFixture(name: string): Promise<string> {
  const src = await readFile(join(process.cwd(), "tests", "fixtures", name), "utf8");
  const dir = await mkdtemp(join(tmpdir(), "vesc-fixture-"));
  const dest = join(dir, basename(name));
  const body = src.replace(/^#!.*\n/, `#!${process.execPath}\n`);
  await writeFile(dest, body, { mode: 0o755 });
  await chmod(dest, 0o755);
  return dest;
}

export function decodeJpeg<T>(jpeg: string): T {
  return JSON.parse(Buffer.from(jpeg, "base64").toString("utf8")) as T;
}

export async function waitFor(
  cond: () => boolean | Promise<boolean>,
  timeoutMs: number,
  label: string,
): Promise<void> {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

export interface FakeSocatRecord {
  argv: string[];
  port?: number;
  pid?: number;
}

export async function readFakeSocat(fixturePath: string): Promise<FakeSocatRecord> {
  const raw = await readFile(join(dirname(fixturePath), "record.json"), "utf8");
  return JSON.parse(raw) as FakeSocatRecord;
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function echoRoundtrip(port: number, payload: string): Promise<string> {
  const { connect } = await import("node:net");
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("echo roundtrip timed out"));
    }, 5000);
    timer.unref();
    let received = "";
    socket.on("connect", () => socket.write(payload));
    socket.on("data", (chunk: Buffer) => {
      received += chunk.toString("utf8");
      if (received.length >= payload.length) {
        clearTimeout(timer);
        socket.destroy();
        resolve(received);
      }
    });
    socket.on("error", (error: Error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

export async function portOpen(port: number): Promise<boolean> {
  const { connect } = await import("node:net");
  return new Promise((resolve) => {
    const socket = connect({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}
