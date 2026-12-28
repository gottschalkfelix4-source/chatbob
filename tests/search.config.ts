import { defineConfig } from "@playwright/test";
import base from "./simple.config";

const baseURL = "http://127.0.0.1:18411";
export default defineConfig({
  ...base,
  testMatch: "search.spec.ts",
  outputDir: ".local/search-results",
  use: { ...base.use, baseURL },
  webServer: {
    ...(base.webServer as Record<string, any>),
    command: "uv run --frozen python -m tests.ui_server",
    env: {
      CHATBOB_UI_VARIANT: "gateway",
      CHATBOB_E2E_PORT: "18411",
      CHATBOB_E2E_GATEWAY: "18412",
    },
    url: baseURL + "/api/ping",
  },
});
