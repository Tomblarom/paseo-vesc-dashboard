import type { PluginTheme } from "@getpaseo/plugin";
import { useEffect, useMemo, useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  StatusBar,
  Text,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from "react-native";
import { PointerPreviewImage } from "./pointer-image";
import type { PreviewInputEvent } from "./pointer";
import { fitContain, frameInterior, type ViewportSize } from "./viewport";
import { ViewportFrame } from "./viewport-frame";
import { ViewportHandle } from "./viewport-handle";
import { onWebEscape } from "./web";

interface ChipProps {
  theme: PluginTheme;
  label: string;
  accessibilityLabel: string;
  disabled: boolean;
  testID?: string;
  onPress: () => void;
}

function Chip({ theme, label, accessibilityLabel, disabled, testID, onPress }: ChipProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      testID={testID}
      disabled={disabled}
      onPress={onPress}
      style={{
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ color: theme.colors.foreground, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

export interface DashboardFullscreenModalProps {
  visible: boolean;
  onClose: () => void;
  theme: PluginTheme;
  compact: boolean;
  imageSource: { uri: string } | undefined;
  placeholder: string;
  placeholderError: boolean;
  previewStyle: ViewStyle;
  frameSize: ViewportSize;
  logicalHeight: number;
  deviceScale: number;
  interactive: boolean;
  textInputFocused: boolean;
  onInputEvent: (event: PreviewInputEvent) => void;
  height: number;
  minHeight: number;
  maxHeight: number;
  handleDisabled: boolean;
  onHeightChange: (height: number) => void;
  onViewportLayout: (size: ViewportSize) => void;
  cockpit: boolean;
  cockpitAvailable: boolean;
  onToggleCockpit: () => void;
  toggleDisabled: boolean;
}

/**
 * Full-screen preview covering the app. Android Back closes via the modal,
 * and Web Escape closes before the workspace handles shortcuts. The panel
 * stays mounted underneath, so ownership, polling, and the current preview
 * survive opening and closing. The image fits the flex-allocated body
 * preserving aspect with no scrolling, the edge grip shares its state with
 * the panel, and the close control sits below the Android status bar inset.
 */
export function DashboardFullscreenModal({
  visible,
  onClose,
  theme,
  compact,
  imageSource,
  placeholder,
  placeholderError,
  previewStyle,
  frameSize,
  logicalHeight,
  deviceScale,
  interactive,
  textInputFocused,
  onInputEvent,
  height,
  minHeight,
  maxHeight,
  handleDisabled,
  onHeightChange,
  onViewportLayout,
  cockpit,
  cockpitAvailable,
  onToggleCockpit,
  toggleDisabled,
}: DashboardFullscreenModalProps) {
  const [body, setBody] = useState({ width: 0, height: 0 });
  useEffect(() => (visible ? onWebEscape(Platform.OS === "web", onClose) : undefined), [visible, onClose]);
  const onBodyLayout = (event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    const height = Math.round(event.nativeEvent.layout.height);
    setBody((previous) =>
      previous.width === width && previous.height === height ? previous : { width, height },
    );
    onViewportLayout({ width, height });
  };
  const availW = frameInterior(body.width);
  const availH = frameInterior(body.height);
  const measured = availW > 0 && availH > 0;
  const fitted = measured ? fitContain(frameSize, availW, availH, deviceScale) : undefined;
  const imageStyle: ViewStyle = fitted
    ? { width: fitted.width, height: fitted.height, backgroundColor: theme.colors.surface1 }
    : previewStyle;
  const pointsPerPixel = fitted && fitted.height > 0 ? logicalHeight / fitted.height : 1;

  const pad = compact ? 16 : 24;
  const styles = useMemo(
    () => ({
      title: { color: theme.colors.foreground, fontSize: 17, fontWeight: "600" as const },
      muted: { color: theme.colors.foregroundMuted, fontSize: 13 },
      placeholder: {
        flex: 1,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 8,
        alignItems: "center" as const,
        justifyContent: "center" as const,
        padding: 16,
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
      cockpitFabText: {
        color: theme.colors.accentForeground,
        fontWeight: "600" as const,
        fontSize: 13,
      },
    }),
    [theme],
  );
  const showCockpitToggle =
    interactive && frameSize.width > frameSize.height && cockpitAvailable;
  // Below the Android status bar / safe inset, including edge-to-edge.
  const safeTop = (Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) : 0) + pad;

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose}>
      <View
        style={{
          flex: 1,
          backgroundColor: theme.colors.surface0,
          paddingTop: safeTop,
          paddingHorizontal: pad,
          paddingBottom: pad,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingBottom: 12 }}>
          <Text style={styles.title}>VESC Dashboard</Text>
          <View style={{ flex: 1 }} />
          <Chip
            theme={theme}
            label="Close"
            accessibilityLabel="Close full screen preview"
            testID="fullscreen-close"
            disabled={false}
            onPress={onClose}
          />
        </View>
        <View testID="viewport-body-fullscreen" style={{ flex: 1 }} onLayout={onBodyLayout}>
          {imageSource ? (
            <View>
              <ViewportFrame theme={theme}>
                <View style={{ width: "100%", alignItems: "center" }}>
                  <PointerPreviewImage
                    source={imageSource}
                    style={imageStyle}
                    accessibilityLabel="Live dashboard frame"
                    interactive={interactive && visible}
                    textInputFocused={textInputFocused}
                    onInputEvent={onInputEvent}
                    testID="preview-image-fullscreen"
                  />
                </View>
                {showCockpitToggle ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={cockpit ? "Show desktop setup" : "Show cockpit"}
                    testID="cockpit-toggle-fullscreen"
                    onPress={onToggleCockpit}
                    disabled={toggleDisabled}
                    style={styles.cockpitFab}
                  >
                    <Text style={styles.cockpitFabText}>{cockpit ? "Setup" : "Cockpit"}</Text>
                  </Pressable>
                ) : null}
              </ViewportFrame>
              <ViewportHandle
                theme={theme}
                height={height}
                minHeight={minHeight}
                maxHeight={maxHeight}
                pointsPerPixel={pointsPerPixel}
                disabled={handleDisabled}
                onChange={onHeightChange}
              />
            </View>
          ) : (
            <View style={styles.placeholder}>
              <Text style={placeholderError ? { color: theme.colors.statusDanger, fontSize: 13 } : styles.muted}>
                {placeholder}
              </Text>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}
