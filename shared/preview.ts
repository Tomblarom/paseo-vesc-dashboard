import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// Bounds shared by the panel (polling, validation) and the daemon (ingest, lease).
// The plugin process itself opens no network listener. Loopback TCP always
// belongs to a supervised child: the renderer dials it, and in VESC mode a
// managed socat bridge child accepts that single dial and forwards it to the
// host-configured character device. The panel never supplies ports or devices.
export const PREVIEW_MAX_FRAME_BASE64 = 4 * 1024 * 1024;
export const PREVIEW_FRAME_WIDTH = 800;
export const PREVIEW_FRAME_HEIGHT = 480;
export const PREVIEW_FRAME_POLL_MS = 100;
export const PREVIEW_STATUS_POLL_MS = 3000;
export const PREVIEW_MIN_VIEWPORT = 240;
export const PREVIEW_MAX_VIEWPORT = 1600;
export const PREVIEW_MAX_VIEWPORT_PIXELS = 1_440_000;
export const PREVIEW_MAX_FRAME_SIDE = 3200;
export const PREVIEW_MAX_FRAME_PIXELS = 5_760_000;
export const PREVIEW_MAX_PIXEL_RATIO = 3;
export const PREVIEW_MIN_PORT = 1024;
export const PREVIEW_MAX_PORT = 65535;
export const PREVIEW_MAX_OWNER = 64;
export const PREVIEW_MAX_MESSAGE = 500;

export const previewModeSchema = z.enum(["simulate", "demo", "tcp", "vesc"]);
export const previewStateSchema = z.enum(["idle", "starting", "running", "error"]);

const portSchema = z.number().int().min(PREVIEW_MIN_PORT).max(PREVIEW_MAX_PORT);
const ownerSchema = z.string().min(1).max(PREVIEW_MAX_OWNER);
const messageSchema = z.string().min(1).max(PREVIEW_MAX_MESSAGE);
const jpegSchema = z.string().min(1).max(PREVIEW_MAX_FRAME_BASE64);
const viewportSide = z.number().int().min(PREVIEW_MIN_VIEWPORT).max(PREVIEW_MAX_VIEWPORT);
const frameSide = z.number().int().min(PREVIEW_MIN_VIEWPORT).max(PREVIEW_MAX_FRAME_SIDE);
const coordinate = z.number().min(0).max(1);
const pointerEvent = z.object({
  phase: z.enum(["press", "move", "release", "cancel"]),
  x: coordinate,
  y: coordinate,
});
export const previewKeyboardKeySchema = z.enum([
  "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "-", ".", ",",
  "Backspace", "Delete", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown",
  "Home", "End", "Tab", "SelectAll",
]);
const keyboardEvent = z.object({
  phase: z.literal("key"),
  key: previewKeyboardKeySchema,
  shift: z.boolean().optional(),
});
export type PreviewKeyboardEvent = z.infer<typeof keyboardEvent>;
export const PREVIEW_TEXT_CHUNK_SIZE = 64;
const textEvent = z.object({
  phase: z.literal("text"),
  text: z.string().min(1).max(PREVIEW_TEXT_CHUNK_SIZE)
    .regex(/^[^\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uD800-\uDFFF]+$/u),
});
export type PreviewTextEvent = z.infer<typeof textEvent>;

export type PreviewMode = z.infer<typeof previewModeSchema>;
export type PreviewState = z.infer<typeof previewStateSchema>;

// Only one preview runs at a time. The starter passes a client-generated owner id;
// VESC and Simulator use a lease. Demo runs without a lease and has an explicit
// stop that remains available after the starting panel is closed.
// VESC mode takes no port or device from the caller: the server uses the
// host-configured character device and a supervised loopback bridge. The TCP
// variant stays for backwards compatibility; the panel no longer offers it.
// cockpit selects the mobile cockpit variant of platform-selecting QML;
// for Demo the variant is chosen when the run starts.
export const previewStart = defineRpc({
  name: "vesc.preview.start",
  input: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("simulate"), owner: ownerSchema, cockpit: z.boolean().optional() }),
    z.object({ mode: z.literal("demo"), owner: ownerSchema, cockpit: z.boolean().optional() }),
    z.object({ mode: z.literal("vesc"), owner: ownerSchema, cockpit: z.boolean().optional() }),
    z.object({
      mode: z.literal("tcp"),
      port: portSchema,
      confirmTcp: z.literal(true),
      owner: ownerSchema,
    }),
  ]),
  output: z.discriminatedUnion("ok", [
    z.object({
      ok: z.literal(true),
      state: previewStateSchema,
      mode: previewModeSchema,
      port: portSchema.optional(),
      owner: ownerSchema,
      startedAt: z.string(),
      leaseUntil: z.string().optional(),
    }),
    z.object({
      ok: z.literal(false),
      reason: z.enum(["busy", "unavailable"]),
      message: messageSchema,
      state: previewStateSchema,
    }),
  ]),
});

export const previewStop = defineRpc({
  name: "vesc.preview.stop",
  input: z.object({ owner: ownerSchema, demo: z.literal(true).optional() }),
  output: z.object({
    stopped: z.boolean(),
    reason: z.enum(["busy"]).optional(),
    message: messageSchema.optional(),
    state: previewStateSchema,
  }),
});

export const previewStatus = defineRpc({
  name: "vesc.preview.status",
  input: z.object({ owner: ownerSchema.optional() }),
  output: z.object({
    state: previewStateSchema,
    mode: previewModeSchema.optional(),
    port: portSchema.optional(),
    owner: ownerSchema.optional(),
    startedAt: z.string().optional(),
    lastFrameAt: z.string().optional(),
    seq: z.number().int().min(0).optional(),
    cockpitAvailable: z.boolean().optional(),
    error: messageSchema.optional(),
  }),
});

// Latest-frame-wins polling. The client passes the last sequence number it has;
// the server only resends the JPEG when a newer frame arrived (fresh: true),
// which keeps polling cheap when the dashboard image is static.
export const previewFrame = defineRpc({
  name: "vesc.preview.frame",
  input: z.object({
    owner: ownerSchema.optional(),
    afterSeq: z.number().int().min(0).optional(),
  }),
  output: z.object({
    state: previewStateSchema,
    seq: z.number().int().min(0),
    jpeg: jpegSchema.optional(),
    width: frameSide.optional(),
    height: frameSide.optional(),
    logicalWidth: viewportSide.optional(),
    logicalHeight: viewportSide.optional(),
    textInputFocused: z.boolean().optional(),
    fresh: z.boolean(),
    error: messageSchema.optional(),
  }),
});

export const previewPointer = defineRpc({
  name: "vesc.preview.pointer",
  input: z.object({
    owner: ownerSchema,
    startedAt: z.string().min(1).max(40),
    events: z.array(z.union([pointerEvent, keyboardEvent, textEvent])).min(1).max(12),
  }),
  output: z.object({ accepted: z.boolean() }),
});

export const previewResize = defineRpc({
  name: "vesc.preview.resize",
  input: z.object({
    owner: ownerSchema,
    startedAt: z.string().min(1).max(40),
    width: viewportSide,
    height: viewportSide,
    pixelRatio: z.number().min(1).max(PREVIEW_MAX_PIXEL_RATIO).optional(),
  }).refine(({ width, height, pixelRatio = 1 }) => {
    const frameWidth = Math.floor(width * pixelRatio);
    const frameHeight = Math.floor(height * pixelRatio);
    return width * height <= PREVIEW_MAX_VIEWPORT_PIXELS &&
      frameWidth <= PREVIEW_MAX_FRAME_SIDE && frameHeight <= PREVIEW_MAX_FRAME_SIDE &&
      frameWidth * frameHeight <= PREVIEW_MAX_FRAME_PIXELS;
  }),
  output: z.object({ accepted: z.boolean() }),
});
