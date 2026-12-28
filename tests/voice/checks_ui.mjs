import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

// The production worker runs under its normal path and scope. No native OS
// notifications or push services are accessed. The shim only exists in Vite here.
const worker = ["tests/voice/checks_worker.js", "public/task-worker.js"]
  .map((path) => readFileSync(path, "utf8"))
  .join("\n");
const meter = readFileSync("tests/voice/checks-meter.js", "utf8");
const vite = await createServer({
  configFile: false,
  envDir: false,
  plugins: [
    react(),
    {
      name: "fake-notification-device",
      configureServer(server) {
        server.middlewares.use("/checks-meter.js", (_req, res) => {
          res.writeHead(200, {
            "Content-Type": "application/javascript",
            "Cache-Control": "no-store",
          });
          res.end(meter);
        });
        server.middlewares.use("/task-worker.js", (_req, res) => {
          res.writeHead(200, {
            "Content-Type": "application/javascript",
            "Cache-Control": "no-store",
          });
          res.end(worker);
        });
      },
    },
  ],
  cacheDir: ".local/voice-checks/vite",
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
await vite.listen();
