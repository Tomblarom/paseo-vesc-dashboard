import test from "node:test";
import assert from "node:assert/strict";
import { trimPendingPointerEvents, type PreviewInputEvent } from "../client/pointer";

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
