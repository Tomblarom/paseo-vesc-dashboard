import { useSettings, type PluginSurfaceProps, type SettingsState } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsSection } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text } from "react-native";
import { rendererSettings, type RendererSettingsValues } from "../shared/settings";

type ReadySettings = Extract<SettingsState<typeof rendererSettings.schema>, { status: "ready" }>;
type SettingsField = keyof RendererSettingsValues;

function PathEditor({
  settings,
  field,
  label,
  hint,
}: {
  settings: ReadySettings;
  field: SettingsField;
  label: string;
  hint: string;
}) {
  const [draft, setDraft] = useState(settings.values[field]);
  return (
    <SettingsCard>
      <SettingsInput
        label={label}
        hint={hint}
        initialValue={settings.values[field]}
        onChangeText={setDraft}
        disabled={settings.saving}
        error={settings.saveError}
      />
      <SettingsAction
        label={label}
        actionLabel="Save"
        disabled={settings.saving || draft.trim() === settings.values[field]}
        onPress={async () => {
          await settings.save({ ...settings.values, [field]: draft }, settings.revision);
        }}
      />
    </SettingsCard>
  );
}

export function RendererSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(rendererSettings);
  return (
    <SettingsSection title="Renderer">
      {settings.status === "ready" ? (
        <>
          <PathEditor
            key={`checkout:${settings.revision}`}
            settings={settings}
            field="checkout"
            label="Renderer checkout"
            hint="Absolute path of the built plugin checkout on the Paseo host."
          />
          <PathEditor
            key={`vescDevice:${settings.revision}`}
            settings={settings}
            field="vescDevice"
            label="VESC device"
            hint="Character device of the known local VESC, e.g. /dev/ttyACM0. Used by Connect VESC."
          />
          <PathEditor
            key={`simulationCheckout:${settings.revision}`}
            settings={settings}
            field="simulationCheckout"
            label="Simulation checkout"
            hint="Checkout holding ebike.qml (or ebike_dashboard.qml). Empty keeps the built-in dashboard."
          />
        </>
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
