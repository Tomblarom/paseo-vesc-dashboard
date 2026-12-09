#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
import { spawn } from "node:child_process";
import { constants, existsSync, accessSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const local = dirname(here);
const renderer = join(here, "paseo-vesc-dashboard-qt");
const transport = process.argv.slice(2);
const controlFd = 3;

function emitError(message) {
  process.stdout.write(JSON.stringify({ type: "error", message }) + "\n");
}

function findBubblewrap() {
  for (const path of [join(here, "bwrap"), "/usr/bin/bwrap", "/usr/local/bin/bwrap"]) {
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch {
      // Keep looking in the known locations.
    }
  }
}

async function connectBridge(port) {
  return new Promise((resolve, reject) => {
    const bridge = createConnection({ host: "127.0.0.1", port });
    bridge.pause();
    bridge.setTimeout(1600, () => bridge.destroy(new Error("timeout")));
    bridge.on("error", reject);
    bridge.once("connect", () => {
      bridge.setTimeout(0);
      resolve(bridge);
    });
  });
}

const bubblewrap = findBubblewrap();
let bridge;
let child;
let stopped = false;

function stop() {
  stopped = true;
  bridge?.destroy();
  // Bubblewrap kills and reaps the entire PID namespace when it exits.
  child?.kill("SIGTERM");
}

async function run() {
  // The optional --demo and --cockpit flags are forwarded untouched.
  const withoutCockpit = transport.at(-1) === "--cockpit" ? transport.slice(0, -1) : transport;
  const base = withoutCockpit.at(-1) === "--demo" ? withoutCockpit.slice(0, -1) : withoutCockpit;
  const simulate = base.length === 1 && base[0] === "--simulate";
  const port = Number(base[1]);
  if (!simulate && (base.length !== 2 || base[0] !== "--tcp-port" ||
      !/^\d+$/.test(base[1]) || port < 1024 || port > 65535)) {
    throw new Error("Select a simulator or a valid IPv4 loopback port.");
  }
  if (!bubblewrap || !existsSync(renderer)) {
    throw new Error("The Qt preview requires a built renderer and Bubblewrap on the daemon.");
  }

  const args = [
    "--unshare-all", "--unshare-user", "--disable-userns", "--die-with-parent", "--new-session",
    "--clearenv", "--ro-bind", "/usr/lib", "/usr/lib",
    "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
    "--ro-bind-try", "/usr/lib64", "/usr/lib64",
    "--ro-bind-try", "/etc/fonts", "/etc/fonts",
    "--ro-bind-try", "/usr/share/fonts", "/usr/share/fonts",
    "--ro-bind-try", "/usr/share/fontconfig", "/usr/share/fontconfig",
    "--dev", "/dev", "--tmpfs", "/tmp", "--dir", "/tmp/session",
    "--perms", "0700", "--dir", "/tmp/session/run", "--chdir", "/tmp/session",
    "--setenv", "HOME", "/tmp/session", "--setenv", "TMPDIR", "/tmp",
    "--setenv", "XDG_RUNTIME_DIR", "/tmp/session/run",
    "--setenv", "QT_QPA_PLATFORM", "offscreen", "--setenv", "QT_QUICK_BACKEND", "software",
    "--setenv", "QML_DISABLE_DISK_CACHE", "1", "--setenv", "LANG", "C.UTF-8",
    "--ro-bind", renderer, "/renderer",
  ];
  const qmlOverlay = join(local, "runtime-qml");
  if (existsSync(qmlOverlay)) {
    args.push("--ro-bind", qmlOverlay, "/extra-qml", "--setenv", "QML2_IMPORT_PATH", "/extra-qml");
  }
  const rendererArgs = [...transport];
  const simulationQml = process.env.VESC_PREVIEW_QML_FILE;
  if (simulate && simulationQml) {
    if (!isAbsolute(simulationQml)) throw new Error("Simulation QML requires an absolute host path.");
    args.push("--ro-bind", simulationQml, "/preview-source.qml");
    rendererArgs.push("--simulation-qml", "/preview-source.qml");
  }
  if (!simulate) {
    try {
      bridge = await connectBridge(port);
    } catch {
      throw new Error("Could not connect to the VESC bridge. Check the loopback port and close any other connection.");
    }
    args.push("--setenv", "VESC_PREVIEW_CONNECTED_SOCKET", "1");
  }
  if (stopped) {
    bridge?.destroy();
    return;
  }

  // The sandbox has its own network, with only the selected TCP descriptor
  // inherited as stdin. The separate control descriptor carries viewport
  // updates and pointer events from the parent-side stdin.
  child = spawn(bubblewrap, [...args, "--", "/renderer", ...rendererArgs], {
    stdio: [bridge ?? "ignore", "inherit", "ignore", "pipe"],
  });
  bridge?.destroy();
  const controls = child.stdio[controlFd];
  controls.on("error", () => {
    process.stdin.unpipe(controls);
    child.kill("SIGTERM");
  });
  process.stdin.pipe(controls);
  await new Promise((resolve, reject) => {
    child.once("error", () => reject(new Error("Could not start the Qt preview sandbox.")));
    child.once("close", (code) => {
      process.exitCode = stopped ? 0 : (code ?? 1);
      resolve();
    });
  });
}

process.stdin.once("end", stop).resume();
process.stdin.once("error", stop);
process.once("SIGTERM", stop);
process.once("SIGINT", stop);

try {
  await run();
} catch (error) {
  if (!stopped) {
    emitError(error.message);
    process.exitCode = 1;
  }
} finally {
  process.stdin.pause();
}
