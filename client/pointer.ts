import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { useCallback, useEffect, useRef } from "react";
import { previewPointer } from "../shared/preview";

export type PreviewPointerInput = RpcInput<typeof previewPointer>;
export type PreviewPointerOutput = RpcOutput<typeof previewPointer>;
export type PreviewInputEvent = PreviewPointerInput["events"][number];
export type PointerEventInput = Exclude<PreviewInputEvent, { phase: "key" }>;
export type PointerPhase = PointerEventInput["phase"];

/** Mirrors the shared max(12) events per pointer RPC. */
export const POINTER_MAX_EVENTS_PER_RPC = 12;
export const POINTER_MOVE_THROTTLE_MS = 32;
export const POINTER_MAX_PENDING_EVENTS = POINTER_MAX_EVENTS_PER_RPC * 2;

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Map a responder touch point to normalized image coordinates. Returns
 * undefined while the layout is unmeasured or the point is invalid; callers
 * drop the event. Points outside the image clamp to the nearest edge so a
 * drag that leaves the bounds keeps tracking instead of stalling.
 */
export function normalizePointerPoint(
  layoutWidth: number,
  layoutHeight: number,
  locationX: number,
  locationY: number,
): { x: number; y: number } | undefined {
  if (
    !Number.isFinite(layoutWidth) ||
    !Number.isFinite(layoutHeight) ||
    !Number.isFinite(locationX) ||
    !Number.isFinite(locationY)
  ) {
    return undefined;
  }
  if (layoutWidth <= 0 || layoutHeight <= 0) return undefined;
  return {
    x: clamp01(locationX / layoutWidth),
    y: clamp01(locationY / layoutHeight),
  };
}

/**
 * Bound pending input while preserving tap/drag/release/cancel ordering.
 * Shed the oldest intermediate moves first. If discrete input exceeds the
 * budget, discard queued keys together so a partial edit is never submitted
 * by a queued Enter. Then preserve the original pointer overflow behavior.
 */
export function trimPendingPointerEvents(
  events: PreviewInputEvent[],
  maxEvents: number = POINTER_MAX_PENDING_EVENTS,
): PreviewInputEvent[] {
  if (events.length <= maxEvents) return events;
  if (maxEvents <= 0) return [];
  const discreteCount = events.filter((event) => event.phase !== "move").length;
  if (discreteCount <= maxEvents) {
    const moves = events.filter((event) => event.phase === "move");
    const moveBudget = maxEvents - discreteCount;
    const keptMoves = new Set(moveBudget > 0 ? moves.slice(-moveBudget) : []);
    return events.filter((event) => event.phase !== "move" || keptMoves.has(event));
  }
  const pointers = events.filter((event) => event.phase !== "key");
  if (pointers.length !== events.length) return trimPendingPointerEvents(pointers, maxEvents);
  const head = pointers.slice(0, maxEvents);
  let lastIdle = -1;
  for (let i = 0; i < head.length; i += 1) {
    const phase = head[i]?.phase;
    if (phase === "release" || phase === "cancel") lastIdle = i;
  }
  if (lastIdle >= 0) return head.slice(0, lastIdle + 1);
  const anchor = head[head.length - 1] ?? { x: 0.5, y: 0.5 };
  return [...head.slice(0, maxEvents - 1), { phase: "cancel" as const, x: anchor.x, y: anchor.y }];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface PreviewPointerSenderOptions {
  enabled: boolean;
  owner: string;
  startedAt: string | undefined;
  call: (input: PreviewPointerInput) => Promise<PreviewPointerOutput>;
}

/**
 * Sequential pointer delivery for one preview run. Adjacent moves coalesce
 * to the newest position, press/release/cancel flush immediately, move-only
 * batches are throttled, and the pending queue is bounded. Delivery is
 * best-effort: a failed or refused batch is dropped and the run re-syncs
 * via status polling.
 */
export function usePreviewPointerSender(options: PreviewPointerSenderOptions): {
  push: (event: PreviewInputEvent) => void;
} {
  const liveRef = useRef(options);
  liveRef.current = options;
  const queueRef = useRef<PreviewInputEvent[]>([]);
  const sendingRef = useRef(false);
  const lastSendAtRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // A new run (or disabled interaction) invalidates everything pending.
  useEffect(() => {
    queueRef.current = [];
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  }, [options.enabled, options.owner, options.startedAt]);

  useEffect(
    () => () => {
      if (timerRef.current !== undefined) clearTimeout(timerRef.current);
      queueRef.current = [];
    },
    [],
  );

  const flush = useCallback(async () => {
    if (sendingRef.current) return;
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
    const snapshot = liveRef.current;
    if (!snapshot.enabled || snapshot.startedAt === undefined) {
      queueRef.current = [];
      return;
    }
    if (queueRef.current.length === 0) return;
    sendingRef.current = true;
    try {
      while (queueRef.current.length > 0) {
        const live = liveRef.current;
        if (!live.enabled || live.owner !== snapshot.owner || live.startedAt !== snapshot.startedAt) {
          return;
        }
        const next = queueRef.current.slice(0, POINTER_MAX_EVENTS_PER_RPC);
        if (!next.some((event) => event.phase !== "move")) {
          const wait = POINTER_MOVE_THROTTLE_MS - (Date.now() - lastSendAtRef.current);
          if (wait > 0) await sleep(wait);
        }
        const batch = queueRef.current.splice(0, POINTER_MAX_EVENTS_PER_RPC);
        if (batch.length === 0) break;
        lastSendAtRef.current = Date.now();
        try {
          const result = await snapshot.call({
            owner: snapshot.owner,
            startedAt: snapshot.startedAt,
            events: batch,
          });
          const after = liveRef.current;
          if (!after.enabled || after.owner !== snapshot.owner || after.startedAt !== snapshot.startedAt) {
            return;
          }
          if (result.accepted === false) {
            queueRef.current = [];
            return;
          }
        } catch {
          // Dropped on purpose; see the hook comment.
        }
      }
    } finally {
      sendingRef.current = false;
      const live = liveRef.current;
      if (queueRef.current.length > 0 && live.enabled && live.startedAt !== undefined) {
        void flush();
      }
    }
  }, []);

  const push = useCallback(
    (event: PreviewInputEvent) => {
      const live = liveRef.current;
      if (!live.enabled || live.startedAt === undefined) return;
      if (event.phase === "move") {
        // Coalesce adjacent moves: only the newest pending position matters.
        while (queueRef.current.length > 0) {
          const last = queueRef.current[queueRef.current.length - 1];
          if (last?.phase !== "move") break;
          queueRef.current.pop();
        }
      }
      queueRef.current.push(event);
      queueRef.current = trimPendingPointerEvents(queueRef.current);
      if (sendingRef.current) return;
      if (event.phase !== "move") {
        void flush();
        return;
      }
      if (timerRef.current !== undefined) return;
      const wait = POINTER_MOVE_THROTTLE_MS - (Date.now() - lastSendAtRef.current);
      if (wait <= 0) {
        void flush();
        return;
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = undefined;
        void flush();
      }, wait);
    },
    [flush],
  );

  return { push };
}
