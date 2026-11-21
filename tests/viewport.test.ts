import test from "node:test";
import assert from "node:assert/strict";
import {
  VIEWPORT_BASE,
  clampViewportHeight,
  clampViewportWidth,
  defaultViewportHeight,
  fitContain,
  frameDimensions,
  maxViewportHeight,
  orientationForWindow,
} from "../client/viewport";

test("orientation is landscape only when strictly wider than tall", () => {
  assert.equal(orientationForWindow(800, 600), "landscape");
  assert.equal(orientationForWindow(600, 800), "portrait");
  assert.equal(orientationForWindow(500, 500), "portrait");
  assert.deepEqual(VIEWPORT_BASE.portrait, { width: 480, height: 800 });
  assert.deepEqual(VIEWPORT_BASE.landscape, { width: 800, height: 480 });
});

test("measured widths clamp into the side bounds", () => {
  assert.equal(clampViewportWidth(500), 500);
  assert.equal(clampViewportWidth(100), 240);
  assert.equal(clampViewportWidth(2000), 1600);
  assert.equal(clampViewportWidth(499.6), 500);
  assert.equal(clampViewportWidth(Number.NaN), 480);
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

test("default heights keep orientation proportions in bounds", () => {
  assert.equal(defaultViewportHeight(480, "portrait"), 800);
  assert.equal(defaultViewportHeight(800, "landscape"), 480);
  assert.equal(defaultViewportHeight(2000, "landscape"), 900);
  assert.equal(defaultViewportHeight(300, "portrait"), 500);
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
