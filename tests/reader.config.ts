import { defineConfig } from "@playwright/test";
import base from "./simple.config";
const baseURL = "http://127.0.0.1:18413";
export default defineConfig({
  ...base,
  testMatch: "reader.spec.ts",
  outputDir: ".local/reader-results",
  timeout: 30000,
  use: { ...base.use, baseURL, actionTimeout: 6000 },
  webServer: {
    command: "uv run --frozen python -m tests.browser_fixture",
    cwd: process.cwd(),
    env: {
      CHATBOB_UI_VARIANT: "gateway",
      CHATBOB_E2E_PORT: "18413",
      CHATBOB_E2E_GATEWAY: "18414",
    },
    url: baseURL + "/api/ping",
  },
});
