import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Pool } from "pg";
import { z } from "zod";

// ---------------------------------------------------------------------------
// A plan that was taken over, put back for the older planner by hand (tests
// only): with the statements docs/RUNBOOK.md gives an operator, read from
// there, so that what is proved is what somebody will run.
// ---------------------------------------------------------------------------

const WHICH = "THE-PLAN-ID";
/** Several statements in one message are answered one by one, which the library leaves out of its types. */
const Answers = z.array(z.object({ command: z.string(), rowCount: z.number().nullable() }));

function statements(): string {
  const runbook = readFileSync(resolve(import.meta.dirname, "../../../../../docs/RUNBOOK.md"), "utf8").replaceAll("\r\n", "\n");
  const blocks = [...runbook.matchAll(/```sql\n([\s\S]*?)```/gu)].flatMap(([, sql]) => (sql?.includes(WHICH) === true ? [sql] : []));
  const [sql] = blocks;
  if (sql === undefined || blocks.length !== 1 || sql.split(WHICH).length !== 2) throw new Error("docs/RUNBOOK.md does not say, once, how a plan is put back");
  return sql;
}

/** Runs them for this plan, and answers how many plans they put back: one, or none when it is not a plan that was taken over. */
export async function putBackByHand(pool: Pool, planId: string): Promise<number> {
  const client = await pool.connect();
  try {
    const answers = Answers.parse(await client.query(statements().replace(WHICH, planId)));
    return answers.find(({ command }) => command === "UPDATE")?.rowCount ?? 0;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
