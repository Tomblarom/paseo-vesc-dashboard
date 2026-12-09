import type { RpcOutput } from "@getpaseo/plugin";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Pressable,
  Text,
  useWindowDimensions,
  View,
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
import { usePreviewPointerSender, type PreviewInputEvent } from "./pointer";
import { fullscreenPlaceholder } from "./preview-status";
import { ViewportFrame } from "./viewport-frame";
import { ViewportHandle } from "./viewport-handle";
import {
  VIEWPORT_RESIZE_INTERVAL_MS,
  clampViewportHeight,
  clampViewportWidth,
  fitContain,
  frameDimensions,
  frameInterior,
  retainedFrameDimensions,
  viewportPixelRatio,
  type ViewportSize,
} from "./viewport";

// Paseo may remount this panel when switching between wide and compact views.
// Keep the owner, run, manual height, and refit basis per host workspace
// within this app instance so the remounted panel keeps polling and sizing
// its preview.
interface PanelSession {
  owner: string;
  run?: string;
  manualHeight?: number;
  basisH?: number;
  cockpit?: boolean;
}

const panelSessions = new Map<string, PanelSession>();

/** Minimum row space for dot + status text before the text collapses to the dot. */
const STATUS_TEXT_MIN_WIDTH = 120;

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
  if (mode === "demo") return "demo";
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
  const { scale: deviceScale } = useWindowDimensions();
  const key = `${host.id}:${workspaceId}`;
  const panel = useMemo(() => {
    const existing = panelSessions.get(key);
    if (existing) return existing;
    const created: PanelSession = { owner: newOwnerId() };
    panelSessions.set(key, created);
    return created;
  }, [key]);
  const { owner } = panel;
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [fullscreen, setFullscreen] = useState(false);
  const closeFullscreen = useCallback(() => setFullscreen(false), []);
  const [manualHeight, setManualHeight] = useState<number | undefined>(panel.manualHeight);
  const [cockpit, setCockpit] = useState(panel.cockpit ?? false);
  const [bodySize, setBodySize] = useState({ width: 0, height: 0 });
  const [modalBody, setModalBody] = useState({ width: 0, height: 0 });
  const [controlsWidth, setControlsWidth] = useState(0);
  const [actionsWidth, setActionsWidth] = useState(0);

  const callStart = useRpc(previewStart);
  const callStop = useRpc(previewStop);
  const callStatus = useRpc(previewStatus);
  const callFrame = useRpc(previewFrame);
  const callPointer = useRpc(previewPointer);
  const callResize = useRpc(previewResize);
  const queryClient = useQueryClient();

  // Qt size follows measured interior area, never a preset. The panel body
  // is flex-allocated below the controls, so measuring it cannot
  // self-trigger on image changes. In fullscreen the modal body is the
  // available area, for both width and auto height; a manual height stays
  // shared and clamped across the toggle.
  const bodyW = bodySize.width;
  const bodyH = bodySize.height;
  const availW = frameInterior(bodyW);
  const availH = frameInterior(bodyH);
  const modalAvailW = modalBody.width > 0 ? frameInterior(modalBody.width) : availW;
  const modalAvailH = modalBody.height > 0 ? frameInterior(modalBody.height) : availH;
  const effW = fullscreen ? modalAvailW : availW;
  const effH = fullscreen ? modalAvailH : availH;
  const measured = effW > 0 && effH > 0;
  const width = measured ? clampViewportWidth(effW) : 0;
  const height = measured ? clampViewportHeight(Math.min(manualHeight ?? effH, effH), width) : 0;
  const desired: ViewportSize = useMemo(() => ({ width, height }), [width, height]);
  const pixelRatio = measured ? viewportPixelRatio(desired, deviceScale) : 1;
  const maxHeight = measured ? clampViewportHeight(availH, width) : 0;
  const modalMaxHeight = measured
    ? clampViewportHeight(modalAvailH, clampViewportWidth(modalAvailW))
    : 0;

  const pad = layout.compact ? 16 : 24;
  const styles = useMemo(
    () => ({
      root: {
        flex: 1,
        backgroundColor: theme.colors.surface0,
        paddingHorizontal: pad,
        paddingTop: pad,
        paddingBottom: pad,
        gap: layout.compact ? 12 : 16,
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
        flex: 1,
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
        bottom: 12,
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: 16,
        backgroundColor: theme.colors.accent,
        opacity: 0.5,
      },
      fullscreenFabText: {
        color: theme.colors.accentForeground,
        fontWeight: "600" as const,
        fontSize: 13,
      },
      cockpitFab: {
        position: "absolute" as const,
        left: 12,
        bottom: 12,
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: 16,
        backgroundColor: theme.colors.accent,
        opacity: 0.5,
      },
    }),
    [theme, layout.compact, pad],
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

  // Cheap lease keepalive: unlike frame polling it also runs while the tab
  // is hidden, so short non-use does not expire the preview on the server.
  const statusQuery = useQuery({
    queryKey: ["paseo-vesc-dashboard", "status", owner],
    queryFn: () => callStatus({ owner }),
    refetchInterval: PREVIEW_STATUS_POLL_MS,
    refetchIntervalInBackground: true,
    retry: 1,
  });

  const polledState: PreviewState =
    statusQuery.data?.state ?? (statusQuery.isError ? "error" : "idle");
  const pollingActive = polledState === "starting" || polledState === "running";
  const frameKey = ["paseo-vesc-dashboard", "frame", owner, statusQuery.data?.startedAt];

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
  const fitted = fitContain(frameDims, availW, availH, deviceScale);
  const previewStyle = useMemo(
    () => ({ ...styles.preview, aspectRatio: frameDims.width / frameDims.height }),
    [styles.preview, frameDims.width, frameDims.height],
  );
  const imageStyle = useMemo(
    () =>
      measured
        ? { width: fitted.width, height: fitted.height, backgroundColor: theme.colors.surface1 }
        : previewStyle,
    [measured, fitted.width, fitted.height, theme.colors.surface1, previewStyle],
  );
  const logicalHeight = frame?.logicalHeight ?? frameDims.height;
  const pointsPerPixel = measured && fitted.height > 0 ? logicalHeight / fitted.height : 1;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["paseo-vesc-dashboard"] });
  };

  // Cockpit is a start parameter: explicit targets commit only on success,
  // plain starts reuse the panel entry, and a stop resets to desktop.
  const commitCockpit = (target: boolean | undefined) => {
    if (target === undefined) return;
    panel.cockpit = target;
    setCockpit(target);
  };
  const startShared = {
    onMutate: () => setNotice(undefined),
    onSuccess: (data: RpcOutput<typeof previewStart>, target: boolean | undefined) => {
      if (!data.ok) setNotice(data.message);
      else commitCockpit(target);
    },
    onError: (error: Error) => setNotice(errorText(error)),
    onSettled: refresh,
  };
  const connectVesc = useMutation({
    mutationFn: (target?: boolean) => callStart({ mode: "vesc", owner, cockpit: target ?? cockpit }),
    ...startShared,
  });
  const startSimulator = useMutation({
    mutationFn: (target?: boolean) => callStart({ mode: "simulate", owner, cockpit: target ?? cockpit }),
    ...startShared,
  });
  const startDemo = useMutation({
    mutationFn: (target?: boolean) => callStart({ mode: "demo", owner, cockpit: target ?? cockpit }),
    ...startShared,
  });
  const stopPreview = useMutation({
    mutationFn: (demo?: true) => callStop({ owner, demo }),
    onMutate: () => setNotice(undefined),
    onSuccess: (data) => {
      if (!data.stopped) setNotice(data.message ?? "Stop refused.");
      else {
        panel.cockpit = undefined;
        setCockpit(false);
      }
    },
    onError: (error) => setNotice(errorText(error)),
    onSettled: refresh,
  });
  const resizeViewport = useMutation({
    mutationFn: (input: { size: ViewportSize; pixelRatio: number; startedAt: string }) =>
      callResize({
        owner,
        startedAt: input.startedAt,
        width: input.size.width,
        height: input.size.height,
        pixelRatio: input.pixelRatio,
      }),
    onMutate: () => setNotice(undefined),
    onSuccess: (data) => {
      if (!data.accepted) {
        setNotice("Resize refused: the preview run changed.");
      } else {
        void queryClient.invalidateQueries({ queryKey: ["paseo-vesc-dashboard", "frame"] });
      }
    },
    onError: (error) => setNotice(errorText(error)),
  });

  const active = remoteState === "starting" || remoteState === "running";
  const errored = remoteState === "error";
  const ownerOfRecord = statusQuery.data?.owner;
  const mode = statusQuery.data?.mode;
  const textInputFocused = mode !== "demo" && frame?.textInputFocused === true;
  const ownedByOther = active && ownerOfRecord !== owner;
  const stopDemo = active && mode === "demo";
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

  // A manual height belongs to its run: a new run resets to auto-refit,
  // while a remount within the same run keeps the panel entry.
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

  // External height changes (and opening) refit to fill the visible area. A
  // pure width change leaves a manual height alone. The flex-allocated body
  // never depends on the image, so refits cannot self-trigger.
  useEffect(() => {
    if (bodyH <= 0) return;
    if (panel.basisH === undefined) {
      panel.basisH = bodyH;
      return;
    }
    if (bodyH !== panel.basisH) {
      panel.basisH = bodyH;
      panel.manualHeight = undefined;
      setManualHeight(undefined);
    }
  }, [bodyH, panel]);

  const updateManualHeight = (next: number) => {
    panel.manualHeight = next;
    setManualHeight(next);
  };

  // Drive the actual Qt viewport from measured width and auto/drag height.
  // Coalesce changes between frames while keeping the image moving during a drag.
  const resizeRef = useRef(resizeViewport.mutate);
  resizeRef.current = resizeViewport.mutate;
  const lastResizeRef = useRef<{ run: string; width: number; height: number; pixelRatio: number; sentAt: number } | undefined>(
    undefined,
  );
  useEffect(() => {
    if (!interactive || runStartedAt === undefined || !measured) return;
    const last = lastResizeRef.current;
    if (
      last?.run === runStartedAt &&
      last.width === desired.width &&
      last.height === desired.height &&
      last.pixelRatio === pixelRatio
    ) {
      return;
    }
    const run = runStartedAt;
    const size = desired;
    const delay = last?.run === run
      ? Math.max(0, VIEWPORT_RESIZE_INTERVAL_MS - (Date.now() - last.sentAt))
      : 0;
    const timer = setTimeout(() => {
      lastResizeRef.current = { run, ...size, pixelRatio, sentAt: Date.now() };
      resizeRef.current({ size, pixelRatio, startedAt: run });
    }, delay);
    return () => clearTimeout(timer);
  }, [interactive, runStartedAt, measured, desired.width, desired.height, pixelRatio]);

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
        : "Connect a VESC, start the simulator, or play the demo.";

  const busy = connectVesc.isPending || startSimulator.isPending || startDemo.isPending || stopPreview.isPending;

  // Landscape cockpit toggle: only in landscape, only when the served QML
  // reports platform selection, and only for runs this panel owns. Toggling
  // restarts the run with the flipped cockpit flag.
  const showCockpitToggle =
    interactive && mode !== "demo" && frameDims.width > frameDims.height && statusQuery.data?.cockpitAvailable === true;
  const toggleCockpit = () => {
    if (!showCockpitToggle || busy) return;
    const target = !cockpit;
    if (mode === "simulate") startSimulator.mutate(target);
    else if (mode === "vesc") connectVesc.mutate(target);
  };

  const handleInputEvent = (event: PreviewInputEvent) => {
    if (!interactive) return;
    pointerSender.push(event);
  };

  const onBodyLayout = (event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    const height = Math.round(event.nativeEvent.layout.height);
    setBodySize((previous) =>
      previous.width === width && previous.height === height ? previous : { width, height },
    );
  };

  const onViewportLayout = (size: ViewportSize) => {
    setModalBody((previous) =>
      previous.width === size.width && previous.height === size.height ? previous : size,
    );
  };

  const onControlsLayout = (event: LayoutChangeEvent) => {
    setControlsWidth(event.nativeEvent.layout.width);
  };

  const onActionsLayout = (event: LayoutChangeEvent) => {
    setActionsWidth(event.nativeEvent.layout.width);
  };

  const controlsMeasured = controlsWidth > 0 && actionsWidth > 0;
  const showStatusText =
    !controlsMeasured || controlsWidth - actionsWidth - 8 >= STATUS_TEXT_MIN_WIDTH;

  // The host-wide demo can be stopped from a new panel after an app reload.
  const ownActive = active && !ownedByOther;
  const stopMode = ownActive && (mode === "vesc" || mode === "simulate") ? mode : undefined;
  const stopVesc = stopMode === "vesc";
  const stopSimulator = stopMode === "simulate";
  const actionButtons = (
    <>
      <ActionButton
        title={stopVesc ? "Stop" : "Connect VESC"}
        pendingTitle={stopVesc ? "Stopping…" : "Connecting…"}
        pending={stopVesc ? stopPreview.isPending : connectVesc.isPending}
        disabled={busy || (!stopVesc && active)}
        primary
        colors={buttonColors}
        onPress={() => (stopVesc ? stopPreview.mutate(undefined) : connectVesc.mutate(undefined))}
        accessibilityLabel={stopVesc ? "Stop VESC preview" : "Connect VESC preview"}
      />
      <ActionButton
        title={stopSimulator ? "Stop" : "Simulator"}
        pendingTitle={stopSimulator ? "Stopping…" : "Starting…"}
        pending={stopSimulator ? stopPreview.isPending : startSimulator.isPending}
        disabled={busy || (!stopSimulator && active)}
        primary
        colors={buttonColors}
        onPress={() => (stopSimulator ? stopPreview.mutate(undefined) : startSimulator.mutate(undefined))}
        accessibilityLabel={stopSimulator ? "Stop simulator preview" : "Start simulator preview"}
      />
      <ActionButton
        title={stopDemo ? "Stop demo" : "Demo"}
        pendingTitle={stopDemo ? "Stopping…" : "Starting…"}
        pending={stopDemo ? stopPreview.isPending : startDemo.isPending}
        disabled={busy || (active && !stopDemo && !stopVesc && !stopSimulator)}
        primary
        colors={buttonColors}
        onPress={() => (stopDemo ? stopPreview.mutate(true) : startDemo.mutate(undefined))}
        accessibilityLabel={stopDemo ? "Stop demo" : "Start demo"}
      />
    </>
  );

  return (
    <>
      <View style={styles.root}>
        {layout.compact ? (
          <View style={styles.row}>
            <View
              accessibilityLabel={`Status: ${remoteState}`}
              style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: dotColor }}
            />
            <Text style={[errored ? styles.errorText : styles.body, { flexShrink: 1 }]}>
              {statusLine}
            </Text>
          </View>
        ) : (
          <View
            style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
            onLayout={onControlsLayout}
          >
            <View
              style={{
                flex: 1,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                minWidth: 0,
              }}
            >
              <View
                accessibilityLabel={`Status: ${remoteState}`}
                style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: dotColor }}
              />
              {showStatusText ? (
                <Text style={[errored ? styles.errorText : styles.body, { flexShrink: 1 }]}>
                  {statusLine}
                </Text>
              ) : null}
            </View>
            <View style={styles.buttons} onLayout={onActionsLayout}>
              {actionButtons}
            </View>
          </View>
        )}
        {layout.compact ? <View style={styles.buttons}>{actionButtons}</View> : null}
        {ownedByOther && !stopDemo ? (
          <Text style={styles.muted}>
            Owned by another session. Stop is disabled until it releases the preview.
          </Text>
        ) : null}
        {notice && !errored ? <Text style={styles.errorText}>{notice}</Text> : null}

        <View testID="viewport-available" style={{ flex: 1 }} onLayout={onBodyLayout}>
          {imageSource ? (
            <View>
              <ViewportFrame theme={theme}>
                <View style={{ width: "100%", alignItems: "center" }}>
                  <PointerPreviewImage
                    source={imageSource}
                    style={imageStyle}
                    accessibilityLabel="Live dashboard frame"
                    interactive={interactive && !fullscreen}
                    textInputFocused={textInputFocused}
                    onInputEvent={handleInputEvent}
                    testID="preview-image"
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
                {showCockpitToggle ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={cockpit ? "Show desktop setup" : "Show cockpit"}
                    testID="cockpit-toggle"
                    onPress={toggleCockpit}
                    disabled={busy}
                    style={styles.cockpitFab}
                  >
                    <Text style={styles.fullscreenFabText}>{cockpit ? "Setup" : "Cockpit"}</Text>
                  </Pressable>
                ) : null}
              </ViewportFrame>
              <ViewportHandle
                theme={theme}
                height={desired.height}
                minHeight={PREVIEW_MIN_VIEWPORT}
                maxHeight={Math.max(PREVIEW_MIN_VIEWPORT, maxHeight)}
                pointsPerPixel={pointsPerPixel}
                disabled={!interactive}
                onChange={updateManualHeight}
              />
            </View>
          ) : (
            <View style={styles.previewPlaceholder}>
              <Text style={errored ? styles.errorText : styles.muted}>{placeholderLine}</Text>
            </View>
          )}
        </View>
      </View>
      <DashboardFullscreenModal
        visible={fullscreen}
        onClose={closeFullscreen}
        theme={theme}
        compact={layout.compact}
        imageSource={imageSource}
        placeholder={fullscreenPlaceholder(remoteState, statusLine)}
        placeholderError={errored}
        previewStyle={previewStyle}
        frameSize={frameDims}
        logicalHeight={logicalHeight}
        deviceScale={deviceScale}
        interactive={interactive}
        textInputFocused={textInputFocused}
        onInputEvent={handleInputEvent}
        height={desired.height}
        minHeight={PREVIEW_MIN_VIEWPORT}
        maxHeight={Math.max(PREVIEW_MIN_VIEWPORT, modalMaxHeight)}
        handleDisabled={!interactive}
        onHeightChange={updateManualHeight}
        onViewportLayout={onViewportLayout}
        cockpit={cockpit}
        cockpitAvailable={statusQuery.data?.cockpitAvailable === true}
        onToggleCockpit={toggleCockpit}
        toggleDisabled={busy}
      />
    </>
  );
}
