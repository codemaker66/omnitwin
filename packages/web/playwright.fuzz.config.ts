import { defineConfig } from "@playwright/test";
import journeys from "./playwright.journeys.config.js";

// The browser monkey (e2e/fuzz/monkey.fuzz.ts): the journeys' own setting, the
// same stack and the same web server, with only the *.fuzz.ts files, which
// neither the browser suite nor the journeys ever list.
export default defineConfig({
  ...journeys,
  testDir: "./e2e/fuzz",
  testMatch: "*.fuzz.ts",
  // The journeys' own opening asks for a stack that nobody has written to; the monkey writes.
  globalSetup: [],
  reporter: [["line"]],
  outputDir: "./test-results/fuzz",
  timeout: 10 * 60_000,
  use: { ...journeys.use, trace: "off", actionTimeout: 5_000 },
});
