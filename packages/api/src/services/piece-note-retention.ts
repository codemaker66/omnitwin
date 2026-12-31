import { and, asc, count, eq, gt, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  actionLog,
  configurationLayoutRevisions,
  configurationReviewHistory,
  configurations,
  configurationSheetSnapshots,
  gangwayDecisions,
  generalAuditLog,
  handoffPacks,
  opsTasks,
  placedObjects,
  sheetLineChanges,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { declarePlanRowsWriter } from "../lib/plan-rows-guard.js";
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
//     "Notes: <the rows' notes>";
//   - sheet_line_changes.note and .why, the note that the venue changed a line
//     of an approved sheet to and the reason given, which can say the same. The
//     change stays, with its number, and says when its words went;
//   - gangway_decisions.note, why the venue refused a tight gangway or what it
//     asked for ("a wheelchair comes past table 5"). The decision stays. The
//     message that sent the layout back quotes that note: the same words go
//     from configurations.review_note and configuration_review_history.note,
//     and the reviewer's own words around them stay.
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
// A layout that fails rolls back whole and fails alone: a row another writer
// holds for longer than the layout's lock timeout (RETENTION_LOCK_TIMEOUT_MS,
// set in its own transaction on a real run), a deadlock, or any other error.
// It is counted with its SQLSTATE, recorded in general_audit_log as
// retention.piece_notes_failed with that SQLSTATE and nothing else, and the
// pass goes on to the next layout. The next night tries it again.
//
// A layout's logged rows, revisions, sheets and setup tasks are read
// PIECE_NOTE_BATCH rows at a time, and each batch's rewritten rows are
// written back in one statement, or in a few when their JSON text passes
// PIECE_NOTE_WRITE_CHARS characters, before the next batch is read.
// ---------------------------------------------------------------------------

export interface PieceNoteCounts {
  /** Layouts with at least one copy removed (or that would be). */
  readonly layouts: number;
  readonly pieces: number;
  readonly revisions: number;
  readonly sheets: number;
  readonly actionLog: number;
  readonly opsTasks: number;
  /** Changes of a line of an approved sheet. */
  readonly changedLines: number;
  /** Decisions on tight gangways. */
  readonly gangways: number;
}

export const NO_PIECE_NOTES: PieceNoteCounts = { layouts: 0, pieces: 0, revisions: 0, sheets: 0, actionLog: 0, opsTasks: 0, changedLines: 0, gangways: 0 };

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
 * The most rows of one table the pass reads at a time. The bound is on rows,
 * not on bytes: a batch is at most 25 of a layout's largest rows. A saved
 * revision of a full room (500 pieces) is some 286 kB as stored, 573 bytes a
 * piece, so a batch of those is some 7 MB.
 */
export const PIECE_NOTE_BATCH = 25;

/**
 * The most JSON text, in characters, of one statement that writes rewritten
 * rows back: a batch goes in as many statements as its rewritten rows' text
 * needs at this much each. It is the size of the largest request a planner's
 * save can send (2,000,000 bytes), so a statement that carries several rows
 * is about what a save already sends the database. A row whose own text
 * passes it goes alone, in a statement the size of that row.
 */
export const PIECE_NOTE_WRITE_CHARS = 2_000_000;

/**
 * How long a statement of the retention pass waits for a row another writer
 * holds before it fails with SQLSTATE 55P03: each allergy statement (the
 * layouts' and the sheets' run again one layout at a time when they fail, so a
 * held row keeps only its own layout's copy), and each statement of a layout's
 * transaction, which then fails that layout alone. A planner's save holds its
 * rows for milliseconds; five seconds is far longer than that, and costs the
 * night at most five seconds a wait. A second run that meets the first on a
 * layout counts that layout as failed once it has waited this long, though the
 * first run is removing its notes; the next night finds none there.
 */
export const RETENTION_LOCK_TIMEOUT_MS = 5000;

export interface PieceNoteOptions {
  /** Rows of one table read at a time; PIECE_NOTE_BATCH unless a test sets it. */
  readonly batch?: number;
  /** Characters of JSON text in one write; PIECE_NOTE_WRITE_CHARS unless a test sets it. */
  readonly writeChars?: number;
  /** A statement's longest wait for a row; RETENTION_LOCK_TIMEOUT_MS unless a test sets it. */
  readonly lockTimeoutMs?: number;
}

/** A transaction of the retention pass. */
export type RetentionTx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The transaction's own lock timeout (set local): each statement after it
 *  waits at most `ms` for a row another writer holds. */
export async function setLockTimeout(tx: RetentionTx, ms: number): Promise<void> {
  if (!Number.isInteger(ms) || ms < 1) throw new RangeError("A lock timeout is a whole number of milliseconds, at least one");
  await tx.execute(sql.raw(`set local lock_timeout = '${String(ms)}ms'`));
}

/** The scheduled job's sentence for the layouts that failed, or null when
 *  none did: a count and SQLSTATEs, never a layout or a database message. */
export function pieceNoteFailureSentence(pass: Pick<PieceNotePass, "failed" | "failedStates">): string | null {
  return pass.failed > 0
    ? `${String(pass.failed)} layout(s) failed their piece-note removal (SQLSTATE ${[...new Set(pass.failedStates)].join(", ")}); the next night tries them again`
    : null;
}

const SETUP_NOTES_MARK = " Notes: ";

// What each store's note looks like in SQL. The same tests find the rows to
// change and, in pieceNotesHeld, the layouts that still hold any.
const pieceHasNote = sql`coalesce(${placedObjects.metadata} ->> 'notes', '') <> ''`;
const revisionHasNote = sql`jsonb_path_exists(${configurationLayoutRevisions.payload}, '$.objects[*].metadata.notes ? (@ != "" && @ != null)')`;
const sheetHasPieceNote = sql`(jsonb_path_exists(${configurationSheetSnapshots.payload}, '$.floorPlan.objects[*].note')
  or jsonb_path_exists(${configurationSheetSnapshots.payload}, '$.phases[*].zones[*].rows[*].notes ? (@ != "")'))`;
const changedLineHasWords = sql`(coalesce(${sheetLineChanges.note}, '') <> '' or ${sheetLineChanges.why} is not null)`;
const gangwayHasNote = sql`${gangwayDecisions.note} is not null`;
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
    or exists (select 1 from ${sheetLineChanges} where ${sheetLineChanges.configurationId} = ${configurationId} and ${changedLineHasWords})
    or exists (select 1 from ${gangwayDecisions} where ${gangwayDecisions.configurationId} = ${configurationId} and ${gangwayHasNote})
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

/**
 * A message without the notes that it quotes: what stood before one on its
 * line stays, without its colon. Null once no word is left, and the same
 * string where it quotes none of them.
 */
export function messageWithoutNotes(message: string | null, notes: readonly string[]): string | null {
  const wanted = [...new Set(notes)].filter((note) => note !== "").sort((a, b) => b.length - a.length)
    .map((note) => note.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
  if (message === null || wanted.length === 0) return message;
  const quoted = new RegExp(`(?:: )?(?<![\\p{L}\\p{N}])(?:${wanted.join("|")})(?![\\p{L}\\p{N}])`, "gu");
  const left = message.replace(quoted, "");
  return left.trim() === "" ? null : left;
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

interface Limits {
  readonly batch: number;
  readonly writeChars: number;
}

/**
 * Rows read a batch of `limit` at a time in the order of `key`, a key unique
 * within the layout, each batch handed to `take` before the next is read.
 * Each read starts after the last key read, whatever `take` did with those
 * rows, so a row the filter finds and the rewriter leaves as it was is never
 * read twice. The loop ends: each read starts after a larger key than the one
 * before, and a batch shorter than the limit is the last.
 *
 * A run that writes reads a batch of the log, of the saved revisions or of
 * the sheets with LIMIT and a row lock in one statement. PostgreSQL then
 * passes over a row that another writer changed meanwhile so that the filter
 * no longer finds it, and goes on locking rows beyond it until the batch is
 * full or none is left, so a short batch there still means that no noted row
 * is left after it.
 */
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

/**
 * A batch's rows rewritten and written back. Each row is rewritten as its
 * JSON text is made, and the rewritten row let go; the texts go to `write`
 * as a JSON array, in as few statements as `writeChars` allows (a row whose
 * text alone passes it goes alone). Returns how many rows `write` changed;
 * on a dry run (`write` null) how many would change.
 */
async function rewriteBatch<Row>(
  rows: readonly Row[],
  rewrite: (row: Row) => object | null,
  writeChars: number,
  write: ((json: string) => Promise<number>) | null,
): Promise<number> {
  let changed = 0;
  let group: string[] = [];
  let size = 2;
  const flush = async (): Promise<void> => {
    if (write === null || group.length === 0) return;
    changed += await write(`[${group.join(",")}]`);
    group = [];
    size = 2;
  };
  for (const row of rows) {
    const rewritten = rewrite(row);
    if (rewritten === null) continue;
    if (write === null) {
      changed += 1;
      continue;
    }
    const text = JSON.stringify(rewritten);
    if (group.length > 0 && size + text.length + 1 > writeChars) await flush();
    group.push(text);
    size += text.length + 1;
  }
  await flush();
  return changed;
}

/** How many rows an UPDATE changed, run in `tx`. */
async function changedBy(tx: RetentionTx, update: SQL): Promise<number> {
  const result = await tx.execute<{ n: number }>(sql`with changed as (${update} returning 1) select count(*)::int as n from changed`);
  return result.rows[0]?.n ?? 0;
}

/** Takes these notes out of the messages of the layout's review, on the layout and in its history. The layout's row is held already. */
async function removeFromMessages(tx: RetentionTx, configurationId: string, notes: readonly string[]): Promise<void> {
  const history = configurationReviewHistory;
  const [layout] = await tx.select({ note: configurations.reviewNote }).from(configurations).where(eq(configurations.id, configurationId));
  const onLayout = messageWithoutNotes(layout?.note ?? null, notes);
  if (layout !== undefined && onLayout !== layout.note) await tx.update(configurations).set({ reviewNote: onLayout }).where(eq(configurations.id, configurationId));
  const moves = await tx.select({ id: history.id, note: history.note }).from(history)
    .where(eq(history.configurationId, configurationId)).orderBy(asc(history.id)).for("no key update");
  for (const { id, note } of moves) {
    const left = messageWithoutNotes(note, notes);
    if (left !== note) await tx.update(history).set({ note: left }).where(eq(history.id, id));
  }
}

function rewriteLogged(row: { readonly id: string; readonly payload: unknown; readonly inverse: unknown }): object | null {
  const payload = loggedDeltaWithoutPieceNotes(row.payload);
  const inverse = loggedDeltaWithoutPieceNotes(row.inverse);
  return payload === null && inverse === null ? null : { id: row.id, payload: payload ?? row.payload, inverse: inverse ?? row.inverse };
}

/** One layout's piece notes removed in `tx`, or counted on a dry run. */
async function removeLayoutPieceNotes(
  tx: RetentionTx,
  configurationId: string,
  dryRun: boolean,
  limits: Limits,
  lockTimeoutMs: number,
): Promise<PieceNoteCounts> {
  // The locks a real run takes, in this order (a dry run takes none):
  //   1. the layout FOR NO KEY UPDATE, the lock an update of its row takes:
  //      the pass updates that row at its end (the count of removals), and
  //      takes that update's lock here, first, so it never has to strengthen
  //      a weaker one while another writer holds the row and waits for a
  //      piece. Every write that takes the layout's row (a save's advance of
  //      its revision, a change of its details, a single piece written, a
  //      claim, a review, an erasure) waits for the pass until it commits,
  //      and the pass waits for such a write, lockTimeoutMs at most. A row
  //      that only refers to the layout (a new history entry, a handoff
  //      pack) does not wait. A writer that held the layout has committed
  //      before anything below is read, so nothing it changed is written
  //      back, and its row order never meets this one (people-erasure.ts);
  //   2. the logged rows FOR UPDATE, a batch at a time in ordinal order,
  //      before any other row, as the pass did before it read in batches;
  //   3. the pieces' rows, when their statement writes them;
  //   4. the saved revisions, then the issued sheets, FOR NO KEY UPDATE, a
  //      batch at a time as each is read;
  //   5. the setup tasks' rows, when their statement writes them;
  //   6. the changed lines' rows, when their statement writes them. Whoever
  //      changes a line holds the layout FOR SHARE first, so it waits for 1.
  // Each statement waits at most lockTimeoutMs for a row another writer
  // holds; past that the statement fails with 55P03 and the layout with it.
  //
  // A logged row, revision or sheet is locked from its read to the commit,
  // so what is written back is the row as it was read: another writer's
  // change waits, and lands on the rewritten row. Another pass of this code
  // waits on those rows too, and PostgreSQL then checks the read's filter
  // again on the rows as they are: they hold no note, so that pass leaves
  // them, and each is rewritten and counted once. Setup tasks are read
  // without a lock; their write changes only tasks that still hold notes when
  // it reaches them, so a second pass counts a task once as well.
  //
  // A handoff compile reads the newest sheet in the statement that locks
  // it (ops-compiler.ts), so one that waits on this pass's sheet copies it
  // without the notes, and one that took the sheet first has committed its
  // pack before this pass reads the sheet, and so before it reads the tasks.
  if (!dryRun) {
    await setLockTimeout(tx, lockTimeoutMs);
    await tx.select({ id: configurations.id }).from(configurations).where(eq(configurations.id, configurationId)).for("no key update");
  }
  const found = { pieces: 0, revisions: 0, sheets: 0, actionLog: 0, opsTasks: 0, changedLines: 0, gangways: 0 };
  const writing = <T>(write: (json: string) => Promise<T>): ((json: string) => Promise<T>) | null => (dryRun ? null : write);

  // The logged rows. Two passes of this code take them in ordinal order, so
  // neither holds a row the other waits for while it waits. The lock does
  // not stop a writer that reads the rows without it from writing back the
  // value it read.
  await inBatches(limits.batch,
    async (after: number | null) => {
      const batch = tx.select({ id: actionLog.id, ordinal: actionLog.ordinal, payload: actionLog.payload, inverse: actionLog.inverse })
        .from(actionLog)
        .where(and(eq(actionLog.configurationId, configurationId), logHasPieceNote, after === null ? undefined : gt(actionLog.ordinal, after)))
        .orderBy(asc(actionLog.ordinal)).limit(limits.batch);
      return dryRun ? await batch : await batch.for("update");
    },
    (row) => row.ordinal,
    async (rows) => {
      found.actionLog += await rewriteBatch(rows, rewriteLogged, limits.writeChars, writing(async (json) => await changedBy(tx,
        sql`update ${actionLog} set payload = b.payload, inverse = b.inverse
          from jsonb_to_recordset(${json}::jsonb) as b(id uuid, payload jsonb, inverse jsonb)
          where ${actionLog.id} = b.id`)));
    });

  // The pieces in one statement each way, which returns a count and no rows.
  const notedPieces = sql`${placedObjects.configurationId} = ${configurationId} and ${pieceHasNote}`;
  if (dryRun) {
    const [noted] = await tx.select({ n: count() }).from(placedObjects).where(notedPieces);
    found.pieces = noted?.n ?? 0;
  } else {
    // The database refuses a write to the rows of a plan kept as one
    // document unless its transaction has said which of their writers it is
    // (the row guard, lib/plan-rows-guard.ts). Said before the write, for
    // this transaction only; it changes nothing for a plan kept as rows.
    await declarePlanRowsWriter(tx, "retention");
    found.pieces = await changedBy(tx, sql`update ${placedObjects} set metadata = ${placedObjects.metadata} - 'notes' where ${notedPieces}`);
  }

  const revisions = configurationLayoutRevisions;
  await inBatches(limits.batch,
    async (after: number | null) => {
      const batch = tx.select({ id: revisions.id, revision: revisions.revision, payload: revisions.payload })
        .from(revisions)
        .where(and(eq(revisions.configurationId, configurationId), revisionHasNote, after === null ? undefined : gt(revisions.revision, after)))
        .orderBy(asc(revisions.revision)).limit(limits.batch);
      return dryRun ? await batch : await batch.for("no key update");
    },
    (row) => row.revision,
    async (rows) => {
      found.revisions += await rewriteBatch(rows, (row) => {
        const payload = revisionWithoutPieceNotes(row.payload);
        return payload === null ? null : { id: row.id, payload };
      }, limits.writeChars, writing(async (json) => await changedBy(tx,
        sql`update ${revisions} set payload = b.payload
          from jsonb_to_recordset(${json}::jsonb) as b(id uuid, payload jsonb)
          where ${revisions.id} = b.id`)));
    });

  const sheets = configurationSheetSnapshots;
  await inBatches(limits.batch,
    async (after: number | null) => {
      const batch = tx.select({ id: sheets.id, version: sheets.version, payload: sheets.payload })
        .from(sheets)
        .where(and(eq(sheets.configurationId, configurationId), sheetHasPieceNote, after === null ? undefined : gt(sheets.version, after)))
        .orderBy(asc(sheets.version)).limit(limits.batch);
      return dryRun ? await batch : await batch.for("no key update");
    },
    (row) => row.version,
    async (rows) => {
      found.sheets += await rewriteBatch(rows, (row) => {
        const payload = sheetWithoutPieceNotes(row.payload);
        return payload === null ? null : { id: row.id, payload };
      }, limits.writeChars, writing(async (json) => await changedBy(tx,
        sql`update ${sheets} set payload = b.payload
          from jsonb_to_recordset(${json}::jsonb) as b(id uuid, payload jsonb)
          where ${sheets.id} = b.id`)));
    });

  const packs = tx.select({ id: handoffPacks.id }).from(handoffPacks).where(eq(handoffPacks.configId, configurationId));
  await inBatches(limits.batch,
    async (after: string | null) => await tx.select({ id: opsTasks.id, detail: opsTasks.detail }).from(opsTasks)
      .where(and(inArray(opsTasks.handoffPackId, packs), taskHasNotes, after === null ? undefined : gt(opsTasks.id, after)))
      .orderBy(asc(opsTasks.id)).limit(limits.batch),
    (row) => row.id,
    async (rows) => {
      found.opsTasks += await rewriteBatch(rows, (row) => {
        const detail = setupDetailWithoutNotes(row.detail);
        return detail === null ? null : { id: row.id, detail };
      }, limits.writeChars, writing(async (json) => await changedBy(tx,
        sql`update ${opsTasks} set detail = b.detail
          from jsonb_to_recordset(${json}::jsonb) as b(id uuid, detail text)
          where ${opsTasks.id} = b.id and ${taskHasNotes}`)));
    });

  const wordedLines = sql`${sheetLineChanges.configurationId} = ${configurationId} and ${changedLineHasWords}`;
  if (dryRun) {
    const [worded] = await tx.select({ n: count() }).from(sheetLineChanges).where(wordedLines);
    found.changedLines = worded?.n ?? 0;
  } else {
    found.changedLines = await changedBy(tx, sql`update ${sheetLineChanges} set note = null, why = null, words_removed_at = now() where ${wordedLines}`);
  }

  const notedGangways = sql`${gangwayDecisions.configurationId} = ${configurationId} and ${gangwayHasNote}`;
  if (dryRun) {
    const [noted] = await tx.select({ n: count() }).from(gangwayDecisions).where(notedGangways);
    found.gangways = noted?.n ?? 0;
  } else {
    // Read with the layout held, so nobody decides or sends it back in between.
    const quoted = (await tx.select({ note: gangwayDecisions.note }).from(gangwayDecisions).where(notedGangways)).map(({ note }) => note ?? "");
    if (quoted.length > 0) await removeFromMessages(tx, configurationId, quoted);
    found.gangways = await changedBy(tx, sql`update ${gangwayDecisions} set note = null, words_removed_at = now() where ${notedGangways}`);
  }

  const any = Object.values(found).some((n) => n > 0);
  const { changedLines, gangways, ...ofThePlan } = found;
  if (!dryRun && any) {
    // Words were taken out of the plan, so its count of removals goes up by
    // one, and the count at this pass's last removal with it. The save of a
    // stored document compares the count with the one its copy was read at
    // (plan-document-write.ts), so it tells that words have gone since and does
    // not store them again. Both right sides read the row as it was. On the row
    // held since lock 1, in this transaction: a pass that fails counts
    // nothing. The plan's revision and its time do not move. The words of
    // a changed line, or of a decision on a gangway, were never the plan's, so
    // where they alone went it is not counted.
    if (Object.values(ofThePlan).some((n) => n > 0)) {
      await tx.update(configurations)
        .set({ removals: sql`${configurations.removals} + 1`, notesRemovedAt: sql`${configurations.removals} + 1` })
        .where(eq(configurations.id, configurationId));
    }
    await tx.insert(generalAuditLog).values({
      actorUserId: null,
      action: "retention.piece_notes_removed",
      targetType: "configuration",
      targetId: configurationId,
      summary: "Planner notes on single pieces removed on the layout's retention date",
      metadata: found,
    });
  }
  return { layouts: any ? 1 : 0, ...ofThePlan, changedLines, gangways };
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
  const limits: Limits = { batch: options.batch ?? PIECE_NOTE_BATCH, writeChars: options.writeChars ?? PIECE_NOTE_WRITE_CHARS };
  const lockTimeoutMs = options.lockTimeoutMs ?? RETENTION_LOCK_TIMEOUT_MS;
  for (const value of [limits.batch, limits.writeChars, lockTimeoutMs]) {
    if (!Number.isInteger(value) || value < 1) throw new RangeError("Batch sizes and the lock timeout are whole numbers, at least one");
  }
  let totals = NO_PIECE_NOTES;
  const failedStates: string[] = [];
  for (const configurationId of layoutIds) {
    let counts: PieceNoteCounts;
    try {
      counts = await db.transaction((tx) => removeLayoutPieceNotes(tx, configurationId, dryRun, limits, lockTimeoutMs));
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
      changedLines: totals.changedLines + counts.changedLines,
      gangways: totals.gangways + counts.gangways,
    };
  }
  return { ...totals, failed: failedStates.length, failedStates };
}
