import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config.js";
// Lab only: the browser suite's own settings in the three browsers, one try each.
export default defineConfig({ ...base, retries: 0, reporter: [["list"]], projects: (["Desktop Chrome", "Desktop Firefox", "Desktop Safari"] as const).map((name) => ({ name, use: { ...devices[name], timezoneId: "Europe/London" } })) });
