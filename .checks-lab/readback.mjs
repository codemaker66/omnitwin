// Checks lab, measuring only. Migration 0115 (plan documents, first release) on this runner's own disposable
// PostgreSQL: applied on top of a plan that already exists, applied twice, read back from the catalogue and compared
// with the Drizzle schema (db/schema.ts and db/plan-schema.ts), then the row guard and the API's two ends of it, and the
// test helper, are tried. Every check prints one line, "ok <name>" or "NOT <name>: <why>"; the step fails if any is NOT.
// Run inside packages/api:  node --import tsx ../../.checks-lab/readback.mjs
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

if (process.env.GITHUB_ACTIONS !== "true") throw new Error("only on a hosted runner");
const URL_TEXT = process.env.VENVIEWER_PLAN_DOCUMENTS_TEST_DATABASE_URL ?? "";
const target = new URL(URL_TEXT);
if (target.hostname !== "127.0.0.1" || target.port !== "55476" || target.pathname !== "/venviewer_plan_documents_test" || target.search !== "") {
  throw new Error("only the runner's own disposable plan documents database");
}

const require = createRequire(join(process.cwd(), "package.json"));
/** The ESM build of a package, the same module the TypeScript sources load. */
const esm = async (specifier) => {
  const path = require.resolve(specifier).replace(/\.cjs$/u, ".js");
  if (!existsSync(path)) throw new Error(`no ESM build for ${specifier}`);
  return import(pathToFileURL(path).href);
};
const { Pool } = require("pg");
const { getTableColumns, sql } = await esm("drizzle-orm");
const { getTableConfig } = await esm("drizzle-orm/pg-core");
const { drizzle } = await esm("drizzle-orm/node-postgres");
const { migrate } = await esm("drizzle-orm/node-postgres/migrator");
const source = (path) => import(pathToFileURL(join(process.cwd(), path)).href);
const schema = await source("src/db/schema.ts");
const planSchema = await source("src/db/plan-schema.ts");
const guard = await source("src/lib/plan-rows-guard.ts");
const helper = await source("src/__tests__/helpers/document-plan.ts");

const pool = new Pool({ connectionString: URL_TEXT, max: 4 });
const db = drizzle(pool);
const q = async (text, values = []) => (await pool.query(text, values)).rows;

let bad = 0;
async function check(name, work) {
  try {
    const why = await work();
    if (why === true || why === undefined) console.log(`ok ${name}`);
    else { bad += 1; console.log(`NOT ${name}: ${typeof why === "string" ? why : JSON.stringify(why)}`); }
  } catch (error) {
    bad += 1;
    console.log(`NOT ${name}: threw ${error?.code ?? ""} ${String(error?.message ?? error).split("\n")[0]}`);
  }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b) ? true : `${JSON.stringify(a)} is not ${JSON.stringify(b)}`;
/** Runs `work`, which must be refused: returns the error, or throws when nothing was refused. */
async function refused(work) {
  try { await work(); } catch (error) { return error; }
  throw new Error("it was not refused");
}
const codeOf = (error) => error?.code ?? error?.cause?.code;

// ---------------------------------------------------------------------------
// 1. Applied on top of a plan that already exists, then applied again.
// ---------------------------------------------------------------------------
const MIGRATIONS = join(process.cwd(), "drizzle");
const journal = JSON.parse(readFileSync(join(MIGRATIONS, "meta", "_journal.json"), "utf8"));
const ours = journal.entries.filter((entry) => entry.tag.endsWith("_plan_documents"));
const before = mkdtempSync(join(tmpdir(), "before-plan-documents-"));
cpSync(MIGRATIONS, before, { recursive: true });
writeFileSync(join(before, "meta", "_journal.json"), JSON.stringify({ ...journal, entries: journal.entries.filter((entry) => !ours.includes(entry)) }));

const venue = randomUUID(); const room = randomUUID(); const asset = randomUUID(); const rowPlan = randomUUID();
let existing = {};
let checksBefore = [];
await check("the journal holds the migration once, after every earlier one and before every later one", () => {
  if (ours.length !== 1) return `entries ending _plan_documents: ${ours.map((entry) => entry.tag).join(", ")}`;
  const [entry] = ours;
  const at = journal.entries.indexOf(entry);
  const earlier = journal.entries.slice(0, at).map((one) => one.when);
  const later = journal.entries.slice(at + 1).map((one) => one.when);
  if (!(entry.when > Math.max(...earlier) && entry.when < Math.min(...later, Infinity))) return `when ${entry.when} is out of order`;
  console.log(`  ${entry.tag} idx ${entry.idx} when ${entry.when} (${new Date(entry.when).toISOString()}); entries ${journal.entries.length}`);
  return same(entry.idx, journal.entries[at - 1].idx + 1);
});
await check("the database before it takes a plan, its rows and a history entry", async () => {
  await migrate(db, { migrationsFolder: before });
  await q("INSERT INTO venues (id, name, slug, address) VALUES ($1, 'TEST ONLY readback venue', $2, 'Disposable fixture')", [venue, `readback-${venue}`]);
  await q(`INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline)
           VALUES ($1, $2, 'TEST ONLY room', 'test-room', 21.14, 10.59, 6.70, $3::jsonb)`,
  [room, venue, JSON.stringify([{ x: -10.57, y: -5.295 }, { x: 10.57, y: -5.295 }, { x: 10.57, y: 5.295 }, { x: -10.57, y: 5.295 }])]);
  await q("INSERT INTO asset_definitions (id, name, category, width_m, depth_m, height_m) VALUES ($1, 'TEST ONLY table', 'table', 1.83, 1.83, 0.76)", [asset]);
  await q("INSERT INTO configurations (id, venue_id, space_id, name, layout_style) VALUES ($1, $2, $3, 'TEST ONLY row plan', 'custom')", [rowPlan, venue, room]);
  await q(`INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, metadata, coordinate_write_token)
           VALUES ($1, $2, 1.5, 0, 2.25, '{"notes":"TEST ONLY note"}'::jsonb, gen_random_uuid()), ($1, $2, -3, 0, 1, NULL, gen_random_uuid())`, [rowPlan, asset]);
  await q("INSERT INTO configuration_layout_revisions (configuration_id, revision, source, payload) VALUES ($1, 1, 'public_batch', '{\"objects\":[]}'::jsonb)", [rowPlan]);
  existing = {
    plan: (await q("SELECT row_to_json(c) AS row FROM configurations c WHERE id = $1", [rowPlan]))[0].row,
    rows: (await q("SELECT row_to_json(p) AS row FROM placed_objects p WHERE configuration_id = $1 ORDER BY id", [rowPlan])).map((one) => one.row),
    history: (await q("SELECT row_to_json(h) AS row FROM configuration_layout_revisions h WHERE configuration_id = $1", [rowPlan])).map((one) => one.row),
  };
  checksBefore = (await q("SELECT conname::text AS name FROM pg_constraint WHERE conrelid = 'configurations'::regclass AND contype = 'c'")).map((one) => one.name);
  return same(Object.keys(existing.plan).includes("plan_format"), false);
});
rmSync(before, { recursive: true, force: true });
const appliedCount = async () => Number((await q("SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations"))[0].n);
await check("applied, the record of applied migrations reaches the journal", async () => {
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return same(await appliedCount(), journal.entries.length);
});
await check("a second run of the migrator applies nothing", async () => {
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return same(await appliedCount(), journal.entries.length);
});
await check("the plan that was there keeps every value, and starts at format 1, removals 1, notes removed at 1", async () => {
  const now = (await q("SELECT row_to_json(c) AS row FROM configurations c WHERE id = $1", [rowPlan]))[0].row;
  const { plan_format: format, removals, notes_removed_at: notesRemovedAt, ...rest } = now;
  const kept = same(rest, existing.plan);
  return kept === true ? same({ format, removals, notesRemovedAt }, { format: 1, removals: 1, notesRemovedAt: 1 }) : kept;
});
await check("its rows and its history entry are unchanged", async () => {
  const rows = (await q("SELECT row_to_json(p) AS row FROM placed_objects p WHERE configuration_id = $1 ORDER BY id", [rowPlan])).map((one) => one.row);
  const history = (await q("SELECT row_to_json(h) AS row FROM configuration_layout_revisions h WHERE configuration_id = $1", [rowPlan])).map((one) => one.row);
  return same({ rows, history }, { rows: existing.rows, history: existing.history });
});

// ---------------------------------------------------------------------------
// 2. The catalogue against the Drizzle schema.
// ---------------------------------------------------------------------------
const TYPE_NAMES = [[/^character varying/u, "varchar"], [/^character\(/u, "char("], [/^timestamp\((\d)\) with time zone/u, "timestamp ($1) with time zone"]];
const pgType = (text) => TYPE_NAMES.reduce((out, [from, to]) => out.replace(from, to), text).replace(/,\s*/gu, ",");
const drizzleType = (column) => column.getSQLType().replace(/,\s*/gu, ",");
async function catalogueColumns(table) {
  return q(`SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS "notNull", pg_get_expr(d.adbin, d.adrelid) AS "default"
              FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
             WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`, [table]);
}
async function catalogueConstraints(table) {
  return q(`SELECT c.conname AS name, c.contype AS kind, pg_get_constraintdef(c.oid) AS definition,
                   (SELECT array_agg(a.attname::text ORDER BY k.n) FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, n)
                      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS columns,
                   c.confrelid::regclass::text AS "foreignTable",
                   (SELECT array_agg(a.attname::text ORDER BY k.n) FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, n)
                      JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum) AS "foreignColumns",
                   c.confdeltype AS "onDelete"
              FROM pg_constraint c WHERE c.conrelid = $1::regclass ORDER BY c.conname`, [table]);
}
async function catalogueIndexes(table) {
  return q(`SELECT i.relname AS name, ix.indisunique AS "unique",
                   (SELECT array_agg(a.attname::text ORDER BY k.n) FROM unnest(ix.indkey::int2[]) WITH ORDINALITY AS k(attnum, n)
                      JOIN pg_attribute a ON a.attrelid = ix.indrelid AND a.attnum = k.attnum) AS columns
              FROM pg_index ix JOIN pg_class i ON i.oid = ix.indexrelid
             WHERE ix.indrelid = $1::regclass AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = ix.indexrelid)
             ORDER BY i.relname`, [table]);
}
const DELETE_RULES = { a: "no action", c: "cascade", n: "set null", r: "restrict", d: "set default" };
function drizzleShape(table) {
  const config = getTableConfig(table);
  const columns = Object.values(getTableColumns(table));
  return {
    name: config.name,
    columns: columns.map((column) => ({ name: column.name, type: drizzleType(column), notNull: column.notNull, hasDefault: column.hasDefault })),
    primaryKey: [
      ...columns.filter((column) => column.primary).map((column) => ({ name: `${config.name}_pkey`, columns: [column.name] })),
      ...config.primaryKeys.map((key) => ({ name: key.getName(), columns: key.columns.map((column) => column.name) })),
    ],
    uniques: [
      ...columns.filter((column) => column.isUnique).map((column) => ({ name: column.uniqueName, columns: [column.name] })),
      ...config.uniqueConstraints.map((unique) => ({ name: unique.getName(), columns: unique.columns.map((column) => column.name) })),
    ].sort((a, b) => a.name.localeCompare(b.name)),
    foreignKeys: config.foreignKeys.map((key) => {
      const reference = key.reference();
      return { columns: reference.columns.map((column) => column.name), foreignTable: getTableConfig(reference.foreignTable).name,
        foreignColumns: reference.foreignColumns.map((column) => column.name), onDelete: key.onDelete ?? "no action" };
    }).sort((a, b) => a.columns.join().localeCompare(b.columns.join())),
    checks: config.checks.map((one) => one.name).sort(),
    indexes: config.indexes.map((index) => ({ name: index.config.name, unique: index.config.unique,
      columns: index.config.columns.map((column) => ("name" in column ? column.name : "<expression>")) })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}
async function catalogueShape(table) {
  const columns = await catalogueColumns(table);
  const constraints = await catalogueConstraints(table);
  const of = (kind) => constraints.filter((one) => one.kind === kind);
  return {
    name: table,
    columns: columns.map((column) => ({ name: column.name, type: pgType(column.type), notNull: column.notNull, hasDefault: column.default !== null })),
    primaryKey: of("p").map((one) => ({ name: one.name, columns: one.columns })),
    uniques: of("u").map((one) => ({ name: one.name, columns: one.columns })).sort((a, b) => a.name.localeCompare(b.name)),
    foreignKeys: of("f").map((one) => ({ columns: one.columns, foreignTable: one.foreignTable, foreignColumns: one.foreignColumns,
      onDelete: DELETE_RULES[one.onDelete] })).sort((a, b) => a.columns.join().localeCompare(b.columns.join())),
    checks: of("c").map((one) => one.name).sort(),
    indexes: (await catalogueIndexes(table)).map((one) => ({ name: one.name, unique: one.unique, columns: one.columns })),
    definitions: Object.fromEntries(constraints.map((one) => [one.name, one.definition])),
    defaults: Object.fromEntries(columns.map((column) => [column.name, column.default])),
  };
}
for (const [name, table] of [["plan_documents", planSchema.planDocuments], ["plan_document_saves", planSchema.planDocumentSaves]]) {
  const read = await catalogueShape(name);
  const declared = drizzleShape(table);
  console.log(`  read back ${name}: ${JSON.stringify(read)}`);
  for (const part of ["columns", "primaryKey", "uniques", "foreignKeys", "checks", "indexes"]) {
    await check(`${name}: its ${part} are the schema's`, () => same(read[part], declared[part]));
  }
}
await check("plan_documents: the digest's check and the defaults are as written", async () => {
  const read = await catalogueShape("plan_documents");
  const shape = read.definitions.plan_documents_content_digest_shape ?? "";
  return same([shape.includes("'^[a-f0-9]{64}$'"), read.defaults.updated_at], [true, "now()"]);
});
await check("plan_document_saves: saved_at defaults to now()", async () => same((await catalogueShape("plan_document_saves")).defaults.saved_at, "now()"));
const configurations = await catalogueShape("configurations");
const declaredConfigurations = drizzleShape(schema.configurations);
console.log(`  read back configurations' new columns: ${JSON.stringify(configurations.columns.slice(-3))} defaults ${JSON.stringify([configurations.defaults.plan_format, configurations.defaults.removals, configurations.defaults.notes_removed_at])} check ${configurations.definitions.configurations_plan_format_check}`);
await check("configurations: the three new columns are the schema's, and last", () => same(configurations.columns.slice(-3), declaredConfigurations.columns.slice(-3)));
await check("configurations: every other column is the schema's", () => {
  const key = (one) => JSON.stringify(one);
  const read = new Set(configurations.columns.map(key));
  const declared = new Set(declaredConfigurations.columns.map(key));
  const onlyRead = configurations.columns.filter((one) => !declared.has(key(one)));
  const onlyDeclared = declaredConfigurations.columns.filter((one) => !read.has(key(one)));
  return onlyRead.length === 0 && onlyDeclared.length === 0 ? true : { onlyInTheDatabase: onlyRead, onlyInTheSchema: onlyDeclared };
});
await check("configurations: the three new columns default to 1", () => same([configurations.defaults.plan_format, configurations.defaults.removals, configurations.defaults.notes_removed_at], ["1", "1", "1"]));
// The schema declares some of the table's checks and not every one, so each side is held to what it says: the
// migration to the checks that were there before it and the format's, the schema to each check it declares being
// in the database. The checks the schema does not declare are printed, not judged.
await check("configurations: its checks are those it had before and the format's, and each check the schema declares is among them", () => {
  console.log(`  checks before the migration: ${JSON.stringify(checksBefore)}`);
  console.log(`  in the database and not declared in the schema: ${JSON.stringify(configurations.checks.filter((name) => !declaredConfigurations.checks.includes(name)))}`);
  return same([configurations.checks, declaredConfigurations.checks.filter((name) => !configurations.checks.includes(name))],
    [[...checksBefore, "configurations_plan_format_check"].sort(), []]);
});
const narrowCheck = configurations.definitions.configurations_plan_format_check;
await check("configurations: the format check admits 1 alone", () => same(["CHECK ((plan_format = 1))", "CHECK ((plan_format = ANY (ARRAY[1])))"].includes(narrowCheck), true));
await check("configurations: its keys, uniques and indexes are as before", () => same(
  { primaryKey: configurations.primaryKey, foreignKeys: configurations.foreignKeys.length },
  { primaryKey: [{ name: "configurations_pkey", columns: ["id"] }], foreignKeys: declaredConfigurations.foreignKeys.length },
));
await check("the history's source check names the four sources", async () => {
  const rows = await q("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = 'configuration_layout_revisions_source_check'");
  console.log(`  ${JSON.stringify(rows)}`);
  const named = [...(rows[0]?.definition ?? "").matchAll(/'([^']+)'/gu)].map((match) => match[1]);
  return same([rows.length, named], [1, ["public_batch", "authenticated_batch", "event_architect_candidate", "plan_document"]]);
});
await check("the guard is three statement triggers after insert, update and delete, each reading its statement's rows", async () => {
  const rows = await q(`SELECT t.tgname AS name, t.tgtype AS type, t.tgenabled AS enabled, t.tgoldtable AS "oldTable", t.tgnewtable AS "newTable", p.proname AS "function"
                          FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
                         WHERE t.tgrelid = 'placed_objects'::regclass AND NOT t.tgisinternal ORDER BY t.tgname`);
  console.log(`  placed_objects triggers: ${JSON.stringify(rows)}`);
  const ours = rows.filter((row) => row.function === "plan_rows_guard");
  // tgtype: 1 row, 2 before, 4 insert, 8 delete, 16 update, 64 instead.
  return same(ours, [
    { name: "placed_objects_plan_rows_guard_delete", type: 8, enabled: "O", oldTable: "plan_rows_old", newTable: null, function: "plan_rows_guard" },
    { name: "placed_objects_plan_rows_guard_insert", type: 4, enabled: "O", oldTable: null, newTable: "plan_rows_new", function: "plan_rows_guard" },
    { name: "placed_objects_plan_rows_guard_update", type: 16, enabled: "O", oldTable: "plan_rows_old", newTable: "plan_rows_new", function: "plan_rows_guard" },
  ]);
});

// ---------------------------------------------------------------------------
// 3. What the release does: a row plan is written as before, and format 2 is refused.
// ---------------------------------------------------------------------------
const insertRow = (plan) => q(`INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, coordinate_write_token)
                                VALUES ($1, $2, 0.5, 0, 0.5, gen_random_uuid()) RETURNING id`, [plan, asset]);
await check("a row plan's rows are inserted, changed and deleted as before, undeclared", async () => {
  const [{ id }] = await insertRow(rowPlan);
  await q("UPDATE placed_objects SET sort_order = 7, position_x = 0.75, coordinate_write_token = gen_random_uuid() WHERE id = $1", [id]);
  await q("DELETE FROM placed_objects WHERE id = $1", [id]);
  return same(Number((await q("SELECT count(*) AS n FROM placed_objects WHERE configuration_id = $1", [rowPlan]))[0].n), 2);
});
await check("the database refuses a plan of format 2, new or changed", async () => {
  const made = await refused(() => q("INSERT INTO configurations (id, venue_id, space_id, name, layout_style, plan_format) VALUES ($1, $2, $3, 'TEST ONLY', 'custom', 2)", [randomUUID(), venue, room]));
  const changed = await refused(() => q("UPDATE configurations SET plan_format = 2 WHERE id = $1", [rowPlan]));
  return same([made.code, made.constraint, changed.code, changed.constraint], ["23514", "configurations_plan_format_check", "23514", "configurations_plan_format_check"]);
});
await check("the history takes the source plan_document and refuses one nobody named", async () => {
  await q("INSERT INTO configuration_layout_revisions (configuration_id, revision, source, payload) VALUES ($1, 2, 'plan_document', '{}'::jsonb)", [rowPlan]);
  const other = await refused(() => q("INSERT INTO configuration_layout_revisions (configuration_id, revision, source, payload) VALUES ($1, 3, 'nobody', '{}'::jsonb)", [rowPlan]));
  return same([other.code, other.constraint], ["23514", "configuration_layout_revisions_source_check"]);
});
await check("the row guard's ends: a refusal is told from others, a writer nobody named is refused", async () => {
  const notOurs = await refused(() => q("UPDATE configurations SET plan_format = 2 WHERE id = $1", [rowPlan]));
  const answers = [guard.isPlanRowsGuardRefusal(notOurs), guard.isPlanRowsGuardRefusal(null), guard.isPlanRowsGuardRefusal("VP001"),
    guard.isPlanRowsGuardRefusal({ code: "VP001" }), guard.isPlanRowsGuardRefusal({ cause: { code: "VP001" } }), guard.PLAN_ROWS_WRITER_SETTING];
  const unnamed = await refused(() => db.transaction(async (tx) => { await guard.declarePlanRowsWriter(tx, "anyone"); }));
  return same([...answers, String(unnamed.message)], [false, false, false, true, true, "venviewer.plan_rows_writer", "Not a writer the row guard knows: \"anyone\""]);
});

// ---------------------------------------------------------------------------
// 4. Inside the test helper: document plans admitted, the guard tried from every side.
// ---------------------------------------------------------------------------
const DIGEST = "a".repeat(64);
async function documentPlan() {
  const id = randomUUID();
  await q("INSERT INTO configurations (id, venue_id, space_id, name, layout_style, plan_format) VALUES ($1, $2, $3, 'TEST ONLY document plan', 'custom', 2)", [id, venue, room]);
  await q("INSERT INTO plan_documents (configuration_id, schema, document, content_digest) VALUES ($1, 'plan-document.v1', '{}'::jsonb, $2)", [id, DIGEST]);
  return id;
}
/** One transaction on one connection, declared as `writer` (or as nobody), doing `work`. */
async function asWriter(writer, work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    try {
      if (writer !== null) await client.query("SELECT set_config('venviewer.plan_rows_writer', $1, true)", [writer]);
      const out = await work(client);
      await client.query("COMMIT");
      return out;
    } catch (error) { await client.query("ROLLBACK"); throw error; }
  } finally { client.release(); }
}
const rowCount = async (plan) => Number((await q("SELECT count(*) AS n FROM placed_objects WHERE configuration_id = $1", [plan]))[0].n);
let left = null;
await check("withDocumentPlans runs its work with format 2 admitted", () => helper.withDocumentPlans(pool, async () => {
  const plan = await documentPlan();
  await check("  inside: the check admits 1 and 2 and nothing else", async () => {
    console.log(`  inside, the check: ${(await q("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'configurations_plan_format_check'"))[0].d}`);
    const three = await refused(() => q("UPDATE configurations SET plan_format = 3 WHERE id = $1", [plan]));
    return same([three.code, three.constraint], ["23514", "configurations_plan_format_check"]);
  });
  await check("  inside: an undeclared insert of a document plan's row is refused, and the refusal is the guard's own", async () => {
    const error = await refused(() => insertRow(plan));
    const wrapped = await refused(() => db.execute(sql`INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, coordinate_write_token)
      VALUES (${plan}, ${asset}, 0, 0, 0, gen_random_uuid())`));
    console.log(`  the refusal: ${error.code} ${error.message} / hint: ${error.hint}`);
    return same([error.code, guard.isPlanRowsGuardRefusal(error), guard.isPlanRowsGuardRefusal(wrapped), codeOf(wrapped), await rowCount(plan)], ["VP001", true, true, "VP001", 0]);
  });
  await check("  inside: the document writer, declared through declarePlanRowsWriter, inserts", async () => {
    await db.transaction(async (tx) => {
      await guard.declarePlanRowsWriter(tx, "document");
      await tx.execute(sql`INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, coordinate_write_token)
        VALUES (${plan}, ${asset}, 1, 0, 1, gen_random_uuid()), (${plan}, ${asset}, 2, 0, 2, gen_random_uuid()), (${plan}, ${asset}, 3, 0, 3, gen_random_uuid())`);
    });
    return same(await rowCount(plan), 3);
  });
  await check("  inside: an undeclared change and an undeclared deletion are each refused", async () => {
    const changed = await refused(() => q("UPDATE placed_objects SET sort_order = 9 WHERE configuration_id = $1", [plan]));
    const deleted = await refused(() => q("DELETE FROM placed_objects WHERE configuration_id = $1", [plan]));
    return same([changed.code, deleted.code, await rowCount(plan)], ["VP001", "VP001", 3]);
  });
  await check("  inside: the note-keeping pass changes and the erasure service deletes, each declared", async () => {
    await asWriter("retention", (client) => client.query("UPDATE placed_objects SET metadata = '{}'::jsonb WHERE configuration_id = $1", [plan]));
    await asWriter("erasure", (client) => client.query("DELETE FROM placed_objects WHERE id = (SELECT id FROM placed_objects WHERE configuration_id = $1 ORDER BY id LIMIT 1)", [plan]));
    return same(await rowCount(plan), 2);
  });
  await check("  inside: a value nobody named, and an empty one, are no declaration", async () => {
    const other = await refused(() => asWriter("document ", (client) => client.query("DELETE FROM placed_objects WHERE configuration_id = $1", [plan])));
    const empty = await refused(() => asWriter("", (client) => client.query("DELETE FROM placed_objects WHERE configuration_id = $1", [plan])));
    return same([other.code, empty.code, await rowCount(plan)], ["VP001", "VP001", 2]);
  });
  await check("  inside: a declaration does not outlive its transaction on the same connection", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('venviewer.plan_rows_writer', 'document', true)");
      await client.query("COMMIT");
      const after = (await client.query("SELECT current_setting('venviewer.plan_rows_writer', true) AS v")).rows[0].v;
      const error = await refused(() => client.query("UPDATE placed_objects SET sort_order = 1 WHERE configuration_id = $1", [plan]));
      console.log(`  the setting after its transaction: ${JSON.stringify(after)}`);
      return same([after ?? "", error.code], ["", "VP001"]);
    } finally { client.release(); }
  });
  await check("  inside: one statement over a row plan and a document plan is refused whole", async () => {
    const order = async () => (await q("SELECT sort_order FROM placed_objects WHERE configuration_id = $1 ORDER BY id", [rowPlan])).map((one) => one.sort_order);
    const was = await order();
    const error = await refused(() => q("UPDATE placed_objects SET sort_order = sort_order + 100 WHERE configuration_id IN ($1, $2)", [rowPlan, plan]));
    const moved = await refused(() => q("UPDATE placed_objects SET configuration_id = $2 WHERE id = (SELECT id FROM placed_objects WHERE configuration_id = $1 LIMIT 1)", [rowPlan, plan]));
    return same([error.code, moved.code, await order()], ["VP001", "VP001", was]);
  });
  await check("  inside: a save record's revision is unique within its plan, and a digest must be 64 hex", async () => {
    await q("INSERT INTO plan_document_saves (configuration_id, save_id, revision, notes_in_id) VALUES ($1, $2, 2, false)", [plan, randomUUID()]);
    const twice = await refused(() => q("INSERT INTO plan_document_saves (configuration_id, save_id, revision, notes_in_id) VALUES ($1, $2, 2, true)", [plan, randomUUID()]));
    const digest = await refused(() => q("UPDATE plan_documents SET content_digest = $2 WHERE configuration_id = $1", [plan, "A".repeat(64)]));
    return same([twice.code, twice.constraint, digest.code, digest.constraint], ["23505", "plan_document_saves_revision_unique", "23514", "plan_documents_content_digest_shape"]);
  });
  await check("  inside: deleting a document plan takes its rows, document and save records with it", async () => {
    await q("DELETE FROM configurations WHERE id = $1", [plan]);
    const counts = await q(`SELECT (SELECT count(*) FROM placed_objects WHERE configuration_id = $1)::int AS rows,
      (SELECT count(*) FROM plan_documents WHERE configuration_id = $1)::int AS documents,
      (SELECT count(*) FROM plan_document_saves WHERE configuration_id = $1)::int AS saves`, [plan]);
    return same(counts[0], { rows: 0, documents: 0, saves: 0 });
  });
  await check("  inside: the sweep's order, the plan first and then its rows, passes", async () => {
    const swept = await documentPlan();
    await asWriter("document", (client) => client.query(`INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, coordinate_write_token)
      VALUES ($1, $2, 0, 0, 0, gen_random_uuid())`, [swept, asset]));
    await asWriter(null, async (client) => {
      await client.query("DELETE FROM configurations WHERE id = $1", [swept]);
      await client.query("DELETE FROM placed_objects WHERE configuration_id = $1", [swept]);
    });
    return same(await rowCount(swept), 0);
  });
  await check("  inside: plantDocumentPlan plants a plan with its document and its rows", async () => {
    const id = randomUUID();
    const piece = { id: randomUUID(), assetDefinitionId: asset, positionX: 1.25, positionY: 0, positionZ: 2, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 };
    await helper.plantDocumentPlan(pool, { id, venueId: venue, spaceId: room, ownerId: null, isPublicPreview: false,
      stored: { schema: "plan-document.v1", frame: "real_m_v1", room: { pieces: [piece], tableSets: null }, rigidGroups: null, counts: { plannedGuests: null }, brief: null } });
    const counts = await q(`SELECT (SELECT plan_format FROM configurations WHERE id = $1) AS format, (SELECT count(*) FROM placed_objects WHERE configuration_id = $1)::int AS rows,
      (SELECT count(*) FROM plan_documents WHERE configuration_id = $1)::int AS documents`, [id]);
    return same(counts[0], { format: 2, rows: 1, documents: 1 });
  });
  await check("  inside: withDocumentPlans does not nest", async () => same(String((await refused(() => helper.withDocumentPlans(pool, async () => undefined))).message), "withDocumentPlans does not nest"));
  left = await documentPlan();
  await asWriter("document", (client) => client.query(`INSERT INTO placed_objects (configuration_id, asset_definition_id, position_x, position_y, position_z, coordinate_write_token)
    VALUES ($1, $2, 0, 0, 0, gen_random_uuid())`, [left, asset]));
}));
await check("after withDocumentPlans: every document plan is gone and the check admits 1 alone again", async () => {
  const counts = await q(`SELECT (SELECT count(*) FROM configurations WHERE plan_format = 2)::int AS plans,
    (SELECT count(*) FROM placed_objects WHERE configuration_id = $1)::int AS rows,
    (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'configurations_plan_format_check') AS "check"`, [left]);
  const two = await refused(() => q("UPDATE configurations SET plan_format = 2 WHERE id = $1", [rowPlan]));
  return same([counts[0], two.code], [{ plans: 0, rows: 0, check: narrowCheck }, "23514"]);
});
await check("after withDocumentPlans: the row plan is still there with its two rows", async () => same(await rowCount(rowPlan), 2));

await pool.end();
console.log(bad === 0 ? "readback: every check held" : `readback: ${bad} checks did not hold`);
process.exit(bad === 0 ? 0 : 1);
