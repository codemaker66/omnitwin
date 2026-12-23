import { defineConfig, devices } from "@playwright/test";

// ---------------------------------------------------------------------------
// The journeys' instrument, checked without the stack.
//
//   pnpm --filter @omnitwin/web exec playwright test -c playwright.journeys-instrument.config.ts
//
// e2e/journeys/instrument/*.check.ts hold the measure to its own rules: the
// targets file, the judging of a count, the completeness of a run, and the
// hand counter itself on pages answered from a string. No web server, no API
// and no database is started. These are not journeys: a journey is a
// *.journey.ts file, run by playwright.journeys.config.ts.
// ---------------------------------------------------------------------------

export default defineConfig({
  testDir: "./e2e/journeys/instrument",
  testMatch: "*.check.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: process.env["CI"] !== undefined ? [["line"], ["github"]] : "line",
  timeout: 30_000,
  outputDir: "./test-results/journeys-instrument",
  use: {
    serviceWorkers: "block",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], timezoneId: "Europe/London" },
    },
  ],
});
