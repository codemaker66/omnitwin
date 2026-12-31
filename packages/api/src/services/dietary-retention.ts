import { and, eq, inArray, isNotNull, ne, not, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { DIETARY_NOTE_RETENTION } from "@omnitwin/types";
import {
  actionLog,
  configurationSheetSnapshots,
  configurations,
  enquiries,
  eventConfigurationLinks,
  events,
  generalAuditLog,
  handoffPacks,
  supplierCoordinationPackItems,
  supplierCoordinationPacks,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { outerColumn } from "../utils/outer-column.js";
import { sqlStateOf } from "./dietary-memory.js";
import {
  NO_PIECE_NOTE_PASS,
  pieceNotesHeld,
  removeLapsedPieceNotes,
  RETENTION_LOCK_TIMEOUT_MS,
  setLockTimeout,
  type PieceNotePass,
  type RetentionTx,
} from "./piece-note-retention.js";
import { dietaryFactsOf, needsWrittenIn, planCountsNeeds, planDietaryCounts, planHasDietaryNotes } from "./plan-dietary-facts.js";
import { DIETARY_LINE, DIETARY_NOTHING_LEFT, DIETARY_WITH_NOTES, dietaryLine } from "./supplier-pass-lines.js";

// ---------------------------------------------------------------------------
// Retention for guests' allergy notes (fix-first item 18).
//
// A layout can carry a free-text note about guests' allergies
// (metadata.instructions.dietary.otherAllergies), and every event sheet
// issued from it keeps a copy (configuration_sheet_snapshots.payload). The
// sheet's PDF is rendered per signed-in request and never stored (PR #130),
// so the payload is the only copy to redact. The note is health information about
// people who never used the product. It is needed to prepare the day and to
// answer questions just after it, and not after that.
//
// The rule:
//   - a layout with a dated event: the note is removed
//     DIETARY_NOTE_DAYS_AFTER_EVENT days after the latest one ends. The date
//     is the later of the events the layout is linked to (or their live
//     bookings) and the live bookings made from the enquiries filed with it.
//     A client's own layout is never linked to an event (routes/events.ts
//     refuses it), so without the bookings the very layouts that show the
//     consent wording kept the note for 24 months (release audit
//     people-privacy-1);
//   - a layout with no dated event: the note is removed
//     DIETARY_NOTE_DAYS_WITHOUT_EVENT days after the layout last changed, the
//     same 24 months the privacy policy gives an enquiry that did not become
//     a booking;
//   - either way, never while an enquiry filed with the layout has a
//     preferred date still ahead or within the after-event period.
// Only the free-text note goes. The counts per diet are not about anyone in
// particular and stay with the layout and its sheets. A planner's note on a
// single piece ("Table 5: nut allergy") goes on the same date, from every
// copy of it (services/piece-note-retention.ts, Blake's decision of
// 19 October 2026).
//
// A caterer's pass holds none of these words, but its line can say that the
// venue has written notes. That goes with them, from every pass made from the
// layout, a replaced or withdrawn one too, once the pass's own sheet has no
// such note left; its counts stay, as the sheet's do. A line from before the
// counts says that the venue has needs on record: it goes where the sheet is
// left with none.
//
// The action log (action_log) is append-only, with this one exception. An
// Event details save logged the note in its payload and inverse, so the log
// kept it with no end date (people-privacy-3). The planner and the log's
// write route now log it blanked (redactAllergyNote in @omnitwin/types), and
// this pass blanks it the same way in any row written before that, whatever
// the layout's dates, because the audit trail never needs it. Only the text
// goes: the row, its intent and the counts stay, and otherAllergiesRedacted:
// true beside the blanked note records that something was removed.
//
// It runs every night in the scheduled cleanup (.github/workflows/cleanup.yml,
// scripts/run-cleanup.ts), because the privacy policy and the planner promise
// the removal, and on demand through POST /admin/cleanup, with a dry run that
// changes nothing (POST /admin/retention/dietary-notes). It is idempotent: a
// note already removed is not touched again, a sheet left by a failed night is
// found again the next, and the layout's updated time is left alone because
// nobody edited it.
//
// A sheet issued before PR #130 may still name the public PDF that was
// pre-rendered for it; that URL is cleared with the note. The stored objects
// themselves go with the one-off purge of the bucket's sheets/ prefix, not
// here, so this pass never touches object storage.
// ---------------------------------------------------------------------------

/** From @omnitwin/types, so the privacy policy and the planner say the same. */
export const DIETARY_NOTE_DAYS_AFTER_EVENT = DIETARY_NOTE_RETENTION.daysAfterEvent;
export const DIETARY_NOTE_DAYS_WITHOUT_EVENT = DIETARY_NOTE_RETENTION.daysWithoutEvent;

const DAY_MS = 24 * 60 * 60 * 1000;
const NOTE_PATH = "{instructions,dietary,otherAllergies}";
const REDACTED_MARK_PATH = "{instructions,dietary,otherAllergiesRedacted}";

export interface DietaryRetentionOptions {
  readonly now?: Date;
  /** Report what would be removed, and remove nothing. */
  readonly dryRun?: boolean;
  /** A statement's longest wait for a row; RETENTION_LOCK_TIMEOUT_MS unless a test sets it. */
  readonly lockTimeoutMs?: number;
}

/** A copy of the guests' allergy note: the layouts', the event sheets' or
 *  the logged changes'; or the word on suppliers' passes that there is one. */
export type AllergyCopy = "layouts" | "sheets" | "actionLog" | "passes";

/** A copy that kept the allergy note this night, the next night tries again. */
export interface AllergyNoteFailure {
  readonly copy: AllergyCopy;
  /** Layouts whose copy kept the note; null for the logged changes, which
   *  go in one statement for every layout. */
  readonly layouts: number | null;
  /** Each failure's SQLSTATE, "unknown" when it carried none. */
  readonly failedStates: readonly string[];
}

export interface DietaryRetentionResult {
  readonly dryRun: boolean;
  /** Layouts whose note was (or would be) removed. */
  readonly layouts: number;
  /** Event sheets whose copy was (or would be) removed. */
  readonly sheets: number;
  /** Action log entries whose copy was (or would be) removed. */
  readonly actionLog: number;
  /** Lines on suppliers' passes that no longer say (or would no longer say) that there are notes. */
  readonly passes: number;
  /** The copies that kept the allergy note; empty on a clean night. */
  readonly allergyFailures: readonly AllergyNoteFailure[];
  /** Planners' notes on single pieces, by where they were copied, and the
   *  layouts whose removal failed (each rolled back alone, tried again the
   *  next night). */
  readonly pieceNotes: PieceNotePass;
}

/** The scheduled job's sentence for each copy that kept the allergy note:
 *  counts, the kind of copy and SQLSTATEs, never a layout or a message. */
export function allergyFailureSentences(result: Pick<DietaryRetentionResult, "allergyFailures">): string[] {
  return result.allergyFailures.map((failure) => {
    const states = [...new Set(failure.failedStates)].join(", ");
    if (failure.copy === "actionLog") return `The logged changes kept their allergy notes (SQLSTATE ${states}); the next night tries them again`;
    const layouts = String(failure.layouts ?? 0);
    if (failure.copy === "passes") return `${layouts} layout(s) kept the word of such notes on their suppliers' passes (SQLSTATE ${states}); the next night tries them again`;
    return failure.copy === "layouts"
      ? `${layouts} layout(s) kept their allergy note (SQLSTATE ${states}); the next night tries them again`
      : `${layouts} layout(s) kept the allergy note on their event sheets (SQLSTATE ${states}); the next night tries them again`;
  });
}

type NoteColumn =
  | typeof configurations.metadata
  | typeof configurationSheetSnapshots.payload
  | typeof actionLog.payload
  | typeof actionLog.inverse;

function hasNote(column: NoteColumn): SQL {
  return sql`coalesce(${column} #>> ${NOTE_PATH}, '') <> ''`;
}

/** A logged payload or inverse with its note blanked and the removal
 *  recorded, or as it is when it holds none (a null inverse included). */
function redactedEntry(column: typeof actionLog.payload | typeof actionLog.inverse): SQL {
  return sql`case when ${hasNote(column)}
    then jsonb_set(jsonb_set(${column}, ${NOTE_PATH}, '""'::jsonb), ${REDACTED_MARK_PATH}, 'true'::jsonb)
    else ${column} end`;
}

/** A line on a supplier's pass that says there are notes, or one that says
 *  only that there are needs, where neither the pass's own sheet nor the
 *  event's details count any. */
function speaksOfNotes(sourceRef: AnyPgColumn | SQL, payload: AnyPgColumn | SQL, details: AnyPgColumn | SQL): SQL {
  return sql`(${sourceRef} like ${`${DIETARY_WITH_NOTES}#%`}
    or (${sourceRef} = ${DIETARY_LINE.sourceRef} and not ${planCountsNeeds(payload)} and not ${planCountsNeeds(details)}))`;
}

/** A layout whose notes have outlived their purpose, and whether its own copy
 *  of the allergy note, its event sheets' copies, and the word of it on its
 *  suppliers' passes are still there. */
interface LapsedLayout {
  readonly id: string;
  readonly layouts: boolean;
  readonly sheets: boolean;
  readonly passes: boolean;
}

/** The layouts whose notes have outlived their purpose at `now` and that
 *  still hold one: the allergy note, or a piece's note in any of its copies,
 *  or a pass that still says there are such notes. */
async function lapsedLayouts(db: Database, now: Date): Promise<readonly LapsedLayout[]> {
  const afterEvent = new Date(now.getTime() - DIETARY_NOTE_DAYS_AFTER_EVENT * DAY_MS);
  const withoutEvent = new Date(now.getTime() - DIETARY_NOTE_DAYS_WITHOUT_EVENT * DAY_MS);
  // The latest event the layout is for: the events it is linked to (each at
  // the later of its own end and its live bookings', in case its dates lag a
  // move), and the live bookings made from the enquiries filed with it, at
  // the later of the booking's end and its event's. greatest() and max()
  // skip the missing ones. Tables inside these subqueries are aliased, so
  // each column binds to the table meant, not the nearest with that name.
  const liveBookingEnd = sql`(select max(live."ends_at") from "bookings" as live
    where live."event_id" = ${outerColumn(events.id)} and live."deleted_at" is null
      and live."status" = 'active' and live."kind" in ('hold', 'ink'))`;
  const linkedEventEnd = sql`(
    select max(greatest(coalesce(${events.endsAt}, ${events.startsAt}), ${liveBookingEnd}))
    from ${eventConfigurationLinks}
    join ${events} on ${events.id} = ${eventConfigurationLinks.eventId}
    where ${eventConfigurationLinks.configurationId} = ${outerColumn(configurations.id)}
      and ${events.deletedAt} is null
  )`;
  const enquiryBookingEnd = sql`(
    select max(greatest(booked."ends_at", coalesce(bound."ends_at", bound."starts_at")))
    from "enquiries" as asked
    join "bookings" as booked on booked."enquiry_id" = asked."id"
      and booked."deleted_at" is null and booked."status" = 'active' and booked."kind" in ('hold', 'ink')
    left join "events" as bound on bound."id" = booked."event_id" and bound."deleted_at" is null
    where asked."configuration_id" = ${outerColumn(configurations.id)}
  )`;
  const latestEventEnd = sql`greatest(${linkedEventEnd}, ${enquiryBookingEnd})`;
  // An enquiry filed with this layout whose preferred date is still ahead, or
  // within the after-event period, means the layout is being planned for a
  // day that has not yet happened (a layout reused for next year's dinner,
  // or a wedding enquired about two years out). Its note is for that day and
  // stays, whatever older events the layout is linked to.
  const afterEventDay = afterEvent.toISOString().slice(0, 10);
  const upcomingEnquiry = sql`exists (
    select 1 from ${enquiries}
    where ${enquiries.configurationId} = ${outerColumn(configurations.id)}
      and ${enquiries.preferredDate} >= ${afterEventDay}::date
  )`;
  const onSheets = sql`exists (
    select 1 from ${configurationSheetSnapshots}
    where ${configurationSheetSnapshots.configurationId} = ${outerColumn(configurations.id)}
      and ${hasNote(configurationSheetSnapshots.payload)}
  )`;
  const onPasses = sql`exists (
    select 1 from ${handoffPacks} as compiled
    join ${configurationSheetSnapshots} as sheet on sheet."id" = compiled."snapshot_id"
    join ${supplierCoordinationPacks} as pass on pass."handoff_pack_id" = compiled."id"
    join ${supplierCoordinationPackItems} as line on line."pack_id" = pass."id"
    where compiled."config_id" = ${outerColumn(configurations.id)}
      and ${speaksOfNotes(sql`line."source_ref"`, sql`sheet."payload"`, outerColumn(configurations.metadata))}
  )`;
  return await db
    .select({
      id: configurations.id,
      layouts: sql<boolean>`${hasNote(configurations.metadata)}`,
      sheets: sql<boolean>`${onSheets}`,
      passes: sql<boolean>`${onPasses}`,
    })
    .from(configurations)
    .where(and(
      sql`(
        (${latestEventEnd} is not null and ${latestEventEnd} < ${afterEvent})
        or (${latestEventEnd} is null and ${configurations.updatedAt} < ${withoutEvent})
      )`,
      sql`not ${upcomingEnquiry}`,
      sql`(
        ${hasNote(configurations.metadata)}
        or ${onSheets}
        or ${pieceNotesHeld(configurations.id)}
        or ${onPasses}
      )`,
    ));
}

/** The retention pass could not run (the lapsed layouts could not be
 *  listed). Carries the SQLSTATE and nothing else: the database's own error
 *  can quote the failing row ("Failing row contains …"), note included, and
 *  the nightly job's log is public with the repository. A copy that fails is
 *  no such error: it is in the result's allergyFailures. */
export class DietaryRetentionError extends Error {
  readonly sqlState: string | null;
  constructor(cause: unknown) {
    const sqlState = sqlStateOf(cause);
    super(`Allergy note retention pass failed${sqlState === null ? "" : ` (SQLSTATE ${sqlState})`}`);
    this.name = "DietaryRetentionError";
    this.sqlState = sqlState;
  }
}

export async function removeLapsedDietaryNotes(
  db: Database,
  options: DietaryRetentionOptions = {},
): Promise<DietaryRetentionResult> {
  try {
    return await removeLapsed(db, options);
  } catch (error) {
    throw new DietaryRetentionError(error);
  }
}

async function removeLapsed(db: Database, options: DietaryRetentionOptions): Promise<DietaryRetentionResult> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? false;
  const lockTimeoutMs = options.lockTimeoutMs ?? RETENTION_LOCK_TIMEOUT_MS;
  const lapsed = await lapsedLayouts(db, now);
  const ids = lapsed.map((layout) => layout.id);
  // Every logged copy, whatever its layout's dates.
  const loggedCopies = or(hasNote(actionLog.payload), hasNote(actionLog.inverse));

  // The guests' allergy note first: three statements, whatever the piece
  // notes then take. The piece notes go from the same layouts, the list taken
  // above before anything was removed. Each statement runs in a transaction
  // of its own with the pass's lock timeout. When the layouts' or the sheets'
  // statement fails (a row held past the timeout, a deadlock, a row refused),
  // it runs again one layout at a time, so a held or refused row keeps only
  // its own layout's copy; each layout that fails then is counted, recorded
  // in the audit log, and tried again the next night. The logged changes'
  // statement stays whole: only this removal holds those rows, and, for a
  // moment, the sweep that deletes an abandoned preview together with its
  // log. Whatever fails, the rest runs, and the result says what failed.
  const allergyFailures: AllergyNoteFailure[] = [];
  const attempt = async (run: (tx: RetentionTx) => Promise<number>): Promise<{ readonly count: number } | { readonly sqlState: string }> => {
    try {
      return { count: await db.transaction(async (tx) => {
        await setLockTimeout(tx, lockTimeoutMs);
        return await run(tx);
      }) };
    } catch (error) {
      return { sqlState: sqlStateOf(error) ?? "unknown" };
    }
  };
  /** One copy for all the lapsed layouts in one statement, or, when that
   *  fails, one layout at a time. */
  const eachLayout = async (copy: "layouts" | "sheets" | "passes", run: (tx: RetentionTx, layoutIds: readonly string[]) => Promise<number>): Promise<number> => {
    if (ids.length === 0) return 0;
    const all = await attempt((tx) => run(tx, ids));
    if ("count" in all) return all.count;
    let count = 0;
    const failedStates: string[] = [];
    // Only the layouts that held this copy when they were listed. A cause common
    // to all (a lock on the table) stops the statement of a layout without the
    // note too, and that layout kept nothing.
    for (const { id: layoutId } of lapsed.filter((layout) => layout[copy])) {
      const one = await attempt((tx) => run(tx, [layoutId]));
      if ("count" in one) {
        count += one.count;
        continue;
      }
      failedStates.push(one.sqlState);
      if (!dryRun) await recordAllergyFailure(db, layoutId, copy, one.sqlState);
    }
    if (failedStates.length > 0) allergyFailures.push({ copy, layouts: failedStates.length, failedStates });
    return count;
  };

  const layouts = await eachLayout("layouts", async (tx, layoutIds) => {
    const due = and(inArray(configurations.id, [...layoutIds]), isNotNull(configurations.metadata), hasNote(configurations.metadata));
    return (dryRun
      ? await tx.select({ id: configurations.id }).from(configurations).where(due)
      : await tx.update(configurations)
        .set({ metadata: sql`jsonb_set(${configurations.metadata}, ${NOTE_PATH}, '""'::jsonb)` })
        .where(due)
        .returning({ id: configurations.id })).length;
  });

  const sheets = await eachLayout("sheets", async (tx, layoutIds) => {
    const due = and(inArray(configurationSheetSnapshots.configurationId, [...layoutIds]), hasNote(configurationSheetSnapshots.payload));
    return (dryRun
      ? await tx.select({ id: configurationSheetSnapshots.id }).from(configurationSheetSnapshots).where(due)
      : await tx.update(configurationSheetSnapshots)
        .set({
          payload: sql`jsonb_set(${configurationSheetSnapshots.payload}, ${NOTE_PATH}, '""'::jsonb)`,
          // A legacy row's public PDF address goes with the note; the sheet
          // renders again, without it, when someone signed in next opens it.
          pdfUrl: null,
        })
        .where(due)
        .returning({ id: configurationSheetSnapshots.id })).length;
  });

  const logged = await attempt(async (tx) => (dryRun
    ? await tx.select({ id: actionLog.id }).from(actionLog).where(loggedCopies)
    : await tx.update(actionLog)
      .set({ payload: redactedEntry(actionLog.payload), inverse: redactedEntry(actionLog.inverse) })
      .where(loggedCopies)
      .returning({ id: actionLog.id })).length);
  if (!("count" in logged)) allergyFailures.push({ copy: "actionLog", layouts: null, failedStates: [logged.sqlState] });

  const pieceNotes = await pieceNotesOf(db, ids, dryRun, lockTimeoutMs);
  // Last, because a note on a chair or a table counts too: a pass goes on
  // saying that there are notes for as long as its own sheet still has one.
  const passes = lapsed.some((layout) => layout.passes) ? await eachLayout("passes", (tx, layoutIds) => forgetNotesOnPasses(tx, layoutIds, dryRun)) : 0;
  return { dryRun, layouts, sheets, actionLog: "count" in logged ? logged.count : 0, passes, allergyFailures, pieceNotes };
}

/** The lines on these layouts' passes, live or not, written again from what
 *  is left on the sheet that each was made from. A dry run, which has removed
 *  nothing, counts the lines that the notes' removal would leave to write. */
async function forgetNotesOnPasses(tx: RetentionTx, layoutIds: readonly string[], dryRun: boolean): Promise<number> {
  const due = await tx.select({
    id: supplierCoordinationPackItems.id,
    sourceRef: supplierCoordinationPackItems.sourceRef,
    counts: planDietaryCounts(configurationSheetSnapshots.payload),
  })
    .from(supplierCoordinationPackItems)
    .innerJoin(supplierCoordinationPacks, eq(supplierCoordinationPacks.id, supplierCoordinationPackItems.packId))
    .innerJoin(handoffPacks, eq(handoffPacks.id, supplierCoordinationPacks.handoffPackId))
    .innerJoin(configurationSheetSnapshots, eq(configurationSheetSnapshots.id, handoffPacks.snapshotId))
    .innerJoin(configurations, eq(configurations.id, handoffPacks.configId))
    .where(and(
      inArray(handoffPacks.configId, [...layoutIds]),
      speaksOfNotes(supplierCoordinationPackItems.sourceRef, configurationSheetSnapshots.payload, configurations.metadata),
      dryRun ? undefined : and(
        not(planHasDietaryNotes(configurationSheetSnapshots.payload)),
        // A line that says only that there are needs can be of those in the event's details.
        or(ne(supplierCoordinationPackItems.sourceRef, DIETARY_LINE.sourceRef), not(needsWrittenIn(configurations.metadata))),
      ),
    ));
  let count = 0;
  for (const line of due) {
    const facts = dietaryFactsOf({ counts: line.counts, notes: false });
    if (facts === null || line.sourceRef === null) continue;
    const { detail, sourceRef: written } = dietaryLine(facts);
    const sourceRef = line.sourceRef === DIETARY_LINE.sourceRef ? DIETARY_NOTHING_LEFT : written;
    // Only a line that still stands as it was read: another run may have written it meanwhile.
    count += dryRun ? 1 : (await tx.update(supplierCoordinationPackItems).set({ detail, sourceRef })
      .where(and(eq(supplierCoordinationPackItems.id, line.id), eq(supplierCoordinationPackItems.sourceRef, line.sourceRef)))
      .returning({ id: supplierCoordinationPackItems.id })).length;
  }
  return count;
}

/** A layout whose copy kept the allergy note, in the audit log, written after
 *  its rollback and outside it: the layout as the target, the copy and its
 *  SQLSTATE, nothing else. A row that cannot be written either is no second
 *  failure: the result already counts the layout. */
async function recordAllergyFailure(db: Database, configurationId: string, copy: AllergyCopy, sqlState: string): Promise<void> {
  try {
    await db.insert(generalAuditLog).values({
      actorUserId: null,
      action: "retention.allergy_note_failed",
      targetType: "configuration",
      targetId: configurationId,
      summary: "The guests' allergy note could not be removed from one copy on the layout's retention date; the next pass tries again",
      metadata: { copy, sqlState },
    });
  } catch {
    // Counted already; nothing more to do here.
  }
}

/** The lapsed layouts' piece notes. A layout whose removal fails is counted
 *  and the pass goes on (removeLapsedPieceNotes never throws for one). */
async function pieceNotesOf(db: Database, ids: readonly string[], dryRun: boolean, lockTimeoutMs: number): Promise<PieceNotePass> {
  return ids.length === 0 ? NO_PIECE_NOTE_PASS : await removeLapsedPieceNotes(db, ids, dryRun, { lockTimeoutMs });
}
