import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const app = await createServer({
  plugins: [react()],
  configFile: false,
  envDir: false,
  cacheDir: ".local/accessible-ui/cache",
  server: {
    host: "127.0.0.1",
    port: 18461,
    strictPort: true,
    hmr: false,
    watch: null,
    proxy: { "/api": "http://127.0.0.1:18460" },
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
await app.listen();
