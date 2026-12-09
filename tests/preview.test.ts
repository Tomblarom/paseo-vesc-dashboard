import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { minimalChildEnv } from "../server/child-env";
import { PreviewManager } from "../server/preview";
import { PREVIEW_MAX_FRAME_BASE64 } from "../shared/preview";
import {
  decodeJpeg,
  installFixture,
  pidAlive,
  portOpen,
  readFakeSocat,
  waitFor,
  type HelloPayload,
} from "./helpers";

const FAST = { startupTimeoutMs: 5000, leaseMs: 30_000, gracefulMs: 500, termMs: 500, killMs: 500 };

async function firstFrame(manager: PreviewManager, owner: string): Promise<HelloPayload> {
  let payload: HelloPayload | undefined;
  await waitFor(
    () => {
      const frame = manager.frame(owner);
      if (frame.jpeg) payload = decodeJpeg<HelloPayload>(frame.jpeg);
      return payload !== undefined;
    },
    5000,
    "first frame",
  );
  assert.ok(payload);
  return payload;
}

test("simulate start streams frames with the contracted argv", async () => {
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({ rendererPath: renderer, ...FAST });
  try {
    const started = await manager.start({ mode: "simulate", owner: "owner-1" });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    assert.equal(started.mode, "simulate");
    assert.equal(started.owner, "owner-1");

    const hello = await firstFrame(manager, "owner-1");
    assert.deepEqual(hello.argv, ["--simulate"]);

    // The fixture emits exactly 4 frames; wait for all before asserting.
    await waitFor(() => manager.status("owner-1").seq === 4, 5000, "all frames");
    const status = manager.status("owner-1");
    assert.equal(status.state, "running");
    assert.equal(status.mode, "simulate");

    // Latest-wins polling: no resend when nothing is newer.
    const current = manager.frame("owner-1", status.seq);
    assert.equal(current.fresh, false);
    assert.equal(current.jpeg, undefined);

    const stopped = await manager.stop("owner-1");
    assert.equal(stopped.stopped, true);
    assert.equal(manager.status().state, "idle");
    await waitFor(() => !pidAlive(hello.pid), 5000, "renderer exit");
  } finally {
    await manager.dispose();
  }
});

test("demo uses the simulator QML and keeps running until an explicit demo stop", async () => {
  const renderer = await installFixture("frames.mjs");
  const checkout = dirname(renderer);
  const qmlPath = join(checkout, "ebike.qml");
  await writeFile(qmlPath, "import QtQuick 2.15\nItem {}\n");
  let now = Date.now();
  const manager = new PreviewManager({
    rendererPath: renderer,
    readTransportSettings: async () => ({ simulationCheckout: checkout, vescDevice: "/missing-device" }),
    ...FAST,
    leaseMs: 100,
    now: () => now,
  });
  try {
    const started = await manager.start({ mode: "demo", owner: "o", cockpit: true });
    assert.ok(started.ok);
    assert.equal(started.leaseUntil, undefined);
    const hello = await firstFrame(manager, "o");
    assert.deepEqual(hello.argv, ["--simulate", "--demo", "--cockpit"]);
    assert.equal(hello.env.VESC_PREVIEW_QML_FILE, await realpath(qmlPath));

    now += 60_000;
    const replacement = await manager.start({ mode: "simulate", owner: "o" });
    assert.ok(!replacement.ok && replacement.reason === "busy");
    assert.equal((await manager.stop("o")).stopped, false);
    assert.equal(manager.status().state, "running");
    assert.equal((await manager.stop("new-panel-owner", true)).stopped, true);
    assert.equal(manager.status().state, "idle");
    await waitFor(() => !pidAlive(hello.pid), 5000, "demo renderer exit");
  } finally {
    await manager.dispose();
  }
});

test("tcp start passes the port through", async () => {
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({ rendererPath: renderer, ...FAST });
  try {
    const started = await manager.start({ mode: "tcp", port: 5555, confirmTcp: true, owner: "o" });
    assert.equal(started.ok, true);
    const hello = await firstFrame(manager, "o");
    assert.deepEqual(hello.argv, ["--tcp-port", "5555"]);
    assert.equal(manager.status("o").port, 5555);
    await manager.stop("o");
  } finally {
    await manager.dispose();
  }
});

test("only the active preview owner can deliver input and resize the framebuffer", async () => {
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({ rendererPath: renderer, ...FAST });
  try {
    const owner = "owner-1";
    const started = await manager.start({ mode: "simulate", owner });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    await waitFor(() => manager.frame(owner).seq === 4, 5000, "initial frames");

    const { startedAt } = started;
    const events = [
      { phase: "press" as const, x: 0.5, y: 0.25 },
      { phase: "release" as const, x: 0.5, y: 0.25 },
      { phase: "key" as const, key: "1" as const },
    ];
    assert.equal(manager.status("observer").owner, undefined);
    assert.equal(manager.pointer({ owner: "observer", startedAt, events }).accepted, false);
    assert.equal(manager.pointer({ owner, startedAt: "previous-run", events }).accepted, false);
    assert.equal(manager.pointer({ owner, startedAt, events }).accepted, true);
    await waitFor(() => manager.frame(owner).seq === 5, 5000, "relayed pointer");
    assert.deepEqual(decodeJpeg(manager.frame(owner).jpeg!), { type: "pointer", events });

    assert.equal(manager.resize({ owner, startedAt, width: 600, height: 900, pixelRatio: 2 }).accepted, true);
    await waitFor(() => manager.frame(owner).seq === 6, 5000, "resized frame");
    const frame = manager.frame(owner, 6);
    assert.deepEqual([frame.width, frame.height, frame.logicalWidth, frame.logicalHeight, frame.fresh],
      [1200, 1800, 600, 900, false]);
  } finally {
    await manager.dispose();
  }
});

test("child gets a minimal explicit environment without inherited secrets", async () => {
  process.env.VESC_TEST_SECRET = "must-not-leak";
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({ rendererPath: renderer, ...FAST });
  try {
    await manager.start({ mode: "simulate", owner: "o" });
    const hello = await firstFrame(manager, "o");
    const keys = Object.keys(hello.env).sort();
    assert.deepEqual(keys, [
      "HOME",
      "PATH",
      "TMPDIR",
      "XDG_CACHE_HOME",
      "XDG_CONFIG_HOME",
      "XDG_DATA_HOME",
      "XDG_RUNTIME_DIR",
    ]);
    assert.equal(hello.env.VESC_TEST_SECRET, undefined);
    assert.equal(hello.env.PATH, minimalChildEnv("/tmp/unused").PATH);
    const pathDirs = (hello.env.PATH ?? "").split(":");
    assert.ok(pathDirs.includes(dirname(process.execPath)));
    assert.ok(pathDirs.includes("/usr/bin"));
    assert.ok(pathDirs.includes("/bin"));
    assert.ok(pathDirs.length <= 4);
    const home = hello.env.HOME;
    assert.ok(home && home.length > 0);
    assert.equal(hello.env.TMPDIR, home);
    assert.equal(hello.env.XDG_RUNTIME_DIR, home);
    await manager.stop("o");
    await assert.rejects(access(home), "temp home must be removed after stop");
  } finally {
    delete process.env.VESC_TEST_SECRET;
    await manager.dispose();
  }
});

test("only one preview at a time; foreign owners get busy", async () => {
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({ rendererPath: renderer, ...FAST });
  try {
    const first = await manager.start({ mode: "simulate", owner: "owner-1" });
    assert.equal(first.ok, true);

    const busy = await manager.start({ mode: "simulate", owner: "owner-2" });
    assert.equal(busy.ok, false);
    if (busy.ok) return;
    assert.equal(busy.reason, "busy");

    const refused = await manager.stop("owner-2");
    assert.equal(refused.stopped, false);
    assert.equal(refused.reason, "busy");

    // Same owner with identical params is idempotent, not a restart.
    const again = await manager.start({ mode: "simulate", owner: "owner-1" });
    assert.equal(again.ok, true);
    if (again.ok && first.ok) assert.equal(again.startedAt, first.startedAt);

    const stopped = await manager.stop("owner-1");
    assert.equal(stopped.stopped, true);
  } finally {
    await manager.dispose();
  }
});

test("expired leases stop the preview and allow takeover", async () => {
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    ...FAST,
    leaseMs: 200,
  });
  try {
    await manager.start({ mode: "simulate", owner: "gone" });
    await firstFrame(manager, "gone");
    await waitFor(() => manager.status().state === "error", 5000, "lease expiry");
    assert.match(manager.status().error ?? "", /lease expired/);

    const takeover = await manager.start({ mode: "simulate", owner: "new-owner" });
    assert.equal(takeover.ok, true);
    await firstFrame(manager, "new-owner");
    await manager.stop("new-owner");
  } finally {
    await manager.dispose();
  }
});

test("frame polling refreshes the lease", async () => {
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    ...FAST,
    leaseMs: 400,
  });
  try {
    await manager.start({ mode: "simulate", owner: "poller" });
    await firstFrame(manager, "poller");
    for (let i = 0; i < 8; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      manager.frame("poller");
    }
    assert.equal(manager.status("poller").state, "running");
    await manager.stop("poller");
  } finally {
    await manager.dispose();
  }
});

test("startup timeout ends a silent renderer", async () => {
  const renderer = await installFixture("silent.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    ...FAST,
    startupTimeoutMs: 200,
  });
  try {
    const started = await manager.start({ mode: "simulate", owner: "o" });
    assert.equal(started.ok, true);
    await waitFor(() => manager.status().state === "error", 5000, "startup timeout");
    assert.match(manager.status().error ?? "", /timed out/);
  } finally {
    await manager.dispose();
  }
});

test("missing renderer reports unavailable and stop clears it", async () => {
  const manager = new PreviewManager({
    rendererPath: "/nonexistent/paseo-vesc-dashboard-renderer",
    ...FAST,
  });
  try {
    const started = await manager.start({ mode: "simulate", owner: "o" });
    assert.equal(started.ok, false);
    if (started.ok) return;
    assert.equal(started.reason, "unavailable");
    assert.match(started.message, /Renderer unavailable/);
    assert.equal(manager.status().state, "error");
    const dismissed = await manager.stop("other-owner");
    assert.equal(dismissed.stopped, true);
    assert.equal(manager.status().state, "idle");
    const idleStop = await manager.stop("o");
    assert.equal(idleStop.stopped, false);
  } finally {
    await manager.dispose();
  }
});

test("renderer error events are terminal", async () => {
  const renderer = await installFixture("error.mjs");
  const manager = new PreviewManager({ rendererPath: renderer, ...FAST });
  let pid = 0;
  try {
    await manager.start({ mode: "simulate", owner: "o" });
    const hello = await firstFrame(manager, "o");
    pid = hello.pid;
    await waitFor(() => manager.status().state === "error", 5000, "terminal error");
    assert.equal(manager.status().error, "Synthetic renderer failure.");
    await waitFor(() => !pidAlive(pid), 5000, "renderer reap");
  } finally {
    await manager.dispose();
  }
});

test("unexpected renderer exit surfaces as disconnect", async () => {
  const renderer = await installFixture("exit-code.mjs");
  const manager = new PreviewManager({ rendererPath: renderer, ...FAST });
  try {
    await manager.start({ mode: "simulate", owner: "o" });
    await waitFor(() => manager.status().state === "error", 5000, "disconnect");
    assert.match(manager.status().error ?? "", /disconnected \(exit code 3\)/);
  } finally {
    await manager.dispose();
  }
});

test("renderer output limits apply to individual lines and the trailing partial line", async (t) => {
  const renderer = await installFixture("silent.mjs");
  const manager = new PreviewManager({ rendererPath: renderer, ...FAST });
  const owner = "o";
  async function rendererOutput() {
    assert.ok((await manager.start({ mode: "simulate", owner })).ok);
    // Deliver an exact chunk through the stdout listener without relying on OS pipe coalescing.
    const stdout = manager["session"]?.child.stdout;
    assert.ok(stdout);
    return stdout;
  }
  try {
    await t.test("two valid frames in one chunk are both accepted", async () => {
      const stdout = await rendererOutput();
      const first = "A".repeat(500 * 1024);
      const second = "B".repeat(500 * 1024);
      const messages = [first, second].map((jpeg) => JSON.stringify({ type: "frame", jpeg }));
      stdout.emit("data", Buffer.from(messages.join("\n") + "\n"));
      const latest = manager.frame(owner);
      assert.equal(latest.state, "running");
      assert.equal(latest.seq, 2);
      assert.ok(latest.jpeg === second, "Expected the second frame to be the latest");
      await manager.stop(owner);
    });

    await t.test("a complete line over the frame limit plus framing is rejected", async () => {
      const stdout = await rendererOutput();
      stdout.emit("data", Buffer.from(" ".repeat(PREVIEW_MAX_FRAME_BASE64 + 4097) + "\n"));
      assert.equal(manager.status().error, "Renderer sent an oversized message.");
    });

    await t.test("an unfinished line is rejected once it exceeds its buffer limit", async () => {
      const stdout = await rendererOutput();
      stdout.emit("data", Buffer.alloc(PREVIEW_MAX_FRAME_BASE64 + 4096 + 64 * 1024, " "));
      assert.equal(manager.status().state, "starting");
      stdout.emit("data", Buffer.from(" "));
      assert.equal(manager.status().error, "Renderer sent an oversized message.");
    });
  } finally {
    await manager.dispose();
  }
});

test("oversize and invalid renderer output fail the session", async () => {
  for (const fixture of ["oversize.mjs", "invalid.mjs"]) {
    const renderer = await installFixture(fixture);
    const manager = new PreviewManager({ rendererPath: renderer, ...FAST });
    try {
      await manager.start({ mode: "simulate", owner: "o" });
      await waitFor(() => manager.status().state === "error", 5000, `${fixture} rejected`);
      assert.match(manager.status().error ?? "", /oversized|invalid/);
    } finally {
      await manager.dispose();
    }
  }
});

test("stdin-ignoring renderer is stopped via SIGTERM", async () => {
  const renderer = await installFixture("ignore-stdin.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    ...FAST,
    gracefulMs: 200,
    termMs: 1000,
    killMs: 500,
  });
  try {
    await manager.start({ mode: "simulate", owner: "o" });
    const hello = await firstFrame(manager, "o");
    await manager.stop("o");
    assert.equal(manager.status().state, "idle");
    await waitFor(() => !pidAlive(hello.pid), 5000, "SIGTERM reap");
  } finally {
    await manager.dispose();
  }
});

test("SIGTERM-ignoring renderer is stopped via SIGKILL", async () => {
  const renderer = await installFixture("ignore-term.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    ...FAST,
    gracefulMs: 200,
    termMs: 200,
    killMs: 1000,
  });
  try {
    await manager.start({ mode: "simulate", owner: "o" });
    const hello = await firstFrame(manager, "o");
    await manager.stop("o");
    assert.equal(manager.status().state, "idle");
    await waitFor(() => !pidAlive(hello.pid), 5000, "SIGKILL reap");
  } finally {
    await manager.dispose();
  }
});

function vescSettings(vescDevice: string) {
  return { vescDevice, simulationCheckout: "" };
}

test("vesc start bridges the host device to the renderer", async () => {
  const socat = await installFixture("fake-socat.mjs");
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    socatPath: socat,
    readTransportSettings: async () => vescSettings("/dev/null"),
    ...FAST,
  });
  try {
    const started = await manager.start({ mode: "vesc", owner: "o" });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    assert.equal(started.mode, "vesc");
    assert.equal("port" in started, false);
    const hello = await firstFrame(manager, "o");
    const record = await readFakeSocat(socat);
    assert.ok(record.port);
    assert.deepEqual(hello.argv, ["--tcp-port", String(record.port)]);
    const status = manager.status("o");
    assert.equal(status.mode, "vesc");
    assert.equal(status.port, undefined);
    await manager.stop("o");
    assert.equal(manager.status().state, "idle");
    await waitFor(() => !pidAlive(hello.pid), 5000, "renderer reap");
    assert.equal(await portOpen(record.port), false);
  } finally {
    await manager.dispose();
  }
});

test("switching an owned VESC preview to demo replaces the old bridge and tolerates download disconnect", async () => {
  const socat = await installFixture("fake-socat.mjs");
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    socatPath: socat,
    readTransportSettings: async () => vescSettings("/dev/null"),
    ...FAST,
  });
  try {
    assert.ok((await manager.start({ mode: "vesc", owner: "o" })).ok);
    const previous = await readFakeSocat(socat);
    const previousFrame = await firstFrame(manager, "o");
    assert.ok(previous.pid);
    const started = await manager.start({ mode: "demo", owner: "o" });
    assert.ok(started.ok);
    assert.equal(pidAlive(previous.pid), false);
    assert.equal(pidAlive(previousFrame.pid), false);

    const download = await readFakeSocat(socat);
    const { pid: downloadPid, port: downloadPort } = download;
    assert.ok(downloadPid && downloadPort);
    const hello = await firstFrame(manager, "o");
    assert.deepEqual(hello.argv, ["--tcp-port", String(downloadPort), "--demo"]);
    assert.equal(await portOpen(downloadPort), true); // The fake bridge closes on the first disconnect.
    await waitFor(() => !pidAlive(downloadPid), 5000, "download bridge exit");
    assert.equal(manager.status().state, "running");
    assert.equal(manager.status().mode, "demo");
    assert.equal((await manager.stop("o", true)).stopped, true);
  } finally {
    await manager.dispose();
  }
});

test("vesc start without a configured device reports clearly", async () => {
  const socat = await installFixture("fake-socat.mjs");
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    socatPath: socat,
    readTransportSettings: async () => vescSettings(""),
    ...FAST,
  });
  try {
    const started = await manager.start({ mode: "vesc", owner: "o" });
    assert.equal(started.ok, false);
    if (started.ok) return;
    assert.equal(started.reason, "unavailable");
    assert.match(started.message, /No VESC device configured/);
    assert.equal(manager.status().state, "error");
    const cleared = await manager.stop("o");
    assert.equal(cleared.stopped, true);
    assert.equal(manager.status().state, "idle");
  } finally {
    await manager.dispose();
  }
});

test("repeat vesc connects each get a fresh bridge", async () => {
  const socat = await installFixture("fake-socat.mjs");
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    socatPath: socat,
    readTransportSettings: async () => vescSettings("/dev/null"),
    ...FAST,
  });
  try {
    for (let round = 0; round < 2; round += 1) {
      const started = await manager.start({ mode: "vesc", owner: "o" });
      assert.equal(started.ok, true);
      const hello = await firstFrame(manager, "o");
      const record = await readFakeSocat(socat);
      assert.deepEqual(hello.argv, ["--tcp-port", String(record.port)]);
      await manager.stop("o");
      assert.equal(manager.status().state, "idle");
      await waitFor(() => !pidAlive(hello.pid), 5000, `renderer reap round ${round}`);
      assert.equal(await portOpen(record.port!), false);
    }
  } finally {
    await manager.dispose();
  }
});

test("renderer close before dialing still reaps the bridge listener", async () => {
  const socat = await installFixture("fake-socat.mjs");
  const renderer = await installFixture("exit-code.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    socatPath: socat,
    readTransportSettings: async () => vescSettings("/dev/null"),
    ...FAST,
  });
  try {
    const started = await manager.start({ mode: "vesc", owner: "o" });
    assert.equal(started.ok, true);
    await waitFor(() => manager.status().state === "error", 5000, "disconnect");
    assert.match(manager.status().error ?? "", /disconnected \(exit code 3\)/);
    const record = await readFakeSocat(socat);
    assert.ok(record.port);
    await waitFor(async () => !(await portOpen(record.port!)), 5000, "bridge reap");
  } finally {
    await manager.dispose();
  }
});

test("stop after an unexpected close waits for bridge release", async () => {
  const socat = await installFixture("fake-socat.mjs");
  const renderer = await installFixture("exit-code.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    socatPath: socat,
    readTransportSettings: async () => vescSettings("/dev/null"),
    ...FAST,
  });
  try {
    await manager.start({ mode: "vesc", owner: "o" });
    await waitFor(() => manager.status().state === "error", 5000, "disconnect");
    const record = await readFakeSocat(socat);
    assert.ok(record.port);
    await manager.stop("o");
    assert.equal(manager.status().state, "idle");
    assert.equal(await portOpen(record.port), false);
  } finally {
    await manager.dispose();
  }
});

test("bridge death during a preview fails the session", async () => {
  const socat = await installFixture("fake-socat.mjs");
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    socatPath: socat,
    readTransportSettings: async () => vescSettings("/dev/null"),
    ...FAST,
  });
  try {
    await manager.start({ mode: "vesc", owner: "o" });
    const hello = await firstFrame(manager, "o");
    const record = await readFakeSocat(socat);
    assert.ok(record.pid);
    process.kill(record.pid!, "SIGKILL");
    await waitFor(() => manager.status().state === "error", 5000, "bridge failure");
    assert.match(manager.status().error ?? "", /VESC bridge disconnected/);
    await waitFor(() => !pidAlive(hello.pid), 5000, "renderer reap");
    await manager.stop("o");
    assert.equal(manager.status().state, "idle");
  } finally {
    await manager.dispose();
  }
});

test("simulate passes the resolved checkout QML to the renderer", async () => {
  const checkout = await mkdtemp(join(tmpdir(), "vesc-sim-"));
  await writeFile(join(checkout, "ebike.qml"), "Item {}");
  const expected = await realpath(join(checkout, "ebike.qml"));
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    readTransportSettings: async () => ({ vescDevice: "", simulationCheckout: checkout }),
    ...FAST,
  });
  try {
    const started = await manager.start({ mode: "simulate", owner: "o" });
    assert.equal(started.ok, true);
    const hello = await firstFrame(manager, "o");
    assert.deepEqual(hello.argv, ["--simulate"]);
    assert.equal(hello.env.VESC_PREVIEW_QML_FILE, expected);
    await manager.stop("o");
  } finally {
    await manager.dispose();
  }
});

test("simulate without QML in a set checkout reports clearly", async () => {
  const checkout = await mkdtemp(join(tmpdir(), "vesc-sim-"));
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    readTransportSettings: async () => ({ vescDevice: "", simulationCheckout: checkout }),
    ...FAST,
  });
  try {
    const started = await manager.start({ mode: "simulate", owner: "o" });
    assert.equal(started.ok, false);
    if (started.ok) return;
    assert.equal(started.reason, "unavailable");
    assert.match(started.message, /No dashboard QML/);
    assert.equal(manager.status().state, "error");
    await manager.stop("o");
    assert.equal(manager.status().state, "idle");
  } finally {
    await manager.dispose();
  }
});

test("cockpit flag restarts simulate with --cockpit", async () => {
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({ rendererPath: renderer, ...FAST });
  try {
    const owner = "owner-1";
    const first = await manager.start({ mode: "simulate", owner });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    const hello = await firstFrame(manager, owner);
    assert.deepEqual(hello.argv, ["--simulate"]);

    const flipped = await manager.start({ mode: "simulate", owner, cockpit: true });
    assert.equal(flipped.ok, true);
    if (!flipped.ok) return;
    assert.notEqual(flipped.startedAt, first.startedAt);
    const hello2 = await firstFrame(manager, owner);
    assert.notEqual(hello2.pid, hello.pid);
    assert.deepEqual(hello2.argv, ["--simulate", "--cockpit"]);

    const same = await manager.start({ mode: "simulate", owner, cockpit: true });
    assert.equal(same.ok, true);
    if (!same.ok) return;
    assert.equal(same.startedAt, flipped.startedAt);
    await manager.stop(owner);
  } finally {
    await manager.dispose();
  }
});

test("vesc start with cockpit passes the flag after the bridge port", async () => {
  const socat = await installFixture("fake-socat.mjs");
  const renderer = await installFixture("frames.mjs");
  const manager = new PreviewManager({
    rendererPath: renderer,
    socatPath: socat,
    readTransportSettings: async () => vescSettings("/dev/null"),
    ...FAST,
  });
  try {
    const started = await manager.start({ mode: "vesc", owner: "o", cockpit: true });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    const hello = await firstFrame(manager, "o");
    const record = await readFakeSocat(socat);
    assert.ok(record.port);
    assert.deepEqual(hello.argv, ["--tcp-port", String(record.port), "--cockpit"]);
    await manager.stop("o");
  } finally {
    await manager.dispose();
  }
});

test("cockpit availability flows from frames to status", async () => {
  const renderer = await installFixture("cockpit-frames.mjs");
  const manager = new PreviewManager({ rendererPath: renderer, ...FAST });
  try {
    const started = await manager.start({ mode: "simulate", owner: "o" });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    await firstFrame(manager, "o");
    assert.equal(manager.status("o").cockpitAvailable, true);
    await manager.stop("o");
  } finally {
    await manager.dispose();
  }

  const plain = await installFixture("frames.mjs");
  const manager2 = new PreviewManager({ rendererPath: plain, ...FAST });
  try {
    const started = await manager2.start({ mode: "simulate", owner: "o" });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    await firstFrame(manager2, "o");
    assert.equal(manager2.status("o").cockpitAvailable, undefined);
    await manager2.stop("o");
  } finally {
    await manager2.dispose();
  }
});
