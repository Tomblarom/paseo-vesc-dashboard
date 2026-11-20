import type { RpcOutput } from "@getpaseo/plugin";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Image, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import {
  PREVIEW_FRAME_HEIGHT,
  PREVIEW_FRAME_POLL_MS,
  PREVIEW_FRAME_WIDTH,
  PREVIEW_MAX_PORT,
  PREVIEW_MIN_PORT,
  PREVIEW_STATUS_POLL_MS,
  previewFrame,
  previewStart,
  previewStatus,
  previewStop,
  type PreviewState,
} from "../shared/preview";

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
}: ActionButtonProps) {
  const off = disabled || pending;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: off, busy: pending }}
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

export function DashboardPanel({ theme, layout }: PluginWorkspacePanelProps) {
  const [owner] = useState(newOwnerId);
  const [portText, setPortText] = useState("");
  const [trusted, setTrusted] = useState(false);
  const [notice, setNotice] = useState<string | undefined>(undefined);

  const callStart = useRpc(previewStart);
  const callStop = useRpc(previewStop);
  const callStatus = useRpc(previewStatus);
  const callFrame = useRpc(previewFrame);
  const queryClient = useQueryClient();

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
      sectionTitle: {
        color: theme.colors.foreground,
        fontSize: 15,
        fontWeight: "600" as const,
      },
      preview: {
        width: "100%" as const,
        aspectRatio: PREVIEW_FRAME_WIDTH / PREVIEW_FRAME_HEIGHT,
        backgroundColor: theme.colors.surface1,
        borderRadius: 8,
      },
      previewPlaceholder: {
        width: "100%" as const,
        aspectRatio: PREVIEW_FRAME_WIDTH / PREVIEW_FRAME_HEIGHT,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 8,
        alignItems: "center" as const,
        justifyContent: "center" as const,
        padding: 16,
      },
      input: {
        color: theme.colors.foreground,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 8,
        paddingVertical: 10,
        paddingHorizontal: 12,
        fontSize: 15,
      },
      checkbox: {
        width: 22,
        height: 22,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
      checkboxTick: { color: theme.colors.foreground, fontSize: 14, fontWeight: "700" as const },
      buttons: {
        flexDirection: layout.compact ? ("column" as const) : ("row" as const),
        gap: 8,
      },
    }),
    [theme, layout.compact],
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
        return { ...next, jpeg: previous.jpeg };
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

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["vesc-dashboard"] });
  };

  const startSimulator = useMutation({
    mutationFn: () => callStart({ mode: "simulate", owner }),
    onMutate: () => setNotice(undefined),
    onSuccess: (data) => {
      if (!data.ok) setNotice(data.message);
    },
    onError: (error) => setNotice(errorText(error)),
    onSettled: refresh,
  });
  const startTcp = useMutation({
    mutationFn: (port: number) => callStart({ mode: "tcp", port, confirmTcp: true, owner }),
    onMutate: () => setNotice(undefined),
    onSuccess: (data) => {
      if (!data.ok) setNotice(data.message);
    },
    onError: (error) => setNotice(errorText(error)),
    onSettled: refresh,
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

  const trimmedPort = portText.trim();
  const parsedPort = /^\d+$/.test(trimmedPort) ? Number(trimmedPort) : undefined;
  const portValid =
    parsedPort !== undefined && parsedPort >= PREVIEW_MIN_PORT && parsedPort <= PREVIEW_MAX_PORT;

  const active = remoteState === "starting" || remoteState === "running";
  const errored = remoteState === "error";
  const ownerOfRecord = statusQuery.data?.owner;
  const ownedByOther = active && ownerOfRecord !== undefined && ownerOfRecord !== owner;
  const mode = statusQuery.data?.mode;
  const port = statusQuery.data?.port;
  const remoteError =
    frame?.error ?? statusQuery.data?.error ?? (statusQuery.isError ? "Status request failed." : undefined);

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
      ? `Live — ${mode === "tcp" ? `loopback TCP port ${port ?? "?"}` : "simulator"}${ownedByOther ? " (another session)" : ""}`
      : remoteState === "starting"
        ? `Starting ${mode === "tcp" ? `loopback TCP port ${port ?? "?"}` : "simulator"}…`
        : remoteState === "error"
          ? (remoteError ?? "Renderer error.")
          : "Idle — no preview running.";

  const placeholderLine = errored
    ? "Preview unavailable."
    : active
      ? "Waiting for the first frame…"
      : "Start the simulator or a loopback TCP preview.";

  const busy = startSimulator.isPending || startTcp.isPending || stopPreview.isPending;

  return (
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

        <View style={{ gap: 8 }}>
          {imageSource ? (
            <Image
              source={imageSource}
              style={styles.preview}
              resizeMode="contain"
              accessibilityLabel="Live dashboard frame"
            />
          ) : (
            <View style={styles.previewPlaceholder}>
              <Text style={errored ? styles.errorText : styles.muted}>{placeholderLine}</Text>
            </View>
          )}
        </View>

        <View style={{ gap: 8 }}>
          <Text style={styles.sectionTitle}>Preview</Text>
          <View style={styles.buttons}>
            <ActionButton
              title="Start simulator"
              pendingTitle="Starting…"
              pending={startSimulator.isPending}
              disabled={busy || active}
              primary
              colors={buttonColors}
              onPress={() => startSimulator.mutate()}
              accessibilityLabel="Start simulator preview"
            />
            <ActionButton
              title="Stop"
              pendingTitle="Stopping…"
              pending={stopPreview.isPending}
              disabled={busy || ownedByOther || (!active && !errored)}
              colors={buttonColors}
              onPress={() => stopPreview.mutate()}
              accessibilityLabel="Stop preview"
            />
          </View>
        </View>

        <View style={{ gap: 8 }}>
          <Text style={styles.sectionTitle}>Loopback TCP</Text>
          <Text style={styles.muted}>
            Enter the VESC bridge port on the Paseo host.
          </Text>
          <TextInput
            value={portText}
            onChangeText={setPortText}
            keyboardType="number-pad"
            maxLength={5}
            placeholder="e.g. 5555"
            placeholderTextColor={theme.colors.foregroundMuted}
            accessibilityLabel="Loopback TCP port"
            style={styles.input}
          />
          {trimmedPort !== "" && !portValid ? (
            <Text style={styles.errorText}>
              Enter a numeric port from {PREVIEW_MIN_PORT} to {PREVIEW_MAX_PORT}.
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: trusted }}
            accessibilityLabel="Trust this dashboard loopback connection"
            onPress={() => setTrusted((value) => !value)}
            style={styles.row}
          >
            <View style={styles.checkbox}>
              {trusted ? <Text style={styles.checkboxTick}>✓</Text> : null}
            </View>
            <Text style={[styles.body, { flex: 1 }]}>
              I trust this dashboard and allow the loopback TCP connection.
            </Text>
          </Pressable>
          <ActionButton
            title="Start loopback TCP"
            pendingTitle="Starting…"
            pending={startTcp.isPending}
            disabled={busy || active || !portValid || !trusted}
            primary
            colors={buttonColors}
            onPress={() => {
              if (parsedPort !== undefined) startTcp.mutate(parsedPort);
            }}
            accessibilityLabel="Start loopback TCP preview"
          />
        </View>
      </View>
    </ScrollView>
  );
}
