import { useSettings, type PluginSurfaceProps, type SettingsState } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsSection } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text } from "react-native";
import { rendererSettings } from "../shared/settings";

type ReadySettings = Extract<SettingsState<typeof rendererSettings.schema>, { status: "ready" }>;

function CheckoutEditor({ settings }: { settings: ReadySettings }) {
  const [checkout, setCheckout] = useState(settings.values.checkout);
  return (
    <SettingsCard>
      <SettingsInput
        label="Renderer checkout"
        hint="Absolute path of the built plugin checkout on the Paseo host."
        initialValue={settings.values.checkout}
        onChangeText={setCheckout}
        disabled={settings.saving}
        error={settings.saveError}
      />
      <SettingsAction
        label="Renderer checkout"
        actionLabel="Save"
        disabled={settings.saving || checkout.trim() === settings.values.checkout}
        onPress={async () => { await settings.save({ checkout }, settings.revision); }}
      />
    </SettingsCard>
  );
}

export function RendererSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(rendererSettings);
  return (
    <SettingsSection title="Renderer">
      {settings.status === "ready" ? (
        <CheckoutEditor key={settings.revision} settings={settings} />
      ) : (
        <Text style={{ color: theme.colors.foreground }}>
          {settings.status === "loading" ? "Loading renderer settings…" : settings.error}
        </Text>
      )}
      {settings.status === "invalid" ? (
        <SettingsAction label="Renderer settings" actionLabel="Reset" onPress={settings.reset} />
      ) : null}
      {settings.status === "error" ? (
        <SettingsAction label="Renderer settings" actionLabel="Retry" onPress={settings.reload} />
      ) : null}
    </SettingsSection>
  );
}
