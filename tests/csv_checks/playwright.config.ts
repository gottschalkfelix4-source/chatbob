import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
const baseURL = "http://127.0.0.1:18183";
export default defineConfig({
  testDir: ".",
  outputDir: resolve(".local/csv-ui/results"),
  workers: 1,
  timeout: 60000,
  expect: { timeout: 8000 },
  use: {
    baseURL,
    actionTimeout: 8000,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    reducedMotion: "reduce",
    screenshot: "only-on-failure",
    serviceWorkers: "block",
  },
  webServer: {
    command: "uv run --frozen python -m tests.csv_checks.ui_server",
    cwd: resolve("."),
    url: baseURL + "/api/ping",
    reuseExistingServer: false,
    timeout: 50000,
  },
});
