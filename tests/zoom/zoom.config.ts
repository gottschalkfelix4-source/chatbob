import { defineConfig } from "@playwright/test";
const baseURL = "http://127.0.0.1:18251";
export default defineConfig({
  testDir: ".",
  testMatch: "zoom.spec.ts",
  outputDir: "../../.local/zoom-results",
  workers: 1,
  timeout: 80000,
  use: { baseURL },
  webServer: {
    command: "uv run --frozen python -m tests.ui_server",
    cwd: process.cwd(),
    env: { CHATBOB_E2E_PORT: "18251", CHATBOB_E2E_GATEWAY: "18594" },
    url: baseURL + "/api/ping",
    timeout: 60000,
  },
});
