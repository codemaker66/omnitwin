// Bridge checks lab, measuring only: what the row guard's three statement triggers on placed_objects cost a
// 500-piece save through today's batch routes, with the guard in place and without it, on this runner's own
// disposable PostgreSQL. The times gate nothing. What is judged is how the guard finds the plans: the plan its own
// query is given is read for each of the three statements, and one that reads the whole table of plans is wrong.
// Run inside packages/api:  node --import tsx ../../.checks-lab/guard-cost.mjs
// Exit 0: measured, and no lookup reads the whole table. 3: measured, and one does. 1: it could not be measured or read.
//
// The database is migrated, then filled so that it is not an empty one (plans and pieces, sizes printed), and
// analysed. Then, by turns with the guard's triggers in place and dropped (and made again from the migration's own
// text), the same work is timed:
//   1. Four saves of one plan through the route, signed in and as a visitor: 500 new pieces; all 500 moved; 250
//      moved, 250 removed and 250 new; all removed. The time is the whole request, as the planner waits for it.
//   2. The three statements themselves, 500 rows each, with nothing else round them: the database's own figures for
//      the statement and for the trigger's function (EXPLAIN ANALYZE), which the route's time is too coarse to show.
// Last, the plan the guard's own query is given is printed when the server lets it be read.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");
// The routes take this script's own sign-in token only in a test process.
process.env.NODE_ENV = "test";
const URL_TEXT = process.env.VENVIEWER_GUARD_COST_TEST_DATABASE_URL ?? "";
const target = new URL(URL_TEXT);
if (target.hostname !== "127.0.0.1" || target.port !== "55476" || !["/venviewer_guard_cost_test", "/venviewer_guard_cost_before_test"].includes(target.pathname) || target.search !== "") {
  throw new Error("only the runner's own disposable guard cost database");
}

const PLANS = 20000;           // plans in the database besides the measured ones
const FURNISHED = 2000;        // of those, the plans that hold pieces
const PIECES_EACH = 100;
const PIECES = 500;            // a save's size: the most either batch route takes
const ROUNDS = 12;             // timed rounds for each state of the guard, after WARM untimed ones
const WARM = 2;
const STATEMENT_ROUNDS = 25;

const require = createRequire(join(process.cwd(), "package.json"));
/** The ESM build of a package, the same module the TypeScript sources load. */
const esm = async (specifier) => {
  const path = require.resolve(specifier).replace(/\.cjs$/u, ".js");
  if (!existsSync(path)) throw new Error(`no ESM build for ${specifier}`);
  return import(pathToFileURL(path).href);
};
const { Pool } = require("pg");
const Fastify = require("fastify");
const { drizzle } = await esm("drizzle-orm/node-postgres");
const { migrate } = await esm("drizzle-orm/node-postgres/migrator");
const source = (path) => import(pathToFileURL(join(process.cwd(), path)).href);
const schema = await source("src/db/schema.ts");
const { placedObjectRoutes } = await source("src/routes/placed-objects.ts");
const { publicConfigRoutes } = await source("src/routes/public-configs.ts");

const pool = new Pool({ connectionString: URL_TEXT, max: 4 });
const q = async (text, values = []) => (await pool.query(text, values)).rows;
const MIGRATIONS = join(process.cwd(), "drizzle");
await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS });
const db = drizzle(pool, { schema });

// ---------------------------------------------------------------------------
// The guard, put in place and taken away. Its triggers are made again from the migration's own statements.
// ---------------------------------------------------------------------------
const journal = JSON.parse(readFileSync(join(MIGRATIONS, "meta", "_journal.json"), "utf8"));
const tags = journal.entries.map((entry) => entry.tag).filter((tag) => tag.endsWith("_plan_documents"));
if (tags.length !== 1) throw new Error("the journal does not hold the plan documents migration once");
const migration = readFileSync(join(MIGRATIONS, `${tags[0]}.sql`), "utf8");
const EVENTS = ["insert", "update", "delete"];
const triggerName = (event) => `placed_objects_plan_rows_guard_${event}`;
const createTrigger = Object.fromEntries(EVENTS.map((event) => {
  const found = new RegExp(`CREATE TRIGGER "${triggerName(event)}"[^;]*;`, "u").exec(migration);
  if (found === null) throw new Error(`the migration does not create ${triggerName(event)}`);
  return [event, found[0]];
}));
const guardInPlace = async () => (await q(
  "SELECT tgname FROM pg_trigger WHERE tgrelid = 'placed_objects'::regclass AND NOT tgisinternal AND tgenabled = 'O' AND tgname = ANY($1) ORDER BY 1",
  [EVENTS.map(triggerName)],
)).map((row) => row.tgname);
async function setGuard(on) {
  const present = await guardInPlace();
  for (const event of EVENTS) {
    const name = triggerName(event);
    if (on && !present.includes(name)) await pool.query(createTrigger[event]);
    if (!on && present.includes(name)) await pool.query(`DROP TRIGGER "${name}" ON "placed_objects"`);
  }
  const now = await guardInPlace();
  if (now.length !== (on ? EVENTS.length : 0)) throw new Error(`the guard could not be ${on ? "put in place" : "taken away"}: ${now.join(", ")}`);
}
if ((await guardInPlace()).length !== EVENTS.length) throw new Error("the migrated database does not hold the guard's three triggers");

// ---------------------------------------------------------------------------
// A database that is not empty.
// ---------------------------------------------------------------------------
const venue = randomUUID(); const room = randomUUID(); const owner = randomUUID(); const chair = randomUUID();
await db.insert(schema.venues).values({ id: venue, name: "TEST ONLY guard cost venue", slug: venue, address: "Disposable fixture" });
await db.insert(schema.spaces).values({ id: room, venueId: venue, name: "Room", slug: "room", widthM: "40", lengthM: "40", heightM: "4",
  floorPlanOutline: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }] });
await db.insert(schema.users).values({ id: owner, name: "TEST ONLY guard cost owner", email: `${owner}@guard.invalid`, role: "planner" });
await db.insert(schema.assetDefinitions).values([{ id: chair, name: "TEST ONLY chair", category: "chair", widthM: "0.5", depthM: "0.5", heightM: "0.9" }]);
await pool.query(
  `INSERT INTO configurations (id, venue_id, space_id, user_id, name, layout_style)
   SELECT gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, 'TEST ONLY plan beside the measured ones', 'custom' FROM generate_series(1, $4::int)`,
  [venue, room, owner, PLANS],
);
await pool.query(
  `INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, sort_order, coordinate_write_token)
   SELECT furnished.id, $1::uuid, 2 + (n % 30), 0, 2 + (n % 30), n, gen_random_uuid()
     FROM (SELECT id FROM configurations WHERE venue_id = $2::uuid ORDER BY id LIMIT $3::int) AS furnished
    CROSS JOIN generate_series(1, $4::int) AS n`,
  [chair, venue, FURNISHED, PIECES_EACH],
);
await pool.query("ANALYZE configurations");
await pool.query("ANALYZE placed_objects");
const sizes = (await q(`SELECT (SELECT count(*)::int FROM configurations) AS plans, (SELECT count(*)::int FROM placed_objects) AS pieces,
  (SELECT count(*)::int FROM configurations WHERE plan_format <> 1) AS document_plans`))[0];
console.log(`the database holds ${String(sizes.plans)} plans and ${String(sizes.pieces)} pieces; plans of another format: ${String(sizes.document_plans)}`);

// ---------------------------------------------------------------------------
// 1. Saves through today's routes.
// ---------------------------------------------------------------------------
const server = Fastify();
await server.register(placedObjectRoutes, { db, prefix: "/configurations/:configId/objects" });
await server.register(publicConfigRoutes, { db, prefix: "/public" });
await server.ready();
const signedIn = { authorization: `Bearer ${JSON.stringify({ id: owner, email: `${owner}@guard.invalid`, role: "planner", platformRole: "none", venueId: null })}` };
const sent = (index, more = {}) => ({
  assetDefinitionId: chair, positionX: 2 + (index % 25), positionY: 0, positionZ: 2 + Math.floor(index / 25),
  rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: index, metadata: { label: `Seat ${String(index)}` }, ...more,
});
const SAVES = [`${String(PIECES)} new pieces`, `all ${String(PIECES)} moved`, "half moved, half removed, as many new", `all ${String(PIECES)} removed`];

/** One plan saved four times through one route. Returns each save's time in milliseconds, and what each answered. */
async function fourSaves(visitor) {
  const id = randomUUID();
  await db.insert(schema.configurations).values({ id, venueId: venue, spaceId: room, name: "TEST ONLY measured plan", layoutStyle: "custom",
    userId: visitor ? null : owner, isPublicPreview: visitor, visibility: visitor ? "public" : "private" });
  const url = visitor ? `/public/configurations/${id}/objects/batch` : `/configurations/${id}/objects/batch`;
  const times = []; const answers = [];
  const save = async (revision, objects) => {
    const payload = JSON.stringify({ expectedRevision: revision, objects });
    const began = performance.now();
    const response = await server.inject({ method: "POST", url, headers: { "content-type": "application/json", ...(visitor ? {} : signedIn) }, payload });
    times.push(performance.now() - began);
    if (response.statusCode !== 200) throw new Error(`a save was answered ${String(response.statusCode)}: ${response.body.slice(0, 300)}`);
    const body = response.json();
    answers.push({ keys: Object.keys(body).join(), dataKeys: Object.keys(body.data).sort().join(), pieces: body.data.objects.length,
      pieceKeys: body.data.objects.length === 0 ? "" : Object.keys(body.data.objects[0]).sort().join(), revision: body.data.revision });
    return body.data;
  };
  const half = PIECES / 2;
  const first = await save(1, Array.from({ length: PIECES }, (_, index) => sent(index)));
  const moved = await save(first.revision, first.objects.map((row, index) => sent(index, { id: row.id, positionX: 2.5 + (index % 25) })));
  const mixed = await save(moved.revision, [
    ...moved.objects.slice(0, half).map((row, index) => sent(index, { id: row.id, positionX: 3 + (index % 25) })),
    ...Array.from({ length: half }, (_, index) => sent(PIECES + index)),
  ]);
  await save(mixed.revision, []);
  const left = (await q("SELECT count(*)::int AS pieces FROM placed_objects WHERE configuration_id = $1", [id]))[0].pieces;
  if (left !== 0) throw new Error(`the last save left ${String(left)} pieces`);
  return { times, answers };
}

const sorted = (values) => [...values].sort((a, b) => a - b);
const median = (values) => { const s = sorted(values); const mid = Math.floor(s.length / 2); return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2; };
const ninth = (values) => { const s = sorted(values); return s[Math.min(s.length - 1, Math.ceil(0.9 * s.length) - 1)]; };
const ms = (value) => value.toFixed(value < 10 ? 2 : 1);
function line(what, withGuard, without) {
  const [a, b] = [median(withGuard), median(without)];
  const more = a - b;
  return `${what}: with the guard median ${ms(a)} ms (9 in 10 within ${ms(ninth(withGuard))}), without ${ms(b)} ms (${ms(ninth(without))}); `
    + `the guard adds ${more >= 0 ? "" : "-"}${ms(Math.abs(more))} ms, ${b === 0 ? "n/a" : `${(100 * more / b).toFixed(1)}%`} (${String(withGuard.length)} and ${String(without.length)} timed)`;
}

for (const visitor of [false, true]) {
  const route = visitor ? "the public batch, a visitor's plan" : "the signed-in batch";
  const timed = { true: SAVES.map(() => []), false: SAVES.map(() => []) };
  const answered = { true: null, false: null };
  // By turns, so that a slow minute on the runner falls on both states alike.
  for (let n = 0; n < WARM + ROUNDS; n += 1) {
    for (const on of n % 2 === 0 ? [true, false] : [false, true]) {
      await setGuard(on);
      const { times, answers } = await fourSaves(visitor);
      if (n >= WARM) times.forEach((time, save) => timed[String(on)][save].push(time));
      answered[String(on)] = JSON.stringify(answers);
    }
  }
  console.log(`\n${route}:`);
  SAVES.forEach((what, save) => console.log(`  ${line(what, timed.true[save], timed.false[save])}`));
  console.log(`  the four answers have the same keys, counts and revisions with the guard and without: ${answered.true === answered.false ? "yes" : `NO\n   with    ${answered.true}\n   without ${answered.false}`}`);
}
await server.close();

// ---------------------------------------------------------------------------
// 2. The three statements themselves, 500 rows each.
// ---------------------------------------------------------------------------
/** An id of this script's own making, written into a statement: EXPLAIN is sent whole, with nothing bound. */
const lit = (id) => {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(id)) throw new Error("not an id");
  return `'${id}'::uuid`;
};
/** The statement's own time, and the time of the guard's function when the guard is in place, from EXPLAIN ANALYZE. */
async function explained(client, text) {
  const found = await client.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${text}`);
  const plan = found.rows[0]["QUERY PLAN"][0];
  const guard = (plan.Triggers ?? []).filter((one) => String(one["Trigger Name"]).startsWith("placed_objects_plan_rows_guard_"));
  return { whole: plan["Execution Time"], guard: guard.reduce((sum, one) => sum + one.Time, 0), calls: guard.reduce((sum, one) => sum + one.Calls, 0) };
}
const statements = { insert: { true: [], false: [] }, update: { true: [], false: [] }, delete: { true: [], false: [] } };
const functionTime = { insert: [], update: [], delete: [] };
const client = await pool.connect();
try {
  for (let n = 0; n < WARM + STATEMENT_ROUNDS; n += 1) {
    for (const on of n % 2 === 0 ? [true, false] : [false, true]) {
      await setGuard(on);
      const id = randomUUID();
      await client.query("INSERT INTO configurations (id, venue_id, space_id, user_id, name, layout_style) VALUES ($1, $2, $3, $4, 'TEST ONLY measured plan', 'custom')", [id, venue, room, owner]);
      const run = {
        insert: await explained(client,
          `INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, sort_order, coordinate_write_token)
           SELECT ${lit(id)}, ${lit(chair)}, 2 + (n % 25), 0, 2 + (n / 25), n, gen_random_uuid() FROM generate_series(0, ${String(PIECES - 1)}) AS n`),
        update: await explained(client,
          `UPDATE placed_objects SET position_x = position_x + 0.5, coordinate_write_token = gen_random_uuid() WHERE configuration_id = ${lit(id)}`),
        delete: await explained(client, `DELETE FROM placed_objects WHERE configuration_id = ${lit(id)}`),
      };
      if (n < WARM) continue;
      for (const event of EVENTS) {
        statements[event][String(on)].push(run[event].whole);
        if (on) {
          if (run[event].calls !== 1) throw new Error(`the guard ran ${String(run[event].calls)} times for one ${event}`);
          functionTime[event].push(run[event].guard);
        }
      }
    }
  }
} finally {
  client.release();
}
console.log(`\nthe statements themselves, ${String(PIECES)} rows each (the database's own execution time):`);
for (const event of EVENTS) {
  console.log(`  ${line(`one ${event}`, statements[event].true, statements[event].false)}`);
  console.log(`    of which the guard's function, once for the statement: median ${ms(median(functionTime[event]))} ms (9 in 10 within ${ms(ninth(functionTime[event]))})`);
}

// ---------------------------------------------------------------------------
// The plan the guard's query is given, and the judgement of it.
// ---------------------------------------------------------------------------
await setGuard(true);
let judged = 1;
const reader = await pool.connect();
try {
  const said = [];
  reader.on("notice", (notice) => { said.push(String(notice.message ?? "")); });
  await reader.query("LOAD 'auto_explain'");
  for (const setting of ["auto_explain.log_min_duration = 0", "auto_explain.log_nested_statements = on", "auto_explain.log_analyze = on", "client_min_messages = log"]) {
    await reader.query(`SET ${setting}`);
  }
  const id = randomUUID();
  await reader.query("INSERT INTO configurations (id, venue_id, space_id, user_id, name, layout_style) VALUES ($1, $2, $3, $4, 'TEST ONLY measured plan', 'custom')", [id, venue, room, owner]);
  await reader.query(
    `INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, sort_order, coordinate_write_token)
     SELECT $1::uuid, $2::uuid, 2 + (n % 25), 0, 2 + (n / 25), n, gen_random_uuid() FROM generate_series(0, $3::int - 1) AS n`, [id, chair, PIECES]);
  await reader.query("UPDATE placed_objects SET sort_order = sort_order + 1 WHERE configuration_id = $1::uuid", [id]);
  await reader.query("DELETE FROM placed_objects WHERE configuration_id = $1::uuid", [id]);
  // The guard's own query names one of the statement's two tables of rows; the statement around it names neither.
  const plans = said.filter((text) => /\bplan_rows_(?:new|old)\b/u.test(text));
  console.log(`\nthe plans the guard's own query was given (${String(plans.length)} read):`);
  for (const text of plans) console.log(text.split("\n").map((row) => `    ${row}`).join("\n"));
  const whole = plans.filter((text) => text.includes("Seq Scan on configurations"));
  if (plans.length !== EVENTS.length) console.log(`\nNOT JUDGED: ${String(plans.length)} plans were read, and there are ${String(EVENTS.length)} lookups`);
  else {
    judged = whole.length === 0 ? 0 : 3;
    console.log(`\nJUDGED: ${String(whole.length)} of the guard's ${String(plans.length)} lookups read the whole table of plans: ${whole.length === 0 ? "right" : "WRONG"}`);
  }
} catch (error) {
  console.log(`\nthe plan the guard's query is given could not be read here: ${String(error?.message ?? error).split("\n")[0]}`);
} finally {
  reader.release(true);
}

const last = await guardInPlace();
console.log(`\nthe guard is in place again: ${last.length === EVENTS.length ? "yes" : `NO (${last.join(", ")})`}`);
await pool.end();
process.exit(last.length === EVENTS.length ? judged : 1);
