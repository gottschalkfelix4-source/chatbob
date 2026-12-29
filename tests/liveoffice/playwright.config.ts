import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const baseURL = "http://127.0.0.1:18457";

export default defineConfig({
  testDir: ".",
  outputDir: root + "/.local/liveoffice/results",
  workers: 1,
  timeout: 60000,
  expect: { timeout: 10000 },
  use: {
    baseURL,
    actionTimeout: 10000,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    viewport: { width: 1640, height: 940 },
    screenshot: "only-on-failure",
    serviceWorkers: "block",
  },
  webServer: {
    command: "uv run --frozen python -m tests.liveoffice.ui_server",
    cwd: root,
    url: baseURL + "/api/ping",
    reuseExistingServer: false,
    timeout: 60000,
  },
});
