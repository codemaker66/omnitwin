import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { readPageStatement } from "../routes/action-log.js";

// Measuring only, never kept: the plan of a page from the middle of one
// layout's 3,000 rows, before and after ANALYZE, scan by scan, through the
// route's own statement. For each, the rows thrown away by a filter times
// loops: over every scan of the log, and over the scans that run once per
// row of the page. Written as one line per run under LAB_OUT.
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

describe.skipIf(target === undefined)("the plan of a middle page", () => {
  it("is written scan by scan, before and after ANALYZE", async () => {
    const pool = new Pool({ connectionString: target });
    const db = drizzle(pool, { schema });
    const venueId = randomUUID();
    const spaceId = randomUUID();
    const userId = randomUUID();
    const walkStepFault = readFileSync(new URL("../routes/action-log.ts", import.meta.url), "utf8").includes("a.ordinal + 0 > w.ordinal");
    const report: Record<string, unknown> = { walkStepFault };
    try {
      await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY middle page", slug: `middle-page-${venueId}`, address: "Disposable fixture" });
      await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Grand Hall", slug: `room-${spaceId}`, widthM: "21", lengthM: "10.5", heightM: "7",
        floorPlanOutline: [{ x: -10, y: -5 }, { x: 10, y: -5 }, { x: 10, y: 5 }, { x: -10, y: 5 }], sortOrder: 0 });
      await db.insert(schema.users).values({ id: userId, email: `${userId}@middle-page.invalid`, name: "Probe", role: "planner", venueId: null });
      const [config] = await db.insert(schema.configurations).values({ venueId, spaceId, userId, name: "TEST ONLY middle page", layoutStyle: "custom",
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
        "SELECT ordinal::text FROM action_log WHERE configuration_id = $1 ORDER BY ordinal OFFSET 1499 LIMIT 1", [config.id]);
      const after = Number(middle.rows[0]?.ordinal);
      report["rowsInTheTable"] = (await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM action_log")).rows[0]?.n;
      for (const statistics of ["before ANALYZE", "after ANALYZE"]) {
        if (statistics === "after ANALYZE") await pool.query("ANALYZE action_log");
        const result = await db.execute(sql`EXPLAIN (ANALYZE, FORMAT JSON) ${readPageStatement(config.id, after, 100)}`);
        const plan = (result.rows[0] as { "QUERY PLAN": readonly { readonly Plan: PlanNode }[] } | undefined)?.["QUERY PLAN"][0]?.Plan;
        if (plan === undefined) throw new Error("no plan");
        const scans: string[] = [];
        let everyScan = 0;
        let loopingScans = 0;
        const stack: { readonly node: PlanNode; readonly under: string }[] = [{ node: plan, under: "main query" }];
        for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
          const { node } = item;
          const under = node["Subplan Name"] ?? item.under;
          if (node["Relation Name"] === "action_log") {
            const removed = (node["Rows Removed by Filter"] ?? 0) * node["Actual Loops"];
            everyScan += removed;
            if (node["Actual Loops"] > 1) loopingScans += removed;
            scans.push(`${under}: ${node["Node Type"]}${node["Index Name"] === undefined ? "" : ` on ${node["Index Name"]}`}, rows ${String(node["Actual Rows"])}, loops ${String(node["Actual Loops"])}, removed by a filter times loops ${String(removed)}`);
          }
          stack.push(...(node.Plans ?? []).map((child) => ({ node: child, under })));
        }
        report[statistics] = { scans, removedOverEveryScan: everyScan, removedOverTheLoopingScans: loopingScans, plan };
      }
    } finally {
      await pool.query("DELETE FROM action_log WHERE submitted_by = $1", [userId]);
      await pool.query("DELETE FROM configurations WHERE user_id = $1", [userId]);
      await pool.query("DELETE FROM spaces WHERE id = $1", [spaceId]);
      await pool.query("DELETE FROM venues WHERE id = $1", [venueId]);
      await pool.query("DELETE FROM users WHERE id = $1", [userId]);
      await pool.end();
    }
    appendFileSync(`${String(process.env["LAB_OUT"])}/middle-page-plan.jsonl`, `${JSON.stringify(report)}\n`);
    expect(report["after ANALYZE"]).toBeDefined();
  }, 600_000);
});
