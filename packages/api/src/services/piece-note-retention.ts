import { and, asc, count, eq, gt, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  actionLog,
  configurationLayoutRevisions,
  configurations,
  configurationSheetSnapshots,
  generalAuditLog,
  handoffPacks,
  opsTasks,
  placedObjects,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { sqlStateOf } from "../utils/sql-state.js";

// ---------------------------------------------------------------------------
// Retention for planners' notes on single pieces (card task_1cbeb4c5).
//
// A planner can write a note on one table or chair ("Table 5, seat 4: severe
// peanut allergy"). Blake decided on 19 October 2026 that such a note is
// health information like the layout's allergy note, so it goes on the same
// date (services/dietary-retention.ts decides which layouts have lapsed).
//
// The note is copied wherever the layout is, and each copy goes:
//   - placed_objects.metadata.notes, the live piece;
//   - configuration_layout_revisions.payload.objects[].metadata.notes, the
//     planner's save history;
//   - configuration_sheet_snapshots.payload: floorPlan.objects[].note, marked
//     on the printed plan, and phases[].zones[].rows[].notes, the setup rows'
//     join of their pieces' notes;
//   - action_log, the payload and inverse of every action that moves pieces
//     (the planner's object.* gestures and the time machine's
//     layout.restore), wherever the note sits in them: a piece placed or
//     deleted travels whole as { object, index }, an edit holds the changed
//     fields in before and after. Each record that held a note is marked
//     notesRedacted: true (LOGGED_NOTE below);
//   - ops_tasks.detail of the layout's handoff packs, whose setup tasks end
//     "Notes: <the rows' notes>".
// Labels stay (displayLabel, a plan's "Table 5"); only notes go.
//
// A sheet keeps its source hash. The paper check (docs/engineering/
// paper-version-check.md) identifies a version by that hash, and the version
// is unchanged: a copy printed before the removal still reads "current", as
// it should. The allergy note's removal set the precedent.
//
// Not here, because their content is hash-checked on every read and a blanked
// copy would read as tampered: canonical_layout_snapshots and
// phase_layout_snapshots no longer capture piece notes at all
// (comparablePersistedMetadata), and the event-day mission baseline
// (event_missions.baseline, event_mission_tasks) still copies the setup
// tasks' detail. That last copy needs a redaction its replay hash accounts
// for, and is an open item.
//
// One transaction per layout, so a layout's copies go together or not at all,
// and one general_audit_log row with the counts (never the text) for each
// pass that removes something from a layout: a layout a later pass finds
// more in gets another row. Idempotent: a copy already gone is not found
// again.
//
// A layout that fails (a lock or statement timeout, a deadlock, a stored
// shape the rewriter cannot take) rolls back whole and fails alone: it is
// counted with its SQLSTATE, recorded in general_audit_log as
// retention.piece_notes_failed with that SQLSTATE and nothing else, and the
// pass goes on to the next layout. The next night tries it again.
//
// A layout's rows are read a batch at a time (PIECE_NOTE_BATCH), each batch
// rewritten before the next is read, so a layout of any size is never held
// in memory whole.
// ---------------------------------------------------------------------------

export interface PieceNoteCounts {
  /** Layouts with at least one copy removed (or that would be). */
  readonly layouts: number;
  readonly pieces: number;
  readonly revisions: number;
  readonly sheets: number;
  readonly actionLog: number;
  readonly opsTasks: number;
}

export const NO_PIECE_NOTES: PieceNoteCounts = { layouts: 0, pieces: 0, revisions: 0, sheets: 0, actionLog: 0, opsTasks: 0 };

/** A pass over the lapsed layouts: what went, and the layouts that failed. */
export interface PieceNotePass extends PieceNoteCounts {
  /** Layouts whose removal failed and rolled back whole; the next night
   *  tries each again. */
  readonly failed: number;
  /** Each failed layout's SQLSTATE, "unknown" when its error carried none. */
  readonly failedStates: readonly string[];
}

export const NO_PIECE_NOTE_PASS: PieceNotePass = { ...NO_PIECE_NOTES, failed: 0, failedStates: [] };

/**
 * The most rows of one table the pass holds at a time. A logged action is at
 * most ACTION_MAX_BYTES (@omnitwin/types, 64 KiB today) with its inverse, and
 * a saved revision holds a whole layout (some 0.3 KB a piece, so about 300 KB
 * for a thousand pieces): 25 of either is at most a few MB of JSON text,
 * whatever the layout's size. A layout with ten thousand logged rows is read
 * in 400 short, indexed reads.
 */
export const PIECE_NOTE_BATCH = 25;

export interface PieceNoteOptions {
  /** Rows of one table read at a time; PIECE_NOTE_BATCH unless a test sets it. */
  readonly batch?: number;
}

const SETUP_NOTES_MARK = " Notes: ";

// What each store's note looks like in SQL. The same tests find the rows to
// change and, in pieceNotesHeld, the layouts that still hold any.
const pieceHasNote = sql`coalesce(${placedObjects.metadata} ->> 'notes', '') <> ''`;
const revisionHasNote = sql`jsonb_path_exists(${configurationLayoutRevisions.payload}, '$.objects[*].metadata.notes ? (@ != "" && @ != null)')`;
const sheetHasPieceNote = sql`(jsonb_path_exists(${configurationSheetSnapshots.payload}, '$.floorPlan.objects[*].note')
  or jsonb_path_exists(${configurationSheetSnapshots.payload}, '$.phases[*].zones[*].rows[*].notes ? (@ != "")'))`;
const taskHasNotes = sql`${opsTasks.kind} = 'setup' and ${opsTasks.detail} like ${`%${SETUP_NOTES_MARK}%`}`;

// LOGGED_NOTE: a piece's note in a logged action is a member named `notes`,
// at any depth of the action's payload or inverse, holding anything but null
// or "" (holdsText). The filter below finds rows by it and
// loggedDeltaWithoutPieceNotes removes by it; neither names a shape. The
// planner keeps a deleted or placed piece whole, as { object, index }, and
// the two once disagreed on exactly that: a filter that looked everywhere and
// a redactor that looked only at the entries' top level, so such a row was
// found every night and never changed. In SQL a list in `notes` counts when
// one of its items is anything but null or "" (lax mode reads one level into
// it): {"notes":[[]]} is found, {"notes":[]} and {"notes":[""]} are not. The
// redactor takes any list, so it removes at least what the filter finds.
// dietary-retention-postgres.test.ts holds the two together on generated
// actions of every shape.
//
// Only actions that move pieces: object.* and layout.restore, the intents the
// web app's replay applies as piece deltas (action-log-replay.ts). Another
// action's `notes` is not a piece's: an Event details save holds the
// accessibility notes.
function holdsLoggedNote(value: SQL | AnyPgColumn): SQL {
  return sql`jsonb_path_exists(${value}, '$.**.notes ? (@.type() != "null" && (@.type() != "string" || @ != ""))')`;
}
/** The log's rows holding a piece's note. Exported for the test that holds it
 *  and the redactor together. */
export const logHasPieceNote = sql`(${actionLog.intent} like 'object.%' or ${actionLog.intent} = 'layout.restore')
  and (${holdsLoggedNote(actionLog.payload)} or ${holdsLoggedNote(sql`coalesce(${actionLog.inverse}, 'null'::jsonb)`)})`;

/** Whether the layout in `configurationId` (an outer query's column) still
 *  holds a piece's note anywhere this pass clears it. */
export function pieceNotesHeld(configurationId: AnyPgColumn): SQL {
  return sql`(
    exists (select 1 from ${placedObjects} where ${placedObjects.configurationId} = ${configurationId} and ${pieceHasNote})
    or exists (select 1 from ${configurationLayoutRevisions}
      where ${configurationLayoutRevisions.configurationId} = ${configurationId} and ${revisionHasNote})
    or exists (select 1 from ${configurationSheetSnapshots}
      where ${configurationSheetSnapshots.configurationId} = ${configurationId} and ${sheetHasPieceNote})
    or exists (select 1 from ${actionLog} where ${actionLog.configurationId} = ${configurationId} and ${logHasPieceNote})
    or exists (select 1 from ${opsTasks} join ${handoffPacks} on ${handoffPacks.id} = ${opsTasks.handoffPackId}
      where ${handoffPacks.configId} = ${configurationId} and ${taskHasNotes})
  )`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The allergy note's test: any value but a missing, null or empty one. */
function holdsText(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "";
}

function omit(record: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}

/** A piece's metadata without its note, or null when it has none. */
export function metadataWithoutNote(metadata: unknown): Record<string, unknown> | null {
  if (!isRecord(metadata) || !holdsText(metadata["notes"])) return null;
  return omit(metadata, "notes");
}

/** A save-history payload with no piece's note, or null when it has none. */
export function revisionWithoutPieceNotes(payload: unknown): Record<string, unknown> | null {
  if (!isRecord(payload) || !Array.isArray(payload["objects"])) return null;
  // A holder, not a let: the flag is set inside the callbacks below.
  const found = { note: false };
  const objects = payload["objects"].map((object: unknown) => {
    if (!isRecord(object)) return object;
    const metadata = metadataWithoutNote(object["metadata"]);
    if (metadata === null) return object;
    found.note = true;
    return { ...object, metadata };
  });
  return found.note ? { ...payload, objects } : null;
}

/** An issued sheet's payload with no piece's note on its plan or setup rows,
 *  or null when it has none. The plan's `note` is optional and never empty
 *  (HallkeeperFloorPlanSchema), so it is dropped; a row's `notes` is "". */
export function sheetWithoutPieceNotes(payload: unknown): Record<string, unknown> | null {
  if (!isRecord(payload)) return null;
  const found = { note: false };
  const next: Record<string, unknown> = { ...payload };
  const plan = payload["floorPlan"];
  if (isRecord(plan) && Array.isArray(plan["objects"])) {
    next["floorPlan"] = {
      ...plan,
      objects: plan["objects"].map((object: unknown) => {
        if (!isRecord(object) || !holdsText(object["note"])) return object;
        found.note = true;
        return omit(object, "note");
      }),
    };
  }
  const phases = payload["phases"];
  if (Array.isArray(phases)) {
    const withoutRowNotes = (row: unknown): unknown => {
      if (!isRecord(row) || !holdsText(row["notes"])) return row;
      found.note = true;
      return { ...row, notes: "" };
    };
    next["phases"] = phases.map((phase: unknown) => {
      if (!isRecord(phase) || !Array.isArray(phase["zones"])) return phase;
      return {
        ...phase,
        zones: phase["zones"].map((zone: unknown) => (
          isRecord(zone) && Array.isArray(zone["rows"]) ? { ...zone, rows: zone["rows"].map(withoutRowNotes) } : zone
        )),
      };
    });
  }
  return found.note ? next : null;
}

/** `value` without a piece's note anywhere in it (LOGGED_NOTE), each record
 *  that held one marked notesRedacted: true. Records are rebuilt from their
 *  entries, never assigned to, so every other member stays as it was, one
 *  named __proto__ included. The depth is the log's own: the write route
 *  refuses an action nested deeper than ACTION_MAX_DEPTH (@omnitwin/types). */
function withoutLoggedNotes(value: unknown, found: { note: boolean }): unknown {
  if (Array.isArray(value)) return value.map((item: unknown) => withoutLoggedNotes(item, found));
  if (!isRecord(value)) return value;
  const held = holdsText(value["notes"]);
  if (held) found.note = true;
  const kept = Object.entries(value)
    .filter(([key]) => !held || (key !== "notes" && key !== "notesRedacted"))
    .map(([key, item]) => [key, withoutLoggedNotes(item, found)] as const);
  return Object.fromEntries(held ? [...kept, ["notesRedacted", true] as const] : kept);
}

/** A logged payload or inverse of an action that moves pieces with no
 *  piece's note in it, wherever it sat, or null when it holds none. */
export function loggedDeltaWithoutPieceNotes(value: unknown): unknown {
  const found = { note: false };
  const next = withoutLoggedNotes(value, found);
  return found.note ? next : null;
}

/** A setup task's detail without the rows' notes it ends with, or null. */
export function setupDetailWithoutNotes(detail: string): string | null {
  const at = detail.indexOf(SETUP_NOTES_MARK);
  return at < 0 ? null : detail.slice(0, at);
}

type PassTx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Rows read a batch at a time in the order of `key`, each batch handed to
 *  `take` before the next is read. The next read starts after the last key
 *  read, whatever `take` did with those rows, so a row the filter finds and
 *  the rewriter leaves as it was is never read twice. It ends: each read
 *  starts after a larger key than the one before, and a batch shorter than
 *  the limit is the last. */
async function inBatches<Row, Key>(
  limit: number,
  read: (after: Key | null) => Promise<readonly Row[]>,
  key: (row: Row) => Key,
  take: (rows: readonly Row[]) => Promise<void>,
): Promise<void> {
  let after: Key | null = null;
  for (;;) {
    const rows = await read(after);
    await take(rows);
    const last = rows.at(-1);
    if (last === undefined || rows.length < limit) return;
    after = key(last);
  }
}

/** One layout's piece notes removed in `tx`, or counted on a dry run. */
async function removeLayoutPieceNotes(tx: PassTx, configurationId: string, dryRun: boolean, limit: number): Promise<PieceNoteCounts> {
  // The layout first (FOR KEY SHARE, which no planner edit waits on but an
  // undeclared signed-in save of a guest plan, which holds the layout FOR
  // UPDATE (routes/placed-objects.ts)), and every read after it: a writer
  // holding the layout FOR UPDATE (an approval, an erasure, and that save)
  // has committed before anything here is read, so
  // nothing it changed is written back, and its row order never meets
  // this one (people-erasure.ts). A dry run writes nothing back, so it
  // takes no lock and waits on no one.
  //
  // A handoff compile reads the newest sheet in the statement that locks
  // it (ops-compiler.ts), so one that waits on this pass's sheet copies it
  // without the notes. One that took the sheet before this pass reaches
  // it can still commit a pack whose setup tasks copy a note, after this
  // read the tasks: the next pass finds those (pieceNotesHeld counts them).
  //
  // The tables go in the order they always have: pieces, revisions, sheets,
  // the log, setup tasks. Each table's rows are rewritten a batch at a time.
  if (!dryRun) {
    await tx.select({ id: configurations.id }).from(configurations).where(eq(configurations.id, configurationId)).for("key share");
  }
  const found = { pieces: 0, revisions: 0, sheets: 0, actionLog: 0, opsTasks: 0 };

  // The pieces in one statement each way, which returns a count and no rows.
  const notedPieces = sql`${placedObjects.configurationId} = ${configurationId} and ${pieceHasNote}`;
  if (dryRun) {
    const [noted] = await tx.select({ n: count() }).from(placedObjects).where(notedPieces);
    found.pieces = noted?.n ?? 0;
  } else {
    const removed = await tx.execute<{ n: number }>(sql`with removed as (
      update ${placedObjects} set metadata = ${placedObjects.metadata} - 'notes' where ${notedPieces} returning 1
    ) select count(*)::int as n from removed`);
    found.pieces = removed.rows[0]?.n ?? 0;
  }

  const revisions = configurationLayoutRevisions;
  await inBatches(limit,
    async (after: number | null) => await tx.select({ id: revisions.id, revision: revisions.revision, payload: revisions.payload })
      .from(revisions)
      .where(and(eq(revisions.configurationId, configurationId), revisionHasNote, after === null ? undefined : gt(revisions.revision, after)))
      .orderBy(asc(revisions.revision)).limit(limit),
    (row) => row.revision,
    async (rows) => {
      for (const row of rows) {
        const payload = revisionWithoutPieceNotes(row.payload);
        if (payload === null) continue;
        found.revisions += 1;
        if (!dryRun) await tx.update(revisions).set({ payload }).where(eq(revisions.id, row.id));
      }
    });

  const sheets = configurationSheetSnapshots;
  await inBatches(limit,
    async (after: number | null) => await tx.select({ id: sheets.id, version: sheets.version, payload: sheets.payload })
      .from(sheets)
      .where(and(eq(sheets.configurationId, configurationId), sheetHasPieceNote, after === null ? undefined : gt(sheets.version, after)))
      .orderBy(asc(sheets.version)).limit(limit),
    (row) => row.version,
    async (rows) => {
      for (const row of rows) {
        const payload = sheetWithoutPieceNotes(row.payload);
        if (payload === null) continue;
        found.sheets += 1;
        if (!dryRun) await tx.update(sheets).set({ payload }).where(eq(sheets.id, row.id));
      }
    });

  // A real run takes the log's rows FOR UPDATE, a batch at a time in ordinal
  // order. Another pass of this code on the same rows then waits until this
  // one commits, and PostgreSQL checks the filter again on the rows as they
  // are then: they hold no note, so that pass skips them (and fills its batch
  // from the rows after them), and each row is rewritten and counted once.
  // Both take the rows in the same order, so neither holds a row the other
  // is waiting for while it waits. It does not stop a pass that reads the
  // rows without this lock from writing back the value it read. The pieces,
  // revisions, sheets and tasks are read without a row lock.
  await inBatches(limit,
    async (after: number | null) => {
      const batch = tx.select({ id: actionLog.id, ordinal: actionLog.ordinal, payload: actionLog.payload, inverse: actionLog.inverse })
        .from(actionLog)
        .where(and(eq(actionLog.configurationId, configurationId), logHasPieceNote, after === null ? undefined : gt(actionLog.ordinal, after)))
        .orderBy(asc(actionLog.ordinal)).limit(limit);
      return dryRun ? await batch : await batch.for("update");
    },
    (row) => row.ordinal,
    async (rows) => {
      for (const row of rows) {
        const payload = loggedDeltaWithoutPieceNotes(row.payload);
        const inverse = loggedDeltaWithoutPieceNotes(row.inverse);
        if (payload === null && inverse === null) continue;
        found.actionLog += 1;
        if (!dryRun) {
          await tx.update(actionLog).set({ payload: payload ?? row.payload, inverse: inverse ?? row.inverse }).where(eq(actionLog.id, row.id));
        }
      }
    });

  const packs = tx.select({ id: handoffPacks.id }).from(handoffPacks).where(eq(handoffPacks.configId, configurationId));
  await inBatches(limit,
    async (after: string | null) => await tx.select({ id: opsTasks.id, detail: opsTasks.detail }).from(opsTasks)
      .where(and(inArray(opsTasks.handoffPackId, packs), taskHasNotes, after === null ? undefined : gt(opsTasks.id, after)))
      .orderBy(asc(opsTasks.id)).limit(limit),
    (row) => row.id,
    async (rows) => {
      for (const row of rows) {
        const detail = setupDetailWithoutNotes(row.detail);
        if (detail === null) continue;
        found.opsTasks += 1;
        if (!dryRun) await tx.update(opsTasks).set({ detail }).where(eq(opsTasks.id, row.id));
      }
    });

  const any = Object.values(found).some((n) => n > 0);
  if (!dryRun && any) {
    await tx.insert(generalAuditLog).values({
      actorUserId: null,
      action: "retention.piece_notes_removed",
      targetType: "configuration",
      targetId: configurationId,
      summary: "Planner notes on single pieces removed on the layout's retention date",
      metadata: found,
    });
  }
  return { layouts: any ? 1 : 0, ...found };
}

/** The failed layout in the audit log, written after its rollback and
 *  outside it: the layout as the target and its SQLSTATE, nothing else, so
 *  staff can see which layout to look at while the public job log names
 *  none. A row that cannot be written either is no second failure: the
 *  pass's own count already says the layout failed. */
async function recordFailure(db: Database, configurationId: string, sqlState: string): Promise<void> {
  try {
    await db.insert(generalAuditLog).values({
      actorUserId: null,
      action: "retention.piece_notes_failed",
      targetType: "configuration",
      targetId: configurationId,
      summary: "Planner notes on single pieces could not be removed on the layout's retention date; the next pass tries again",
      metadata: { sqlState },
    });
  } catch {
    // Counted already; nothing more to do here.
  }
}

/** Remove the piece notes of every lapsed layout, or count them on a dry
 *  run. A layout that fails rolls back alone and is counted in `failed` with
 *  its SQLSTATE; every other layout is still done. */
export async function removeLapsedPieceNotes(
  db: Database,
  layoutIds: readonly string[],
  dryRun: boolean,
  options: PieceNoteOptions = {},
): Promise<PieceNotePass> {
  const limit = options.batch ?? PIECE_NOTE_BATCH;
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError("A batch is a whole number of rows, at least one");
  let totals = NO_PIECE_NOTES;
  const failedStates: string[] = [];
  for (const configurationId of layoutIds) {
    let counts: PieceNoteCounts;
    try {
      counts = await db.transaction((tx) => removeLayoutPieceNotes(tx, configurationId, dryRun, limit));
    } catch (error) {
      // Its SQLSTATE only: the database's message can quote the row, note
      // included, and the job's log is public.
      const sqlState = sqlStateOf(error) ?? "unknown";
      failedStates.push(sqlState);
      if (!dryRun) await recordFailure(db, configurationId, sqlState);
      continue;
    }
    totals = {
      layouts: totals.layouts + counts.layouts,
      pieces: totals.pieces + counts.pieces,
      revisions: totals.revisions + counts.revisions,
      sheets: totals.sheets + counts.sheets,
      actionLog: totals.actionLog + counts.actionLog,
      opsTasks: totals.opsTasks + counts.opsTasks,
    };
  }
  return { ...totals, failed: failedStates.length, failedStates };
}
