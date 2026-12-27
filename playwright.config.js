import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "test",
  testMatch: "**/*.spec.js",
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:3111",
    channel: process.env.BROWSER_CHANNEL || "chrome",
  },
});
