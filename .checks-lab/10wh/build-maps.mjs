// As bench/build-site.mjs, but keeps the source maps, so that a processor profile of the built site can be read by the source's own names.
//   cd <worktree>/packages/web && node build-maps.mjs --out=<TENX_HOME>/build/<name>
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
const HOME = (process.env.TENX_HOME ?? "").replaceAll("\\", "/");
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
if (HOME === "" || !args.out?.startsWith(`${HOME}/`)) throw new Error("--out below TENX_HOME is needed");
for (const name of Object.keys(process.env)) if (/^(VITE_|SENTRY|VERCEL|CLERK|DATABASE|RAILWAY)/u.test(name)) Reflect.deleteProperty(process.env, name);
Object.assign(process.env, { VITE_CLERK_PUBLISHABLE_KEY: "pk_live_localbuildcheck", VITE_ENABLE_E2E_AUTH_BYPASS: "true", VITE_API_URL: "https://api.localhost:5612" });
const need = createRequire(join(process.cwd(), "package.json"));
const vite = await import(pathToFileURL(join(dirname(need.resolve("vite/package.json")), "dist/node/index.js")).href);
const started = performance.now();
await vite.build({ root: process.cwd(), envDir: join(process.cwd(), "no-such-folder"), logLevel: "warn", build: { outDir: args.out, emptyOutDir: true, copyPublicDir: false, sourcemap: true } });
console.log(JSON.stringify({ built: args.out, seconds: Math.round((performance.now() - started) / 1000) }));
