// What does a request's error report carry of the half-minute looks? The project's own initSentry and startSignInReady, a report destination and a stand-in
// provider on 127.0.0.1; nothing leaves this PC (every other address is refused). The half minute is shortened to 40 ms; nothing else is changed.
// node --import tsx trail.mjs        as it is          node --import tsx trail.mjs own    the timer's work in inOwnScope, as the escalation sweep's is
import http from "node:http"; import https from "node:https"; import { pathToFileURL } from "node:url"; import { gunzipSync } from "node:zlib";
const out = (t) => process.stdout.write(`${t}\n`);
https.request = () => { throw new Error("no way out of this PC"); }; https.get = https.request;
const events = []; let asked = 0;
const local = http.createServer((q, a) => { const parts = []; q.on("data", (c) => parts.push(c)); q.on("end", () => {
  if (q.url.includes("/envelope/")) { let b = Buffer.concat(parts); if (q.headers["content-encoding"] === "gzip") b = gunzipSync(b); const lines = b.toString("utf8").split("\n"); for (const l of lines) { try { const o = JSON.parse(l); if (o.exception !== undefined || o.type === "transaction") events.push(o); } catch { /* a header or empty */ } } a.end("{}"); return; }
  asked += 1; a.setHeader("content-type", "application/json");
  if (q.url.startsWith("/v1/jwks")) a.end(JSON.stringify({ keys: [{ kid: "key_1", kty: "RSA", n: "AQAB", e: "AQAB" }] }));
  else if (q.url.startsWith("/v1/users/count")) a.end(JSON.stringify({ object: "total_count", total_count: 1 }));
  else a.end("[]"); }); });
await new Promise((r) => { local.listen(0, "127.0.0.1", r); }); const port = local.address().port;
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => { const u = new URL(input instanceof Request ? input.url : String(input)); if (u.hostname !== "api.clerk.com" && u.hostname !== "127.0.0.1") throw new Error(`no way out: ${u.hostname}`); return realFetch(`http://127.0.0.1:${port}${u.pathname}${u.search}`, { method: init?.method ?? "GET" }); };
process.env.NODE_ENV = "production"; process.env.CLERK_SECRET_KEY = "sk_test_stand_in"; process.env.DOTENV_CONFIG_PATH = new URL("./none.env", import.meta.url).pathname;
const from = (p) => import(pathToFileURL(`${process.cwd()}/src/${p}`).href);
const sentry = await from("observability/sentry.ts");
await sentry.initSentry({ SENTRY_DSN: `http://k@127.0.0.1:${port}/1`, SENTRY_ENVIRONMENT: "trial", NODE_ENV: "production", SENTRY_TRACES_SAMPLE_RATE: 1 });
const sent = () => new Promise((r) => { setTimeout(r, 1_500); });
const ready = await from("middleware/sign-in-ready.ts");
const own = process.argv[2] === "own"; const realInterval = globalThis.setInterval;
globalThis.setInterval = (f, ms, ...a) => (ms === ready.LOOK_EVERY_MS ? realInterval(() => { if (own) void sentry.inOwnScope(async () => { f(); }); else f(); }, 40) : realInterval(f, ms, ...a));
const rows = [{ clerkId: "user_a" }]; const chain = () => { const c = { from: () => c, where: () => c, orderBy: () => c, limit: async () => rows }; return c; };
const server = http.createServer((q, a) => { try { throw new Error("a fault in a route"); } catch (e) { sentry.captureBackgroundError(e, { trial: "yes" }); a.statusCode = 500; a.end("no"); } });
await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
const press = () => new Promise((r) => { http.get({ host: "127.0.0.1", port: server.address().port, path: "/orders" }, (a) => { a.resume(); a.on("end", r); }); });
await press(); await sent(); const first = events.filter((e) => e.exception !== undefined).at(-1);
const stop = ready.startSignInReady({ db: { select: chain }, secretKey: "sk_test_stand_in", log: { info() {}, warn(o) { out(`log: ${JSON.stringify(o)}`); } } });
await new Promise((r) => { setTimeout(r, 4_000); }); await press(); await sent();
const then = events.filter((e) => e.exception !== undefined).at(-1); const crumbs = (e) => (Array.isArray(e?.breadcrumbs) ? e.breadcrumbs : e?.breadcrumbs?.values ?? []);
const words = (c) => `${c.category ?? c.type} ${c.data?.["http.method"] ?? c.data?.method ?? ""} ${String(c.data?.url ?? c.message ?? "").replace(`127.0.0.1:${port}`, "<provider>")} ${c.data?.status_code ?? ""}`.trim();
const count = {}; for (const c of crumbs(then)) { const w = words(c); count[w] = (count[w] ?? 0) + 1; }
out(`${own ? "in a scope of its own" : "as it is"} | the provider was asked ${asked} times`);
out(`a request's error before any look: ${crumbs(first).length} entries in its trail`);
out(`a request's error after the looks: ${crumbs(then).length} entries: ${JSON.stringify(count)}; size of the report ${JSON.stringify(then).length} characters, before ${JSON.stringify(first).length}`);
out(`timing records sent of the looks themselves: ${events.filter((e) => e.type === "transaction" && JSON.stringify(e).includes("/v1/")).length}`);
stop(); process.exit(0);
