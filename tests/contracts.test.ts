import test from "node:test";
import assert from "node:assert/strict";
import {
  PREVIEW_MAX_FRAME_BASE64,
  previewFrame,
  previewPointer,
  previewResize,
  previewStart,
  previewStatus,
  previewStop,
} from "../shared/preview";
import { rendererSettings } from "../shared/settings";
import { sendPreviewText } from "../client/text-input";

test("preview input accepts ordered pointer and editing keys and rejects arbitrary keys", () => {
  const events = [
    { phase: "press", x: 0.5, y: 0.4 },
    { phase: "release", x: 0.5, y: 0.4 },
    { phase: "key", key: "SelectAll" },
    { phase: "key", key: "-" },
    { phase: "key", key: "1" },
    { phase: "key", key: "Enter" },
    { phase: "text", text: "Stufe Grün 👍" },
    { phase: "key", key: "Tab", shift: true },
  ];
  const input = { owner: "panel-1", startedAt: "run", events };
  assert.deepEqual(previewPointer.input.parse(input), input);
  for (const key of ["a", "Escape", "Control", "42", "SelectAll\n"]) {
    assert.equal(previewPointer.input.safeParse({ ...input, events: [{ phase: "key", key }] }).success, false);
  }
});

test("committed text preserves Unicode and spaces across control chunks", () => {
  const text = "ä".repeat(63) + "👍 Grün";
  const events: { phase: "text"; text: string }[] = [];
  sendPreviewText(text + "\0", (event) => events.push(event));
  assert.deepEqual(events.map((event) => event.text), ["ä".repeat(63), "👍 Grün"]);
  const input = { owner: "panel-1", startedAt: "run", events };
  assert.deepEqual(previewPointer.input.parse(input), input);
  for (const invalid of ["", "a\0b", "a".repeat(65), "\ud800"]) {
    assert.equal(previewPointer.input.safeParse({
      ...input, events: [{ phase: "text", text: invalid }],
    }).success, false);
  }
});

test("preview.start accepts simulator input", () => {
  assert.deepEqual(previewStart.input.parse({ mode: "simulate", owner: "panel-1" }), {
    mode: "simulate",
    owner: "panel-1",
  });
});

test("preview.start accepts loopback TCP input with explicit confirmation", () => {
  assert.deepEqual(
    previewStart.input.parse({ mode: "tcp", port: 5555, confirmTcp: true, owner: "panel-1" }),
    { mode: "tcp", port: 5555, confirmTcp: true, owner: "panel-1" },
  );
  assert.deepEqual(
    previewStart.input.parse({ mode: "tcp", port: 1024, confirmTcp: true, owner: "o" }),
    { mode: "tcp", port: 1024, confirmTcp: true, owner: "o" },
  );
  assert.deepEqual(
    previewStart.input.parse({ mode: "tcp", port: 65535, confirmTcp: true, owner: "o" }),
    { mode: "tcp", port: 65535, confirmTcp: true, owner: "o" },
  );
});

test("preview.start rejects TCP without confirmation or with bad ports", () => {
  assert.throws(() => previewStart.input.parse({ mode: "tcp", port: 5555, owner: "o" }));
  assert.throws(() =>
    previewStart.input.parse({ mode: "tcp", port: 5555, confirmTcp: false, owner: "o" }),
  );
  assert.throws(() => previewStart.input.parse({ mode: "tcp", confirmTcp: true, owner: "o" }));
  for (const port of [0, 1023, 65536, -1, 5.5, Number.NaN, "5555", null]) {
    assert.throws(
      () => previewStart.input.parse({ mode: "tcp", port, confirmTcp: true, owner: "o" }),
      `port ${String(port)} must be rejected`,
    );
  }
  assert.throws(() => previewStart.input.parse({ mode: "simulate" }));
  assert.throws(() => previewStart.input.parse({ mode: "simulate", owner: "" }));
  assert.throws(() => previewStart.input.parse({ mode: "serial", owner: "o" }));
});

test("preview.start accepts VESC input without port or device", () => {
  assert.deepEqual(previewStart.input.parse({ mode: "vesc", owner: "panel-1" }), {
    mode: "vesc",
    owner: "panel-1",
  });
  assert.throws(() => previewStart.input.parse({ mode: "vesc" }));
  assert.deepEqual(
    previewStart.output.parse({
      ok: true,
      state: "starting",
      mode: "vesc",
      owner: "panel-1",
      startedAt: "2026-11-21T00:00:00.000Z",
      leaseUntil: "2026-11-21T00:00:30.000Z",
    }),
    {
      ok: true,
      state: "starting",
      mode: "vesc",
      owner: "panel-1",
      startedAt: "2026-11-21T00:00:00.000Z",
      leaseUntil: "2026-11-21T00:00:30.000Z",
    },
  );
  assert.deepEqual(
    previewStatus.output.parse({ state: "running", mode: "vesc", seq: 3 }),
    { state: "running", mode: "vesc", seq: 3 },
  );
});

test("renderer settings default and migrate transport fields", () => {
  assert.deepEqual(rendererSettings.schema.parse({ checkout: "/x" }), {
    checkout: "/x",
    vescDevice: "",
    simulationCheckout: "",
  });
  assert.throws(() => rendererSettings.schema.parse({ checkout: "relative" }));
  assert.deepEqual(rendererSettings.migrate?.({ checkout: "/x" }, 1), {
    checkout: "/x",
    vescDevice: "",
    simulationCheckout: "",
  });
});

test("preview.frame output bounds the JPEG size", () => {
  const max = "A".repeat(PREVIEW_MAX_FRAME_BASE64);
  assert.deepEqual(
    previewFrame.output.parse({ state: "running", seq: 1, jpeg: max, fresh: true }),
    { state: "running", seq: 1, jpeg: max, fresh: true },
  );
  assert.throws(() =>
    previewFrame.output.parse({
      state: "running",
      seq: 2,
      jpeg: `${max}A`,
      fresh: true,
    }),
  );
  assert.deepEqual(previewFrame.output.parse({ state: "idle", seq: 0, fresh: false }), {
    state: "idle",
    seq: 0,
    fresh: false,
  });
});

test("resize bounds physical frames independently of the logical viewport", () => {
  const base = { owner: "panel-1", startedAt: "run", width: 1390, height: 800 };
  assert.equal(previewResize.input.safeParse({ ...base, pixelRatio: 2 }).success, true);
  assert.equal(previewResize.input.safeParse(base).success, true);
  assert.equal(previewResize.input.safeParse({ ...base, pixelRatio: 3 }).success, false);
  assert.equal(previewResize.input.safeParse({ ...base, pixelRatio: 0.9 }).success, false);
  assert.equal(previewResize.input.safeParse({ ...base, width: 1600, height: 900, pixelRatio: 2 }).success, true);
  assert.equal(previewResize.input.safeParse({ ...base, width: 1600, height: 901, pixelRatio: 1 }).success, false);
  assert.equal(previewFrame.output.safeParse({
    state: "running", seq: 1, fresh: true,
    width: 2780, height: 1600, logicalWidth: 1390, logicalHeight: 800,
  }).success, true);
  assert.equal(previewFrame.output.safeParse({ state: "running", seq: 1, fresh: true, width: 3201 }).success, false);
});

test("preview.stop and preview.status validate their shapes", () => {
  assert.deepEqual(previewStop.input.parse({ owner: "panel-1" }), { owner: "panel-1" });
  assert.throws(() => previewStop.input.parse({ owner: "" }));
  assert.throws(() => previewStop.input.parse({}));
  assert.deepEqual(previewStatus.input.parse({}), {});
  assert.deepEqual(previewStatus.input.parse({ owner: "panel-1" }), { owner: "panel-1" });
  assert.deepEqual(
    previewStatus.output.parse({ state: "error", error: "Renderer disconnected (exit code 1)." }),
    { state: "error", error: "Renderer disconnected (exit code 1)." },
  );
});
