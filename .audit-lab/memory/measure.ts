// What the piece-note pass costs over one large layout: the pass before the change (before-pass.ts, taken from
// master's commit by run.sh) against this change's pass, on the same data, each pass in a fresh node process.
//   plan                                                 seed, run every measurement, write $LAB_OUT/memory/
//   one <before|batched> <layout id> <dry|real>          one pass in this process; prints one JSON line
// For each pass: peak heap and process size, the longest stop of the event loop, the time, and the time and
// rows of every read of the saved revisions and the log.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "../src/db/schema.js";
import { removeLapsedPieceNotes as batchedPass } from "../src/services/piece-note-retention.js";
import { removeLapsedPieceNotes as beforePass } from "./before-pass.js";

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"] ?? "";
const parsed = new URL(target);
if (parsed.hostname !== "127.0.0.1" || parsed.port !== "55477" || parsed.pathname !== "/venviewer_platform_test") {
  throw new Error("The measurement runs only on the job's own database");
}

interface Size {
  readonly name: string;
  /** Logged changes, and the noted pieces each holds in its payload and again in its inverse. */
  readonly logged: number;
  readonly piecesPerChange: number;
  /** Saved revisions, and the noted pieces each holds. */
  readonly revisions: number;
  readonly piecesPerRevision: number;
}

const SIZES: readonly Size[] = [
  { name: "25 logged changes of some 1.9 MB and 25 saved revisions of some 2 MB", logged: 25, piecesPerChange: 2700, revisions: 25, piecesPerRevision: 6000 },
  { name: "200 saved revisions of a full room (500 pieces)", logged: 0, piecesPerChange: 0, revisions: 200, piecesPerRevision: 500 },
  { name: "1000 logged changes of 40 pieces and 100 saved revisions of 300", logged: 1000, piecesPerChange: 40, revisions: 100, piecesPerRevision: 300 },
];
/** Heap limits in MB for the dry runs; null is none set. */
const HEAPS: readonly (number | null)[] = [null, 256, 96];
const NOTE = "Table 5: nut allergy";
const MB = 1048576;
const mb = (bytes: number): number => Math.round((bytes / MB) * 10) / 10;
const COUNTS = ["layouts", "pieces", "revisions", "sheets", "actionLog", "opsTasks"] as const;

type Db = ReturnType<typeof drizzle<typeof schema>>;

function piece(n: number): Record<string, unknown> {
  return { id: `local-${String(n)}`, assetDefinitionId: "round-table-6ft", positionX: n, positionY: 0, positionZ: 2, rotationX: 0,
    rotationY: 0, rotationZ: 0, scale: 1, sortOrder: n, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null,
    centerpiece: null, groupId: null, label: `Table ${String(n)}`, notes: NOTE };
}

async function seedLayout(db: Db, venueId: string, spaceId: string, size: Size): Promise<string> {
  const configurationId = randomUUID();
  await db.insert(schema.configurations).values({ id: configurationId, venueId, spaceId, name: "TEST ONLY memory", layoutStyle: "dinner-rounds" });
  const pieces = Array.from({ length: size.piecesPerChange }, (_, p) => ({ object: piece(p), index: p }));
  const chunk = Math.max(1, Math.floor(20_000 / Math.max(1, size.piecesPerChange)));
  for (let start = 0; start < size.logged; start += chunk) {
    await db.insert(schema.actionLog).values(Array.from({ length: Math.min(chunk, size.logged - start) }, () => ({
      id: randomUUID(), configurationId, batchId: randomUUID(), revision: 1, submittedBy: randomUUID(), actor: { kind: "operator" },
      intent: "object.batch", provenance: { surface: "planner", tool: "planner" }, recordedTs: new Date(),
      payload: { label: "Delete items", added: [], removed: pieces, updated: [], selectionBefore: [], selectionAfter: [] },
      inverse: { label: "Delete items", added: pieces, removed: [], updated: [], selectionBefore: [], selectionAfter: [] },
    })));
  }
  const objects = Array.from({ length: size.piecesPerRevision }, (_, p) => ({ id: randomUUID(), assetDefinitionId: randomUUID(),
    positionX: String(p), positionY: "0", positionZ: "1", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: p,
    metadata: { notes: NOTE, displayLabel: `Table ${String(p)}`, clothed: true, clothStyle: "white", groupId: null } }));
  const revisionChunk = Math.max(1, Math.floor(20_000 / Math.max(1, size.piecesPerRevision)));
  for (let start = 0; start < size.revisions; start += revisionChunk) {
    await db.insert(schema.configurationLayoutRevisions).values(Array.from({ length: Math.min(revisionChunk, size.revisions - start) }, (_, k) => ({
      configurationId, revision: start + k + 1, source: "authenticated_batch", payload: { objects } })));
  }
  return configurationId;
}

async function sizeOf(pool: Pool, configurationId: string): Promise<{ rows: number; bytes: number; largest: number }> {
  const size = await pool.query<{ rows: number; bytes: string; largest: string }>(`select
    (select count(*)::int from action_log where configuration_id = $1)
      + (select count(*)::int from configuration_layout_revisions where configuration_id = $1) as rows,
    ((select coalesce(sum(octet_length(payload::text) + octet_length(coalesce(inverse, 'null'::jsonb)::text)), 0) from action_log where configuration_id = $1)
      + (select coalesce(sum(octet_length(payload::text)), 0) from configuration_layout_revisions where configuration_id = $1))::text as bytes,
    greatest((select coalesce(max(octet_length(payload::text) + octet_length(coalesce(inverse, 'null'::jsonb)::text)), 0) from action_log where configuration_id = $1),
      (select coalesce(max(octet_length(payload::text)), 0) from configuration_layout_revisions where configuration_id = $1))::text as largest`,
  [configurationId]);
  return { rows: size.rows[0]?.rows ?? 0, bytes: Number(size.rows[0]?.bytes ?? 0), largest: Number(size.rows[0]?.largest ?? 0) };
}

/** A pool whose clients time every read of the saved revisions and the log. */
function timedPool(reads: { table: string; rows: number; ms: number }[]): Pool {
  const pool = new Pool({ connectionString: target, max: 2 });
  pool.on("connect", (client) => {
    const query: unknown = Reflect.get(client, "query");
    if (typeof query !== "function") throw new Error("no query method");
    Object.defineProperty(client, "query", {
      value: (...args: unknown[]): unknown => {
        const config = args[0];
        const text = typeof config === "string" ? config
          : typeof config === "object" && config !== null && "text" in config && typeof config.text === "string" ? config.text : "";
        const table = /^select .*? from "(configuration_layout_revisions|action_log)"/su.exec(text)?.[1];
        const started = performance.now();
        const answer: unknown = Reflect.apply(query, client, args);
        if (table === undefined || !(answer instanceof Promise)) return answer;
        return answer.then((result: unknown) => {
          const rows = typeof result === "object" && result !== null && "rows" in result && Array.isArray(result.rows) ? result.rows.length : 0;
          reads.push({ table, rows, ms: Math.round(performance.now() - started) });
          return result;
        });
      },
    });
  });
  return pool;
}

/** One pass, measured in this process. */
async function one(impl: string, layoutId: string, mode: string): Promise<void> {
  const run = impl === "before" ? beforePass : impl === "batched" ? batchedPass : null;
  if (run === null || (mode !== "dry" && mode !== "real")) throw new Error("one <before|batched> <layout id> <dry|real>");
  const gc = (globalThis as { gc?: () => void }).gc;
  if (gc === undefined) throw new Error("run with --expose-gc");
  const reads: { table: string; rows: number; ms: number }[] = [];
  const pool = timedPool(reads);
  try {
    const db = drizzle(pool, { schema });
    await pool.query("select 1");
    gc();
    gc();
    const base = process.memoryUsage();
    const peak = { heap: base.heapUsed, rss: base.rss };
    const sample = (): void => {
      const now = process.memoryUsage();
      peak.heap = Math.max(peak.heap, now.heapUsed);
      peak.rss = Math.max(peak.rss, now.rss);
    };
    const sampler = setInterval(sample, 1);
    const loop = monitorEventLoopDelay({ resolution: 1 });
    loop.enable();
    const started = performance.now();
    const result = await run(db as never, [layoutId], mode === "dry");
    sample();
    loop.disable();
    clearInterval(sampler);
    console.log(JSON.stringify({
      ms: Math.round(performance.now() - started), startHeapMb: mb(base.heapUsed), peakHeapMb: mb(peak.heap), peakRssMb: mb(peak.rss),
      longestLoopStopMs: Math.round(loop.max / 1e6), reads, result,
    }));
  } finally {
    await pool.end();
  }
}

async function plan(): Promise<void> {
  const out = path.join(process.env["LAB_OUT"] ?? ".", "memory");
  fs.mkdirSync(out, { recursive: true });
  const records: Record<string, unknown>[] = [];
  const summary: string[] = [];
  const note = (line: string): void => { summary.push(line); console.log(line); };
  const self = fileURLToPath(import.meta.url);
  const pool = new Pool({ connectionString: target, max: 2 });
  const db = drizzle(pool, { schema });
  let wrong = false;
  try {
    const venueId = randomUUID();
    const spaceId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY retention memory", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "10", lengthM: "21", heightM: "8",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 21 }, { x: 0, y: 21 }] });
    for (const size of SIZES) {
      const first = await seedLayout(db, venueId, spaceId, size);
      const twin = await seedLayout(db, venueId, spaceId, size);
      const stored = await sizeOf(pool, first);
      records.push({ kind: "layout", ...size, ...stored });
      note(`== ${size.name}: ${String(stored.rows)} rows, ${String(mb(stored.bytes))} MB as stored, the largest row ${String(stored.largest)} bytes`);
      if (size.revisions >= 100) {
        // How PostgreSQL finds the first batch of revisions, and how many it tests to return 25.
        const explained = await pool.query<{ "QUERY PLAN": string }>(`explain (analyze, buffers) select id, revision, payload
          from configuration_layout_revisions where configuration_id = $1
            and jsonb_path_exists(payload, '$.objects[*].metadata.notes ? (@ != "" && @ != null)')
          order by revision limit 25`, [first]);
        const lines = explained.rows.map((row) => row["QUERY PLAN"]);
        records.push({ kind: "plan", size: size.name, lines });
        for (const line of lines) note(`   plan | ${line}`);
      }
      // The dry runs read the same layout and write nothing; each real run has its own identical copy.
      const passes = [
        ...HEAPS.flatMap((heap) => [{ impl: "before", layout: first, mode: "dry", heap }, { impl: "batched", layout: first, mode: "dry", heap }]),
        { impl: "before", layout: first, mode: "real", heap: null },
        { impl: "batched", layout: twin, mode: "real", heap: null },
      ];
      const counted = new Map<string, string>();
      for (const pass of passes) {
        const flags = ["--expose-gc", ...(pass.heap === null ? [] : [`--max-old-space-size=${String(pass.heap)}`]), "--import", "tsx"];
        const child = spawnSync(process.execPath, [...flags, self, "one", pass.impl, pass.layout, pass.mode],
          { encoding: "utf8", env: process.env, maxBuffer: 64 * MB });
        const completed = child.status === 0;
        const last = child.stdout.trim().split("\n").at(-1) ?? "";
        const measured = completed ? JSON.parse(last) as Record<string, unknown> : null;
        const outOfMemory = /heap out of memory|Allocation failed/u.test(child.stderr);
        records.push({ kind: "pass", size: size.name, impl: pass.impl, mode: pass.mode, heapLimitMb: pass.heap, completed,
          status: child.status, signal: child.signal, outOfMemory, ...measured });
        const label = `${pass.impl === "before" ? "the code before" : "this code"}, ${pass.mode} run, heap limit ${pass.heap === null ? "none" : `${String(pass.heap)} MB`}`;
        if (measured === null) {
          note(`${label}: did not finish (${outOfMemory ? "out of memory" : `exit ${String(child.status)}, signal ${String(child.signal)}`})`);
          if (!outOfMemory) process.stderr.write(child.stderr.slice(-3000));
          // This code must finish with no limit and under 256 MB; anything else is recorded, not required.
          if (pass.impl === "batched" && (pass.heap === null || pass.heap === 256)) wrong = true;
          continue;
        }
        const result = measured["result"] as Record<string, unknown>;
        const counts = JSON.stringify(COUNTS.map((key) => result[key]));
        const reads = measured["reads"] as { table: string; rows: number; ms: number }[];
        const revisionReads = reads.filter((read) => read.table === "configuration_layout_revisions");
        note(`${label}: peak heap ${String(measured["peakHeapMb"])} MB (from ${String(measured["startHeapMb"])}), peak process ${String(measured["peakRssMb"])} MB, `
          + `longest stop of the loop ${String(measured["longestLoopStopMs"])} ms, ${String(measured["ms"])} ms in all, counts ${counts}; `
          + `reads of the revisions: ${String(revisionReads.length)}, ${revisionReads.map((read) => `${String(read.rows)} rows in ${String(read.ms)} ms`).join(", ")}`);
        const key = pass.mode;
        const earlier = counted.get(key);
        if (earlier === undefined) counted.set(key, counts);
        else if (earlier !== counts) {
          note(`COUNTS DIFFER between passes on the same data (${pass.mode} run): ${earlier} against ${counts}`);
          wrong = true;
        }
      }
    }
  } finally {
    await pool.end();
  }
  fs.writeFileSync(path.join(out, "memory.jsonl"), `${records.map((record) => JSON.stringify(record)).join("\n")}\n`);
  fs.writeFileSync(path.join(out, "summary.txt"), `${summary.join("\n")}\n`);
  if (wrong) {
    console.log("This code did not finish where it must, or two passes counted the same data differently.");
    process.exitCode = 1;
  }
}

const [command, ...rest] = process.argv.slice(2);
if (command === "plan") await plan();
else if (command === "one") await one(rest[0] ?? "", rest[1] ?? "", rest[2] ?? "");
else throw new Error("plan, or one <before|batched> <layout id> <dry|real>");
