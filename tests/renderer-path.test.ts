import test from "node:test";
import assert from "node:assert/strict";
import { resolveRendererPath } from "../server/renderer-path";
import { rendererSettings } from "../shared/settings";

test("resolves the renderer under the explicitly configured checkout", () => {
  const { checkout } = rendererSettings.schema.parse({ checkout: " /tmp/plugin checkout/ " });
  assert.equal(resolveRendererPath(checkout), "/tmp/plugin checkout/.local/bin/paseo-vesc-dashboard-renderer");
});

test("requires an absolute host path and reports missing setup", () => {
  assert.equal(rendererSettings.schema.safeParse({ checkout: "./plugin" }).success, false);
  const { checkout } = rendererSettings.schema.parse({});
  assert.throws(() => resolveRendererPath(checkout), /Set the renderer checkout/);
});
