import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SOCAT_CANDIDATES,
  startVescBridge,
} from "../server/vesc-bridge";
import {
  echoRoundtrip,
  installFixture,
  portOpen,
  readFakeSocat,
  waitFor,
} from "./helpers";

const HAS_SOCAT = SOCAT_CANDIDATES.some((candidate) => existsSync(candidate));

async function fixtureArgv(fixture: string): Promise<string[]> {
  return (await readFakeSocat(fixture)).argv;
}

test("bridge listens on an OS port with single-connection socat argv", async () => {
  const socat = await installFixture("fake-socat.mjs");
  const tmpHome = await mkdtemp(join(tmpdir(), "vesc-bridge-"));
  const bridge = await startVescBridge({ device: "/dev/null", tmpHome, socatPath: socat });
  try {
    assert.ok(bridge.port > 0 && bridge.port <= 65535);
    assert.deepEqual(await fixtureArgv(socat), [
      "-d",
      "-d",
      `TCP4-LISTEN:0,bind=127.0.0.1,reuseaddr`,
      "OPEN:/dev/null,rawer,echo=0,b115200",
    ]);
    assert.equal(await echoRoundtrip(bridge.port, "vesc-ping-123"), "vesc-ping-123");
  } finally {
    await bridge.stop();
    await rm(tmpHome, { recursive: true, force: true });
  }
});

test("bridge stop closes the listener and is idempotent", async () => {
  const socat = await installFixture("fake-socat.mjs");
  const tmpHome = await mkdtemp(join(tmpdir(), "vesc-bridge-"));
  const bridge = await startVescBridge({ device: "/dev/null", tmpHome, socatPath: socat });
  assert.equal(bridge.child.exitCode, null);
  assert.equal(bridge.child.signalCode, null);
  await bridge.stop();
  await bridge.stop();
  await waitFor(
    () => bridge.child.exitCode !== null || bridge.child.signalCode !== null,
    5000,
    "bridge reap",
  );
  assert.equal(await portOpen(bridge.port), false);
  await rm(tmpHome, { recursive: true, force: true });
});

test("bridge reports unexpected exits", async () => {
  const socat = await installFixture("fake-socat.mjs");
  const tmpHome = await mkdtemp(join(tmpdir(), "vesc-bridge-"));
  let reported = "";
  const bridge = await startVescBridge({
    device: "/dev/null",
    tmpHome,
    socatPath: socat,
    onUnexpectedExit: (message) => {
      reported = message;
    },
  });
  try {
    bridge.child.kill("SIGKILL");
    await waitFor(() => reported !== "", 5000, "unexpected exit report");
    assert.match(reported, /VESC bridge disconnected/);
  } finally {
    await bridge.stop();
    await rm(tmpHome, { recursive: true, force: true });
  }
});

test("bridge validates the host-configured device", async () => {
  const socat = await installFixture("fake-socat.mjs");
  const tmpHome = await mkdtemp(join(tmpdir(), "vesc-bridge-"));
  const regular = join(tmpHome, "regular");
  await writeFile(regular, "x");
  try {
    await assert.rejects(
      startVescBridge({ device: "", tmpHome, socatPath: socat }),
      /No VESC device configured/,
    );
    await assert.rejects(
      startVescBridge({ device: "/nonexistent/vesc-0", tmpHome, socatPath: socat }),
      /VESC device not found/,
    );
    await assert.rejects(
      startVescBridge({ device: regular, tmpHome, socatPath: socat }),
      /not a character device/,
    );
    await assert.rejects(
      startVescBridge({ device: "relative/path", tmpHome, socatPath: socat }),
      /absolute device path/,
    );
    await assert.rejects(
      startVescBridge({ device: "/dev/tty,ACM0", tmpHome, socatPath: socat }),
      /absolute device path/,
    );
  } finally {
    await rm(tmpHome, { recursive: true, force: true });
  }
});

test("bridge reports missing socat and listen failures", async () => {
  const tmpHome = await mkdtemp(join(tmpdir(), "vesc-bridge-"));
  try {
    await assert.rejects(
      startVescBridge({ device: "/dev/null", tmpHome, socatPath: "/nonexistent/socat" }),
      /socat not found/,
    );
    const failing = await installFixture("exit-code.mjs");
    await assert.rejects(
      startVescBridge({ device: "/dev/null", tmpHome, socatPath: failing }),
      /Could not start the VESC bridge/,
    );
  } finally {
    await rm(tmpHome, { recursive: true, force: true });
  }
});

test("real socat relays a PTY device to loopback TCP", { skip: !HAS_SOCAT, timeout: 30000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "vesc-pty-"));
  const peerLink = join(dir, "peer");
  const socatBin = SOCAT_CANDIDATES.find((candidate) => existsSync(candidate));
  assert.ok(socatBin);
  // Synthetic VESC stand-in: a PTY whose far end echoes, like a serial peer.
  const peer = spawn(socatBin, [`PTY,link=${peerLink},raw,echo=0`, "EXEC:cat"], {
    stdio: "ignore",
  });
  const tmpHome = await mkdtemp(join(tmpdir(), "vesc-bridge-"));
  try {
    await waitFor(() => existsSync(peerLink), 10000, "PTY peer link");
    const bridge = await startVescBridge({ device: peerLink, tmpHome });
    try {
      assert.equal(await echoRoundtrip(bridge.port, "vesc-ping-123"), "vesc-ping-123");
    } finally {
      await bridge.stop();
    }
    assert.equal(await portOpen(bridge.port), false);
  } finally {
    peer.kill("SIGKILL");
    await rm(tmpHome, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  }
});
