import type { PluginTheme } from "@getpaseo/plugin";
import type { ReactNode } from "react";
import { View } from "react-native";

/** Border shared by the panel and fullscreen QML views. */
export function ViewportFrame({ theme, children }: { theme: PluginTheme; children: ReactNode }) {
  return (
    <View
      style={{
        borderWidth: 1,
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
