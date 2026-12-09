import test from "node:test";
import assert from "node:assert/strict";
import { trimPendingPointerEvents, type PreviewInputEvent } from "../client/pointer";
import { mountWebPreviewInput } from "../client/web";

test("input queue sheds moves without reordering a tap followed by typing", () => {
  const press = { phase: "press", x: 0.5, y: 0.25 } as const;
  const release = { phase: "release", x: 0.6, y: 0.25 } as const;
  const key = { phase: "key", key: "2" } as const;
  const queued: PreviewInputEvent[] = [press, { phase: "move", x: 0.6, y: 0.25 }, release, key];
  assert.deepEqual(trimPendingPointerEvents(queued, 3), [press, release, key]);
});

test("input queue preserves pointer release when queued typing overflows", () => {
  const release = { phase: "release", x: 0.6, y: 0.25 } as const;
  const queued: PreviewInputEvent[] = [
    { phase: "key", key: "SelectAll" },
    { phase: "key", key: "2" },
    { phase: "key", key: "Enter" },
    release,
  ];
  assert.deepEqual(trimPendingPointerEvents(queued, 3), [release]);
});

test("selecting a still-focused Qt field immediately re-arms browser text input", () => {
  const document = { activeElement: undefined as unknown, createElement: () => frame };
  const input = {
    value: "",
    setAttribute() {},
    focus() { document.activeElement = frame; },
    addEventListener() {},
  };
  const frame = {
    style: { cssText: "" },
    setAttribute() {},
    contentDocument: { body: { appendChild() {} }, createElement: () => input },
    remove() {},
  };
  const element = {
    ownerDocument: document,
    appendChild() {},
    focus() { document.activeElement = element; },
  };
  const bridge = mountWebPreviewInput(true, element, () => {});
  assert.ok(bridge);
  bridge.update(true);
  bridge.select();
  assert.equal(document.activeElement, frame);
  bridge.select();
  assert.equal(document.activeElement, frame);
});
