// Two other ways to take the notes out of a layout's logged rows, for comparison with the removal as committed.
// The log only, real runs only, one transaction for the layout, the layout held first as the removal holds it.
//   one at a time   a batch of keys is read and locked, then each row's JSON is read, rewritten and written alone:
//                   never more than one row's JSON in memory, two statements for every row.
//   weighed         the next keys are read with what each row weighs, the longest run of them within a budget of
//                   bytes (always at least one) is read and locked, and the whole batch is written back in one
//                   statement: the memory follows the budget, three statements for every batch. The cursor moves
//                   past what was chosen, whatever the locked read hands back: another writer may have changed
//                   some or all of the chosen rows in between, so a short or an empty read says nothing about
//                   what lies beyond.
import { and, asc, eq, gt, lte, sql } from "drizzle-orm";
import { actionLog, configurations } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { loggedDeltaWithoutPieceNotes, logHasPieceNote } from "./piece-note-retention.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
interface Rewritten { id: string; payload: unknown; inverse: unknown }

async function holdLayout(tx: Tx, configurationId: string): Promise<void> {
  await tx.select({ id: configurations.id }).from(configurations).where(eq(configurations.id, configurationId)).for("key share");
}

function rewrittenRow(row: { id: string; payload: unknown; inverse: unknown }): Rewritten | null {
  const payload = loggedDeltaWithoutPieceNotes(row.payload);
  const inverse = loggedDeltaWithoutPieceNotes(row.inverse);
  return payload === null && inverse === null ? null : { id: row.id, payload: payload ?? row.payload, inverse: inverse ?? row.inverse };
}

export async function loggedNotesOneAtATime(db: Database, configurationId: string, limit = 25): Promise<number> {
  return db.transaction(async (tx) => {
    await holdLayout(tx, configurationId);
    let after = 0;
    let changed = 0;
    for (;;) {
      const keys = await tx.select({ id: actionLog.id, ordinal: actionLog.ordinal }).from(actionLog)
        .where(and(eq(actionLog.configurationId, configurationId), logHasPieceNote, gt(actionLog.ordinal, after)))
        .orderBy(asc(actionLog.ordinal)).limit(limit).for("update");
      for (const key of keys) {
        const [row] = await tx.select({ id: actionLog.id, payload: actionLog.payload, inverse: actionLog.inverse }).from(actionLog).where(eq(actionLog.id, key.id));
        const next = row === undefined ? null : rewrittenRow(row);
        if (next === null) continue;
        await tx.update(actionLog).set({ payload: next.payload, inverse: next.inverse }).where(eq(actionLog.id, next.id));
        changed += 1;
      }
      const last = keys.at(-1);
      if (last === undefined || keys.length < limit) return changed;
      after = last.ordinal;
    }
  });
}

export async function loggedNotesWeighed(db: Database, configurationId: string, budget = 2_000_000, limit = 25): Promise<number> {
  return db.transaction(async (tx) => {
    await holdLayout(tx, configurationId);
    let after = 0;
    let changed = 0;
    for (;;) {
      const next = await tx.select({ ordinal: actionLog.ordinal,
        bytes: sql<number>`(octet_length(${actionLog.payload}::text) + coalesce(octet_length(${actionLog.inverse}::text), 0))::int` })
        .from(actionLog)
        .where(and(eq(actionLog.configurationId, configurationId), logHasPieceNote, gt(actionLog.ordinal, after)))
        .orderBy(asc(actionLog.ordinal)).limit(limit);
      let upto: number | null = null;
      let weight = 0;
      for (const row of next) {
        weight += row.bytes;
        if (upto !== null && weight > budget) break;
        upto = row.ordinal;
      }
      if (upto === null) return changed;
      const rows = await tx.select({ id: actionLog.id, payload: actionLog.payload, inverse: actionLog.inverse }).from(actionLog)
        .where(and(eq(actionLog.configurationId, configurationId), logHasPieceNote, gt(actionLog.ordinal, after), lte(actionLog.ordinal, upto)))
        .orderBy(asc(actionLog.ordinal)).for("update");
      const rewritten = rows.map(rewrittenRow).filter((row) => row !== null);
      if (rewritten.length > 0) {
        await tx.execute(sql`update ${actionLog} as a set payload = b.payload, inverse = b.inverse
          from jsonb_to_recordset(${JSON.stringify(rewritten)}::jsonb) as b(id uuid, payload jsonb, inverse jsonb) where a.id = b.id`);
        changed += rewritten.length;
      }
      after = upto;
    }
  });
}
