import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const rendererSettings = defineSettings({
  id: "renderer",
  scope: "host",
  version: 1,
  schema: z.object({
    checkout: z.string().trim().max(4096).refine(
      (path) => path === "" || (path.startsWith("/") && !path.includes("\0")),
      "Enter an absolute path on the Paseo host.",
    ).default(""),
  }),
});
