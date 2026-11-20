import type { PluginClientContext } from "@getpaseo/plugin/client";
import { DashboardPanel } from "./client/dashboard";
import { RendererSettings } from "./client/settings";

export default function contribute(client: PluginClientContext) {
  client.addSettingsScreen({
    id: "renderer",
    title: "VESC Dashboard",
    icon: "Gauge",
    Component: RendererSettings,
  });
  client.addWorkspacePanel({
    id: "dashboard",
    title: "VESC Dashboard",
    icon: "Gauge",
    context: "workspace",
    Component: DashboardPanel,
  });
  client.addCommandCenterItem({
    id: "open-dashboard",
    title: "Open VESC dashboard",
    icon: "Gauge",
    keywords: ["vesc", "dashboard", "preview", "simulator", "loopback"],
    context: "workspace",
    onSelect({ openPanel }) {
      openPanel("dashboard");
    },
  });
  return () => {};
}
