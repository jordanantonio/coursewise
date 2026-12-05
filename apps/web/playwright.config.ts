import { defineConfig, devices } from "@playwright/test";

// E2E_PORT lets parallel worktrees run e2e without reusing each other's server.
const port = process.env.E2E_PORT ?? "4321";

export default defineConfig({
  testDir: "e2e",
  // `.e2e.ts`, not `.spec.ts`, so the root Vitest run doesn't pick these up.
  testMatch: "**/*.e2e.ts",
  forbidOnly: !!process.env.CI,
  use: { baseURL: `http://localhost:${port}` },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // --ignore-lock keeps Astro in the foreground when it detects an agent shell.
    command: `pnpm build && pnpm preview --port ${port} --ignore-lock`,
    // Stable synthetic courses even when a contributor has fetched real data locally.
    env: {
      COURSEWISE_DATA: "synthetic",
      ...(process.env.PUBLIC_REVIEWS_SUBMISSIONS_ENABLED
        ? { PUBLIC_REVIEWS_SUBMISSIONS_ENABLED: process.env.PUBLIC_REVIEWS_SUBMISSIONS_ENABLED }
        : {}),
    },
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
  },
});
