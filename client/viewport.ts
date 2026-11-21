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

export const VIEWPORT_SCALE_STEP = 0.1;
export const VIEWPORT_RESIZE_DEBOUNCE_MS = 300;

/** Landscape only when the window is strictly wider than tall. */
export function orientationForWindow(width: number, height: number): ViewportOrientation {
  return width > height ? "landscape" : "portrait";
}

function clampSide(pixels: number): number {
  return Math.min(PREVIEW_MAX_VIEWPORT, Math.max(PREVIEW_MIN_VIEWPORT, pixels));
}

/**
 * Scale a base viewport, preserving aspect and staying within the side and
 * total-pixel bounds. Whole pixels; the budget shrink keeps the ratio.
 */
export function scaledViewport(base: ViewportSize, scale: number): ViewportSize {
  const width = clampSide(Math.round(base.width * scale));
  const height = clampSide(Math.round(base.height * scale));
  if (width * height <= PREVIEW_MAX_VIEWPORT_PIXELS) return { width, height };
  const factor = Math.sqrt(PREVIEW_MAX_VIEWPORT_PIXELS / (width * height));
  return {
    width: clampSide(Math.floor(width * factor)),
    height: clampSide(Math.floor(height * factor)),
  };
}

export interface ScaleBounds {
  min: number;
  max: number;
}

/**
 * Usable 1-decimal scale range for a base size: the short side stays in
 * bounds at min, and sides plus total pixels stay in bounds at max.
 */
export function scaleBounds(base: ViewportSize): ScaleBounds {
  const shortSide = Math.max(1, Math.min(base.width, base.height));
  const min = Math.ceil((PREVIEW_MIN_VIEWPORT / shortSide) * 10) / 10;
  const continuous = Math.min(
    PREVIEW_MAX_VIEWPORT / Math.max(1, base.width),
    PREVIEW_MAX_VIEWPORT / Math.max(1, base.height),
    Math.sqrt(PREVIEW_MAX_VIEWPORT_PIXELS / Math.max(1, base.width * base.height)),
  );
  let max = Math.floor(continuous * 10) / 10;
  while (max > min) {
    const size = scaledViewport(base, max);
    if (size.width * size.height <= PREVIEW_MAX_VIEWPORT_PIXELS) break;
    max = Math.round((max - VIEWPORT_SCALE_STEP) * 10) / 10;
  }
  return { min, max: Math.max(min, max) };
}

/** Snap a scale to the step and clamp it into bounds. */
export function clampScale(scale: number, bounds: ScaleBounds): number {
  if (!Number.isFinite(scale)) return 1;
  const snapped = Math.round(scale / VIEWPORT_SCALE_STEP) * VIEWPORT_SCALE_STEP;
  const rounded = Math.round(snapped * 10) / 10;
  return Math.min(bounds.max, Math.max(bounds.min, rounded));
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
