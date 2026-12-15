// The heap a real run needs for a layout's heaviest rows: 25 logged changes near 1.9 MB and 25 saved revisions near
// 2 MB, read, rewritten and written back by the removal before this change (a statement a row), by this code (up to
// ten million characters a statement) and by this code with smaller statements. Run on the job's own database only.
//   plan                    seed the layouts, search each form's smallest sufficient heap, write notes/real-run-heap.*
//   one <form> <layout id>  one real run in this process; prints one JSON line
// A run that dies of memory rolls its transaction back, so the next, larger limit meets the same rows.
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
import { removeLapsedPieceNotes as passBefore } from "../services/zz-lab-pass-before.js";

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"] ?? "";
const parsed = new URL(target);
if (parsed.hostname !== "127.0.0.1" || parsed.port !== "55477" || parsed.pathname !== "/venviewer_platform_test") {
  throw new Error("The measurement runs only on the job's own database");
}

type Db = ReturnType<typeof drizzle<typeof schema>>;
const ROWS = 25;
const LIMITS_MB = [64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 512, 768] as const;
const MB = 1048576;
const mb = (bytes: number): number => Math.round((bytes / MB) * 10) / 10;

const FORMS: Record<string, (db: Db, id: string) => Promise<unknown>> = {
  "the code before": (db, id) => passBefore(db as never, [id], false),
  "this code": (db, id) => removeLapsedPieceNotes(db as never, [id], false),
  "this code, four million characters a statement": (db, id) => removeLapsedPieceNotes(db as never, [id], false, { writeChars: 4_000_000 }),
};

function piece(n: number): Record<string, unknown> {
  return { id: `local-${String(n)}`, assetDefinitionId: "round-table-6ft", positionX: n, positionY: 0, positionZ: 2, rotationX: 0, rotationY: 0, rotationZ: 0,
    scale: 1, sortOrder: n, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null,
    label: `Table ${String(n)}`, notes: "Table 5: nut allergy" };
}

async function seed(db: Db, world: { venueId: string; spaceId: string }): Promise<string> {
  const id = randomUUID();
  await db.insert(schema.configurations).values({ id, venueId: world.venueId, spaceId: world.spaceId, name: "TEST ONLY heavy rows", layoutStyle: "dinner-rounds" });
  // Some 760 bytes a piece as stored, payload and inverse together.
  const pieces = Array.from({ length: 2450 }, (_, n) => ({ object: piece(n), index: n }));
  const payload = { label: "Delete items", added: [], removed: pieces, updated: [] };
  const inverse = { label: "Delete items", added: pieces, removed: [], updated: [] };
  // A full room whose pieces carry some 3.3 kB of their own details each: near the two million bytes a save may be.
  const objects = Array.from({ length: 500 }, (_, n) => ({ id: randomUUID(), configurationId: id, assetDefinitionId: randomUUID(), positionX: "12.345", positionY: "0.000",
    positionZ: "6.789", rotationX: "0.00000", rotationY: "1.57080", rotationZ: "0.00000", scale: "1.000", sortOrder: n, coordinateSpace: "real_metre", coordinateWriteToken: randomUUID(),
    metadata: { notes: "Table 5: nut allergy", displayLabel: `Table ${String(n)}`, details: Object.fromEntries(Array.from({ length: 60 }, (_, k) => [`detail ${String(k)}`, `value ${String(n)} of ${String(k)} for this piece`])) } }));
  for (let n = 0; n < ROWS; n += 1) {
    await db.insert(schema.actionLog).values({ id: randomUUID(), configurationId: id, batchId: randomUUID(), revision: 1, submittedBy: randomUUID(), actor: { kind: "operator" },
      intent: "object.batch", provenance: { surface: "planner" }, recordedTs: new Date(), payload, inverse });
    await db.insert(schema.configurationLayoutRevisions).values({ configurationId: id, revision: n + 1, source: "authenticated_batch", payload: { objectCount: 500, objects } });
  }
  return id;
}

async function one(form: string, layoutId: string): Promise<void> {
  const run = FORMS[form];
  if (run === undefined) throw new Error(`no form named ${form}`);
  const pool = new Pool({ connectionString: target, max: 2 });
  try {
    const db = drizzle(pool, { schema });
    await pool.query("select 1");
    (globalThis as { gc?: () => void }).gc?.();
    const start = process.memoryUsage();
    const peak = { heap: 0, outside: 0, rss: 0 };
    const sampler = setInterval(() => {
      const now = process.memoryUsage();
      peak.heap = Math.max(peak.heap, now.heapUsed - start.heapUsed);
      peak.outside = Math.max(peak.outside, now.external - start.external);
      peak.rss = Math.max(peak.rss, now.rss);
    }, 1);
    const loop = monitorEventLoopDelay({ resolution: 1 });
    loop.enable();
    const from = performance.now();
    const result = await run(db, layoutId);
    const ms = Math.round(performance.now() - from);
    loop.disable();
    clearInterval(sampler);
    console.log(JSON.stringify({ ms, peakHeapMb: mb(peak.heap), peakOutsideTheHeapMb: mb(peak.outside), peakProcessMb: mb(process.resourceUsage().maxRSS * 1024),
      longestStopOfTheLoopMs: Math.round(loop.max / 1e6), result }));
  } finally {
    await pool.end();
  }
}

interface Ran { finished: boolean; outOfMemory: boolean; said: string; measured: Record<string, unknown> | null }

function child(args: readonly string[], heapMb: number | null): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const started = spawn(process.execPath, ["--expose-gc", ...(heapMb === null ? [] : [`--max-old-space-size=${String(heapMb)}`]), "--import", "tsx",
      fileURLToPath(import.meta.url), ...args], { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    started.stdout.on("data", (chunk: Buffer) => { out += chunk.toString("utf8"); });
    started.stderr.on("data", (chunk: Buffer) => { err += chunk.toString("utf8"); });
    started.on("error", reject);
    started.on("close", (code) => {
      resolve({ finished: code === 0, outOfMemory: /heap out of memory|Allocation failed/u.test(err), said: err.slice(-1200),
        measured: code === 0 ? JSON.parse(out.trim().split("\n").at(-1) ?? "") as Record<string, unknown> : null });
    });
  });
}

async function plan(): Promise<void> {
  const out = path.join(process.env["LAB_OUT"] ?? ".", "notes");
  fs.mkdirSync(out, { recursive: true });
  const lines: string[] = [];
  const say = (line: string): void => { lines.push(line); console.log(line); };
  const keep = (record: Record<string, unknown>): void => { fs.appendFileSync(path.join(out, "real-run-heap.jsonl"), `${JSON.stringify(record)}\n`); };
  let wrong = false;
  const pool = new Pool({ connectionString: target, max: 2 });
  const db = drizzle(pool, { schema });
  try {
    const world = { venueId: randomUUID(), spaceId: randomUUID() };
    await db.insert(schema.venues).values({ id: world.venueId, name: "TEST ONLY heavy rows", slug: world.venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: world.spaceId, venueId: world.venueId, name: "Grand Hall", slug: "grand-hall", widthM: "10", lengthM: "21", heightM: "8",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 21 }, { x: 0, y: 21 }] });
    const size = await seed(db, world).then(async (id) => (await pool.query<Record<string, string>>(`select
      (select max(octet_length(payload::text) + coalesce(octet_length(inverse::text), 0))::text from action_log where configuration_id = $1) as change,
      (select max(octet_length(payload::text))::text from configuration_layout_revisions where configuration_id = $1) as revision`, [id])).rows[0]);
    say(`== ${String(ROWS)} logged changes of ${String(size?.["change"])} bytes and ${String(ROWS)} saved revisions of ${String(size?.["revision"])} bytes as stored, every run a real one`);
    for (const form of Object.keys(FORMS)) {
      const searched = await seed(db, world);
      const free = await seed(db, world);
      let needs: number | null = null;
      let died: number | null = null;
      let under: Record<string, unknown> = {};
      for (const limit of LIMITS_MB) {
        const ran = await child(["one", form, searched], limit);
        keep({ form, limitMb: limit, finished: ran.finished, outOfMemory: ran.outOfMemory, ...ran.measured });
        if (ran.finished) { needs = limit; under = ran.measured ?? {}; break; }
        if (!ran.outOfMemory) { wrong = true; say(`UNEXPECTED: ${form} under ${String(limit)} MB neither finished nor ran out of memory: ${ran.said}`); break; }
        died = limit;
      }
      const open = await child(["one", form, free], null);
      keep({ form, limitMb: null, finished: open.finished, ...open.measured });
      const m = open.measured ?? {};
      const result = (under["result"] ?? {}) as { actionLog?: number; revisions?: number };
      if (!open.finished || result.actionLog !== ROWS || result.revisions !== ROWS) { wrong = true; say(`UNEXPECTED: ${form}: ${JSON.stringify(result)}, with no limit finished ${String(open.finished)}`); }
      say(`${form} | finishes under a heap of ${needs === null ? "more than the list" : String(needs)} MB (died at ${died === null ? "none tried" : String(died)}), then ${String(under["ms"])} ms, `
        + `peak process ${String(under["peakProcessMb"])} MB | no limit set: peak heap ${String(m["peakHeapMb"])} MB, outside it ${String(m["peakOutsideTheHeapMb"])} MB, `
        + `peak process ${String(m["peakProcessMb"])} MB, longest stop of the loop ${String(m["longestStopOfTheLoopMs"])} ms, ${String(m["ms"])} ms`);
      if (form === "this code" && (needs === null || needs > 256)) wrong = true;
    }
  } finally {
    await pool.end();
  }
  fs.writeFileSync(path.join(out, "real-run-heap.txt"), `${lines.join("\n")}\n`);
  if (wrong) process.exitCode = 1;
}

const [command, ...rest] = process.argv.slice(2);
if (command === "plan") await plan();
else if (command === "one") await one(rest[0] ?? "", rest[1] ?? "");
else throw new Error("plan, or one <form> <layout id>");
