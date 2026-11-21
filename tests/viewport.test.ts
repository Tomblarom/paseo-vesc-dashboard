import test from "node:test";
import assert from "node:assert/strict";
import {
  VIEWPORT_BASE,
  clampScale,
  fitContain,
  frameDimensions,
  orientationForWindow,
  scaleBounds,
  scaledViewport,
} from "../client/viewport";

test("orientation is landscape only when strictly wider than tall", () => {
  assert.equal(orientationForWindow(800, 600), "landscape");
  assert.equal(orientationForWindow(600, 800), "portrait");
  assert.equal(orientationForWindow(500, 500), "portrait");
  assert.deepEqual(VIEWPORT_BASE.portrait, { width: 480, height: 800 });
  assert.deepEqual(VIEWPORT_BASE.landscape, { width: 800, height: 480 });
});

test("scale bounds keep sides and pixels in range", () => {
  assert.deepEqual(scaleBounds(VIEWPORT_BASE.portrait), { min: 0.5, max: 1.9 });
  assert.deepEqual(scaleBounds(VIEWPORT_BASE.landscape), { min: 0.5, max: 1.9 });
  for (const base of [VIEWPORT_BASE.portrait, VIEWPORT_BASE.landscape]) {
    const { min, max } = scaleBounds(base);
    for (const scale of [min, 1, max]) {
      const size = scaledViewport(base, scale);
      assert.ok(size.width >= 240 && size.width <= 1600);
      assert.ok(size.height >= 240 && size.height <= 1600);
      assert.ok(size.width * size.height <= 1_440_000);
    }
  }
});

test("scaled viewport preserves aspect at whole pixels", () => {
  assert.deepEqual(scaledViewport(VIEWPORT_BASE.portrait, 1), { width: 480, height: 800 });
  assert.deepEqual(scaledViewport(VIEWPORT_BASE.portrait, 0.5), { width: 240, height: 400 });
  assert.deepEqual(scaledViewport(VIEWPORT_BASE.portrait, 1.9), { width: 912, height: 1520 });
  assert.deepEqual(scaledViewport(VIEWPORT_BASE.landscape, 1), { width: 800, height: 480 });
});

test("clampScale snaps to the step and clamps into bounds", () => {
  const bounds = { min: 0.5, max: 1.9 };
  assert.equal(clampScale(2.5, bounds), 1.9);
  assert.equal(clampScale(0.1, bounds), 0.5);
  assert.equal(clampScale(1.06, bounds), 1.1);
  assert.equal(clampScale(1, bounds), 1);
  assert.equal(clampScale(Number.NaN, bounds), 1);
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
