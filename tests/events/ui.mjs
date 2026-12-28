import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const ui = await createServer({
  configFile: false,
  envDir: false,
  base: "/lab/",
  plugins: [react()],
  cacheDir: ".local/event-checks/vite",
  server: {
    host: "127.0.0.1",
    port: 18464,
    strictPort: true,
    hmr: false,
    watch: null,
    proxy: {
      "/lab/api": {
        target: "http://127.0.0.1:18463",
        rewrite: (path) => path.replace(/^\/lab/, ""),
      },
    },
    fs: {
      deny: [
        ".env",
        ".env.*",
        "**/.local/**",
        "**/.data/**",
        "**/.git/**",
        "**/*.{key,pem,db,sqlite}",
      ],
    },
  },
});
await ui.listen();
