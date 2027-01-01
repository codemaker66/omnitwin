import { defineConfig } from "vitest/config";
process.env.TZ = "UTC";
const types = `${process.env.LAB_COPY ?? ""}/packages/types/src`;
export default defineConfig({
  server: { fs: { strict: false } }, // a wasm file with "?url" lies in the checkout, outside this copy
  cacheDir: `${process.env.LAB_COPY ?? ""}/.vite-cache`,
  resolve: { alias: [{ find: /^@omnitwin\/types$/, replacement: `${types}/index.ts` }, { find: /^@omnitwin\/types\/(.*)$/, replacement: `${types}/$1.ts` }] },
  test: { include: ["src/**/*.test.ts", "src/**/*.test.tsx"], setupFiles: ["./src/test/vitest-setup.ts"], globals: false, environment: "happy-dom", testTimeout: 20000, pool: "forks", maxWorkers: 1, execArgv: ["--max-old-space-size=3072"] },
});
