import { serveUI } from "../serve_ui.mjs";
import { readFileSync } from "node:fs";

// Only the isolated measurement server adds the virtual output and the
// notification shim. The production files stay unchanged.
const worker = ["tests/voice/checks_worker.js", "public/task-worker.js"]
  .map((path) => readFileSync(path, "utf8"))
  .join("\n");
const meter = readFileSync("tests/voice/checks-meter.js", "utf8");
await serveUI("voice-checks", [
  {
    name: "fake-notification-device",
    configurePreviewServer(server) {
      for (const [path, content] of [
        ["/checks-meter.js", meter],
        ["/task-worker.js", worker],
      ]) {
        server.middlewares.use(path, (_req, res) => {
          res.writeHead(200, {
            "Content-Type": "application/javascript",
            "Cache-Control": "no-store",
          });
          res.end(content);
        });
      }
    },
  },
]);
