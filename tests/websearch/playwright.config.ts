import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const baseURL = "http://127.0.0.1:18449";
export default defineConfig({
  testDir: ".",
  outputDir: root + "/.local/websearch/test-results",
  workers: 1,
  timeout: 50000,
  expect: { timeout: 8000 },
  use: {
    baseURL,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    viewport: { width: 1280, height: 840 },
    reducedMotion: "no-preference",
    screenshot: "only-on-failure",
    serviceWorkers: "block",
  },
  webServer: {
    command: "uv run --frozen python -m tests.websearch.ui_server",
    cwd: root,
    url: baseURL + "/api/ping",
    reuseExistingServer: false,
    timeout: 60000,
  },
});
