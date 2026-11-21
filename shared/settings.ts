import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

const hostPath = z.string().trim().max(4096).refine(
  (path) => path === "" || (path.startsWith("/") && !path.includes("\0")),
  "Enter an absolute path on the Paseo host.",
);

export const rendererSettings = defineSettings({
  id: "renderer",
  scope: "host",
  version: 2,
  schema: z.object({
    checkout: hostPath.default(""),
    // Character device of the known local VESC (e.g. /dev/ttyACM0, or a
    // /dev/pts/N peer in tests). Server-validated as a character device at
    // each Connect; never taken from panel input.
    vescDevice: hostPath.default(""),
    // Simulation checkout holding the dashboard QML (ebike.qml convention,
    // ebike_dashboard.qml on some branches). Empty keeps the built-in
    // Qt resource dashboard. Re-resolved at each Simulator start.
    simulationCheckout: hostPath.default(""),
  }),
  migrate: (values) => {
    const doc = (values ?? {}) as Record<string, unknown>;
    return {
      checkout: typeof doc.checkout === "string" ? doc.checkout : "",
      vescDevice: typeof doc.vescDevice === "string" ? doc.vescDevice : "",
      simulationCheckout: typeof doc.simulationCheckout === "string" ? doc.simulationCheckout : "",
    };
  },
});

export type RendererSettingsValues = {
  checkout: string;
  vescDevice: string;
  simulationCheckout: string;
};
