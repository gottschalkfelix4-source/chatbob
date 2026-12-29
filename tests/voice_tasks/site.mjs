import { build } from "vite";
import react from "@vitejs/plugin-react";

await build({
  configFile: false,
  envDir: false,
  logLevel: "error",
  plugins: [react()],
  base: "./",
  cacheDir: ".local/voice-tasks/cache",
  build: { outDir: ".local/voice-tasks/dist" },
});
