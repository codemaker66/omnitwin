import { configDefaults, defineConfig } from "vitest/config";
import { INTEGRATION_SUITE, sharedTestOptions } from "./vitest.config.js";

/**
 * `pnpm test:integration`: the integration suite alone, which the ordinary
 * config excludes. The suite takes its database only from
 * VENVIEWER_INTEGRATION_TEST_DATABASE_URL and refuses every target but the
 * disposable loopback venviewer_integration_test database
 * (src/__tests__/support/integration-database-target.ts).
 */
export default defineConfig({
  test: {
    ...sharedTestOptions,
    execArgv: [...sharedTestOptions.execArgv],
    include: [INTEGRATION_SUITE],
    exclude: [...configDefaults.exclude],
  },
});
