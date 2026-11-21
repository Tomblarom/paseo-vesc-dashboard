import type { RpcOutput } from "@getpaseo/plugin";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";
import {
  PREVIEW_FRAME_POLL_MS,
  PREVIEW_MIN_VIEWPORT,
  PREVIEW_STATUS_POLL_MS,
  previewFrame,
  previewPointer,
  previewResize,
  previewStart,
  previewStatus,
  previewStop,
  type PreviewMode,
  type PreviewState,
} from "../shared/preview";
import { DashboardFullscreenModal } from "./fullscreen";
import { PointerPreviewImage } from "./pointer-image";
import { POINTER_HINT, usePreviewPointerSender, type PointerEventInput } from "./pointer";
import { ViewportFrame } from "./viewport-frame";
import { VIEWPORT_HANDLE_PAD, ViewportHandle } from "./viewport-handle";
import {
  VIEWPORT_BASE,
  VIEWPORT_RESIZE_INTERVAL_MS,
  clampViewportHeight,
  clampViewportWidth,
  defaultViewportHeight,
  frameDimensions,
  maxViewportHeight,
  orientationForWindow,
  retainedFrameDimensions,
  type ViewportSize,
} from "./viewport";

// Paseo may remount this panel when switching between wide and compact views.
// Keep the owner and manual height per host workspace within this app
// instance so the remounted panel keeps polling and sizing its preview.
const panelSessions = new Map<string, { owner: string; run?: string; manualHeight?: number }>();

function newOwnerId(): string {
  let id = "";
  for (let i = 0; i < 16; i += 1) {
    id += Math.floor(Math.random() * 16).toString(16);
  }
  return `panel-${id}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Request failed.";
}

function modeLabel(mode: PreviewMode | undefined): string {
  if (mode === "vesc") return "VESC";
  if (mode === "simulate") return "simulator";
  if (mode === "tcp") return "loopback TCP";
  return "preview";
}

interface ActionButtonProps {
  title: string;
  pendingTitle?: string;
  pending: boolean;
  disabled: boolean;
  primary?: boolean;
  colors: {
    primaryBg: string;
    primaryText: string;
    secondaryBg: string;
    secondaryText: string;
    border: string;
  };
  onPress: () => void;
  accessibilityLabel: string;
  testID?: string;
}

function ActionButton({
  title,
  pendingTitle,
  pending,
  disabled,
  primary,
  colors,
  onPress,
  accessibilityLabel,
  testID,
}: ActionButtonProps) {
  const off = disabled || pending;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: off, busy: pending }}
      testID={testID}
      disabled={off}
      onPress={onPress}
      style={{
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderRadius: 10,
        borderWidth: primary ? 0 : 1,
        borderColor: colors.border,
        backgroundColor: primary ? colors.primaryBg : colors.secondaryBg,
        opacity: off ? 0.5 : 1,
      }}
    >
      <Text
        style={{
          color: primary ? colors.primaryText : colors.secondaryText,
          textAlign: "center",
          fontWeight: "600",
        }}
      >
        {pending && pendingTitle ? pendingTitle : title}
      </Text>
    </Pressable>
  );
}

export function DashboardPanel({ theme, layout, host, workspaceId }: PluginWorkspacePanelProps) {
  const key = `${host.id}:${workspaceId}`;
  const panel = useMemo(() => {
    const existing = panelSessions.get(key);
    if (existing) return existing;
    const created: { owner: string; run?: string; manualHeight?: number } = {
      owner: newOwnerId(),
    };
    panelSessions.set(key, created);
    return created;
  }, [key]);
  const { owner } = panel;
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [fullscreen, setFullscreen] = useState(false);
  const closeFullscreen = useCallback(() => setFullscreen(false), []);
  const [manualHeight, setManualHeight] = useState<number | undefined>(panel.manualHeight);
  const [panelWidth, setPanelWidth] = useState(0);
  const [modalWidth, setModalWidth] = useState(0);

  const callStart = useRpc(previewStart);
  const callStop = useRpc(previewStop);
  const callStatus = useRpc(previewStatus);
  const callFrame = useRpc(previewFrame);
  const callPointer = useRpc(previewPointer);
  const callResize = useRpc(previewResize);
  const queryClient = useQueryClient();

  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const orientation = orientationForWindow(windowWidth, windowHeight);
  const base = VIEWPORT_BASE[orientation];
  // Qt width always follows measured available width, never a preset. In
  // fullscreen the modal body is the available width.
  const measuredWidth = fullscreen && modalWidth > 0 ? modalWidth : panelWidth;
  const measured = measuredWidth > 0;
  const width = measured ? clampViewportWidth(measuredWidth) : base.width;
  const defaultHeight = defaultViewportHeight(width, orientation);
  const height =
    manualHeight === undefined ? defaultHeight : clampViewportHeight(manualHeight, width);
  const desired: ViewportSize = useMemo(() => ({ width, height }), [width, height]);
  const maxHeight = maxViewportHeight(width);

  const styles = useMemo(
    () => ({
      content: {
        padding: layout.compact ? 16 : 24,
        gap: layout.compact ? 12 : 16,
        backgroundColor: theme.colors.surface0,
      },
      card: {
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 12,
        padding: layout.compact ? 12 : 16,
        gap: 8,
      },
      row: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 },
      body: { color: theme.colors.foreground, fontSize: 14 },
      muted: { color: theme.colors.foregroundMuted, fontSize: 13 },
      errorText: { color: theme.colors.statusDanger, fontSize: 14 },
      preview: {
        width: "100%" as const,
        backgroundColor: theme.colors.surface1,
        borderRadius: 8,
      },
      previewPlaceholder: {
        width: "100%" as const,
        aspectRatio: base.width / base.height,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 8,
        alignItems: "center" as const,
        justifyContent: "center" as const,
        padding: 16,
      },
      buttons: {
        flexDirection: layout.compact ? ("column" as const) : ("row" as const),
        gap: 8,
      },
      fullscreenFab: {
        position: "absolute" as const,
        right: 12,
        bottom: VIEWPORT_HANDLE_PAD + 12,
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: 16,
        backgroundColor: theme.colors.accent,
      },
      fullscreenFabText: {
        color: theme.colors.accentForeground,
        fontWeight: "600" as const,
        fontSize: 13,
      },
    }),
    [theme, layout.compact, base.width, base.height],
  );

  const buttonColors = useMemo(
    () => ({
      primaryBg: theme.colors.accent,
      primaryText: theme.colors.accentForeground,
      secondaryBg: theme.colors.surface2,
      secondaryText: theme.colors.foreground,
      border: theme.colors.border,
    }),
    [theme],
  );

  const statusQuery = useQuery({
    queryKey: ["vesc-dashboard", "status", owner],
    queryFn: () => callStatus({ owner }),
    refetchInterval: PREVIEW_STATUS_POLL_MS,
    retry: 1,
  });

  const polledState: PreviewState =
    statusQuery.data?.state ?? (statusQuery.isError ? "error" : "idle");
  const pollingActive = polledState === "starting" || polledState === "running";
  const frameKey = ["vesc-dashboard", "frame", owner, statusQuery.data?.startedAt];

  const framesQuery = useQuery({
    queryKey: frameKey,
    enabled: pollingActive,
    queryFn: async () => {
      const previous = queryClient.getQueryData<RpcOutput<typeof previewFrame>>(frameKey);
      const next = await callFrame({ owner, afterSeq: previous?.seq });
      if (next.state === "running" && next.seq === previous?.seq && !next.fresh) {
        return { ...next, jpeg: previous.jpeg, ...retainedFrameDimensions(previous) };
      }
      return next;
    },
    refetchInterval: PREVIEW_FRAME_POLL_MS,
    retry: 1,
  });

  const frame = pollingActive ? framesQuery.data : undefined;
  const remoteState = frame?.state ?? polledState;
  const jpeg = remoteState === "running" ? frame?.jpeg : undefined;
  const imageSource = useMemo(
    () => (jpeg ? { uri: `data:image/jpeg;base64,${jpeg}` } : undefined),
    [jpeg],
  );
  const frameDims = frameDimensions(frame);
  const previewStyle = useMemo(
    () => ({ ...styles.preview, aspectRatio: frameDims.width / frameDims.height }),
    [styles.preview, frameDims.width, frameDims.height],
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["vesc-dashboard"] });
  };

  const startShared = {
    onMutate: () => setNotice(undefined),
    onSuccess: (data: RpcOutput<typeof previewStart>) => {
      if (!data.ok) setNotice(data.message);
    },
    onError: (error: Error) => setNotice(errorText(error)),
    onSettled: refresh,
  };
  const connectVesc = useMutation({
    mutationFn: () => callStart({ mode: "vesc", owner }),
    ...startShared,
  });
  const startSimulator = useMutation({
    mutationFn: () => callStart({ mode: "simulate", owner }),
    ...startShared,
  });
  const stopPreview = useMutation({
    mutationFn: () => callStop({ owner }),
    onMutate: () => setNotice(undefined),
    onSuccess: (data) => {
      if (!data.stopped) setNotice(data.message ?? "Stop refused.");
    },
    onError: (error) => setNotice(errorText(error)),
    onSettled: refresh,
  });
  const resizeViewport = useMutation({
    mutationFn: (input: { size: ViewportSize; startedAt: string }) =>
      callResize({
        owner,
        startedAt: input.startedAt,
        width: input.size.width,
        height: input.size.height,
      }),
    onMutate: () => setNotice(undefined),
    onSuccess: (data) => {
      if (!data.accepted) {
        setNotice("Resize refused: the preview run changed.");
      } else {
        void queryClient.invalidateQueries({ queryKey: ["vesc-dashboard", "frame"] });
      }
    },
    onError: (error) => setNotice(errorText(error)),
  });

  const active = remoteState === "starting" || remoteState === "running";
  const errored = remoteState === "error";
  const ownerOfRecord = statusQuery.data?.owner;
  const ownedByOther = active && ownerOfRecord !== owner;
  const mode = statusQuery.data?.mode;
  const remoteError =
    frame?.error ?? statusQuery.data?.error ?? (statusQuery.isError ? "Status request failed." : undefined);
  const runStartedAt = statusQuery.data?.startedAt;
  const interactive =
    remoteState === "running" &&
    imageSource !== undefined &&
    ownerOfRecord === owner &&
    runStartedAt !== undefined;
  const pointerSender = usePreviewPointerSender({
    enabled: interactive,
    owner,
    startedAt: runStartedAt,
    call: callPointer,
  });

  // A manual height belongs to its run: a new run resets to orientation
  // defaults, while a remount within the same run keeps the cached height.
  useEffect(() => {
    if (runStartedAt === undefined) return;
    if (panel.run !== undefined && panel.run !== runStartedAt) {
      panel.run = runStartedAt;
      panel.manualHeight = undefined;
      setManualHeight(undefined);
    } else if (panel.run === undefined) {
      panel.run = runStartedAt;
    }
  }, [runStartedAt, panel]);

  const updateManualHeight = (next: number) => {
    panel.manualHeight = next;
    setManualHeight(next);
  };

  // Drive the actual Qt viewport from measured width and handle height.
  // Coalesce changes between frames while keeping the image moving during a drag.
  const resizeRef = useRef(resizeViewport.mutate);
  resizeRef.current = resizeViewport.mutate;
  const lastResizeRef = useRef<{ run: string; width: number; height: number; sentAt: number } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (!interactive || runStartedAt === undefined || !measured) return;
    const last = lastResizeRef.current;
    if (
      last?.run === runStartedAt &&
      last.width === desired.width &&
      last.height === desired.height
    ) {
      return;
    }
    const run = runStartedAt;
    const size = desired;
    const delay = last?.run === run
      ? Math.max(0, VIEWPORT_RESIZE_INTERVAL_MS - (Date.now() - last.sentAt))
      : 0;
    const timer = setTimeout(() => {
      lastResizeRef.current = { run, ...size, sentAt: Date.now() };
      resizeRef.current({ size, startedAt: run });
    }, delay);
    return () => clearTimeout(timer);
  }, [interactive, runStartedAt, measured, desired.width, desired.height]);

  const dotColor =
    remoteState === "running"
      ? theme.colors.statusSuccess
      : remoteState === "starting"
        ? theme.colors.statusWarning
        : remoteState === "error"
          ? theme.colors.statusDanger
          : theme.colors.foregroundMuted;

  const statusLine =
    remoteState === "running"
      ? `Live — ${modeLabel(mode)}${ownedByOther ? " (another session)" : ""}`
      : remoteState === "starting"
        ? `Starting ${modeLabel(mode)}…`
        : remoteState === "error"
          ? (remoteError ?? "Renderer error.")
          : "Idle — no preview running.";

  const placeholderLine = errored
    ? "Preview unavailable."
    : active
      ? "Waiting for the first frame…"
      : "Connect a VESC or start the simulator.";

  const busy = connectVesc.isPending || startSimulator.isPending || stopPreview.isPending;

  const handlePointerEvent = (event: PointerEventInput) => {
    if (!interactive) return;
    pointerSender.push(event);
  };

  const onPanelLayout = (event: LayoutChangeEvent) => {
    setPanelWidth(event.nativeEvent.layout.width);
  };

  return (
    <>
      <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
        <View style={styles.content}>
          <View style={styles.card}>
            <View style={styles.row}>
              <View
                accessibilityLabel={`Status: ${remoteState}`}
                style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: dotColor }}
              />
              <Text style={errored ? styles.errorText : styles.body}>{statusLine}</Text>
            </View>
            {ownedByOther ? (
              <Text style={styles.muted}>
                Owned by another session. Stop is disabled until it releases the preview.
              </Text>
            ) : null}
            {notice && !errored ? <Text style={styles.errorText}>{notice}</Text> : null}
          </View>

          <View style={styles.buttons}>
            <ActionButton
              title="Connect VESC"
              pendingTitle="Connecting…"
              pending={connectVesc.isPending}
              disabled={busy || active}
              primary
              colors={buttonColors}
              onPress={() => connectVesc.mutate()}
              accessibilityLabel="Connect VESC preview"
            />
            <ActionButton
              title="Simulator"
              pendingTitle="Starting…"
              pending={startSimulator.isPending}
              disabled={busy || active}
              primary
              colors={buttonColors}
              onPress={() => startSimulator.mutate()}
              accessibilityLabel="Start simulator preview"
            />
            {active || errored ? (
              <ActionButton
                title="Stop"
                pendingTitle="Stopping…"
                pending={stopPreview.isPending}
                disabled={busy || ownedByOther}
                colors={buttonColors}
                onPress={() => stopPreview.mutate()}
                accessibilityLabel="Stop preview"
              />
            ) : null}
          </View>

          <View style={{ gap: 8 }} onLayout={onPanelLayout}>
            {imageSource ? (
              <>
                <ViewportFrame theme={theme}>
                  <View style={{ paddingBottom: VIEWPORT_HANDLE_PAD }}>
                    <PointerPreviewImage
                      source={imageSource}
                      style={previewStyle}
                      accessibilityLabel="Live dashboard frame"
                      interactive={interactive}
                      onPointerEvent={handlePointerEvent}
                      testID="preview-image"
                    />
                    <ViewportHandle
                      theme={theme}
                      height={desired.height}
                      minHeight={PREVIEW_MIN_VIEWPORT}
                      maxHeight={maxHeight}
                      pointsPerPixel={measured ? frameDims.width / measuredWidth : 1}
                      disabled={!interactive}
                      onChange={updateManualHeight}
                    />
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Open full screen preview"
                    testID="fullscreen-open"
                    onPress={() => setFullscreen(true)}
                    style={styles.fullscreenFab}
                  >
                    <Text style={styles.fullscreenFabText}>Full</Text>
                  </Pressable>
                </ViewportFrame>
                {interactive ? <Text style={styles.muted}>{POINTER_HINT}</Text> : null}
              </>
            ) : (
              <View style={styles.previewPlaceholder}>
                <Text style={errored ? styles.errorText : styles.muted}>{placeholderLine}</Text>
              </View>
            )}
          </View>
        </View>
      </ScrollView>
      <DashboardFullscreenModal
        visible={fullscreen}
        onClose={closeFullscreen}
        theme={theme}
        compact={layout.compact}
        imageSource={imageSource}
        previewStyle={previewStyle}
        placeholderAspect={base.width / base.height}
        frameSize={frameDims}
        interactive={interactive}
        onPointerEvent={handlePointerEvent}
        hint={POINTER_HINT}
        height={desired.height}
        minHeight={PREVIEW_MIN_VIEWPORT}
        maxHeight={maxHeight}
        handleDisabled={!interactive}
        onHeightChange={updateManualHeight}
        onViewportWidth={setModalWidth}
      />
    </>
  );
}
