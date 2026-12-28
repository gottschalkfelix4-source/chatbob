import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
const host = "http://127.0.0.1:18427";
export default defineConfig({
  testDir: ".",
  testMatch: "extensions.spec.ts",
  timeout: 37000,
  expect: { timeout: 7500 },
  workers: 1,
  fullyParallel: false,
  outputDir: resolve(".local/extension-checks/results"),
  use: {
    baseURL: host,
    screenshot: "only-on-failure",
    viewport: { width: 1440, height: 940 },
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
  },
  webServer: {
    command: "uv run --frozen python -m tests.extensions.ui_server",
    cwd: resolve("."),
    url: host + "/api/ping",
    timeout: 35000,
    reuseExistingServer: false,
  },
});
