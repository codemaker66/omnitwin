import { defineConfig, devices } from "@playwright/test";
import { API_ORIGIN, WEB_ORIGIN, WEB_PORT } from "./e2e/journeys/support/addresses.js";

// ---------------------------------------------------------------------------
// The journeys: each everyday office job done as a person would, against the
// real API and a real database, and scored on its clicks and typed fields.
//
//   pnpm --filter @omnitwin/web exec playwright test -c playwright.journeys.config.ts
//
// e2e/journeys/README.md says what a journey is and how to start the stack it
// needs. This file is apart from playwright.config.ts on purpose: a journey is
// a *.journey.ts file, which that configuration never lists, so the browser
// suite and its inventory are untouched.
//
// One worker, because the journeys share one database. No retries: a journey
// that passes on a second try is a finding, not a pass.
// ---------------------------------------------------------------------------

const IS_CI = process.env["CI"] !== undefined;

export default defineConfig({
  testDir: "./e2e/journeys",
  testMatch: "*.journey.ts",
  globalSetup: "./e2e/journeys/support/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  // The JSON report is what the completeness check reads (scripts/journeys-report.mjs).
  reporter: [["line"], ...(IS_CI ? [["github"] as const] : []), ["json", { outputFile: "journeys-report/playwright.json" }]],
  outputDir: "./test-results/journeys",
  timeout: 120_000,
  expect: { timeout: 20_000 },

  use: {
    baseURL: WEB_ORIGIN,
    actionTimeout: 20_000,
    navigationTimeout: 90_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    serviceWorkers: "block",
  },

  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // The venue's own zone, whatever zone the machine running this keeps.
        timezoneId: "Europe/London",
      },
    },
  ],

  // Only the web app is started here, on a port of its own and told where the stack's API is. The stack itself
  // (database, seed, stand-in mail provider, API) is started before this runs.
  webServer: {
    command: `pnpm dev --host 127.0.0.1 --port ${String(WEB_PORT)} --strictPort`,
    url: WEB_ORIGIN,
    env: { VITE_API_URL: API_ORIGIN },
    // Never a server already on that port: it could be another checkout's, and the journeys would measure it.
    reuseExistingServer: false,
    timeout: 180_000,
    ...(IS_CI ? { stdout: "pipe" as const } : {}),
  },
});
