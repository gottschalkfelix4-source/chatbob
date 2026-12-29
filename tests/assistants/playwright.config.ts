import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
const baseURL = "http://127.0.0.1:18435";
export default defineConfig({
  testDir: "..",
  testMatch: ["**/assistants/office.spec.ts", "**/media/assistants.spec.ts"],
  timeout: 30000,
  expect: { timeout: 6000 },
  workers: 1,
  fullyParallel: false,
  outputDir: resolve(".local/assistant-tests/results"),
  use: {
    baseURL,
    viewport: { width: 1440, height: 940 },
    screenshot: "only-on-failure",
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
  },
  webServer: {
    command: "uv run --frozen python -m tests.assistants.ui_server",
    cwd: resolve("."),
    url: baseURL + "/api/ping",
    timeout: 35000,
    reuseExistingServer: false,
  },
});
