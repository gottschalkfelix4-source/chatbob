import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
const baseURL = "http://127.0.0.1:18435";
export default defineConfig({
  testDir: "..",
  testMatch: ["**/workspace_checks/workspace.spec.ts", "**/reader.spec.ts"],
  timeout: 24000,
  expect: { timeout: 6000 },
  workers: 1,
  fullyParallel: false,
  outputDir: resolve(".local/workspace-checks/results"),
  use: {
    baseURL,
    actionTimeout: 5500,
    viewport: { width: 1440, height: 940 },
    screenshot: "only-on-failure",
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
  },
  webServer: {
    command:
      "uv run --frozen --offline python -m tests.workspace_checks.ui_server",
    cwd: resolve("."),
    url: baseURL + "/api/ping",
    timeout: 35000,
    reuseExistingServer: false,
  },
});
