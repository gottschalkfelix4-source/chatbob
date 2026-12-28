import { defineConfig } from "@playwright/test";
const host = "http://127.0.0.1:18177";
export default defineConfig({
  testDir: "tests/ui",
  timeout: 45000,
  expect: { timeout: 8000 },
  workers: 1,
  fullyParallel: false,
  use: {
    baseURL: host,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1440, height: 900 },
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
  },
  webServer: {
    command: "uv run python -m tests.ui_server",
    url: host + "/api/ping",
    timeout: 90000,
    reuseExistingServer: false,
  },
});
