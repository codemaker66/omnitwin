import { defineConfig } from "vitest/config";

// The searches in __tests__/protocol/explore.* hold every state they have seen,
// so the workers get the same larger heap as the types package's.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    globals: false,
    environment: "node",
    pool: "forks",
    execArgv: ["--max-old-space-size=8192"],
    testTimeout: 120_000,
  },
});
