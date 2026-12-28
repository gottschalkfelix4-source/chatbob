import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
const host = "http://127.0.0.1:18445";
const root = fileURLToPath(new URL("../../", import.meta.url));
export default defineConfig({
  testDir: ".",
  outputDir: root + "/.local/team-browser/test-results",
  workers: 1,
  timeout: 50000,
  expect: { timeout: 8000 },
  use: {
    baseURL: host,
    viewport: { width: 1440, height: 900 },
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "uv run --frozen python -m tests.team_browser",
    cwd: root,
    url: host + "/api/ping",
    timeout: 60000,
    reuseExistingServer: false,
  },
});
