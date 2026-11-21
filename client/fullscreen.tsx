import type { PluginTheme } from "@getpaseo/plugin";
import { useEffect, useMemo, useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  Text,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from "react-native";
import { PointerPreviewImage } from "./pointer-image";
import type { PointerEventInput } from "./pointer";
import { fitContain, type ViewportSize } from "./viewport";
import { ViewportFrame } from "./viewport-frame";
import { VIEWPORT_HANDLE_PAD, ViewportHandle } from "./viewport-handle";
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
  previewStyle: ViewStyle;
  placeholderAspect: number;
  frameSize: ViewportSize;
  interactive: boolean;
  onPointerEvent: (event: PointerEventInput) => void;
  hint: string;
  height: number;
  minHeight: number;
  maxHeight: number;
  handleDisabled: boolean;
  onHeightChange: (height: number) => void;
  onViewportWidth: (width: number) => void;
}

/**
 * Full-screen preview covering the app. Android Back closes via the modal,
 * and Web Escape closes before the workspace handles shortcuts. The panel
 * stays mounted underneath, so ownership, polling, and the current preview
 * survive opening and closing. The image fits the available width and height
 * preserving aspect. The height handle shares its state with the panel, and
 * the close control sits below the Android status bar inset.
 */
export function DashboardFullscreenModal({
  visible,
  onClose,
  theme,
  compact,
  imageSource,
  previewStyle,
  placeholderAspect,
  frameSize,
  interactive,
  onPointerEvent,
  hint,
  height,
  minHeight,
  maxHeight,
  handleDisabled,
  onHeightChange,
  onViewportWidth,
}: DashboardFullscreenModalProps) {
  const [body, setBody] = useState({ width: 0, height: 0 });
  useEffect(() => (visible ? onWebEscape(onClose) : undefined), [visible, onClose]);
  const onBodyLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setBody({ width, height });
    onViewportWidth(width);
  };
  const measured = body.width > 0 && body.height > 0;
  const reserve = VIEWPORT_HANDLE_PAD + 12 + (interactive ? 30 : 0);
  const fitted = measured ? fitContain(frameSize, body.width, body.height - reserve) : undefined;
  const imageStyle: ViewStyle = fitted
    ? { width: fitted.width, height: fitted.height, backgroundColor: theme.colors.surface1 }
    : previewStyle;
  const pointsPerPixel = fitted && fitted.height > 0 ? frameSize.height / fitted.height : 1;

  const pad = compact ? 16 : 24;
  const styles = useMemo(
    () => ({
      title: { color: theme.colors.foreground, fontSize: 17, fontWeight: "600" as const },
      muted: { color: theme.colors.foregroundMuted, fontSize: 13 },
      placeholder: {
        width: "100%" as const,
        aspectRatio: placeholderAspect,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 8,
        alignItems: "center" as const,
        justifyContent: "center" as const,
        padding: 16,
      },
    }),
    [theme, placeholderAspect],
  );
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
        <ScrollView
          style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
          onLayout={onBodyLayout}
        >
          <View style={{ gap: 12 }}>
            {imageSource ? (
              <>
                <ViewportFrame theme={theme}>
                  <View
                    style={{
                      width: "100%",
                      alignItems: "center",
                      paddingBottom: VIEWPORT_HANDLE_PAD,
                    }}
                  >
                    <PointerPreviewImage
                      source={imageSource}
                      style={imageStyle}
                      accessibilityLabel="Live dashboard frame"
                      interactive={interactive}
                      onPointerEvent={onPointerEvent}
                      testID="preview-image-fullscreen"
                    />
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
                </ViewportFrame>
                {interactive ? <Text style={styles.muted}>{hint}</Text> : null}
              </>
            ) : (
              <View style={styles.placeholder}>
                <Text style={styles.muted}>No frame yet.</Text>
              </View>
            )}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}
