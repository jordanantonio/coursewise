import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  // `.e2e.ts`, not `.spec.ts`, so the root Vitest run doesn't pick these up.
  testMatch: "**/*.e2e.ts",
  forbidOnly: !!process.env.CI,
  use: { baseURL: "http://localhost:4321" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // --ignore-lock keeps Astro in the foreground when it detects an agent shell.
    command: "pnpm build && pnpm preview --port 4321 --ignore-lock",
    // Stable synthetic courses even when a contributor has fetched real data locally.
    env: { COURSEWISE_DATA: "synthetic" },
    url: "http://localhost:4321",
    reuseExistingServer: !process.env.CI,
  },
});
