import { useEffect, useRef, useState } from "react";
import {
  Image,
  Platform,
  View,
  type GestureResponderEvent,
  type ImageSourcePropType,
  type LayoutChangeEvent,
  type ViewStyle,
} from "react-native";
import {
  normalizePointerPoint,
  type PointerPhase,
  type PreviewInputEvent,
} from "./pointer";
import { focusWebPreview, onWebPreviewKey } from "./web";

interface PointerPreviewImageProps {
  source: ImageSourcePropType;
  style?: ViewStyle;
  accessibilityLabel: string;
  interactive: boolean;
  onInputEvent: (event: PreviewInputEvent) => void;
  testID?: string;
}

/**
 * Live preview image with single-pointer press/move/release/cancel capture.
 * Uses the cross-platform responder API (Web and Android). The view claims
 * the responder only for touches starting on the image while `interactive`,
 * and refuses termination mid-gesture, so parents cannot steal an active
 * drag on the image while sibling controls keep working around it.
 */
export function PointerPreviewImage({
  source,
  style,
  accessibilityLabel,
  interactive,
  onInputEvent,
  testID,
}: PointerPreviewImageProps) {
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  const trackingRef = useRef(false);
  const viewRef = useRef<View>(null);
  const lastPointRef = useRef({ x: 0.5, y: 0.5 });
  const liveRef = useRef({ interactive, onInputEvent });
  liveRef.current = { interactive, onInputEvent };

  useEffect(() => {
    if (!interactive) trackingRef.current = false;
    if (interactive) return onWebPreviewKey(viewRef.current, (event) => liveRef.current.onInputEvent(event));
  }, [interactive]);

  const pointFor = (event: GestureResponderEvent) => {
    const { locationX, locationY } = event.nativeEvent;
    if (typeof locationX !== "number" || typeof locationY !== "number") return undefined;
    return normalizePointerPoint(layout.width, layout.height, locationX, locationY);
  };

  const emit = (phase: PointerPhase, event: GestureResponderEvent) => {
    const measured = pointFor(event);
    if (!measured) {
      // Terminal phases fall back to the last known point so a tap always
      // completes its press/release pair even if the release has no location.
      if (phase === "press" || phase === "move") return;
      const fallback = lastPointRef.current;
      liveRef.current.onInputEvent({ phase, x: fallback.x, y: fallback.y });
      return;
    }
    lastPointRef.current = measured;
    liveRef.current.onInputEvent({ phase, x: measured.x, y: measured.y });
  };

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setLayout({ width, height });
  };

  return (
    <View
      ref={viewRef}
      accessible={false}
      tabIndex={Platform.OS === "web" && interactive ? 0 : undefined}
      testID={testID}
      onLayout={onLayout}
      onStartShouldSetResponder={() => liveRef.current.interactive}
      onMoveShouldSetResponder={() => liveRef.current.interactive}
      onResponderGrant={(event) => {
        if (!liveRef.current.interactive) return;
        focusWebPreview(viewRef.current);
        trackingRef.current = true;
        emit("press", event);
      }}
      onResponderMove={(event) => {
        if (!trackingRef.current || !liveRef.current.interactive) return;
        emit("move", event);
      }}
      onResponderRelease={(event) => {
        if (!trackingRef.current) return;
        trackingRef.current = false;
        emit("release", event);
      }}
      onResponderTerminate={(event) => {
        if (!trackingRef.current) return;
        trackingRef.current = false;
        emit("cancel", event);
      }}
      onResponderTerminationRequest={() => false}
      style={[
        style,
        { overflow: "hidden" },
        // react-native-web: keep browser gestures from hijacking the image.
        interactive ? ({ touchAction: "none" } as unknown as ViewStyle) : null,
      ]}
    >
      <Image
        source={source}
        style={{ width: "100%", height: "100%" }}
        resizeMode="contain"
        fadeDuration={0}
        accessibilityLabel={accessibilityLabel}
      />
    </View>
  );
}
