import type { PreviewState } from "../shared/preview";

export function fullscreenPlaceholder(state: PreviewState, statusLine: string): string {
  if (state === "error" || state === "starting") return statusLine;
  if (state === "running") return "Waiting for the first frame…";
  return "Preview stopped.";
}
