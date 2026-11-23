import type { PluginTheme } from "@getpaseo/plugin";
import { useMemo, useRef } from "react";
import { PanResponder, Platform, View, type ViewStyle } from "react-native";
import { VIEWPORT_HEIGHT_STEP } from "./viewport";

export const VIEWPORT_HANDLE_HEIGHT = 44;

export interface ViewportHandleProps {
  theme: PluginTheme;
  height: number;
  minHeight: number;
  maxHeight: number;
  /** Qt pixels per screen pixel, so drag deltas stay exact on fitted displays. */
  pointsPerPixel: number;
  disabled: boolean;
  onChange: (height: number) => void;
}

function clampHeight(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Small drag handle centered ON the lower edge of the QML image (overlapping
 * it), moved vertically to change only the real Qt viewport height (width
 * always follows the measured panel). Place it as a sibling AFTER the
 * clipped ViewportFrame inside a wrapper hugging the image: with bottom -22
 * its center lands exactly on the image edge. PanResponder keeps native
 * scrolling from taking over the drag on Android. The positioning wrapper
 * is box-none so QML controls beside the grip keep receiving touches.
 */
export function ViewportHandle({
  theme,
  height,
  minHeight,
  maxHeight,
  pointsPerPixel,
  disabled,
  onChange,
}: ViewportHandleProps) {
  const liveRef = useRef({ disabled, onChange, height, minHeight, maxHeight, pointsPerPixel });
  liveRef.current = { disabled, onChange, height, minHeight, maxHeight, pointsPerPixel };
  const dragRef = useRef({ height: 0, pointsPerPixel: 1 });
  const drag = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => !liveRef.current.disabled,
    onPanResponderGrant: () => {
      const live = liveRef.current;
      dragRef.current = { height: live.height, pointsPerPixel: live.pointsPerPixel };
    },
    onPanResponderMove: (_, { dy }) => {
      const live = liveRef.current;
      if (live.disabled || !Number.isFinite(dy) || dy === 0) return;
      const start = dragRef.current;
      live.onChange(clampHeight(start.height + dy * start.pointsPerPixel, live.minHeight, live.maxHeight));
    },
    onPanResponderTerminationRequest: () => false,
  }), []);

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: -VIEWPORT_HANDLE_HEIGHT / 2,
        height: VIEWPORT_HANDLE_HEIGHT,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Viewport height"
        accessibilityValue={{ min: minHeight, max: maxHeight, now: height }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) => {
          if (disabled) return;
          const direction = event.nativeEvent.actionName === "increment" ? 1 : -1;
          onChange(clampHeight(height + direction * VIEWPORT_HEIGHT_STEP, minHeight, maxHeight));
        }}
        testID="viewport-height-handle"
        {...drag.panHandlers}
        style={[
          {
            width: 120,
            height: VIEWPORT_HANDLE_HEIGHT,
            alignItems: "center",
            justifyContent: "center",
            opacity: disabled ? 0.5 : 1,
          },
          Platform.OS === "web" ? ({ touchAction: "none" } as ViewStyle) : undefined,
        ]}
      >
        <View
          pointerEvents="none"
          style={{
            width: 64,
            height: 18,
            borderRadius: 9,
            backgroundColor: theme.colors.accent,
            borderWidth: 2,
            borderColor: theme.colors.accentForeground,
            alignItems: "center",
            justifyContent: "center",
            gap: 3,
          }}
        >
          <View
            pointerEvents="none"
            style={{ width: 24, height: 2, borderRadius: 1, backgroundColor: theme.colors.accentForeground }}
          />
          <View
            pointerEvents="none"
            style={{ width: 24, height: 2, borderRadius: 1, backgroundColor: theme.colors.accentForeground }}
          />
        </View>
      </View>
    </View>
  );
}
