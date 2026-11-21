import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_QML_BYTES, resolveSimulationQml } from "../server/qml-source";

test("empty checkout keeps the built-in Qt resource path", async () => {
  assert.deepEqual(await resolveSimulationQml(""), { ok: true, path: undefined });
  assert.deepEqual(await resolveSimulationQml("   "), { ok: true, path: undefined });
});

test("resolution prefers ebike.qml, then ebike_dashboard.qml", async () => {
  const root = await mkdtemp(join(tmpdir(), "vesc-qml-"));
  const main = await mkdtemp(join(tmpdir(), "vesc-qml-"));
  await writeFile(join(main, "ebike.qml"), "Item {}");
  assert.deepEqual(await resolveSimulationQml(main), { ok: true, path: join(main, "ebike.qml") });

  const branch = await mkdtemp(join(tmpdir(), "vesc-qml-"));
  await writeFile(join(branch, "ebike_dashboard.qml"), "Item {}");
  assert.deepEqual(await resolveSimulationQml(branch), {
    ok: true,
    path: join(branch, "ebike_dashboard.qml"),
  });

  await writeFile(join(root, "ebike.qml"), "Item {}");
  await writeFile(join(root, "ebike_dashboard.qml"), "Item {}");
  assert.deepEqual(await resolveSimulationQml(root), { ok: true, path: join(root, "ebike.qml") });
});

test("missing QML reports both expected names", async () => {
  const root = await mkdtemp(join(tmpdir(), "vesc-qml-"));
  const missing = await resolveSimulationQml(root);
  assert.equal(missing.ok, false);
  assert.match(
    missing.ok === false ? missing.message : "",
    /No dashboard QML.*ebike\.qml.*ebike_dashboard\.qml/,
  );
  assert.deepEqual((await resolveSimulationQml(join(root, "absent"))).ok, false);
  const file = join(root, "file");
  await writeFile(file, "x");
  const notDir = await resolveSimulationQml(file);
  assert.equal(notDir.ok, false);
  assert.match(notDir.ok === false ? notDir.message : "", /not a directory/);
  const relative = await resolveSimulationQml("relative/path");
  assert.equal(relative.ok, false);
  assert.match(relative.ok === false ? relative.message : "", /absolute/);
});

test("selection returns the vetted real path and rejects escapes", async () => {
  const root = await mkdtemp(join(tmpdir(), "vesc-qml-"));
  const sub = join(root, "sub");
  await mkdir(sub);
  await writeFile(join(sub, "real.qml"), "Item {}");
  await symlink(join(sub, "real.qml"), join(root, "ebike.qml"));
  const inside = await resolveSimulationQml(root);
  assert.deepEqual(inside, { ok: true, path: join(sub, "real.qml") });

  const outside = await mkdtemp(join(tmpdir(), "vesc-qml-out-"));
  await writeFile(join(outside, "evil.qml"), "Item {}");
  const escapeRoot = await mkdtemp(join(tmpdir(), "vesc-qml-"));
  await symlink(join(outside, "evil.qml"), join(escapeRoot, "ebike.qml"));
  const escaped = await resolveSimulationQml(escapeRoot);
  assert.equal(escaped.ok, false);
  assert.match(escaped.ok === false ? escaped.message : "", /No dashboard QML/);
});

test("oversize QML is rejected", async () => {
  const root = await mkdtemp(join(tmpdir(), "vesc-qml-"));
  await writeFile(join(root, "ebike.qml"), Buffer.alloc(MAX_QML_BYTES + 1, 65));
  const result = await resolveSimulationQml(root);
  assert.equal(result.ok, false);
  assert.match(result.ok === false ? result.message : "", /exceeds 1 MiB/);
});
