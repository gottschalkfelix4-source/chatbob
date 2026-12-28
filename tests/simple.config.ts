import { defineConfig } from "@playwright/test";
const baseURL = "http://127.0.0.1:18236";
export default defineConfig({
  testDir: ".",
  testMatch: "simple.spec.ts",
  outputDir: ".local/simple-results",
  timeout: 60000,
  workers: 1,
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1600, height: 910 },
    locale: "de-DE",
  },
  webServer: {
    command: "uv run --frozen python -m tests.ui_server",
    cwd: process.cwd(),
    env: {
      CHATBOB_UI_VARIANT: "gateway",
      CHATBOB_E2E_PORT: "18236",
      CHATBOB_E2E_GATEWAY: "18593",
    },
    url: baseURL + "/api/ping",
    timeout: 90000,
  },
});
