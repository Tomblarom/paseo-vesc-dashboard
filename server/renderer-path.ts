import { join } from "node:path";

export function resolveRendererPath(checkout: string): string {
  if (!checkout) {
    throw new Error("Set the renderer checkout in Settings → VESC Dashboard.");
  }
  return join(checkout, ".local", "bin", "paseo-vesc-dashboard-renderer");
}
