// Peak memory of the piece-note pass over one large layout: the pass as it was before the batched reads
// (before-pass.ts, taken from master's commit by run.sh) against the batched pass, on the same data.
//   plan                                           seed the layouts, run every measurement, write $LAB_OUT/memory/
//   one <before|batched> <layout id> <dry|real>    one pass in this process; prints one JSON line
// `plan` starts each pass in its own fresh node process, so no pass inherits another's heap.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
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

/** Layout sizes: [logged changes, saved revisions]. A logged change is a group of noted pieces deleted
 *  (payload and inverse, as the planner records it, under the 64 KiB a logged action may be); a saved
 *  revision is a whole layout of noted pieces. */
const SIZES: readonly (readonly [number, number])[] = [[1000, 100], [4000, 400]];
const PIECES_PER_ACTION = 40;
const PIECES_PER_REVISION = 300;
/** A heap well below what reading the larger layout whole needs, and far above one batch. */
const TIGHT_HEAP_MB = 256;
const ROOMY_HEAP_MB = 8192;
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

async function seedLayout(db: Db, venueId: string, spaceId: string, logged: number, revisions: number): Promise<string> {
  const configurationId = randomUUID();
  await db.insert(schema.configurations).values({ id: configurationId, venueId, spaceId, name: "TEST ONLY memory", layoutStyle: "dinner-rounds" });
  for (let start = 0; start < logged; start += 100) {
    await db.insert(schema.actionLog).values(Array.from({ length: Math.min(100, logged - start) }, (_, k) => {
      const pieces = Array.from({ length: PIECES_PER_ACTION }, (_, p) => ({ object: piece((start + k) * 100 + p), index: p }));
      return {
        id: randomUUID(), configurationId, batchId: randomUUID(), revision: 1, submittedBy: randomUUID(), actor: { kind: "operator" },
        intent: "object.batch", provenance: { surface: "planner", tool: "planner" }, recordedTs: new Date(),
        payload: { label: "Delete items", added: [], removed: pieces, updated: [], selectionBefore: [], selectionAfter: [] },
        inverse: { label: "Delete items", added: pieces, removed: [], updated: [], selectionBefore: [], selectionAfter: [] },
      };
    }));
  }
  const objects = Array.from({ length: PIECES_PER_REVISION }, (_, p) => ({ id: randomUUID(), assetDefinitionId: randomUUID(),
    positionX: String(p), positionY: "0", positionZ: "1", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: p,
    metadata: { notes: NOTE, displayLabel: `Table ${String(p)}`, clothed: true, clothStyle: "white", groupId: null } }));
  for (let start = 0; start < revisions; start += 50) {
    await db.insert(schema.configurationLayoutRevisions).values(Array.from({ length: Math.min(50, revisions - start) }, (_, k) => ({
      configurationId, revision: start + k + 1, source: "authenticated_batch", payload: { objects } })));
  }
  return configurationId;
}

async function sizeOf(pool: Pool, configurationId: string): Promise<{ rows: number; bytes: number }> {
  const size = await pool.query<{ rows: number; bytes: string }>(`select
    (select count(*)::int from action_log where configuration_id = $1)
      + (select count(*)::int from configuration_layout_revisions where configuration_id = $1) as rows,
    ((select coalesce(sum(octet_length(payload::text) + octet_length(coalesce(inverse, 'null'::jsonb)::text)), 0) from action_log where configuration_id = $1)
      + (select coalesce(sum(octet_length(payload::text)), 0) from configuration_layout_revisions where configuration_id = $1))::text as bytes`,
  [configurationId]);
  return { rows: size.rows[0]?.rows ?? 0, bytes: Number(size.rows[0]?.bytes ?? 0) };
}

/** One pass, measured in this process. */
async function one(impl: string, layoutId: string, mode: string): Promise<void> {
  const run = impl === "before" ? beforePass : impl === "batched" ? batchedPass : null;
  if (run === null || (mode !== "dry" && mode !== "real")) throw new Error("one <before|batched> <layout id> <dry|real>");
  const gc = (globalThis as { gc?: () => void }).gc;
  if (gc === undefined) throw new Error("run with --expose-gc");
  const pool = new Pool({ connectionString: target, max: 2 });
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
    const started = performance.now();
    const result = await run(db as never, [layoutId], mode === "dry");
    sample();
    clearInterval(sampler);
    const ms = Math.round(performance.now() - started);
    console.log(JSON.stringify({
      ms, startHeapMb: mb(base.heapUsed), peakHeapAboveStartMb: mb(peak.heap - base.heapUsed), startRssMb: mb(base.rss),
      peakRssAboveStartMb: mb(peak.rss - base.rss), maxRssMb: mb(process.resourceUsage().maxRSS * 1024), result,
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
    for (const [logged, revisions] of SIZES) {
      const first = await seedLayout(db, venueId, spaceId, logged, revisions);
      const twin = await seedLayout(db, venueId, spaceId, logged, revisions);
      const size = await sizeOf(pool, first);
      const twinSize = await sizeOf(pool, twin);
      records.push({ kind: "layout", logged, revisions, piecesPerAction: PIECES_PER_ACTION, piecesPerRevision: PIECES_PER_REVISION,
        rows: size.rows, bytes: size.bytes, twinRows: twinSize.rows, twinBytes: twinSize.bytes });
      note(`== One layout: ${String(logged)} logged changes of ${String(PIECES_PER_ACTION)} noted pieces (payload and inverse) and `
        + `${String(revisions)} saved revisions of ${String(PIECES_PER_REVISION)} noted pieces: ${String(size.rows)} rows, `
        + `${String(mb(size.bytes))} MB of JSON text (its twin for the second real run: ${String(twinSize.rows)} rows, ${String(mb(twinSize.bytes))} MB).`);
      // The dry runs read the same layout and write nothing; each real run has its own identical copy.
      const passes = [
        { impl: "before", layout: first, mode: "dry", heapMb: ROOMY_HEAP_MB },
        { impl: "batched", layout: first, mode: "dry", heapMb: ROOMY_HEAP_MB },
        { impl: "before", layout: first, mode: "dry", heapMb: TIGHT_HEAP_MB },
        { impl: "batched", layout: first, mode: "dry", heapMb: TIGHT_HEAP_MB },
        { impl: "before", layout: first, mode: "real", heapMb: ROOMY_HEAP_MB },
        { impl: "batched", layout: twin, mode: "real", heapMb: ROOMY_HEAP_MB },
      ];
      const counted = new Map<string, string>();
      for (const pass of passes) {
        const child = spawnSync(process.execPath,
          ["--expose-gc", `--max-old-space-size=${String(pass.heapMb)}`, "--import", "tsx", self, "one", pass.impl, pass.layout, pass.mode],
          { encoding: "utf8", env: process.env, maxBuffer: 64 * MB });
        const completed = child.status === 0;
        const last = child.stdout.trim().split("\n").at(-1) ?? "";
        const measured = completed ? JSON.parse(last) as Record<string, unknown> : null;
        const outOfMemory = /heap out of memory|Allocation failed/u.test(child.stderr);
        records.push({ kind: "pass", logged, revisions, impl: pass.impl, mode: pass.mode, heapLimitMb: pass.heapMb, completed,
          status: child.status, signal: child.signal, outOfMemory, ...measured });
        const label = `${pass.impl} pass, ${pass.mode} run, heap limit ${String(pass.heapMb)} MB`;
        if (measured === null) {
          note(`${label}: did not finish (${outOfMemory ? "out of memory" : `exit ${String(child.status)}, signal ${String(child.signal)}`})`);
          if (!outOfMemory) process.stderr.write(child.stderr.slice(-3000));
          // Only the pass before the change may fail, and only under the tight heap.
          if (!(pass.impl === "before" && pass.heapMb === TIGHT_HEAP_MB)) wrong = true;
          continue;
        }
        const result = measured["result"] as Record<string, unknown>;
        const counts = JSON.stringify(COUNTS.map((key) => result[key]));
        note(`${label}: peak heap ${String(measured["peakHeapAboveStartMb"])} MB above a ${String(measured["startHeapMb"])} MB start, `
          + `peak RSS ${String(measured["peakRssAboveStartMb"])} MB above a ${String(measured["startRssMb"])} MB start, `
          + `max RSS ${String(measured["maxRssMb"])} MB, ${String(measured["ms"])} ms, counts ${counts}`);
        const key = `${pass.mode}`;
        const earlier = counted.get(key);
        if (earlier === undefined) counted.set(key, counts);
        else if (earlier !== counts) {
          note(`COUNTS DIFFER between the passes on the same data (${pass.mode} run): ${earlier} against ${counts}`);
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
    console.log("A pass that should have finished did not, or two passes counted the same data differently.");
    process.exitCode = 1;
  }
}

const [command, ...rest] = process.argv.slice(2);
if (command === "plan") await plan();
else if (command === "one") await one(rest[0] ?? "", rest[1] ?? "", rest[2] ?? "");
else throw new Error("plan, or one <before|batched> <layout id> <dry|real>");
