// Puts one case into the route's PostgreSQL suite for one step: the read page's plan, after ANALYZE, for a layout
// whose rows have a few thousand rows of other layouts before and after them. It writes what it saw for every page to
// notes/read-plan.jsonl, then holds that no page reads and throws away more rows than its limit and one.
// Run from packages/api.
import fs from "node:fs";

const FILE = "src/__tests__/action-log-postgres.test.ts";
const MARK = '  it("stops weighing at the first row past the budget';
const text = fs.readFileSync(FILE, "utf8");
if (text.split(MARK).length !== 2) { console.log("the place for the case is not found once"); process.exit(3); }

const CASE = `  it("reads a page by the layout's own rows whatever other layouts hold before and after it", async () => {
    const fs = await import("node:fs");
    const store = async (count: number): Promise<{ readonly configId: string; readonly ordinals: readonly number[] }> => {
      const { planner, configId } = await plannersLayout();
      await pool.query(
        \`INSERT INTO action_log (id, configuration_id, batch_id, revision, submitted_by, actor, intent, payload, inverse, provenance, recorded_ts)
         SELECT gen_random_uuid(), $1, gen_random_uuid(), 1, $2, '{"kind":"operator"}', 'object.place', '{"n":1}', NULL, '{"surface":"planner"}', now()
           FROM generate_series(1, $3::int)\`,
        [configId, planner.id, count],
      );
      const rows = await pool.query<{ ordinal: string }>("SELECT ordinal::text FROM action_log WHERE configuration_id = $1 ORDER BY action_log.ordinal", [configId]);
      return { configId, ordinals: rows.rows.map((row) => Number(row.ordinal)) };
    };
    const thrownAway: string[] = [];
    for (const shape of [{ before: 4000, own: 300, after: 4000 }, { before: 4000, own: 3000, after: 4000 }, { before: 3000, own: 12000, after: 3000 }]) {
      await store(shape.before);
      const { configId, ordinals } = await store(shape.own);
      await store(shape.after);
      await pool.query("ANALYZE action_log");
      const total = Number((await pool.query<{ count: string }>("SELECT count(*)::text AS count FROM action_log")).rows[0]?.count);
      const pages = [
        { page: "first", after: 0 },
        { page: "middle", after: ordinals[Math.floor(shape.own / 2)] ?? 0 },
        { page: "last, fifty rows", after: ordinals[shape.own - 51] ?? 0 },
        { page: "last, one row", after: ordinals[shape.own - 2] ?? 0 },
      ];
      for (const { page, after } of pages) {
        const scans = (await planOf(configId, after, 100)).filter((node) => node["Relation Name"] === "action_log").map((node) => ({
          step: String(Reflect.get(node, "Alias")) === "b" ? "has more" : node["Actual Loops"] > 1 ? "walk step" : "first step or page",
          node: node["Node Type"], index: Reflect.get(node, "Index Name") ?? null,
          loops: node["Actual Loops"], rows: node["Actual Rows"], removed: (node["Rows Removed by Filter"] ?? 0) * node["Actual Loops"],
        }));
        const removed = scans.reduce((sum, scan) => sum + scan.removed, 0);
        fs.mkdirSync(\`\${String(process.env["LAB_OUT"])}/notes\`, { recursive: true });
        fs.appendFileSync(\`\${String(process.env["LAB_OUT"])}/notes/read-plan.jsonl\`, \`\${JSON.stringify({ ...shape, total, page, removed, scans })}\\n\`);
        if (removed > 101) thrownAway.push(\`\${String(shape.own)} of \${String(total)} rows, \${page} page: \${String(removed)} thrown away (\${scans.filter((scan) => scan.removed > 0).map((scan) => \`\${scan.step}: \${scan.node}\`).join(", ")})\`);
      }
    }
    expect(thrownAway).toEqual([]);
  }, 180_000);

`;
fs.writeFileSync(FILE, text.replace(MARK, () => CASE + MARK));
console.log("the plan case is in place");
