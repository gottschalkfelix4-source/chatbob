import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const url = "http://127.0.0.1:18484";
export default defineConfig({
  testDir: ".",
  outputDir: root + "/.local/library-ui/results",
  workers: 1,
  timeout: 65000,
  expect: { timeout: 12000 },
  use: {
    baseURL: url,
    actionTimeout: 12000,
    serviceWorkers: "block",
    viewport: { width: 1366, height: 768 },
    screenshot: "only-on-failure",
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    launchOptions: {
      args: [
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",
        "--disable-background-timer-throttling",
      ],
    },
  },
  webServer: {
    command: "uv run --frozen python -m tests.library.ui_server",
    cwd: root,
    url: url + "/api/ping",
    timeout: 90000,
    reuseExistingServer: false,
  },
});
