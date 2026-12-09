import test from "node:test";
import assert from "node:assert/strict";
import { fullscreenPlaceholder } from "../client/preview-status";

import {
  clampViewportHeight,
  clampViewportWidth,
  fitContain,
  frameDimensions,
  frameInterior,
  maxViewportHeight,
} from "../client/viewport";

test("fullscreen reports startup and renderer failures rather than hiding them", () => {
  assert.equal(fullscreenPlaceholder("starting", "Starting VESC…"), "Starting VESC…");
  assert.equal(fullscreenPlaceholder("error", "TCP connection closed"), "TCP connection closed");
  assert.equal(fullscreenPlaceholder("running", "Live — VESC"), "Waiting for the first frame…");
  assert.equal(fullscreenPlaceholder("idle", "Idle — no preview running."), "Preview stopped.");
});

test("measured widths clamp into the side bounds", () => {
  assert.equal(clampViewportWidth(500), 500);
  assert.equal(clampViewportWidth(100), 240);
  assert.equal(clampViewportWidth(2000), 1600);
  assert.equal(clampViewportWidth(499.6), 500);
  assert.equal(clampViewportWidth(Number.NaN), 240);
});

test("frame interior removes the border on both sides", () => {
  assert.equal(frameInterior(500), 498);
  assert.equal(frameInterior(1), 0);
  assert.equal(frameInterior(Number.NaN), 0);
});

test("heights respect side bounds and the pixel budget", () => {
  assert.equal(maxViewportHeight(480), 1600);
  assert.equal(maxViewportHeight(800), 1600);
  assert.equal(maxViewportHeight(1600), 900);
  assert.equal(clampViewportHeight(500, 480), 500);
  assert.equal(clampViewportHeight(100, 480), 240);
  assert.equal(clampViewportHeight(2000, 480), 1600);
  assert.equal(clampViewportHeight(1000, 1600), 900);
  assert.equal(clampViewportHeight(Number.NaN, 480), 800);
});

test("fitContain preserves aspect within the available area", () => {
  assert.deepEqual(fitContain({ width: 480, height: 800 }, 1200, 800), {
    width: 480,
    height: 800,
  });
  assert.deepEqual(fitContain({ width: 800, height: 480 }, 400, 1000), {
    width: 400,
    height: 240,
  });
  assert.deepEqual(fitContain({ width: 0, height: 0 }, -5, 0), { width: 1, height: 1 });
});

test("frame dimensions fall back while the server omits them", () => {
  assert.deepEqual(frameDimensions({ width: 600, height: 900 }), { width: 600, height: 900 });
  assert.deepEqual(frameDimensions({}), { width: 800, height: 480 });
  assert.deepEqual(frameDimensions(undefined), { width: 800, height: 480 });
});
