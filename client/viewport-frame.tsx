import type { PluginTheme } from "@getpaseo/plugin";
import type { ReactNode } from "react";
import { View } from "react-native";

/**
 * Shared viewport frame: the Qt image on top with the scale strip directly
 * below it, inside one border. The strip never covers QML content (in
 * particular no bottom navigation); the floating fullscreen button stays an
 * overlay inside the frame.
 */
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
