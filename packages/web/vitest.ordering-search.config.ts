import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import { plannerEntries, sourceReader } from "./src/lib/layout-live/__tests__/ordering-search/module-state-inventory.js";
import { importClosure } from "./src/lib/layout-live/__tests__/ordering-search/module-state-scan.js";
import { orderingRegistry } from "./src/lib/layout-live/__tests__/ordering-search/registry-plugin.js";

// The ordering search's own test configuration. The ordinary `vitest run` never sees the search: its
// config includes only *.test.ts and *.test.tsx, and this one includes only *.search.ts. The registry plugin
// is used here and nowhere else: it makes each module of the planner page announce the state it keeps.
process.env.TZ = "UTC";

const srcRoot = resolve(import.meta.dirname, "src");
const read = sourceReader(srcRoot);
const closure = new Set(importClosure(plannerEntries(read), read).files);

export default defineConfig({
  plugins: [orderingRegistry({ srcRoot, closure })],
  test: {
    include: ["src/**/*.search.ts"],
    setupFiles: ["./src/test/vitest-setup.ts"],
    globals: false,
    environment: "happy-dom",
    // A search runs for the length of a job, not of a case.
    testTimeout: 3_600_000,
    hookTimeout: 600_000,
    pool: "forks",
    maxWorkers: 4,
    execArgv: ["--max-old-space-size=8192"],
  },
});
