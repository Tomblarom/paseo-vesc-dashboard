import type { PluginServerContext } from "@getpaseo/plugin/server";
import { PreviewManager } from "./server/preview";
import { resolveRendererPath } from "./server/renderer-path";
import { previewFrame, previewPointer, previewResize, previewStart, previewStatus, previewStop } from "./shared/preview";
import { rendererSettings } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(rendererSettings);
  const manager = new PreviewManager({
    rendererPath: async () => {
      const state = await settings.read();
      if (state.status === "invalid") throw new Error(state.error);
      return resolveRendererPath(state.values.checkout);
    },
    readTransportSettings: async () => {
      const state = await settings.read();
      if (state.status === "invalid") throw new Error(state.error);
      return {
        vescDevice: state.values.vescDevice,
        simulationCheckout: state.values.simulationCheckout,
      };
    },
  });
  server.handle(previewStart, (input) => manager.start(input));
  server.handle(previewStop, (input) => manager.stop(input.owner, input.demo));
  server.handle(previewStatus, (input) => manager.status(input.owner));
  server.handle(previewFrame, (input) => manager.frame(input.owner, input.afterSeq));
  server.handle(previewPointer, (input) => manager.pointer(input));
  server.handle(previewResize, (input) => manager.resize(input));
  return () => manager.dispose();
}
