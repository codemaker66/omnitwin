// Every statement of a set of real addresses, with the plan it really had (auto_explain, sent to this connection): rows and pages read, whole-table reads named.
// cd wt/lookups/packages/api && node --import tsx <this> --db=tenx_lookups [--only=text] [--show=300]
import { createRequire } from "node:module"; import { join, resolve } from "node:path"; import { pathToFileURL } from "node:url"; import { writeFileSync } from "node:fs";
const a = Object.fromEntries(process.argv.slice(2).map((x) => { const [k, ...v] = x.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
if (!/^tenx_[a-z0-9_]+$/u.test(a.db)) throw new Error("only tenx_*");
const url = `postgresql://postgres:postgres@127.0.0.1:55631/${a.db}`; const api = resolve(process.cwd());
for (const k of Object.keys(process.env)) if (/KEY|SECRET|TOKEN|DATABASE|CLERK|RESEND|SENTRY/iu.test(k)) delete process.env[k];
Object.assign(process.env, { NODE_ENV: "test", DATABASE_URL: url, DOTENV_CONFIG_PATH: join(api, "none", "none"), DOTENV_KEY: "", JOBS_WORKER: "off", RESEND_API_KEY: "made-up", RESEND_BASE_URL: "http://127.0.0.1:9" });
const need = createRequire(join(api, "package.json")); const { Pool } = need("pg"); const Fastify = need("fastify");
const { drizzle } = await import(pathToFileURL(need.resolve("drizzle-orm/node-postgres")).href); const load = (p) => import(pathToFileURL(join(api, "src", p)).href);
const schema = await load("db/schema.ts"); const pool = new Pool({ connectionString: url, max: 1, idleTimeoutMillis: 0 }); const plans = []; let on = false;
pool.on("connect", (c) => { const real = c.query.bind(c);
  c.on("notice", (n) => { if (!on) return; const at = n.message.indexOf("{"); if (at > 0) plans.push(JSON.parse(n.message.slice(at))); });
  c.query = (q, v, cb) => { const t = typeof q === "string" ? q : q.text; if (/^\s*commit/iu.test(t ?? "")) return real("rollback", cb); return real(q, v, cb); }; });
const setUp = await pool.connect(); for (const s of ["LOAD 'auto_explain'", "SET auto_explain.log_min_duration = 0", "SET auto_explain.log_analyze = on", "SET auto_explain.log_buffers = on", "SET auto_explain.log_timing = off", "SET auto_explain.log_format = json", "SET auto_explain.log_nested_statements = on", "SET client_min_messages = log", "SET log_min_messages = fatal"]) await setUp.query(s); setUp.release();
const db = drizzle(pool, { schema }); const server = Fastify();
for (const [file, name, prefix] of [["clients", "clientRoutes", "/clients"], ["people", "peopleRoutes", "/people"], ["crm", "crmRoutes", "/crm"], ["opportunities", "opportunityRoutes", "/opportunities"], ["client-home", "clientHomeRoutes", "/client-home"], ["configurations", "configurationRoutes", "/configurations"], ["dietary-memory", "dietaryMemoryRoutes", "/account/dietary-notes"], ["notes", "noteRoutes", "/venues"]]) await server.register((await load(`routes/${file}.ts`))[name], { db, prefix });
await server.ready();
const V = "7a000000-0000-4000-8000-000000000001"; const one = async (t, p) => (await pool.query(t, p)).rows[0]; const id = async (k, n) => (await one("SELECT tenx.id($1,$2) id", [`${k}1`, n])).id;
const admin = (await one("SELECT id FROM tenx.team WHERE v = 1 AND role = 'admin' ORDER BY n LIMIT 1")).id; const client = await id("client", 11);
const S = (q) => `/clients/search?q=${encodeURIComponent(q)}`; const bearer = (o = {}) => ({ authorization: `Bearer ${JSON.stringify({ id: admin, email: "team1.1@example.test", name: "Made up", role: "admin", platformRole: "none", venueId: V, ...o })}` });
const free = (await one(`SELECT c.id FROM contacts c JOIN opportunities o ON o.primary_contact_id = c.id WHERE c.venue_id = $1 AND c.merged_into_id IS NULL AND NOT EXISTS (SELECT 1 FROM enquiries e WHERE (e.contact_id = c.id OR e.guest_email = c.email OR e.id = c.source_enquiry_id) AND (e.event_id IS NOT NULL OR e.created_at < now() - interval '1 day' AND e.configuration_id IS NOT NULL)) AND o.event_id IS NULL ORDER BY c.id LIMIT 1`, [V]))?.id;
const list = [["search Smith", S("Smith")], ["search phone", S("07700900412")], ["search nobody", S("Zzyzxqua")], ["clients recent", "/clients/recent"], ["clients upcoming", "/clients/upcoming"],
  ["file contact 1", `/clients/file/contact/${await id("contact", 1)}`], ["file contact 77", `/clients/file/contact/${await id("contact", 77)}`], ["file user", `/clients/file/user/${client}`], ["file lead", `/clients/file/lead/${await id("lead", 5)}`],
  ["user profile", `/clients/${client}/profile`], ["lead profile", `/clients/leads/${await id("lead", 5)}/profile`], ["contact profile", `/clients/contacts/${await id("contact", 77)}/profile`], ["people search", "/people/search?q=Smith"], ["person", `/people/${await id("contact", 77)}`],
  ["duplicates", `/people/${await id("contact", 77)}/duplicates`], ["merge preview", `/people/${await id("contact", 77)}/merge-preview?survivorId=${await id("contact", 78)}`], ["organisation", `/people/organisations/${await id("account", 7)}`],
  ["client home", "/client-home", { id: client, role: "client", venueId: null }], ["own layouts", "/configurations", { id: client, role: "client", venueId: null }], ["own dietary notes", "/account/dietary-notes", { id: client, role: "client", venueId: null }],
  ["search Smith, platform", S("Smith"), { platformRole: "admin", venueId: null }], ["erase person", `/people/${free}/erase`, {}, "POST", { confirm: "x" }]];
const out = []; const show = Number(a.show ?? 300); const { eraseLapsedPeople } = await load("services/people-retention.ts");
const FOUR = [["configurations_user_idx", "configurations", "user_id"], ["enquiries_guest_email_idx", "enquiries", "guest_email"], ["opportunities_primary_contact_idx", "opportunities", "primary_contact_id"], ["guest_leads_converted_user_idx", "guest_leads", "converted_to_user_id"]];
const FIFTH = [["client_accounts_primary_contact_idx", "client_accounts", "primary_contact_id"]];
// Stages: today (none), four (as in the migration), full (the same four without their WHERE), five (four and client_accounts).
const STAGES = { today: [], four: FOUR, full: FOUR, five: [...FOUR, ...FIFTH] };
const nested = [["delete a new person", async (c) => { const x = (await c.query("INSERT INTO contacts (venue_id, name) VALUES ($1, 'Passing Person') RETURNING id", [V])).rows[0].id; plans.length = 0; await c.query("DELETE FROM contacts WHERE id = $1", [x]); }],
  ["delete a new account", async (c) => { const x = (await c.query("INSERT INTO users (email, name, role) VALUES ('passing@example.test', 'Passing', 'client') RETURNING id")).rows[0].id; plans.length = 0; await c.query("DELETE FROM users WHERE id = $1", [x]); }]];
for (const stage of (a.stages ?? "today").split(",")) {
  for (const [name] of [...FOUR, ...FIFTH]) await pool.query(`DROP INDEX IF EXISTS ${name}`);
  for (const [name, table, column] of STAGES[stage]) await pool.query(`CREATE INDEX ${name} ON ${table} (${column})${stage === "full" ? "" : ` WHERE ${column} IS NOT NULL`}`);
  for (const t of ["configurations", "enquiries", "opportunities", "guest_leads", "client_accounts"]) await pool.query(`ANALYZE ${t}`);
  console.log(`=== ${stage}`);
for (const [name, path, as, method, body] of [...list, ...nested.map(([n, f]) => [n, f]), ["nightly pass, rehearsed", "pass"]]) { if (a.only && !name.includes(a.only)) continue;
  let r; if (typeof path === "function") { const c = await pool.connect(); await c.query("BEGIN"); on = true; await path(c); on = false; await c.query("ROLLBACK"); c.release(); r = { statusCode: 200, body: "" }; }
  else if (path === "pass") { plans.length = 0; on = true; const p = await eraseLapsedPeople(db, { dryRun: true, limits: { people: 5, enquiries: 5, examined: 25 }, budgetMs: 60000 }); on = false; r = { statusCode: 200, body: JSON.stringify({ ...p, outOfTime: undefined }) }; }
  else { await server.inject({ method: method ?? "GET", url: path, headers: bearer(as), payload: body }); plans.length = 0; on = true; r = await server.inject({ method: method ?? "GET", url: path, headers: bearer(as), payload: body }); await pool.query("SELECT 1"); on = false; }
  const by = {}; const whole = {}; let rows = 0, pages = 0;
  for (const p of plans) { pages += (p.Plan["Shared Hit Blocks"] ?? 0) + (p.Plan["Shared Read Blocks"] ?? 0);
    const walk = (n) => { if (n["Relation Name"] !== undefined && n["Node Type"].includes("Scan")) { const l = n["Actual Loops"]; const got = Math.round((n["Actual Rows"] + (n["Rows Removed by Filter"] ?? 0) + (n["Rows Removed by Index Recheck"] ?? 0)) * l); rows += got; by[n["Relation Name"]] = (by[n["Relation Name"]] ?? 0) + got;
      if (got >= show) { const k = `${n["Node Type"]} ${n["Relation Name"]}${n["Index Name"] ? ` (${n["Index Name"]})` : ""}: ${(n["Index Cond"] ?? n["Recheck Cond"] ?? "")} | ${(n.Filter ?? "").slice(0, 170)}`; whole[k] = [(whole[k]?.[0] ?? 0) + got, (whole[k]?.[1] ?? 0) + l]; } }
      else if (n["Index Name"] !== undefined) { by[`~${n["Index Name"]}`] = (by[`~${n["Index Name"]}`] ?? 0) + n["Actual Loops"]; }
      if (n["Relation Name"] !== undefined && n["Index Name"] !== undefined) by[`~${n["Index Name"]}`] = (by[`~${n["Index Name"]}`] ?? 0) + n["Actual Loops"];
      for (const c of n.Plans ?? []) walk(c); }; walk(p.Plan); }
  const used = Object.entries(by).filter(([k]) => /^~(enquiries_guest|configurations_user_idx|opportunities_primary|guest_leads_conv|client_accounts_primary)/u.test(k)).map(([k, v]) => `${k.slice(1)} x${v}`);
  out.push({ stage, name, status: r.statusCode, statements: plans.length, rows, pages, by, body: r.body });
  console.log(`${name.padEnd(24)} ${r.statusCode} statements ${String(plans.length).padStart(3)} rows ${String(rows).padStart(8)} pages ${String(pages).padStart(6)}  ${used.join(", ")}${r.statusCode >= 400 ? ` ${r.body.slice(0, 200)}` : ""}`);
  if (a.show) for (const [k, v] of Object.entries(whole).sort((x, y) => y[1][0] - x[1][0]).slice(0, 14)) console.log(`      ${v[0]} in ${v[1]} loops: ${k}`);
}
}
for (const o of out) { const t = out.find((x) => x.stage === out[0].stage && x.name === o.name); if (o !== t) console.log(`${o.stage} ${o.name}: answer ${o.body === t.body && o.status === t.status ? "the same" : "DIFFERS"}, rows ${t.rows} to ${o.rows}, pages ${t.pages} to ${o.pages}`); }
if (a.out) writeFileSync(a.out, JSON.stringify(out)); await server.close(); await pool.end();
