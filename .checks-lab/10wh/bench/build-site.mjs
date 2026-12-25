// Builds the site of one worktree as the live one is built, with the browser tests' sign-in, without copying the 619 MB of public files.
//   cd <worktree>/packages/web && node <bench>/build-site.mjs --out=<TENX_HOME>/build/<name>
// Reads no .env file: the variables the build needs are set here, before Vite's configuration is loaded.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { HOME } from "./home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
if (!args.out?.startsWith(`${HOME}/`)) throw new Error(`--out=${HOME}/... is needed`);
for (const name of Object.keys(process.env)) if (/^(VITE_|SENTRY|VERCEL|CLERK|DATABASE|RAILWAY)/u.test(name)) Reflect.deleteProperty(process.env, name);
Object.assign(process.env, { VITE_CLERK_PUBLISHABLE_KEY: "pk_live_localbuildcheck", VITE_ENABLE_E2E_AUTH_BYPASS: "true", VITE_API_URL: "https://api.localhost:5612", ...(args.release ? { VITE_SENTRY_RELEASE: args.release } : {}) });
const need = createRequire(join(process.cwd(), "package.json"));
const vite = await import(pathToFileURL(join(dirname(need.resolve("vite/package.json")), "dist/node/index.js")).href);
const started = performance.now();
await vite.build({ root: process.cwd(), envDir: join(process.cwd(), "no-such-folder"), logLevel: "warn", build: { outDir: args.out, emptyOutDir: true, copyPublicDir: false } });
console.log(JSON.stringify({ built: args.out, seconds: Math.round((performance.now() - started) / 1000) }));
