// The API of one worktree on this machine, against a throwaway database, for measuring. 10x win hunt, 24 Dec 2026.
//
//   cd <worktree>/packages/api && node --import tsx <bench>/stack.mjs --db=tenx_huge --port=3611
//     --setup            empty that database, migrate it to this worktree and put the project's small made-up venue in; then stop
//     --delay=<ms>       the distance to the database: this many ms for each question and answer (production: about 11)
//     --connect=<ms>     what a new database connection costs before its first question (production: about 75 to 110)
//     --clerk=<jwks ms>,<user ms>   real sign-in tokens against a stand-in for the sign-in provider that takes this long
//     --provider-away    the stand-in refuses every question from the start, until /up is asked of it
//     --prod-pool[=ms]   keep database connections as production does (60 s idle, or the time you give), not as a local pool does (10 s)
//
// It reads no .env file and can reach no real service: this process keeps only what is written below, before any of the
// API's code is loaded, and it accepts one database server, on this machine, and only databases named tenx_*.
import { createServer as createHttpServer } from "node:http";
import { createServer, connect } from "node:net";
import { createRequire } from "node:module";
import { createPrivateKey, createPublicKey, generateKeyPairSync, webcrypto } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { HOME } from "./home.mjs";

const PG_PORT = 55631;
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.length === 0 ? "yes" : v.join("=")]; }));
const db = args.db ?? "";
if (!/^tenx_[a-z0-9_]{1,40}$/u.test(db)) throw new Error("Only a throwaway database named tenx_* is accepted");
const port = Number(args.port ?? 3611);
const tree = resolve(process.cwd(), "../..");
const api = join(tree, "packages/api");
const load = (path) => import(pathToFileURL(join(api, path)).href);
const say = (line) => { process.stdout.write(`${line}\n`); };

// --- The environment: only this, before any of the API's code is loaded -----------------------------------------------
const KEEP = new Set(["PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "TEMP", "TMP", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "LANG"]);
const kept = Object.fromEntries(Object.entries(process.env).filter(([name]) => KEEP.has(name.toUpperCase())));
for (const name of Object.keys(process.env)) Reflect.deleteProperty(process.env, name);
const direct = `postgresql://postgres:postgres@127.0.0.1:${PG_PORT}/${db}`;
Object.assign(process.env, kept, {
  NODE_ENV: "test", DATABASE_URL: direct, PORT: String(port),
  CORS_ORIGINS: args.web ?? "http://127.0.0.1:5611", FRONTEND_URL: args.web ?? "http://127.0.0.1:5611",
  RESEND_API_KEY: "made-up-word", RESEND_BASE_URL: "http://127.0.0.1:9", JOBS_WORKER: "off",
  DOTENV_CONFIG_PATH: join(api, "no-such-file", "none"), DOTENV_KEY: "",
});

// --- A stand-in for the sign-in provider ------------------------------------------------------------------------------
const seen = { jwks: 0, user: 0, team: 0, refused: 0, signaturesChecked: 0 };
// Every signature that this process checks, whoever asks for it.
const verify = webcrypto.subtle.verify.bind(webcrypto.subtle);
webcrypto.subtle.verify = (...asked) => { seen.signaturesChecked += 1; return verify(...asked); };
if (args.clerk !== undefined) {
  const [jwksMs, userMs] = args.clerk.split(",").map(Number);
  // --signing-key=<file>: the key of an earlier server, because the provider keeps its own over a release.
  const kept = args["signing-key"] === undefined ? null : readFileSync(args["signing-key"], "utf8");
  const { publicKey, privateKey } = kept === null ? generateKeyPairSync("rsa", { modulusLength: 2048 }) : { publicKey: createPublicKey(kept), privateKey: createPrivateKey(kept) };
  writeFileSync(`${HOME}/bench/made-up-signing-key-${port}.pem`, privateKey.export({ type: "pkcs8", format: "pem" }));
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "made-up-kid", alg: "RS256", use: "sig" };
  const state = { down: args["provider-away"] !== undefined, banned: false };
  const person = (id) => { const who = /^user_made_up_(\d+)_(\d+)$/u.exec(id); const client = /^client_made_up_(\d+)_(\d+)$/u.exec(id); return { id, object: "user", primary_email_address_id: "e1", banned: state.banned, locked: false,
    email_addresses: [{ id: "e1", object: "email_address", email_address: client !== null ? `client${client[1]}.${client[2]}@example.test` : who === null ? "nobody@example.test" : `team${who[1]}.${who[2]}@example.test`, verification: { status: "verified", strategy: "email_code" }, linked_to: [] }],
    phone_numbers: [], web3_wallets: [], external_accounts: [], created_at: 1, updated_at: 1 }; };
  const standIn = createHttpServer((request, response) => {
    const { pathname: path, searchParams: asked } = new URL(request.url ?? "/", "http://x");
    const send = (status, body) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(body)); };
    if (path === "/seen") return send(200, seen);
    if (path === "/down") { state.down = true; return send(200, state); }
    if (path === "/up") { state.down = false; return send(200, state); }
    if (path === "/ban") { state.banned = true; return send(200, state); }
    if (path === "/unban") { state.banned = false; return send(200, state); }
    if (state.down) { seen.refused += 1; return setTimeout(() => { send(503, { errors: [{ code: "service_unavailable", message: "made-up outage" }] }); }, 50); }
    if (path === "/v1/jwks") { seen.jwks += 1; return setTimeout(() => { send(200, { keys: [jwk] }); }, jwksMs); }
    // A list of people, as the check asks for the whole team; the library asks for its length beside it.
    if (path === "/v1/users/count") return setTimeout(() => { send(200, { object: "total_count", total_count: 1 }); }, userMs);
    if (path === "/v1/users") { seen.team += 1; return setTimeout(() => { send(200, asked.getAll("user_id").map(person)); }, userMs); }
    const user = /^\/v1\/users\/([^/]+)$/u.exec(path);
    if (user !== null) {
      seen.user += 1;
      const id = decodeURIComponent(user[1]);
      return setTimeout(() => { send(200, person(id)); }, userMs);
    }
    return send(404, { errors: [{ code: "resource_not_found", message: "not in the stand-in" }] });
  });
  await new Promise((ready) => { standIn.listen(port + 1000, "127.0.0.1", ready); });
  const real = globalThis.fetch;
  // Every question to the provider goes to the stand-in on this machine; anything else that is not this machine is refused.
  globalThis.fetch = (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname === "api.clerk.com") return real(`http://127.0.0.1:${port + 1000}${url.pathname}${url.search}`, init);
    if (url.hostname !== "127.0.0.1") return Promise.reject(new Error(`the measuring stack reaches nothing but this machine (${url.hostname})`));
    return real(input, init);
  };
  process.env.CLERK_SECRET_KEY = "sk_test_made_up_word";
}

// --- The distance to the database -------------------------------------------------------------------------------------
const delay = Number(args.delay ?? 0);
const opening = Number(args.connect ?? 0);
const counts = { connections: 0, open: 0 };
if (delay > 0 || opening > 0) {
  // Each piece is held back half the distance on its way there and half on its way back, in order.
  const late = (from, to, ms) => {
    let last = 0;
    from.on("data", (chunk) => {
      const at = Math.max(last, performance.now() + ms);
      last = at;
      const wait = at - performance.now();
      if (wait <= 0) to.write(chunk); else setTimeout(() => { if (!to.destroyed) to.write(chunk); }, wait);
    });
    from.on("end", () => { setTimeout(() => to.end(), ms + 2); });
    from.on("error", () => to.destroy());
    from.on("close", () => { setTimeout(() => to.destroy(), ms + 2); });
  };
  const line = createServer((client) => {
    counts.connections += 1; counts.open += 1;
    client.setNoDelay(true);
    client.pause();
    client.on("close", () => { counts.open -= 1; });
    setTimeout(() => {
      const server = connect(PG_PORT, "127.0.0.1");
      server.setNoDelay(true);
      server.on("connect", () => { late(client, server, delay / 2); late(server, client, delay / 2); client.resume(); });
      server.on("error", () => client.destroy());
    }, opening);
  });
  await new Promise((ready) => { line.listen(port + 2000, "127.0.0.1", ready); });
  process.env.DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${port + 2000}/${db}`;
}

const need = createRequire(join(api, "package.json"));
const { Pool } = need("pg");
if (args["prod-pool"] !== undefined) {
  // The API gives its local pool pg's own 10 s of rest; production's pool rests 60 s. The time is read at each release.
  const real = Pool.prototype.connect;
  Pool.prototype.connect = function connectWithProductionRest(...rest) { this.options.idleTimeoutMillis = Number(args["prod-pool"]) || 60_000; return real.apply(this, rest); };
}

if (args.setup !== undefined) {
  // As the project's own journeys stack does it (packages/api/src/scripts/journeys-stack.ts), on a database of my own.
  const pool = new Pool({ connectionString: direct, max: 1 });
  const named = (await pool.query("SELECT current_database() AS name, inet_server_port() AS port")).rows[0];
  if (named.name !== db || Number(named.port) !== PG_PORT) throw new Error("Not my throwaway server; nothing was changed");
  await pool.query("DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS tenx CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public");
  await pool.query(`ALTER DATABASE ${db} SET timezone TO 'UTC'`);
  await pool.query("SET TIME ZONE 'UTC'");
  const { drizzle } = await import(pathToFileURL(need.resolve("drizzle-orm/node-postgres")).href);
  const { migrate } = await import(pathToFileURL(need.resolve("drizzle-orm/node-postgres/migrator")).href);
  const started = performance.now();
  await migrate(drizzle(pool), { migrationsFolder: join(api, "drizzle") });
  await pool.end();
  say(`migrated in ${Math.round(performance.now() - started)} ms`);
  const [{ createDbConnection }, { seedJourneys }] = await Promise.all([load("src/db/client.ts"), load("src/scripts/journeys-seed.ts")]);
  const one = createDbConnection(direct);
  await seedJourneys(one.db, Date.now());
  await one.close();
  say("the small made-up venue is in");
  process.exit(0);
}

const started = performance.now();
const [{ validateEnv }, { buildServer, START_OPTIONS }] = await Promise.all([load("src/env.ts"), load("src/index.ts")]);
const loaded = performance.now();
const server = await buildServer(validateEnv(process.env), START_OPTIONS ?? { signInReady: true }); // as the server that people use is started
if (args["cpu"] !== undefined) say("cpu counters on /tenx/cpu");
await server.listen({ host: "127.0.0.1", port });
const ready = performance.now();
// A side door for the measuring scripts, on its own port: processor and memory of this process, and the counts above. It is open before anybody is told that the server is ready.
await new Promise((ready) => { createHttpServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://x").pathname;
  if (path === "/gc" && globalThis.gc) globalThis.gc();
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ cpu: process.cpuUsage(), memory: process.memoryUsage(), uptime: process.uptime(), counts, seen, at: performance.now() }));
}).listen(port + 3000, "127.0.0.1", ready); });
say(JSON.stringify({ ready: true, port, db, tree, loadMs: Math.round(loaded - started), buildMs: Math.round(ready - loaded) }));

process.on("SIGINT", () => { void server.close().finally(() => process.exit(0)); });
process.on("SIGTERM", () => { void server.close().finally(() => process.exit(0)); });
