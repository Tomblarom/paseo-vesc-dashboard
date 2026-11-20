import type { PluginServerContext } from "@getpaseo/plugin/server";
import { PreviewManager } from "./server/preview";
import { resolveRendererPath } from "./server/renderer-path";
import { previewFrame, previewStart, previewStatus, previewStop } from "./shared/preview";
import { rendererSettings } from "./shared/settings";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(rendererSettings);
  const manager = new PreviewManager({
    rendererPath: async () => {
      const state = await settings.read();
      if (state.status === "invalid") throw new Error(state.error);
      return resolveRendererPath(state.values.checkout);
    },
  });
  server.handle(previewStart, (input) => manager.start(input));
  server.handle(previewStop, (input) => manager.stop(input.owner));
  server.handle(previewStatus, (input) => manager.status(input.owner));
  server.handle(previewFrame, (input) => manager.frame(input.owner, input.afterSeq));
  return () => manager.dispose();
}
