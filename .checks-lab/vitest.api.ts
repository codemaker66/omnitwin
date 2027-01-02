import { defineConfig } from "vitest/config";
process.env.TZ = "UTC";
const copy = process.env.LAB_COPY ?? "", types = `${copy}/packages/types/src`;
// The copies' packages are links into the checkout, which vite's file server otherwise refuses to read.
export default defineConfig({
  cacheDir: `${copy}/.vite-cache`,
  server: { fs: { strict: false } },
  resolve: { alias: [
    { find: /^@omnitwin\/types$/, replacement: `${types}/index.ts` },
    { find: /^@omnitwin\/types\/(.*)$/, replacement: `${types}/$1.ts` },
    { find: /^@omnitwin\/reconstruction-foundry$/, replacement: `${copy}/packages/reconstruction-foundry/src/index.ts` },
    { find: /^@omnitwin\/reconstruction-foundry-cli$/, replacement: `${copy}/tools/reconstruction-foundry/src/index.ts` },
  ] },
  test: { include: ["src/**/*.test.ts"], globals: false, environment: "node", testTimeout: 20000, pool: "forks", maxWorkers: 1, fileParallelism: false, execArgv: ["--max-old-space-size=3072"] },
});
