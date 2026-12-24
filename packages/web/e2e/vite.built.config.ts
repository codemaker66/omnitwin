import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vite";
import appConfig from "../vite.config.js";
import { caseModulesPlugin } from "./support/case-modules.js";

// ---------------------------------------------------------------------------
// The app as the browser cases want it: the development build, with its hooks
// and React's own checks, built once and served as files.
//
// The development server makes a page of the staff desk out of several hundred
// requests, each answered by one process, and does it again for every case.
// Built, the same page is a few files.
//
//   pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development
//   E2E_WEB_SERVER=built pnpm --filter @omnitwin/web e2e
//
// It is not the site a visitor loads: that is `vite build`, which the built-site
// cases time (E2E_WEB_SERVER=preview).
// ---------------------------------------------------------------------------

const web = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig(async (asked) => {
  // Vite builds for production unless told otherwise before it has read this file's answer.
  process.env["NODE_ENV"] = "development";
  return mergeConfig(await appConfig(asked), {
    plugins: [caseModulesPlugin(web)],
    build: { outDir: "node_modules/.cache/built-for-cases", emptyOutDir: true, minify: false, reportCompressedSize: false },
  });
});
