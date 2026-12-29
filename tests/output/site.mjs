import { build } from "vite";
import react from "@vitejs/plugin-react";

// Use production timing, including lazy chunks and CSS, in an isolated output directory.
const config = {
  configFile: false,
  envDir: false,
  base: "./",
  plugins: [react()],
  logLevel: "error",
  cacheDir: ".local/output-checks/cache",
  build: { outDir: ".local/output-checks/dist" },
};
await build(config);
