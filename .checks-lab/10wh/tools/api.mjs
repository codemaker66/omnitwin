// The API as production runs it (its built files), with a side door that says what the process itself is doing.
//   node --conditions=omnitwin-dist --expose-gc api.mjs --root=<folder with dist/ or src/> --db=tenx_huge --port=3624 [--src] [--sentry] [--log]
//     --src     run the source through tsx (a trial on a workstation); otherwise dist/, as the image does
//     --sentry  the monitoring library is loaded and sends to the side door of this very process, as production loads it
//     --dbport  the port of line.mjs (the distance to the database); the database's own otherwise
//     --rest=1000  close a database connection after this many ms without use (production: 60000), so that a rest can be shortened
//     --warm=<file>  before it says that it is ready, the server asks itself the addresses in this file, twice each
//     --fonts=kept  EXPERIMENT: a font file that has been read is kept for the next PDF, instead of being read again for each
//     --log     the production logger is on and writes to nowhere
// It reads no settings file and reaches nothing but this machine.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { Session } from "node:inspector";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const begun = performance.now();
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.length === 0 ? "yes" : v.join("=")]; }));
if (!/^tenx_[a-z0-9_]{1,40}$/u.test(args.db ?? "")) throw new Error("Only a throwaway database named tenx_* is accepted");
const port = Number(args.port ?? 3624);
const out = args.out ?? "/tmp";
const KEEP = new Set(["PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "TEMP", "TMP", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "LANG", "UV_THREADPOOL_SIZE"]);
const kept = Object.fromEntries(Object.entries(process.env).filter(([name]) => KEEP.has(name.toUpperCase())));
for (const name of Object.keys(process.env)) Reflect.deleteProperty(process.env, name);
Object.assign(process.env, kept, {
  NODE_ENV: "test", DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${args.dbport ?? 55631}/${args.db}`, PORT: String(port),
  CORS_ORIGINS: "http://127.0.0.1:5611", FRONTEND_URL: "http://127.0.0.1:5611", RESEND_API_KEY: "made-up-word", RESEND_BASE_URL: "http://127.0.0.1:9", JOBS_WORKER: "off",
  DOTENV_CONFIG_PATH: join(args.root, "no-such-file", "none"), DOTENV_KEY: "",
  ...(args.sentry === undefined ? {} : { SENTRY_DSN: `http://madeup@127.0.0.1:${port + 3000}/1`, SENTRY_TRACES_SAMPLE_RATE: "0.1" }),
});
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  return url.hostname === "127.0.0.1" ? real(input, init) : Promise.reject(new Error(`this measuring server reaches nothing but this machine (${url.hostname})`));
};

if (args.rest !== undefined) {
  const { Pool } = createRequire(join(args.root, "package.json"))("pg"); const realConnect = Pool.prototype.connect;
  Pool.prototype.connect = function connectThenRest(...more) { this.options.idleTimeoutMillis = Number(args.rest); return realConnect.apply(this, more); };
}
if (args.fonts === "kept") {
  const near = createRequire(createRequire(join(args.root, "package.json")).resolve("pdfkit")); const all = near("fontkit"); const kept = new WeakMap(); const { create } = all;
  near.cache[near.resolve("fontkit")].exports = { ...all, create: (bytes, family) => { let font = kept.get(bytes); if (font === undefined) { font = create(bytes, family); kept.set(bytes, font); } return font; } };
}
const load = (path) => import(pathToFileURL(join(args.root, args.src === undefined ? "dist" : "src", args.src === undefined ? path : path.replace(/\.js$/u, ".ts"))).href);
const importing = performance.now();
const [{ validateEnv }, { buildServer }] = await Promise.all([load("env.js"), load("index.js")]);
const imported = performance.now();
let logged = 0;
const server = await buildServer(validateEnv(process.env), args.log === undefined ? {} : { logStream: { write: (line) => { logged += line.length; } } });
const built = performance.now();
let warmed = 0;
if (args.warm !== undefined) {
  await server.ready();
  const asks = JSON.parse(readFileSync(args.warm, "utf8"));
  for (let twice = 0; twice < 2; twice += 1) for (const one of asks) { const a = await server.inject({ method: "GET", url: one.path, headers: one.headers }); if (a.statusCode === 200) warmed += 1; }
}
const warmAt = performance.now();
await server.listen({ host: "127.0.0.1", port });
const ready = performance.now();

// --- The side door ---------------------------------------------------------------------------------------------------
let delay = null; let elu = null; let cpu = null; let at = 0; let gcs = { n: 0, ms: 0, worst: 0 };
new PerformanceObserver((list) => { for (const e of list.getEntries()) { gcs.n += 1; gcs.ms += e.duration; gcs.worst = Math.max(gcs.worst, e.duration); } }).observe({ entryTypes: ["gc"] });
const session = new Session(); session.connect();
const inspect = (method, params) => new Promise((done, failed) => session.post(method, params, (error, result) => { if (error) failed(error); else done(result); }));
const memory = () => { const m = process.memoryUsage(); return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, Math.round(v / 1048576 * 10) / 10])); };
let peak = 0; let sampler = null;
const doors = {
  "/": () => ({ memory: memory(), cpu: process.cpuUsage(), uptime: process.uptime(), logged, handles: process.getActiveResourcesInfo().length }),
  "/window": () => { delay?.disable(); delay = monitorEventLoopDelay({ resolution: 1 }); delay.enable(); gcs = { n: 0, ms: 0, worst: 0 }; elu = performance.eventLoopUtilization(); cpu = process.cpuUsage(); at = performance.now(); return { ok: true }; },
  "/window/end": () => {
    const used = process.cpuUsage(cpu); const busy = performance.eventLoopUtilization(elu); delay.disable();
    const ms = (v) => Math.round(v / 1e4) / 100;
    return { wallMs: performance.now() - at, cpuMs: (used.user + used.system) / 1000, loopBusyMs: busy.active, loopMaxMs: ms(delay.max), loop99Ms: ms(delay.percentile(99)), loop50Ms: ms(delay.percentile(50)), gc: { n: gcs.n, ms: Math.round(gcs.ms * 10) / 10, worst: Math.round(gcs.worst * 10) / 10 }, memory: memory() };
  },
  "/gc": () => { if (globalThis.gc) { globalThis.gc(); globalThis.gc(); } return { memory: memory() }; },
  "/peak": () => { peak = 0; clearInterval(sampler); sampler = setInterval(() => { peak = Math.max(peak, process.memoryUsage.rss()); }, 20); return { ok: true }; },
  "/peak/end": () => { clearInterval(sampler); peak = Math.max(peak, process.memoryUsage.rss()); return { peakMb: Math.round(peak / 1048576 * 10) / 10, now: memory() }; },
  "/prof": async () => { await inspect("Profiler.enable"); await inspect("Profiler.setSamplingInterval", { interval: 200 }); await inspect("Profiler.start"); return { ok: true }; },
};
createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://x");
  const send = (status, body) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(body)); };
  if (request.method === "POST") { request.resume(); request.on("end", () => send(200, {})); return; }
  if (url.pathname === "/prof/end") {
    void inspect("Profiler.stop").then(({ profile }) => { mkdirSync(out, { recursive: true }); writeFileSync(join(out, `${url.searchParams.get("name")}.cpuprofile`), JSON.stringify(profile)); send(200, { ok: true }); }).catch((e) => send(500, { error: String(e) }));
    return;
  }
  const door = doors[url.pathname];
  if (door === undefined) { send(404, {}); return; }
  void Promise.resolve().then(door).then((body) => send(200, body)).catch((e) => send(500, { error: String(e) }));
}).listen(port + 3000, "127.0.0.1");
process.stdout.write(`${JSON.stringify({ ready: true, port, db: args.db, node: process.version, nodeToHereMs: Math.round(begun), importMs: Math.round(imported - importing), buildMs: Math.round(built - imported), warmed, warmMs: Math.round(warmAt - built), listenMs: Math.round(ready - warmAt), rssMb: memory().rss })}\n`);
const stop = () => { setTimeout(() => process.exit(0), 3000).unref(); void server.close().finally(() => process.exit(0)); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
