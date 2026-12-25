// From the start of the process to its first answers, as production starts it.
//   node boot.mjs --root=/app --db=tenx_small --port=3624 --goes=10 --label=boot [--flags="--cpu-prof ..."] [--cache=/tmp/cc] [--one] 
// Ready = /health/ready answers 200 (the address that Railway asks before it sends anybody). Every value in the environment is made up.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.length === 0 ? "yes" : v.join("=")]; }));
const port = Number(args.port ?? 3624);
const word = "made-up-word-of-no-worth-0123456789";
const env = {
  PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", PORT: String(port), DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:55631/${args.db}`,
  CLERK_SECRET_KEY: "sk_test_made_up_word", CLERK_PUBLISHABLE_KEY: "pk_test_made_up", CLERK_WEBHOOK_SECRET: "whsec_bWFkZS11cA==", FRONTEND_URL: "https://made-up.test", PUBLIC_API_ORIGIN: "https://made-up.test", CORS_ORIGINS: "https://made-up.test",
  RUNTIME_PROFILE_R2_ACCOUNT_ID: "a", RUNTIME_PROFILE_R2_ACCESS_KEY_ID: "ka", RUNTIME_PROFILE_R2_SECRET_ACCESS_KEY: word, RUNTIME_PROFILE_R2_PRIVATE_BUCKET: "made-up-one",
  PRIVATE_UPLOADS_R2_ACCOUNT_ID: "a", PRIVATE_UPLOADS_R2_ACCESS_KEY_ID: "kb", PRIVATE_UPLOADS_R2_SECRET_ACCESS_KEY: word, PRIVATE_UPLOADS_R2_BUCKET: "made-up-two",
  RESEND_API_KEY: word, RESEND_BASE_URL: "http://127.0.0.1:9", SENTRY_DSN: "http://madeup@127.0.0.1:9/1", SENTRY_TRACES_SAMPLE_RATE: "0.1", METRICS_TOKEN: word,
  ...(args.cache === undefined ? {} : { NODE_COMPILE_CACHE: args.cache }),
};
const ask = (path) => new Promise((done) => {
  const r = request({ host: "127.0.0.1", port, path, agent: false }, (response) => { response.resume(); response.on("end", () => done(response.statusCode)); });
  r.on("error", () => done(0)); r.setTimeout(8000, () => { r.destroy(); }); r.end();
});
const rest = (ms) => new Promise((done) => setTimeout(done, ms));
const rows = [];
const command = args.main ?? "dist/index.js";
for (let go = 0; go < Number(args.goes ?? 10); go += 1) {
  const begun = performance.now();
  let live = 0; let ready = 0; let said = "";
  const child = spawn(process.execPath, ["--conditions=omnitwin-dist", ...(args.flags === undefined ? [] : args.flags.split(" ")), command], { cwd: args.root, env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (c) => { if (said.length < 4000) said += c; }); child.stderr.on("data", (c) => { if (said.length < 4000) said += c; });
  let gone = false; child.on("exit", () => { gone = true; });
  while (ready === 0 && !gone && performance.now() - begun < 60_000) {
    if (live === 0) { if (await ask("/health/live") === 200) live = performance.now() - begun; else { await rest(3); continue; } }
    if (await ask("/health/ready") === 200) ready = performance.now() - begun; else await rest(3);
  }
  if (ready === 0) { console.log(`not ready; it said:\n${said}`); child.kill("SIGKILL"); process.exit(1); }
  const second = performance.now(); await ask("/health/ready"); const again = performance.now() - second;
  let cpuMs = null; let rssMb = null;
  try { const s = readFileSync(`/proc/${child.pid}/stat`, "utf8").split(") ")[1].split(" "); cpuMs = (Number(s[11]) + Number(s[12])) * 10; rssMb = Math.round(Number(/VmRSS:\s+(\d+)/u.exec(readFileSync(`/proc/${child.pid}/status`, "utf8"))?.[1]) / 1024); } catch { /* not this system */ }
  rows.push({ live: Math.round(live), ready: Math.round(ready), again: Math.round(again * 10) / 10, cpuMs, rssMb });
  await new Promise((done) => { child.on("exit", done); child.kill("SIGTERM"); });
}
const s = (k) => rows.map((r) => r[k]).sort((a, b) => a - b);
console.log(`${args.label}: ${rows.length} starts; to the first answer: middle ${s("live")[Math.floor(rows.length / 2)]} ms, worst ${s("live").at(-1)}; to ready: middle ${s("ready")[Math.floor(rows.length / 2)]}, worst ${s("ready").at(-1)}; processor ${s("cpuMs")[Math.floor(rows.length / 2)]} ms; ${s("rssMb")[Math.floor(rows.length / 2)]} MB. First ones: ${JSON.stringify(rows.slice(0, 3))}`);
mkdirSync(args.out ?? ".", { recursive: true }); writeFileSync(`${args.out ?? "."}/boot-${args.label}.json`, JSON.stringify(rows));
