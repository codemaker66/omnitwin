// What one batch of the removal costs in memory, by what its rows weigh; run on the job's own database only.
//   plan                         seed the layouts, run every measurement, write notes/weights.jsonl and weights.txt
//   one <form> <layout id>       one real run in this process; prints one JSON line
//   live <form> <layout id>      one rehearsal in this process, the heap read after a forced collection at every
//                                answer from the pass's tables: what the pass itself is holding, with no garbage
// Every run is a fresh process. "Needs" is the smallest old-space limit of the list under which the run finishes:
// a run that dies of memory rolls its transaction back, so the next, larger limit meets the same rows.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import { loggedNotesOneAtATime, loggedNotesWeighed } from "../services/zz-lab-other-forms.js";
import { removeLapsedPieceNotes as passBefore } from "../services/zz-lab-pass-before.js";

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"] ?? "";
const parsed = new URL(target);
if (parsed.hostname !== "127.0.0.1" || parsed.port !== "55477" || parsed.pathname !== "/venviewer_platform_test") {
  throw new Error("The measurement runs only on the job's own database");
}

type Db = ReturnType<typeof drizzle<typeof schema>>;
const NOTE = "Table 5: nut allergy";
const ROWS = 25;
const LIMITS_MB = [96, 128, 160, 192, 256, 320, 384, 448, 512, 640, 768, 1024, 1536, 2048] as const;
const MB = 1048576;
const mb = (bytes: number): number => Math.round((bytes / MB) * 10) / 10;

const FORMS: Record<string, (db: Db, id: string) => Promise<unknown>> = {
  "this code": (db, id) => removeLapsedPieceNotes(db as never, [id], false),
  "one row at a time": (db, id) => loggedNotesOneAtATime(db as never, id),
  "weighed batches": (db, id) => loggedNotesWeighed(db as never, id),
};

/** A piece as the planner logs it, with a note. */
function piece(n: number): Record<string, unknown> {
  return { id: `local-${String(n)}`, assetDefinitionId: "round-table-6ft", positionX: n, positionY: 0, positionZ: 2, rotationX: 0, rotationY: 0,
    rotationZ: 0, scale: 1, sortOrder: n, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null,
    label: `Table ${String(n)}`, notes: NOTE };
}

/** One gesture that deletes `count` noted pieces, both ways, as the planner records it. */
function gesture(count: number): { payload: unknown; inverse: unknown } {
  const pieces = Array.from({ length: count }, (_, n) => ({ object: piece(n), index: n }));
  return { payload: { label: "Delete items", added: [], removed: pieces, updated: [], selectionBefore: [], selectionAfter: [] },
    inverse: { label: "Delete items", added: pieces, removed: [], updated: [], selectionBefore: [], selectionAfter: [] } };
}

/** The bytes a value takes as PostgreSQL writes it out of jsonb: the JSON with a space after each ':' and ','. */
function storedBytes(value: unknown): number {
  const json = JSON.stringify(value);
  let spaces = 0;
  let inText = false;
  for (let at = 0; at < json.length; at += 1) {
    const c = json[at];
    if (inText) {
      if (c === "\\") at += 1;
      else if (c === "\"") inText = false;
    } else if (c === "\"") inText = true;
    else if (c === ":" || c === ",") spaces += 1;
  }
  return Buffer.byteLength(json) + spaces;
}

/** The largest gesture whose payload and inverse together stay within `bytes`. */
function gestureWithin(bytes: number): { payload: unknown; inverse: unknown } {
  let count = Math.max(1, Math.floor(bytes / 700));
  for (;;) {
    const one = gesture(count);
    if (count === 1 || storedBytes(one.payload) + storedBytes(one.inverse) <= bytes) return one;
    count = Math.max(1, Math.min(count - 1, Math.floor(count * 0.99)));
  }
}

async function newLayout(db: Db, world: { venueId: string; spaceId: string }): Promise<string> {
  const id = randomUUID();
  await db.insert(schema.configurations).values({ id, venueId: world.venueId, spaceId: world.spaceId, name: "TEST ONLY weights", layoutStyle: "dinner-rounds" });
  return id;
}

async function addLogged(db: Db, configurationId: string, one: { payload: unknown; inverse: unknown }, rows: number, atATime: number): Promise<void> {
  for (let start = 0; start < rows; start += atATime) {
    await db.insert(schema.actionLog).values(Array.from({ length: Math.min(atATime, rows - start) }, () => ({
      id: randomUUID(), configurationId, batchId: randomUUID(), revision: 1, submittedBy: randomUUID(), actor: { kind: "operator" }, intent: "object.batch",
      provenance: { surface: "planner" }, recordedTs: new Date(), payload: one.payload, inverse: one.inverse })));
  }
}

/** Saved revisions of `pieces` noted pieces, each piece the whole stored row a save copies, with `padding` more characters of metadata. */
async function addRevisions(db: Db, configurationId: string, pieces: number, padding: number, rows: number, atATime: number): Promise<void> {
  const objects = Array.from({ length: pieces }, (_, n) => ({ id: randomUUID(), configurationId, assetDefinitionId: randomUUID(),
    positionX: "12.345", positionY: "0.000", positionZ: "6.789", rotationX: "0.00000", rotationY: "1.57080", rotationZ: "0.00000", scale: "1.000", sortOrder: n,
    metadata: { notes: NOTE, displayLabel: `Table ${String(n)}`, clothed: true, clothStyle: "white", groupId: null, ...(padding > 0 ? { more: "x".repeat(padding) } : {}) },
    coordinateSpace: "real_metre", coordinateWriteToken: randomUUID() }));
  for (let start = 0; start < rows; start += atATime) {
    await db.insert(schema.configurationLayoutRevisions).values(Array.from({ length: Math.min(atATime, rows - start) }, (_, k) => ({ configurationId,
      revision: start + k + 1, source: "authenticated_batch", payload: { objectCount: pieces, objects } })));
  }
}

async function weighed(pool: Pool, configurationId: string): Promise<{ loggedRows: number; heaviestLogged: number; loggedBytes: number; revisions: number; heaviestRevision: number; revisionBytes: number }> {
  const weight = "octet_length(payload::text) + coalesce(octet_length(inverse::text), 0)";
  const logged = (await pool.query<{ n: number; most: string | null; total: string | null }>(
    `select count(*)::int as n, max(${weight})::text as most, sum(${weight})::text as total from action_log where configuration_id = $1`, [configurationId])).rows[0];
  const saved = (await pool.query<{ n: number; most: string | null; total: string | null }>(
    `select count(*)::int as n, max(octet_length(payload::text))::text as most, sum(octet_length(payload::text))::text as total from configuration_layout_revisions where configuration_id = $1`, [configurationId])).rows[0];
  return { loggedRows: logged?.n ?? 0, heaviestLogged: Number(logged?.most ?? 0), loggedBytes: Number(logged?.total ?? 0),
    revisions: saved?.n ?? 0, heaviestRevision: Number(saved?.most ?? 0), revisionBytes: Number(saved?.total ?? 0) };
}

/** One real run in this process, with the loop's longest stop: what every other request of an API process would wait. */
async function one(form: string, layoutId: string): Promise<void> {
  const run = FORMS[form];
  if (run === undefined) throw new Error(`no form named ${form}`);
  const pool = new Pool({ connectionString: target, max: 2 });
  try {
    const db = drizzle(pool, { schema });
    await pool.query("select 1");
    (globalThis as { gc?: () => void }).gc?.();
    const start = process.memoryUsage();
    const peak = { heap: start.heapUsed, rss: start.rss };
    const sampler = setInterval(() => {
      const now = process.memoryUsage();
      peak.heap = Math.max(peak.heap, now.heapUsed);
      peak.rss = Math.max(peak.rss, now.rss);
    }, 1);
    const loop = monitorEventLoopDelay({ resolution: 1 });
    loop.enable();
    const from = performance.now();
    const result = await run(db, layoutId);
    const ms = Math.round(performance.now() - from);
    loop.disable();
    clearInterval(sampler);
    console.log(JSON.stringify({ ms, startHeapMb: mb(start.heapUsed), peakHeapAboveStartMb: mb(peak.heap - start.heapUsed), peakRssAboveStartMb: mb(peak.rss - start.rss),
      maxRssMb: mb(process.resourceUsage().maxRSS * 1024), longestStopOfTheLoopMs: Math.round(loop.max / 1e6), result }));
  } finally {
    await pool.end();
  }
}

/** One rehearsal, the heap read after a forced collection at every answer from the pass's tables. */
async function live(form: string, layoutId: string): Promise<void> {
  const run = form === "the code before" ? passBefore : removeLapsedPieceNotes;
  const gc = (globalThis as { gc?: () => void }).gc;
  if (gc === undefined) throw new Error("run with --expose-gc");
  const pool = new Pool({ connectionString: target, max: 2 });
  let most = 0;
  let answers = 0;
  pool.on("connect", (client) => {
    const query: unknown = Reflect.get(client, "query");
    if (typeof query !== "function") throw new Error("no query method");
    Object.defineProperty(client, "query", { value: (...args: unknown[]): unknown => {
      const answer: unknown = Reflect.apply(query, client, args);
      if (!(answer instanceof Promise)) return answer;
      return answer.then((result: unknown) => {
        gc();
        most = Math.max(most, process.memoryUsage().heapUsed);
        answers += 1;
        return result;
      });
    } });
  });
  try {
    const db = drizzle(pool, { schema });
    await pool.query("select 1");
    gc();
    const start = process.memoryUsage().heapUsed;
    most = start;
    const result = await run(db as never, [layoutId], true);
    console.log(JSON.stringify({ heldAboveStartMb: mb(most - start), answers, result }));
  } finally {
    await pool.end();
  }
}

interface Ran { finished: boolean; outOfMemory: boolean; said: string; measured: Record<string, unknown> | null }

function child(args: readonly string[], heapMb: number | null): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const flags = ["--expose-gc", ...(heapMb === null ? [] : [`--max-old-space-size=${String(heapMb)}`]), "--import", "tsx"];
    const started = spawn(process.execPath, [...flags, fileURLToPath(import.meta.url), ...args], { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    started.stdout.on("data", (chunk: Buffer) => { out += chunk.toString("utf8"); });
    started.stderr.on("data", (chunk: Buffer) => { err += chunk.toString("utf8"); });
    started.on("error", reject);
    started.on("close", (code) => {
      const last = out.trim().split("\n").at(-1) ?? "";
      resolve({ finished: code === 0, outOfMemory: /heap out of memory|Allocation failed/u.test(err), said: err.slice(-1500),
        measured: code === 0 ? JSON.parse(last) as Record<string, unknown> : null });
    });
  });
}

async function plan(): Promise<void> {
  const out = path.join(process.env["LAB_OUT"] ?? ".", "notes");
  fs.mkdirSync(out, { recursive: true });
  const lines: string[] = [];
  const say = (line: string): void => { lines.push(line); console.log(line); };
  const keep = (record: Record<string, unknown>): void => { fs.appendFileSync(path.join(out, "weights.jsonl"), `${JSON.stringify(record)}\n`); };
  let wrong = false;
  const pool = new Pool({ connectionString: target, max: 2 });
  const db = drizzle(pool, { schema });
  try {
    const world = { venueId: randomUUID(), spaceId: randomUUID() };
    await db.insert(schema.venues).values({ id: world.venueId, name: "TEST ONLY weights", slug: world.venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: world.spaceId, venueId: world.venueId, name: "Grand Hall", slug: "grand-hall", widthM: "10", lengthM: "21", heightM: "8",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 21 }, { x: 0, y: 21 }] });

    /** The smallest limit under which the form finishes on a layout of its own, and one run with no limit set on another. */
    const measure = async (shape: string, form: string, fill: (id: string) => Promise<void>, expected: number): Promise<void> => {
      const searched = await newLayout(db, world);
      await fill(searched);
      const free = await newLayout(db, world);
      await fill(free);
      const size = await weighed(pool, searched);
      let needs: number | null = null;
      let diedAt: number | null = null;
      for (const limit of LIMITS_MB) {
        const ran = await child(["one", form, searched], limit);
        if (ran.finished) { needs = limit; keep({ shape, form, limitMb: limit, ...ran.measured }); break; }
        if (!ran.outOfMemory) { wrong = true; say(`UNEXPECTED: ${shape}, ${form}, limit ${String(limit)} MB did not finish and did not run out of memory: ${ran.said}`); break; }
        diedAt = limit;
      }
      const open = await child(["one", form, free], null);
      const m = open.measured ?? {};
      keep({ shape, form, needsMb: needs, diedAtMb: diedAt, size, withNoLimitSet: m });
      const counted = typeof m["result"] === "number" ? m["result"] : (m["result"] as { actionLog?: number; revisions?: number; failed?: number } | undefined);
      const done = typeof counted === "number" ? counted : (counted?.actionLog ?? 0) + (counted?.revisions ?? 0);
      if (!open.finished || done !== expected) { wrong = true; say(`UNEXPECTED: ${shape}, ${form}: finished ${String(open.finished)}, rows ${String(done)} of ${String(expected)}`); }
      say(`${shape} | ${form} | finishes under a heap of ${needs === null ? "more than the list" : String(needs)} MB (died at ${diedAt === null ? "none" : String(diedAt)}) | no limit set: peak heap ${String(m["peakHeapAboveStartMb"])} MB, `
        + `peak process ${String(m["maxRssMb"])} MB, longest stop of the loop ${String(m["longestStopOfTheLoopMs"])} ms, ${String(m["ms"])} ms`);
    };

    for (const [shape, bytes] of [["a batch of 1 kB changes", 1_000], ["a batch at 64 KiB a change", 65_536], ["a batch of 340 kB gestures", 340_000], ["a batch at 1.9 MB a change", 1_900_000]] as const) {
      const gestureOf = gestureWithin(bytes);
      const sample = await newLayout(db, world);
      await addLogged(db, sample, gestureOf, ROWS, 1);
      const size = await weighed(pool, sample);
      say(`== ${shape}: ${String(size.loggedRows)} logged changes, the heaviest ${String(size.heaviestLogged)} bytes as stored, ${String(mb(size.loggedBytes))} MB in all`);
      for (const form of Object.keys(FORMS)) await measure(shape, form, (id) => addLogged(db, id, gestureOf, ROWS, 1), ROWS);
    }
    for (const [shape, padding] of [["a batch of saved revisions, 500 pieces each", 0], ["a batch of saved revisions near the save's 2 MB request", 3_350]] as const) {
      const sample = await newLayout(db, world);
      await addRevisions(db, sample, 500, padding, 1, 1);
      const size = await weighed(pool, sample);
      say(`== ${shape}: ${String(size.heaviestRevision)} bytes as stored, ${String(Math.round(size.heaviestRevision / 500))} a piece`);
      await measure(shape, "this code", (id) => addRevisions(db, id, 500, padding, ROWS, 1), ROWS);
    }

    say("== What the pass itself holds as a layout grows (forced collection at every answer; changes of 40 noted pieces, revisions of 300)");
    const forty = gesture(40);
    for (const [logged, revisions] of [[1_000, 100], [4_000, 400], [8_000, 800]] as const) {
      const id = await newLayout(db, world);
      await addLogged(db, id, forty, logged, 100);
      await addRevisions(db, id, 300, 0, revisions, 10);
      const size = await weighed(pool, id);
      for (const form of ["the code before", "this code"]) {
        const ran = await child(["live", form, id], 8192);
        keep({ growth: form, logged, revisions, size, ...(ran.measured ?? { died: ran.said }) });
        if (!ran.finished) wrong = true;
        say(`${String(logged)} changes and ${String(revisions)} revisions (${String(mb(size.loggedBytes + size.revisionBytes))} MB as stored) | ${form} | holds ${String(ran.measured?.["heldAboveStartMb"])} MB`);
      }
    }
  } finally {
    await pool.end();
  }
  fs.writeFileSync(path.join(out, "weights.txt"), `${lines.join("\n")}\n`);
  if (wrong) process.exitCode = 1;
}

const [command, ...rest] = process.argv.slice(2);
if (command === "plan") await plan();
else if (command === "one") await one(rest[0] ?? "", rest[1] ?? "");
else if (command === "live") await live(rest[0] ?? "", rest[1] ?? "");
else throw new Error("plan, one <form> <layout id>, or live <form> <layout id>");
