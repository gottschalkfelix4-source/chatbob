import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const host = "http://127.0.0.1:18449";
export default defineConfig({
  testDir: ".",
  testMatch: "access.spec.ts",
  workers: 1,
  timeout: 30000,
  expect: { timeout: 6000 },
  outputDir: root + "/.local/adminreview-ui/test-results",
  use: {
    baseURL: host,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    viewport: { width: 1440, height: 900 },
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "uv run --offline --frozen python -m tests.adminreview.ui_server",
    cwd: root,
    url: host + "/api/ping",
    reuseExistingServer: false,
    timeout: 60000,
  },
});
