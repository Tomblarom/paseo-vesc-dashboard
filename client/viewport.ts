import {
  PREVIEW_FRAME_HEIGHT,
  PREVIEW_FRAME_WIDTH,
  PREVIEW_MAX_VIEWPORT,
  PREVIEW_MAX_VIEWPORT_PIXELS,
  PREVIEW_MIN_VIEWPORT,
} from "../shared/preview";

export interface ViewportSize {
  width: number;
  height: number;
}

export type ViewportOrientation = "portrait" | "landscape";

/** Base Qt viewport per orientation at scale 1. Portrait is the default. */
export const VIEWPORT_BASE: Record<ViewportOrientation, ViewportSize> = {
  portrait: { width: 480, height: 800 },
  landscape: { width: 800, height: 480 },
};

/** Default width/height ratio per orientation, from the base sizes. */
export const VIEWPORT_ASPECT: Record<ViewportOrientation, number> = {
  portrait: VIEWPORT_BASE.portrait.width / VIEWPORT_BASE.portrait.height,
  landscape: VIEWPORT_BASE.landscape.width / VIEWPORT_BASE.landscape.height,
};

export const VIEWPORT_HEIGHT_STEP = 40;
export const VIEWPORT_RESIZE_INTERVAL_MS = 150;

/** Landscape only when the window is strictly wider than tall. */
export function orientationForWindow(width: number, height: number): ViewportOrientation {
  return width > height ? "landscape" : "portrait";
}

/** Clamp a measured panel width into the protocol side bounds. */
export function clampViewportWidth(measured: number): number {
  if (!Number.isFinite(measured)) return VIEWPORT_BASE.portrait.width;
  return Math.min(PREVIEW_MAX_VIEWPORT, Math.max(PREVIEW_MIN_VIEWPORT, Math.round(measured)));
}

/** Largest viewport height for a width: side bound plus pixel budget. */
export function maxViewportHeight(width: number): number {
  const w = Math.max(1, Math.min(PREVIEW_MAX_VIEWPORT, Math.floor(width)));
  return Math.min(PREVIEW_MAX_VIEWPORT, Math.floor(PREVIEW_MAX_VIEWPORT_PIXELS / w));
}

/**
 * Clamp a viewport height into the side bounds and the total-pixel budget
 * for the given (already side-clamped) width.
 */
export function clampViewportHeight(height: number, width: number): number {
  const max = maxViewportHeight(width);
  if (!Number.isFinite(height)) return Math.max(PREVIEW_MIN_VIEWPORT, Math.min(max, 800));
  return Math.min(max, Math.max(PREVIEW_MIN_VIEWPORT, Math.round(height)));
}

/** Default height for a measured width: orientation proportions, in bounds. */
export function defaultViewportHeight(
  measuredWidth: number,
  orientation: ViewportOrientation,
): number {
  const width = clampViewportWidth(measuredWidth);
  return clampViewportHeight(Math.round(width / VIEWPORT_ASPECT[orientation]), width);
}

/**
 * Fit a frame into an available area, preserving aspect. Whole pixels, at
 * least 1×1; total function so layout measurement can call it directly.
 */
export function fitContain(frame: ViewportSize, availWidth: number, availHeight: number): ViewportSize {
  const fw = frame.width > 0 ? frame.width : PREVIEW_FRAME_WIDTH;
  const fh = frame.height > 0 ? frame.height : PREVIEW_FRAME_HEIGHT;
  const aw = Math.max(1, Math.floor(availWidth));
  const ah = Math.max(1, Math.floor(availHeight));
  const scale = Math.min(aw / fw, ah / fh);
  return {
    width: Math.max(1, Math.floor(fw * scale)),
    height: Math.max(1, Math.floor(fh * scale)),
  };
}

/**
 * Actual JPEG dimensions from a frame response; defaults to 800×480 while
 * the server still sends frames without dimensions.
 */
export function frameDimensions(
  frame: { width?: unknown; height?: unknown } | null | undefined,
): ViewportSize {
  const width = frame?.width;
  const height = frame?.height;
  if (
    typeof width === "number" &&
    Number.isFinite(width) &&
    width > 0 &&
    typeof height === "number" &&
    Number.isFinite(height) &&
    height > 0
  ) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  return { width: PREVIEW_FRAME_WIDTH, height: PREVIEW_FRAME_HEIGHT };
}

/** Carry prior dimensions across an unchanged (stale-seq) frame response. */
export function retainedFrameDimensions(
  previous: { width?: unknown; height?: unknown } | null | undefined,
): { width?: number; height?: number } {
  const out: { width?: number; height?: number } = {};
  if (typeof previous?.width === "number" && Number.isFinite(previous.width)) {
    out.width = previous.width;
  }
  if (typeof previous?.height === "number" && Number.isFinite(previous.height)) {
    out.height = previous.height;
  }
  return out;
}
