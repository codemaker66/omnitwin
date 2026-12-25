import { configDefaults, defineConfig } from "vitest/config";
import { ShardsByTime } from "./src/__tests__/helpers/shards-by-time.js";

/**
 * The integration suite writes to a database, and runs only through its own
 * config (vitest.integration.config.ts, `pnpm test:integration`), on the
 * explicit disposable database its guard accepts. Excluded here, a bare
 * `vitest run` never picks it up: Vitest filters the files this config
 * includes and does not exclude, so naming the file on the command line with
 * this config cannot bring it back.
 */
export const INTEGRATION_SUITE = "src/__tests__/integration.test.ts";

/** The run settings both configs share. */
export const sharedTestOptions = {
  testTimeout: 10000,
  // Serial file execution + heap bump avoids V8 "MemoryExhaustion" on
  // Windows when the Drizzle/Fastify test surface is loaded in parallel
  // workers. Vitest 4 moved these fork options to the top-level test config.
  pool: "forks",
  fileParallelism: false,
  execArgv: ["--max-old-space-size=8192"],
} as const;

export default defineConfig({
  test: {
    ...sharedTestOptions,
    execArgv: [...sharedTestOptions.execArgv],
    // CI's machines share the files by measured time (--shard); a run without shards is as it was.
    sequence: { sequencer: ShardsByTime },
    include: ["src/**/*.test.ts", "src/**/__tests__/**/*.test.ts"],
    exclude: [...configDefaults.exclude, INTEGRATION_SUITE],
  },
});
