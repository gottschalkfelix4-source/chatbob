import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../", import.meta.url));
const baseURL = "http://127.0.0.1:18453";
export default defineConfig({
  testDir: ".",
  workers: 1,
  timeout: 85000,
  expect: { timeout: 6000 },
  outputDir: root + "/.local/office-browser/results",
  use: {
    actionTimeout: 6500,
    baseURL,
    locale: "de-DE",
    viewport: { width: 1440, height: 940 },
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "uv run --frozen python -m tests.officeview.ui_server",
    cwd: root,
    url: baseURL + "/api/ping",
    reuseExistingServer: false,
  },
});
