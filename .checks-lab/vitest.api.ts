import { defineConfig } from "vitest/config";
const types = `${process.env.LAB_COPY ?? ""}/packages/types/src`;
export default defineConfig({
  cacheDir: `${process.env.LAB_COPY ?? ""}/.vite-cache-api`,
  resolve: { alias: [{ find: /^@omnitwin\/types$/, replacement: `${types}/index.ts` }, { find: /^@omnitwin\/types\/(.*)$/, replacement: `${types}/$1.ts` }] },
  test: { include: ["src/**/*.test.ts"], testTimeout: 20000, pool: "forks", fileParallelism: false, execArgv: ["--max-old-space-size=3072"] },
});
