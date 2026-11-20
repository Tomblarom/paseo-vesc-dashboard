import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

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
  cond: () => boolean,
  timeoutMs: number,
  label: string,
): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
