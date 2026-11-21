import { realpath, stat } from "node:fs/promises";
import { join, sep } from "node:path";

// QML file names in resolution order: the ebike.qml convention first, then the
// ebike_dashboard.qml variant carried by some branches.
export const SIMULATION_QML_NAMES = ["ebike.qml", "ebike_dashboard.qml"] as const;
// Dashboard QML is text; the cap keeps a misconfigured checkout cheap.
export const MAX_QML_BYTES = 1024 * 1024;
// Handoff to the native launcher, mirroring VESC_PREVIEW_CONNECTED_SOCKET: when
// set, the launcher bind-mounts only this file into the sandbox and the
// renderer loads it instead of the built-in Qt resource dashboard.
export const QML_FILE_ENV = "VESC_PREVIEW_QML_FILE";

export type SimulationQml =
  | { ok: true; path: string | undefined }
  | { ok: false; message: string };

/**
 * Resolve the dashboard QML for a Simulator start. An empty checkout keeps the
 * built-in Qt resource path (path undefined, still ok). A set checkout must
 * be a directory holding ebike.qml or ebike_dashboard.qml; anything else is a
 * clear, displayable error. Selection is server-side only; callers never see
 * paths except inside these messages. Re-run at each start so branch
 * switches and working-tree edits take effect next time.
 */
export async function resolveSimulationQml(checkout: string): Promise<SimulationQml> {
  const dir = checkout.trim();
  if (dir === "") return { ok: true, path: undefined };
  if (!dir.startsWith("/") || dir.includes("\0")) {
    return { ok: false, message: "Simulation checkout must be an absolute host path." };
  }
  let root: string;
  try {
    root = await realpath(dir);
    const info = await stat(root);
    if (!info.isDirectory()) {
      return { ok: false, message: `Simulation checkout is not a directory: ${dir}.` };
    }
  } catch {
    return { ok: false, message: `Simulation checkout not found: ${dir}.` };
  }
  for (const name of SIMULATION_QML_NAMES) {
    const candidate = join(root, name);
    let info;
    try {
      info = await stat(candidate);
    } catch {
      continue;
    }
    if (!info.isFile()) continue;
    // Containment after symlink resolution: the selected source must really
    // live inside the checkout, since only it is mounted into the sandbox.
    // Return the vetted real path rather than the unchecked original, so a
    // symlink cannot escape between selection and the sandbox bind. A file
    // vanishing between stat and realpath reads as missing, like stat failing.
    let real: string;
    try {
      real = await realpath(candidate);
    } catch {
      continue;
    }
    if (real !== root && !real.startsWith(root + sep)) continue;
    if (info.size > MAX_QML_BYTES) {
      return { ok: false, message: `Dashboard QML exceeds 1 MiB: ${candidate}.` };
    }
    return { ok: true, path: real };
  }
  return {
    ok: false,
    message: `No dashboard QML in ${dir}: expected ebike.qml or ebike_dashboard.qml.`,
  };
}
