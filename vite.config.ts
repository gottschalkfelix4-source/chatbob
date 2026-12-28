import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  base: "./",
  server: { proxy: { "/api": { target: "http://127.0.0.1:8177", ws: true } } },
  test: { include: ["web/**/*.test.ts"] },
});
