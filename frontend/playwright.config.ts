import { defineConfig } from "@playwright/test";
export default defineConfig({
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:4278",
    channel: "chrome",
    viewport: { width: 1320, height: 850 },
  },
  webServer: {
    command:
      "npx --no-install vite preview --host 127.0.0.1 --strictPort --port 4278",
    port: 4278,
  },
});
