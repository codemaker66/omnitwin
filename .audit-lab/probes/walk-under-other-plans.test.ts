import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { readPageStatement } from "../routes/action-log.js";

// Measuring only, never kept. The suite's long-layout case tells the walk's
// step from the statement's other scans by one thing: it is the scan on the
// log that runs more than once. This asks for a page from the middle of one
// layout's 3,000 rows under planner settings that push PostgreSQL to other
// plans, before and after ANALYZE, and writes every scan of the log with its
// runs. Two things are held: under every setting the walk's step is a scan
// that runs more than once, and under every setting but the parallel one no
// scan outside the walk does.
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];

interface PlanNode {
  readonly "Node Type": string;
  readonly "Relation Name"?: string;
  readonly "Index Name"?: string;
  readonly "Subplan Name"?: string;
  readonly "Actual Rows": number;
  readonly "Actual Loops": number;
  readonly "Rows Removed by Filter"?: number;
  readonly Plans?: readonly PlanNode[];
}

interface Scan { readonly under: string; readonly how: string; readonly runs: number; readonly thrownAway: number }

const PARALLEL = "parallel workers at no cost";
const SETTINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "as PostgreSQL chooses": {},
  "no plain index scan": { enable_indexscan: "off", enable_indexonlyscan: "off" },
  "no index at all": { enable_indexscan: "off", enable_indexonlyscan: "off", enable_bitmapscan: "off" },
  "no sequential scan": { enable_seqscan: "off" },
  "no nested loop": { enable_nestloop: "off" },
  "nothing kept between runs": { enable_memoize: "off", enable_material: "off" },
  [PARALLEL]: { parallel_setup_cost: "0", parallel_tuple_cost: "0", min_parallel_table_scan_size: "0", min_parallel_index_scan_size: "0",
    max_parallel_workers_per_gather: "4" },
};

function scansOf(plan: PlanNode): readonly Scan[] {
  const scans: Scan[] = [];
  const stack: { readonly node: PlanNode; readonly under: string }[] = [{ node: plan, under: "main query" }];
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const { node } = item;
    const under = node["Subplan Name"] ?? item.under;
    if (node["Relation Name"] === "action_log") {
      scans.push({ under, how: `${node["Node Type"]}${node["Index Name"] === undefined ? "" : ` on ${node["Index Name"]}`}`,
        runs: node["Actual Loops"], thrownAway: (node["Rows Removed by Filter"] ?? 0) * node["Actual Loops"] });
    }
    stack.push(...(node.Plans ?? []).map((child) => ({ node: child, under })));
  }
  return scans;
}

describe.skipIf(target === undefined)("the walk of a middle page under other plans", () => {
  it("is the one scan of the log that runs more than once", async () => {
    // One connection, so that a setting stands for the statement after it.
    const pool = new Pool({ connectionString: target, max: 1, idleTimeoutMillis: 0 });
    const db = drizzle(pool, { schema });
    const venueId = randomUUID();
    const spaceId = randomUUID();
    const userId = randomUUID();
    const withoutARepeatedStep: string[] = [];
    const repeatedOutsideTheWalk: string[] = [];
    const lines: string[] = [];
    try {
      await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY other plans", slug: `other-plans-${venueId}`, address: "Disposable fixture" });
      await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Grand Hall", slug: `room-${spaceId}`, widthM: "21", lengthM: "10.5", heightM: "7",
        floorPlanOutline: [{ x: -10, y: -5 }, { x: 10, y: -5 }, { x: 10, y: 5 }, { x: -10, y: 5 }], sortOrder: 0 });
      await db.insert(schema.users).values({ id: userId, email: `${userId}@other-plans.invalid`, name: "Probe", role: "planner", venueId: null });
      const [config] = await db.insert(schema.configurations).values({ venueId, spaceId, userId, name: "TEST ONLY other plans", layoutStyle: "custom",
        isPublicPreview: false, visibility: "private" }).returning({ id: schema.configurations.id });
      if (config === undefined) throw new Error("no layout");
      await pool.query(
        `INSERT INTO action_log (id, configuration_id, batch_id, revision, submitted_by, actor, intent, payload, inverse, provenance, recorded_ts)
         SELECT gen_random_uuid(), $1, gen_random_uuid(), 1, $2, '{"kind":"operator"}', 'object.update',
                jsonb_build_object('label', 'Move table', 'n', g), NULL, '{"surface":"planner"}', now()
           FROM generate_series(1, 3000) g`,
        [config.id, userId],
      );
      const middle = await pool.query<{ ordinal: string }>(
        "SELECT ordinal::text FROM action_log WHERE configuration_id = $1 ORDER BY action_log.ordinal OFFSET 1499 LIMIT 1", [config.id]);
      const after = Number(middle.rows[0]?.ordinal);

      for (const statistics of ["before ANALYZE", "after ANALYZE"]) {
        if (statistics === "after ANALYZE") await pool.query("ANALYZE action_log");
        for (const [name, settings] of Object.entries(SETTINGS)) {
          for (const [setting, value] of Object.entries(settings)) await pool.query("SELECT set_config($1, $2, false)", [setting, value]);
          const result = await db.execute(sql`EXPLAIN (ANALYZE, FORMAT JSON) ${readPageStatement(config.id, after, 100)}`);
          await pool.query("RESET ALL");
          const plan = (result.rows[0] as { "QUERY PLAN": readonly { readonly Plan: PlanNode }[] } | undefined)?.["QUERY PLAN"][0]?.Plan;
          if (plan === undefined) throw new Error("no plan");
          const scans = scansOf(plan);
          const repeated = scans.filter((scan) => scan.runs > 1);
          const where = `${name}, ${statistics}`;
          if (!repeated.some((scan) => scan.under === "CTE walk")) withoutARepeatedStep.push(where);
          if (name !== PARALLEL) {
            repeatedOutsideTheWalk.push(...repeated.filter((scan) => scan.under !== "CTE walk").map((scan) => `${where}: ${scan.under}, ${scan.how}`));
          }
          lines.push(JSON.stringify({ settings: name, statistics, scans,
            thrownAwayByRepeatedScans: repeated.reduce((sum, scan) => sum + scan.thrownAway, 0),
            thrownAwayByEveryScan: scans.reduce((sum, scan) => sum + scan.thrownAway, 0) }));
        }
      }
    } finally {
      await pool.query("DELETE FROM action_log WHERE submitted_by = $1", [userId]);
      await pool.query("DELETE FROM configurations WHERE user_id = $1", [userId]);
      await pool.query("DELETE FROM spaces WHERE id = $1", [spaceId]);
      await pool.query("DELETE FROM venues WHERE id = $1", [venueId]);
      await pool.query("DELETE FROM users WHERE id = $1", [userId]);
      await pool.end();
    }
    appendFileSync(`${String(process.env["LAB_OUT"])}/walk-under-other-plans.jsonl`, `${lines.join("\n")}\n`);
    expect(lines).toHaveLength(14);
    expect(withoutARepeatedStep).toEqual([]);
    expect(repeatedOutsideTheWalk).toEqual([]);
  }, 120_000);
});
