import { defineConfig, devices } from "@playwright/test";
import { AUTH_STATE } from "./tests/e2e/paths";

const PORT = 3000;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  globalSetup: "./tests/e2e/global-setup.ts",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "public",
      testMatch: /auth\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "signed-in",
      testMatch: /(dashboard|screenshots)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: AUTH_STATE },
    },
  ],
  webServer: {
    // CI tests the production build (built in an earlier step); locally, dev.
    command: process.env.CI ? "pnpm start" : "pnpm dev",
    url: `http://localhost:${PORT}`,
    // CI starts `pnpm start` itself (Lighthouse runs against the same server).
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
