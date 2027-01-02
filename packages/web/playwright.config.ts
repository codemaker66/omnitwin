import { defineConfig, devices } from "@playwright/test";
import { captureLaunchOptions } from "./e2e/support/capture-launch.js";

// ---------------------------------------------------------------------------
// Playwright E2E configuration — OMNITWIN web package
//
// Runs against local Vite dev server. Start the API separately if needed.
// Usage:
//   pnpm --filter @omnitwin/web e2e        (runs tests)
//   pnpm --filter @omnitwin/web e2e:ui     (interactive mode)
//   $env:E2E_WEB_SERVER="preview"; pnpm --filter @omnitwin/web e2e
//     (runs against an existing production build via Vite preview)
//   $env:E2E_WEB_SERVER="built"; pnpm --filter @omnitwin/web e2e
//     (runs against an existing development build, as CI's shards do: e2e/vite.built.config.ts)
// ---------------------------------------------------------------------------

const WEB_SERVER_MODE = process.env["E2E_WEB_SERVER"] ?? "dev";
const IS_PREVIEW_MODE = WEB_SERVER_MODE === "preview";
const IS_BUILT_MODE = WEB_SERVER_MODE === "built";
const START_SERVER = process.env["E2E_START_SERVER"] !== "false";
const EXPLICIT_BASE_URL = process.env["E2E_BASE_URL"];
const BROWSER_CHANNEL = process.env["E2E_BROWSER_CHANNEL"];
const IS_CI = Boolean(process.env["CI"]);
// Only the value 1 asks for the warm-up, and the visitor's own build has nothing to warm.
const WARM_UP = process.env["E2E_WARM_UP"] === "1" && !IS_PREVIEW_MODE;

function selectedDevPort(): string | undefined {
  // Preview mode and an explicitly external target do not use a dev port.
  if (IS_PREVIEW_MODE || (!START_SERVER && EXPLICIT_BASE_URL !== undefined)) return undefined;
  const port = process.env["E2E_PORT"];
  if (port === undefined) return undefined;
  const value = Number(port);
  if (!/^\d+$/.test(port) || !Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error("E2E_PORT must be an integer between 1 and 65535.");
  }
  return value.toString();
}

const DEV_PORT = selectedDevPort();
const DEFAULT_DEV_URL = DEV_PORT === undefined ? "http://localhost:5173" : `http://127.0.0.1:${DEV_PORT}`;
const BASE_URL = EXPLICIT_BASE_URL ?? (IS_PREVIEW_MODE ? "http://127.0.0.1:4176" : DEFAULT_DEV_URL);

function webServerCommand(): string {
  if (IS_PREVIEW_MODE) {
    return "pnpm exec vite preview --host 127.0.0.1 --port 4176";
  }
  // E2E_PORT pins the dev server to a port nothing else squats: vite's
  // default 5173 is contested on shared dev machines, and reuseExistingServer
  // then attaches the run to whatever code the squatter serves. --host
  // 127.0.0.1 on both sides because Windows resolves localhost to ::1 first
  // while vite binds v4, which times out the readiness poll against a
  // healthy server.
  // The built app stands where the development server would: a few cases name that address.
  if (IS_BUILT_MODE) {
    const at = DEV_PORT === undefined ? "--port 5173" : `--host 127.0.0.1 --port ${DEV_PORT}`;
    return `pnpm exec vite preview --config e2e/vite.built.config.ts --mode development ${at} --strictPort`;
  }
  if (DEV_PORT === undefined) return "pnpm dev";
  return `pnpm dev --host 127.0.0.1 --port ${DEV_PORT} --strictPort`;
}

export default defineConfig({
  testDir: "./e2e",
  // CI's browser shards set E2E_WARM_UP to 1, so that the planner is opened once before the first case and a shard's
  // first planner case does not spend its own time on what only the first one waits for: a freshly started server
  // (e2e/support/warm-the-server.ts) or, against the built app, the hall's shaders (e2e/support/warm-the-graphics.ts).
  // Nothing else sets it: a local run usually meets a server that is warm already, and the GPU gate's worker keeps
  // its own run.
  ...(WARM_UP ? { globalSetup: IS_BUILT_MODE ? "./e2e/support/warm-the-graphics.ts" : "./e2e/support/warm-the-server.ts" } : {}),
  fullyParallel: true,
  forbidOnly: IS_CI,
  retries: process.env["CI"] !== undefined ? 2 : 0,
  workers: process.env["CI"] !== undefined ? 1 : undefined,
  // The GitHub reporter emits failure annotations only when the run ends.
  // Print each case immediately, and leave time for reports and artifact upload
  // before the 30-minute Actions job deadline even if the suite stalls.
  reporter: process.env["CI"] !== undefined
    ? [["line"], ["github"], ["json", { outputFile: "playwright-report/results.json" }]]
    : "html",
  globalTimeout: process.env["CI"] !== undefined ? 26 * 60_000 : undefined,
  timeout: 30_000,

  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    // The planner asks a new, empty layout what the event is (T-674,
    // lib/event-kind-record). Every case starts on a device that has been told
    // not to ask (the `?event-question=off` record), so the question never
    // stands between a case and the room it tests; the picker's own cases
    // turn it back on with `?event-question=on`.
    storageState: {
      cookies: [],
      origins: [{
        origin: new URL(BASE_URL).origin,
        localStorage: [{ name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) }],
      }],
    },
  },

  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // Venue-facing visual and date assertions must not depend on the CI
        // runner's host timezone. Trades Hall operates in Europe/London.
        timezoneId: "Europe/London",
        // Against the built app the planner is drawn by the renderer the capture cases use (support/capture-launch.ts):
        // it keeps the shaders it has built, where the browser's own software renderer builds them anew for every case.
        ...(IS_BUILT_MODE ? { launchOptions: captureLaunchOptions } : {}),
        ...(BROWSER_CHANNEL === undefined ? {} : { channel: BROWSER_CHANNEL }),
      },
    },
  ],

  // Start Vite dev/preview before running tests, unless an external base URL
  // is provided with E2E_START_SERVER=false.
  webServer: START_SERVER ? {
    command: webServerCommand(),
    url: BASE_URL,
    // On a port that was chosen, a server that answers already could be another
    // checkout's: the run stops there and says so. A run that is to use one of
    // its own says so with E2E_START_SERVER=false.
    reuseExistingServer: !IS_CI && DEV_PORT === undefined,
    // 120s: a cold vite boot on a loaded machine can exceed 30s, and a boot
    // timeout reads as a mysterious run failure rather than what it is.
    timeout: IS_PREVIEW_MODE ? 60_000 : 120_000,
    // On CI the server's own output goes to the job log: a dependency
    // re-optimisation, a forced page reload or a transform error explains a
    // slow planner boot that a test can otherwise only see as time.
    ...(IS_CI ? { stdout: "pipe" as const } : {}),
  } : undefined,
});
