import type { PluginTheme } from "@getpaseo/plugin";
import { useRef, useState } from "react";
import { View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import { VIEWPORT_SCALE_STEP } from "./viewport";

/** Fixed strip height so callers can float controls above it. */
export const SCALE_SLIDER_HEIGHT = 56;
const THUMB_SIZE = 22;

export interface ScaleSliderProps {
  theme: PluginTheme;
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  onChange: (value: number) => void;
}

function round1(value: number): string {
  return (Math.round(value * 10) / 10).toFixed(1);
}

/**
 * Single-track viewport scale slider from React Native primitives (Web and
 * Android). Tap or drag the track; assistive tech uses increment/decrement
 * actions. It lives outside the preview image view, so control gestures never
 * reach QML input. Decorations are pointer-transparent so touch locations
 * stay relative to the full track, including thumb drags. Resize calls stay
 * coalesced upstream: this only reports values.
 */
export function ScaleSlider({ theme, value, min, max, disabled, onChange }: ScaleSliderProps) {
  const [trackWidth, setTrackWidth] = useState(0);
  const liveRef = useRef({ disabled, onChange, min, max });
  liveRef.current = { disabled, onChange, min, max };

  const span = Math.max(VIEWPORT_SCALE_STEP, max - min);
  const ratio = Math.min(1, Math.max(0, (value - min) / span));

  const setFromEvent = (event: GestureResponderEvent) => {
    const live = liveRef.current;
    if (live.disabled || trackWidth <= 0) return;
    const { locationX } = event.nativeEvent;
    if (typeof locationX !== "number" || !Number.isFinite(locationX)) return;
    const position = Math.min(1, Math.max(0, locationX / trackWidth));
    const liveSpan = Math.max(VIEWPORT_SCALE_STEP, live.max - live.min);
    const raw = live.min + position * liveSpan;
    const snapped = Math.round(raw / VIEWPORT_SCALE_STEP) * VIEWPORT_SCALE_STEP;
    const rounded = Math.round(snapped * 10) / 10;
    live.onChange(Math.min(live.max, Math.max(live.min, rounded)));
  };

  const onTrackLayout = (event: LayoutChangeEvent) => {
    setTrackWidth(event.nativeEvent.layout.width);
  };

  return (
    <View
      style={{
        height: SCALE_SLIDER_HEIGHT,
        backgroundColor: theme.colors.surface1,
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
        justifyContent: "center",
        paddingHorizontal: 16,
      }}
    >
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Viewport scale"
        accessibilityValue={{ min, max, now: Number(round1(value)), text: `${round1(value)}×` }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) => {
          if (disabled) return;
          const direction = event.nativeEvent.actionName === "increment" ? 1 : -1;
          const next = Math.round((value + direction * VIEWPORT_SCALE_STEP) * 10) / 10;
          onChange(Math.min(max, Math.max(min, next)));
        }}
        onLayout={onTrackLayout}
        onStartShouldSetResponder={() => !liveRef.current.disabled}
        onMoveShouldSetResponder={() => !liveRef.current.disabled}
        onResponderGrant={setFromEvent}
        onResponderMove={setFromEvent}
        onResponderTerminationRequest={() => false}
        style={{ height: 44, justifyContent: "center", opacity: disabled ? 0.5 : 1 }}
      >
        <View
          pointerEvents="none"
          style={{ height: 4, borderRadius: 2, backgroundColor: theme.colors.surface2 }}
        />
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 0,
            width: `${ratio * 100}%`,
            height: 4,
            borderRadius: 2,
            backgroundColor: theme.colors.accent,
          }}
        />
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: Math.max(0, ratio * (trackWidth - THUMB_SIZE)),
            width: THUMB_SIZE,
            height: THUMB_SIZE,
            borderRadius: THUMB_SIZE / 2,
            backgroundColor: theme.colors.accent,
            borderWidth: 2,
            borderColor: theme.colors.accentForeground,
          }}
        />
      </View>
    </View>
  );
}
