import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

// Bounds shared by the panel (polling, validation) and the daemon (ingest, lease).
// The plugin opens no network listener itself; in TCP mode the renderer child owns
// the loopback connection and the plugin only passes the port number through.
export const PREVIEW_MAX_FRAME_BASE64 = 512 * 1024; // 512 KiB of base64 text
export const PREVIEW_FRAME_WIDTH = 800;
export const PREVIEW_FRAME_HEIGHT = 480;
export const PREVIEW_FRAME_POLL_MS = 750;
export const PREVIEW_STATUS_POLL_MS = 3000;
export const PREVIEW_MIN_PORT = 1024;
export const PREVIEW_MAX_PORT = 65535;
export const PREVIEW_MAX_OWNER = 64;
export const PREVIEW_MAX_MESSAGE = 500;

export const previewModeSchema = z.enum(["simulate", "tcp"]);
export const previewStateSchema = z.enum(["idle", "starting", "running", "error"]);

const portSchema = z.number().int().min(PREVIEW_MIN_PORT).max(PREVIEW_MAX_PORT);
const ownerSchema = z.string().min(1).max(PREVIEW_MAX_OWNER);
const messageSchema = z.string().min(1).max(PREVIEW_MAX_MESSAGE);
const jpegSchema = z.string().min(1).max(PREVIEW_MAX_FRAME_BASE64);

export type PreviewMode = z.infer<typeof previewModeSchema>;
export type PreviewState = z.infer<typeof previewStateSchema>;

// Only one preview runs at a time. The starter passes a client-generated owner id;
// stop/takeover requires a matching owner or an expired lease (see server/preview.ts).
// TCP mode additionally requires an explicit trusted-dashboard confirmation so a
// loopback port can never be opened by accident.
export const previewStart = defineRpc({
  name: "vesc.preview.start",
  input: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("simulate"), owner: ownerSchema }),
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
      leaseUntil: z.string(),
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
  input: z.object({ owner: ownerSchema }),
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
    fresh: z.boolean(),
    error: messageSchema.optional(),
  }),
});
