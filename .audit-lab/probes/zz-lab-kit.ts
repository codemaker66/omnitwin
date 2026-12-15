// Shared by the lab's probe files: fixtures of this lane's own, lock gates, and what a probe keeps.
// Every probe runs on the job's own disposable database and nowhere else.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema.js";

export const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.hostname !== "127.0.0.1" || parsed.port !== "55477" || parsed.pathname !== "/venviewer_platform_test") {
    throw new Error("The lab's probes run only on the job's own database");
  }
}

export type Db = ReturnType<typeof drizzle<typeof schema>>;
export const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });
export const range = (count: number): number[] => Array.from({ length: count }, (_, n) => n);
/** SQLSTATEs the probes name, spelt in parts. */
export const DEADLOCK = ["40", "P", "01"].join("");
export const LOCK_NOT_AVAILABLE = ["55", "P", "03"].join("");
export const DEFAULT_OPTIONS = "-c statement_timeout=60000 -c lock_timeout=30000";

/** A line kept for the reader: printed, and appended under the job's output folder. */
export function note(file: string, record: unknown): void {
  const line = JSON.stringify(record);
  console.log(`[${file}] ${line}`);
  const out = process.env["LAB_OUT"];
  if (out === undefined || out === "") return;
  fs.mkdirSync(path.join(out, "notes"), { recursive: true });
  fs.appendFileSync(path.join(out, "notes", `${file}.jsonl`), `${line}\n`);
}

export function makePool(app: string, options: string = DEFAULT_OPTIONS, max = 4, url: string | undefined = target): Pool {
  if (url === undefined) throw new Error("Explicit test database required");
  return new Pool({ connectionString: url, application_name: app, max, options });
}

export function dbOf(pool: Pool, logged?: { sql: string; params: unknown[] }[]): Db {
  if (logged === undefined) return drizzle(pool, { schema });
  return drizzle(pool, { schema, logger: { logQuery: (sql: string, params: unknown[]) => { logged.push({ sql, params }); } } });
}

export interface World { venueId: string; spaceId: string; assetId: string }

export async function makeWorld(db: Db): Promise<World> {
  const venueId = randomUUID();
  const spaceId = randomUUID();
  const assetId = randomUUID();
  await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY lab venue", slug: venueId, address: "Disposable fixture" });
  await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "10", lengthM: "21", heightM: "8",
    floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 21 }, { x: 0, y: 21 }] });
  await db.insert(schema.assetDefinitions).values({ id: assetId, name: "TEST ONLY lab table", category: "table", widthM: "1.8", depthM: "1.8", heightM: "0.75" });
  return { venueId, spaceId, assetId };
}

/** The layout's own allergy note, as Event details stores it. */
export function allergyMetadata(text: string): Record<string, unknown> {
  return { instructions: { dietary: { vegetarian: 12, vegan: 0, glutenFree: 3, nutFree: 0, halal: 0, kosher: 0, otherAllergies: text }, accessNotes: "Side door" } };
}

/** A layout. With `endedAt`, an event that ended then is linked to it, which is what dates its notes. */
export async function makeLayout(db: Db, world: World, options: { metadata?: Record<string, unknown>; updatedAt?: Date; endedAt?: Date } = {}): Promise<string> {
  const id = randomUUID();
  await db.insert(schema.configurations).values({ id, venueId: world.venueId, spaceId: world.spaceId, userId: null, name: "TEST ONLY lab layout",
    layoutStyle: "dinner-rounds", metadata: options.metadata ?? {}, updatedAt: options.updatedAt ?? new Date() });
  if (options.endedAt !== undefined) {
    const eventId = randomUUID();
    await db.insert(schema.events).values({ id: eventId, venueId: world.venueId, name: "Wedding",
      startsAt: new Date(options.endedAt.getTime() - 6 * 3600_000), endsAt: options.endedAt });
    await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: id, linkType: "source_configuration" });
  }
  return id;
}

async function inChunks<T>(rows: readonly T[], size: number, write: (part: readonly T[]) => Promise<void>): Promise<void> {
  for (let at = 0; at < rows.length; at += size) await write(rows.slice(at, at + size));
}

export interface Sizes { pieces: number; revisions: number; sheets: number; logged: number; tasks: number }
export interface Filled { pieceIds: string[]; revisionIds: string[]; sheetIds: string[]; logIds: string[]; taskIds: string[]; packId: string; anchorSheetId: string }

/** A logged change that holds a piece's note in its payload and in its inverse, as the planner records an edit of a note. */
export function notedAction(pieceId: string, text: string): { intent: string; payload: unknown; inverse: unknown } {
  return {
    intent: "object.update",
    payload: { label: "Edit note", added: [], removed: [], updated: [{ id: pieceId, before: { notes: "" }, after: { notes: text } }] },
    inverse: { label: "Edit note", added: [], removed: [], updated: [{ id: pieceId, before: { notes: text }, after: { notes: "" } }] },
  };
}

export function logRow(configurationId: string, action: { intent: string; payload: unknown; inverse: unknown }): Record<string, unknown> & { id: string } {
  return { id: randomUUID(), configurationId, batchId: randomUUID(), revision: 1, submittedBy: randomUUID(), actor: { kind: "operator" },
    intent: action.intent, payload: action.payload, inverse: action.inverse, provenance: { surface: "planner" },
    recordedTs: new Date("2030-01-01T10:00:00.000Z") };
}

/**
 * Rows holding a piece's note (each one's text starts with `secret`) in every table the removal reads, as many of
 * each as `sizes` says: revisions numbered from 1, issued sheets from version 2 (version 1 is a sheet with no note,
 * which the layout's one handoff pack is compiled from), logged changes in the order of their ordinals.
 */
export async function fill(db: Db, pool: Pool, world: World, configId: string, sizes: Sizes, secret: string): Promise<Filled> {
  const text = (kind: string, n: number): string => `${secret} ${kind} ${String(n)}`;
  const pieceIds: string[] = [];
  await inChunks(range(sizes.pieces), 200, async (part) => {
    const made = await db.insert(schema.placedObjects).values(part.map((n) => ({ configurationId: configId, assetDefinitionId: world.assetId,
      positionX: "1", positionY: "0", positionZ: "1", coordinateWriteToken: randomUUID(),
      metadata: { notes: text("piece", n), displayLabel: `Table ${String(n)}` } }))).returning({ id: schema.placedObjects.id });
    pieceIds.push(...made.map((row) => row.id));
  });
  const anyPiece = (n: number): string => pieceIds[n % Math.max(pieceIds.length, 1)] ?? randomUUID();

  const revisionIds = range(sizes.revisions).map(() => randomUUID());
  await inChunks(range(sizes.revisions), 100, async (part) => {
    await db.insert(schema.configurationLayoutRevisions).values(part.map((n) => ({ id: revisionIds[n] ?? randomUUID(), configurationId: configId,
      revision: n + 1, source: "authenticated_batch",
      payload: { objects: [{ id: anyPiece(n), metadata: { notes: text("revision", n), displayLabel: `Table ${String(n)}` } }] } })));
  });

  const anchorSheetId = randomUUID();
  await db.insert(schema.configurationSheetSnapshots).values({ id: anchorSheetId, configurationId: configId, version: 1, sourceHash: "a".repeat(64),
    payload: { floorPlan: { objects: [] }, phases: [] } });
  const sheetIds = range(sizes.sheets).map(() => randomUUID());
  await inChunks(range(sizes.sheets), 100, async (part) => {
    await db.insert(schema.configurationSheetSnapshots).values(part.map((n) => ({ id: sheetIds[n] ?? randomUUID(), configurationId: configId,
      version: n + 2, sourceHash: "c".repeat(64),
      payload: { floorPlan: { objects: [{ objectId: anyPiece(n), label: `Table ${String(n)}`, note: text("sheet", n) }] },
        phases: [{ phase: "setup", zones: [{ zone: "main", rows: [{ key: "round", qty: 1, notes: text("sheet row", n) }] }] }] } })));
  });

  await inChunks(range(sizes.logged), 100, async (part) => {
    await db.insert(schema.actionLog).values(part.map((n) => logRow(configId, notedAction(anyPiece(n), text("logged", n)))) as never);
  });
  const logIds = (await pool.query<{ id: string }>("select id from action_log where configuration_id = $1 order by ordinal", [configId])).rows.map((row) => row.id);

  const [pack] = await db.insert(schema.handoffPacks).values({ configId, snapshotId: anchorSheetId, snapshotHash: "a".repeat(64),
    sourceLabel: "TEST ONLY", summary: "TEST ONLY lab pack" }).returning({ id: schema.handoffPacks.id });
  if (pack === undefined) throw new Error("pack fixture missing");
  const taskIds: string[] = [];
  await inChunks(range(sizes.tasks), 200, async (part) => {
    const made = await db.insert(schema.opsTasks).values(part.map((n) => ({ handoffPackId: pack.id, kind: "setup", title: `Set table ${String(n)}`,
      detail: `Place in Main during Setup. Notes: ${text("task", n)}` }))).returning({ id: schema.opsTasks.id });
    taskIds.push(...made.map((row) => row.id));
  });
  return { pieceIds, revisionIds, sheetIds, logIds, taskIds, packId: pack.id, anchorSheetId };
}

/** Everything the layout holds in the removal's tables, as stored, as one text: equal texts mean nothing changed. */
export async function stateOf(pool: Pool, configId: string): Promise<string> {
  const result = await pool.query<{ state: string }>(`select jsonb_build_object(
      'pieces', (select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]'::jsonb) from placed_objects p where p.configuration_id = $1),
      'revisions', (select coalesce(jsonb_agg(to_jsonb(r) order by r.revision), '[]'::jsonb) from configuration_layout_revisions r where r.configuration_id = $1),
      'sheets', (select coalesce(jsonb_agg(to_jsonb(s) order by s.version), '[]'::jsonb) from configuration_sheet_snapshots s where s.configuration_id = $1),
      'logged', (select coalesce(jsonb_agg(to_jsonb(a) order by a.ordinal), '[]'::jsonb) from action_log a where a.configuration_id = $1),
      'tasks', (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from ops_tasks t join handoff_packs h on h.id = t.handoff_pack_id where h.config_id = $1)
    )::text as state`, [configId]);
  return result.rows[0]?.state ?? "";
}

export interface Held { pieces: number; revisions: number; sheets: number; logged: number; tasks: number }
export const NOTHING_HELD: Held = { pieces: 0, revisions: 0, sheets: 0, logged: 0, tasks: 0 };

/** How many rows of each table still hold text that starts with `secret`. */
export async function heldBy(pool: Pool, configId: string, secret: string): Promise<Held> {
  const like = `%${secret}%`;
  const result = await pool.query<Held>(`select
      (select count(*)::int from placed_objects where configuration_id = $1 and metadata::text like $2) as pieces,
      (select count(*)::int from configuration_layout_revisions where configuration_id = $1 and payload::text like $2) as revisions,
      (select count(*)::int from configuration_sheet_snapshots where configuration_id = $1 and payload::text like $2) as sheets,
      (select count(*)::int from action_log where configuration_id = $1 and (payload::text like $2 or coalesce(inverse::text, '') like $2)) as logged,
      (select count(*)::int from ops_tasks t join handoff_packs h on h.id = t.handoff_pack_id where h.config_id = $1 and t.detail like $2) as tasks`,
  [configId, like]);
  return result.rows[0] ?? NOTHING_HELD;
}

export interface AuditRow { action: string; summary: string; metadata: Record<string, unknown> | null }

export async function auditsOf(pool: Pool, configId: string): Promise<AuditRow[]> {
  return (await pool.query<AuditRow>("select action, summary, metadata from general_audit_log where target_id = $1 order by created_at, action", [configId])).rows;
}

export interface Waiter { wait_event: string; q: string }

/** Wait until `count` connections named `app` wait on a lock (each in a statement matching `statement`, when given). */
export async function waiting(admin: Pool, app: string, count: number, statement?: RegExp, tries = 800): Promise<Waiter[]> {
  let seen: Waiter[] = [];
  for (let attempt = 0; attempt < tries; attempt += 1) {
    seen = (await admin.query<Waiter>(
      "select wait_event, left(regexp_replace(query, '\\s+', ' ', 'g'), 110) as q from pg_stat_activity where application_name = $1 and wait_event_type = 'Lock'", [app])).rows;
    if (seen.length >= count && (statement === undefined || seen.every((row) => statement.test(row.q)))) return seen;
    await sleep(25);
  }
  throw new Error(`fewer than ${String(count)} connection(s) of ${app} waited on a lock as expected; last seen ${JSON.stringify(seen)}`);
}

/** A transaction of the probe's own that runs `statement` and stays open: what it locks stays locked until `open`. */
export async function gate(admin: Pool, statement: string, values: unknown[] = []): Promise<PoolClient> {
  const client = await admin.connect();
  await client.query("begin");
  await client.query(statement, values);
  return client;
}

export async function open(client: PoolClient, how: "commit" | "rollback" = "commit"): Promise<void> {
  try {
    await client.query(how);
  } finally {
    client.release();
  }
}

export type Settled<T> = { ok: true; value: T; ms: number } | { ok: false; code: string; name: string; ms: number };

export function codeOf(error: unknown): string {
  const e = error as { code?: unknown; cause?: { code?: unknown; cause?: { code?: unknown } } } | null;
  const code = e?.code ?? e?.cause?.code ?? e?.cause?.cause?.code;
  return typeof code === "string" ? code : "no code";
}

/** The promise's outcome, never a throw: its value, or the failure's SQLSTATE and name. */
export async function settled<T>(promise: Promise<T>): Promise<Settled<T>> {
  const started = performance.now();
  try {
    const value = await promise;
    return { ok: true, value, ms: Math.round(performance.now() - started) };
  } catch (error) {
    return { ok: false, code: codeOf(error), name: error instanceof Error ? error.name : typeof error, ms: Math.round(performance.now() - started) };
  }
}

function textOf(config: unknown): string {
  if (typeof config === "string") return config;
  return typeof config === "object" && config !== null && "text" in config && typeof config.text === "string" ? config.text : "";
}

function valuesOf(args: readonly unknown[]): readonly unknown[] {
  if (Array.isArray(args[1])) return args[1] as unknown[];
  const config = args[0];
  return typeof config === "object" && config !== null && "values" in config && Array.isArray(config.values) ? config.values as unknown[] : [];
}

export interface Read { table: string; rows: number; ms: number; locks: boolean }

/** A pool that records every select the driver answers on it: the table, how many rows came back, how long it
 *  took and whether the statement asked for row locks. */
export function watchedPool(app: string, reads: Read[], options: string = DEFAULT_OPTIONS, max = 4): Pool {
  const pool = makePool(app, options, max);
  pool.on("connect", (client) => {
    const query: unknown = Reflect.get(client, "query");
    if (typeof query !== "function") throw new Error("no query method");
    Object.defineProperty(client, "query", {
      value: (...args: unknown[]): unknown => {
        const started = performance.now();
        const answer: unknown = Reflect.apply(query, client, args);
        const text = textOf(args[0]);
        const table = /^select .*? from "([a-z_]+)"/su.exec(text)?.[1];
        if (table === undefined || !(answer instanceof Promise)) return answer;
        return answer.then((result: unknown) => {
          const rows = typeof result === "object" && result !== null && "rows" in result && Array.isArray(result.rows) ? result.rows.length : 0;
          reads.push({ table, rows, ms: Math.round((performance.now() - started) * 10) / 10, locks: /for update\s*$/u.test(text) });
          return result;
        });
      },
    });
  });
  return pool;
}

/** A pool on which a chosen statement is never sent: it fails in the driver with a plain error that carries no
 *  SQLSTATE and whose message is `message`. */
export function throwingPool(app: string, refuse: (text: string, values: readonly unknown[]) => boolean, message: string, options: string = DEFAULT_OPTIONS, max = 2): Pool {
  const pool = makePool(app, options, max);
  pool.on("connect", (client) => {
    const query: unknown = Reflect.get(client, "query");
    if (typeof query !== "function") throw new Error("no query method");
    Object.defineProperty(client, "query", {
      value: (...args: unknown[]): unknown => {
        if (refuse(textOf(args[0]), valuesOf(args))) return Promise.reject(new Error(message));
        return Reflect.apply(query, client, args);
      },
    });
  });
  return pool;
}

/** Make the database itself refuse a row change, with a message that quotes the whole row (as a database's own
 *  message can) and the SQLSTATE `code`. Returns what drops the refusal again. */
export async function refuse(admin: Pool, table: string, when: string, code: string, event: "update" | "insert" = "update"): Promise<() => Promise<void>> {
  if (!/^[a-z_]+$/u.test(table) || !/^[0-9]{5}$/u.test(code)) throw new Error("not a table name or not a five-digit code");
  const name = `zz_lab_refuse_${randomUUID().replaceAll("-", "_")}`;
  const row = event === "insert" ? "new" : "old";
  await admin.query(`create function ${name}() returns trigger language plpgsql as $$
    begin raise exception 'LAB-REFUSED %', ${row}::text using errcode = '${code}'; end $$`);
  await admin.query(`create trigger ${name} before ${event} on ${table} for each row when (${when}) execute function ${name}()`);
  return async () => {
    await admin.query(`drop trigger if exists ${name} on ${table}`);
    await admin.query(`drop function if exists ${name}()`);
  };
}

/** The statement with its parameters written in as literals. */
export function inlined(text: string, params: readonly unknown[]): string {
  return text.replace(/\$(\d+)/gu, (_whole: string, n: string) => {
    const value = params[Number(n) - 1];
    if (typeof value === "number") return String(value);
    if (value === null || value === undefined) return "null";
    return `'${String(value).replaceAll("'", "''")}'`;
  });
}

/** The plan PostgreSQL runs the statement with, measured, inside a transaction that is rolled back. */
export async function planOf(admin: Pool, text: string, params: readonly unknown[]): Promise<string[]> {
  const client = await admin.connect();
  try {
    await client.query("begin");
    const result = await client.query<Record<string, string>>(`explain (analyze, buffers, costs off, timing off, summary off) ${inlined(text, params)}`);
    return result.rows.map((row) => String(Object.values(row)[0]));
  } finally {
    await client.query("rollback").catch(() => undefined);
    client.release();
  }
}

export type LetGo = (how?: "commit" | "rollback") => Promise<void>;

/** A gate that is always let go: a transaction of the probe's own runs `statement` and stays open while `use`
 *  runs. `use` gets what ends it early (committing, unless told to roll back); whatever happens, it is rolled back
 *  and its connection handed back at the end. */
export async function withGate<T>(admin: Pool, statement: string, values: unknown[], use: (letGo: LetGo) => Promise<T>): Promise<T> {
  const client = await admin.connect();
  let done = false;
  const letGo: LetGo = async (how = "commit") => {
    if (done) return;
    done = true;
    try {
      await client.query(how);
    } finally {
      client.release();
    }
  };
  try {
    await client.query("begin");
    await client.query(statement, values);
    return await use(letGo);
  } finally {
    await letGo("rollback").catch(() => undefined);
  }
}

/** Wait until a connection named `app` sits inside an open transaction whose last statement matches `statement`. */
export async function idleInTransaction(admin: Pool, app: string, statement: RegExp, tries = 800): Promise<void> {
  let seen: { q: string }[] = [];
  for (let attempt = 0; attempt < tries; attempt += 1) {
    seen = (await admin.query<{ q: string }>(
      "select left(regexp_replace(query, '\\s+', ' ', 'g'), 110) as q from pg_stat_activity where application_name = $1 and state = 'idle in transaction'", [app])).rows;
    if (seen.some((row) => statement.test(row.q))) return;
    await sleep(25);
  }
  throw new Error(`no connection of ${app} came to rest inside a transaction as expected; last seen ${JSON.stringify(seen)}`);
}

const DAY = 24 * 3600_000;

/** A layout whose notes are due by the real date (its event ended 31 days ago): the guests' allergy note on the
 *  layout, in an issued sheet and in a logged Event details save, and pieces' notes in every table as `sizes` says.
 *  The allergy note's text starts with `<text> allergy`, a piece's with `<text> piece`. */
export async function makeLapsed(db: Db, pool: Pool, world: World, sizes: Sizes, text: string): Promise<{ id: string; text: string; made: Filled }> {
  const id = await makeLayout(db, world, { metadata: allergyMetadata(`${text} allergy`), updatedAt: new Date(Date.now() - 5 * DAY),
    endedAt: new Date(Date.now() - 31 * DAY) });
  const made = await fill(db, pool, world, id, sizes, `${text} piece`);
  await db.insert(schema.configurationSheetSnapshots).values({ configurationId: id, version: sizes.sheets + 2, sourceHash: "b".repeat(64),
    payload: allergyMetadata(`${text} allergy`) });
  await db.insert(schema.actionLog).values(logRow(id, { intent: "event.details.update", payload: allergyMetadata(`${text} allergy`),
    inverse: allergyMetadata("") }) as never);
  return { id, text, made };
}

export interface AllergyHeld { layout: number; sheets: number; logged: number }
export const NO_ALLERGY_NOTE: AllergyHeld = { layout: 0, sheets: 0, logged: 0 };

/** Where a layout made by makeLapsed still holds the guests' allergy note. */
export async function allergyNoteIn(pool: Pool, f: { id: string; text: string }): Promise<AllergyHeld> {
  const result = await pool.query<AllergyHeld>(`select
      (select count(*)::int from configurations where id = $1 and metadata::text like $2) as layout,
      (select count(*)::int from configuration_sheet_snapshots where configuration_id = $1 and payload::text like $2) as sheets,
      (select count(*)::int from action_log where configuration_id = $1 and (payload::text like $2 or coalesce(inverse::text, '') like $2)) as logged`,
  [f.id, `%${f.text} allergy%`]);
  return result.rows[0] ?? { layout: -1, sheets: -1, logged: -1 };
}

export interface Night { code: number | null; signal: string | null; cutShort: boolean; lines: string[]; ms: number }

/** The nightly job's own command as a process of its own, on the database at `url`, with nothing else in its
 *  environment; ended after `limitMs`, when given, as the job is at its time limit. Its output is what the job's
 *  public log would hold. */
export function nightlyScript(url: string, limitMs?: number): Promise<Night> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = spawn(process.execPath, ["--import", "tsx", "src/scripts/run-cleanup.ts"],
      { env: { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "", DATABASE_URL: url }, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    let cutShort = false;
    child.stdout.on("data", (chunk: Buffer) => { said += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { said += chunk.toString("utf8"); });
    const limit = limitMs === undefined ? undefined : setTimeout(() => { cutShort = true; child.kill("SIGTERM"); }, limitMs);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (limit !== undefined) clearTimeout(limit);
      resolve({ code, signal, cutShort, lines: said.split("\n").filter((line) => line !== ""), ms: Math.round(performance.now() - started) });
    });
  });
}

/** Make every rewrite of the rows `when` names wait for the advisory lock `key`, which the probe holds: a writer is
 *  stopped inside its own first such rewrite for as long as the probe likes. Returns what takes the stop away. */
export async function stopAtUpdate(admin: Pool, table: string, when: string, key: number): Promise<() => Promise<void>> {
  if (!/^[a-z_]+$/u.test(table) || !Number.isInteger(key)) throw new Error("not a table name or not a whole number");
  const name = `zz_lab_stop_${randomUUID().replaceAll("-", "_")}`;
  await admin.query(`create function ${name}() returns trigger language plpgsql as $$
    begin perform pg_advisory_xact_lock(${String(key)}); return new; end $$`);
  await admin.query(`create trigger ${name} before update on ${table} for each row when (${when}) execute function ${name}()`);
  return async () => {
    await admin.query(`drop trigger if exists ${name} on ${table}`);
    await admin.query(`drop function if exists ${name}()`);
  };
}

/** A layout due by the real date that holds pieces' notes and no guests' allergy note anywhere. */
export async function makePiecesDue(db: Db, pool: Pool, world: World, sizes: Sizes, text: string): Promise<{ id: string; text: string; made: Filled }> {
  const id = await makeLayout(db, world, { metadata: { instructions: { accessNotes: "Side door" } }, updatedAt: new Date(Date.now() - 5 * DAY),
    endedAt: new Date(Date.now() - 31 * DAY) });
  return { id, text, made: await fill(db, pool, world, id, sizes, `${text} piece`) };
}

export interface Heard { readonly text: string; readonly code: string | null }

/** A pool that keeps the opening words of every statement and how it was answered: null, or the failure's code. */
export function listeningPool(app: string, heard: Heard[], options: string = DEFAULT_OPTIONS, max = 4): Pool {
  const pool = makePool(app, options, max);
  pool.on("connect", (client) => {
    const query: unknown = Reflect.get(client, "query");
    if (typeof query !== "function") throw new Error("no query method");
    Object.defineProperty(client, "query", {
      value: (...args: unknown[]): unknown => {
        const answer: unknown = Reflect.apply(query, client, args);
        if (!(answer instanceof Promise)) return answer;
        const text = textOf(args[0]).replace(/\s+/gu, " ").slice(0, 90);
        return answer.then(
          (result: unknown) => { heard.push({ text, code: null }); return result; },
          (error: unknown) => { heard.push({ text, code: codeOf(error) }); throw error; },
        );
      },
    });
  });
  return pool;
}
