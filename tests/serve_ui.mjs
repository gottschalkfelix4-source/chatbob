import { build, preview } from "vite";
import react from "@vitejs/plugin-react";

// Serve just the bundled application on the local test port. The development
// server would transform source modules during the flows and observe the tree.
export async function serveUI(directory, plugins = []) {
  const config = {
    configFile: false,
    envDir: false,
    base: "./",
    logLevel: "error",
    cacheDir: ".local/" + directory + "/cache",
    build: { outDir: ".local/" + directory + "/dist" },
  };
  await build({ ...config, plugins: [react()] });
  await preview({
    ...config,
    plugins,
    preview: {
      host: "127.0.0.1",
      port: 18461,
      strictPort: true,
      proxy: { "/api": "http://127.0.0.1:18460" },
    },
  });
}
