import type { PluginTheme } from "@getpaseo/plugin";
import type { ReactNode } from "react";
import { View } from "react-native";
import { VIEWPORT_FRAME_BORDER } from "./viewport";

/** Border shared by the panel and fullscreen QML views. */
export function ViewportFrame({ theme, children }: { theme: PluginTheme; children: ReactNode }) {
  return (
    <View
      style={{
        borderWidth: VIEWPORT_FRAME_BORDER,
        borderColor: theme.colors.border,
        borderRadius: 8,
        overflow: "hidden",
        backgroundColor: theme.colors.surface1,
      }}
    >
      {children}
    </View>
  );
}
