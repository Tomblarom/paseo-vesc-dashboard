import {
  PREVIEW_FRAME_HEIGHT,
  PREVIEW_FRAME_WIDTH,
  PREVIEW_MAX_FRAME_PIXELS,
  PREVIEW_MAX_FRAME_SIDE,
  PREVIEW_MAX_PIXEL_RATIO,
  PREVIEW_MAX_VIEWPORT,
  PREVIEW_MAX_VIEWPORT_PIXELS,
  PREVIEW_MIN_VIEWPORT,
} from "../shared/preview";

export interface ViewportSize {
  width: number;
  height: number;
}

export const VIEWPORT_HEIGHT_STEP = 40;
export const VIEWPORT_RESIZE_INTERVAL_MS = 150;
/** ViewportFrame border per side; interior dims keep auto-fit from overflowing. */
export const VIEWPORT_FRAME_BORDER = 1;

/** Interior pixels of a measured area inside the frame border. */
export function frameInterior(pixels: number): number {
  if (!Number.isFinite(pixels)) return 0;
  return Math.max(0, Math.round(pixels) - 2 * VIEWPORT_FRAME_BORDER);
}

/** Clamp a measured panel width into the protocol side bounds. */
export function clampViewportWidth(measured: number): number {
  if (!Number.isFinite(measured)) return PREVIEW_MIN_VIEWPORT;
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

/** Largest device scale that fits the renderer's physical-pixel budget. */
export function viewportPixelRatio(size: ViewportSize, deviceScale: number): number {
  const scale = Number.isFinite(deviceScale) ? Math.max(1, deviceScale) : 1;
  return Math.min(
    scale,
    PREVIEW_MAX_PIXEL_RATIO,
    PREVIEW_MAX_FRAME_SIDE / size.width,
    PREVIEW_MAX_FRAME_SIDE / size.height,
    Math.sqrt(PREVIEW_MAX_FRAME_PIXELS / (size.width * size.height)),
  );
}

/**
 * Fit a frame into an available area, preserving aspect. Whole pixels, at
 * least 1×1; total function so layout measurement can call it directly.
 */
export function fitContain(frame: ViewportSize, availWidth: number, availHeight: number, deviceScale = 1): ViewportSize {
  const fw = frame.width > 0 ? frame.width : PREVIEW_FRAME_WIDTH;
  const fh = frame.height > 0 ? frame.height : PREVIEW_FRAME_HEIGHT;
  const aw = Math.max(1, Math.floor(availWidth));
  const ah = Math.max(1, Math.floor(availHeight));
  const scale = Math.min(aw / fw, ah / fh, 1 / Math.max(1, deviceScale));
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
  previous: { width?: unknown; height?: unknown; logicalWidth?: unknown; logicalHeight?: unknown } | null | undefined,
): { width?: number; height?: number; logicalWidth?: number; logicalHeight?: number } {
  const out: { width?: number; height?: number; logicalWidth?: number; logicalHeight?: number } = {};
  for (const key of ["width", "height", "logicalWidth", "logicalHeight"] as const) {
    const value = previous?.[key];
    if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
  }
  return out;
}
