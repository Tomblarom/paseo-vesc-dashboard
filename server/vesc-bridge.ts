import { spawnProcess } from "@getpaseo/plugin/server";
import type { ChildProcess } from "node:child_process";
import { access, constants, stat } from "node:fs/promises";
import { minimalChildEnv } from "./child-env";

// Absolute socat locations, so no PATH lookup is involved. Overridable per
// call for synthetic tests.
export const SOCAT_CANDIDATES = ["/usr/bin/socat", "/usr/local/bin/socat", "/bin/socat"];
// socat -d -d startup line, e.g. "… listening on AF=2 127.0.0.1:45678".
const LISTEN_LINE = /listening on AF=2 127\.0\.0\.1:(\d+)/;
const BRIDGE_STDERR_TAIL = 2048;
const DEFAULT_LISTEN_TIMEOUT_MS = 5000;

export interface VescBridgeOptions {
  device: string;
  tmpHome: string;
  socatPath?: string;
  listenTimeoutMs?: number;
  termMs?: number;
  killMs?: number;
  onUnexpectedExit?: (message: string) => void;
}

export interface VescBridge {
  port: number;
  child: ChildProcess;
  stop: () => Promise<void>;
}

export async function resolveSocatPath(explicit?: string): Promise<string> {
  const candidates = explicit ? [explicit] : SOCAT_CANDIDATES;
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Keep looking.
    }
  }
  if (explicit) throw new Error(`socat not found: ${explicit}.`);
  throw new Error(
    `socat not found on the daemon host (looked in ${SOCAT_CANDIDATES.join(", ")}). ` +
      "Install socat to use Connect VESC.",
  );
}

/**
 * Start a supervised single-owner serial bridge: one socat process listens on
 * an OS-selected loopback port (TCP4-LISTEN:0, no fork) and relays exactly one
 * connection to the host-configured character device. The port is read from
 * socat's own startup line, so there is no port reservation race and no
 * readiness dial that would itself open the serial device. The renderer dials
 * the port once per start, so repeat connects always get a fresh listener
 * instead of relying on a stale one-shot bridge. The bridge dies with its
 * preview session. The device path comes only from host settings, never from
 * panel input.
 */
export async function startVescBridge(options: VescBridgeOptions): Promise<VescBridge> {
  const device = options.device.trim();
  const deviceError = await checkDevice(device);
  if (deviceError) throw new Error(deviceError);
  const socat = await resolveSocatPath(options.socatPath);

  const child = spawnProcess(
    socat,
    ["-d", "-d", "TCP4-LISTEN:0,bind=127.0.0.1,reuseaddr", `OPEN:${device},rawer,echo=0,b115200`],
    { stdio: ["ignore", "pipe", "pipe"], cwd: options.tmpHome, env: minimalChildEnv(options.tmpHome) },
  );
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-BRIDGE_STDERR_TAIL);
  });
  child.stderr?.on("error", () => {});
  child.stdout?.on("error", () => {});
  child.stdout?.resume();
  const port = await waitListenPort(child, () => stderr, options.listenTimeoutMs ?? DEFAULT_LISTEN_TIMEOUT_MS)
    .catch(async (error: unknown) => {
      const message = `Could not start the VESC bridge for ${device} ` +
        `(${shortMessage(error)}).${stderrHint(stderr)}`;
      await terminate(child, options.termMs ?? 2000, options.killMs ?? 2000);
      throw new Error(message);
    });

  let expected = false;
  const reportUnexpected = (detail: string) => {
    if (!expected) options.onUnexpectedExit?.(`VESC bridge disconnected (${detail}).${stderrHint(stderr)}`);
  };
  child.once("close", (code) => reportUnexpected(`exit code ${code ?? "?"}`));
  child.once("error", () => reportUnexpected("process error"));
  return {
    port,
    child,
    stop: async () => {
      expected = true;
      await terminate(child, options.termMs ?? 2000, options.killMs ?? 2000);
    },
  };
}

async function checkDevice(device: string): Promise<string | undefined> {
  if (device === "") {
    return "No VESC device configured. Set it in Settings → VESC Dashboard.";
  }
  if (!device.startsWith("/") || /[\0,:!]/.test(device)) {
    return `VESC device must be an absolute device path: ${device}.`;
  }
  let info;
  try {
    info = await stat(device);
  } catch {
    return `VESC device not found: ${device}. Check Settings → VESC Dashboard.`;
  }
  if (!info.isCharacterDevice()) return `VESC device is not a character device: ${device}.`;
  return undefined;
}

/** Read the OS-selected loopback port from socat's startup line. */
function waitListenPort(
  child: ChildProcess,
  readStderr: () => string,
  timeoutMs: number,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("timed out waiting for the listen line"));
    }, Math.max(0, timeoutMs));
    timer.unref();
    const cleanup = () => {
      clearTimeout(timer);
      child.stderr?.off("data", onData);
      child.off("close", onClose);
      child.off("error", onError);
    };
    const onData = () => {
      const match = LISTEN_LINE.exec(readStderr());
      if (match) {
        const port = Number(match[1]);
        if (Number.isInteger(port) && port > 0 && port <= 65535) {
          cleanup();
          resolve(port);
        }
      }
    };
    const onClose = (code: number | null) => {
      cleanup();
      reject(new Error(`bridge exited (code ${code ?? "?"}) before listening`));
    };
    const onError = () => {
      cleanup();
      reject(new Error("bridge process error before listening"));
    };
    // The line may already have arrived before the listeners attached.
    onData();
    child.stderr?.on("data", onData);
    child.once("close", onClose);
    child.once("error", onError);
  });
}

async function terminate(child: ChildProcess, termMs: number, killMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    return;
  }
  if (await waitForClose(child, termMs)) return;
  try {
    child.kill("SIGKILL");
  } catch {
    return;
  }
  await waitForClose(child, killMs);
}

function waitForClose(child: ChildProcess, ms: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off("close", onClose);
      resolve(false);
    }, Math.max(0, ms));
    timer.unref();
    const onClose = () => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once("close", onClose);
  });
}

function stderrHint(stderr: string): string {
  const lines = stderr.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const last = lines[lines.length - 1] ?? "";
  if (last === "") return "";
  const hint = last.length > 160 ? `${last.slice(0, 160)}...` : last;
  return ` Last bridge output: ${hint}`;
}

function shortMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const cleaned = text.replace(/\s+/g, " ").trim();
  return cleaned.slice(0, 160) || "unknown error";
}
