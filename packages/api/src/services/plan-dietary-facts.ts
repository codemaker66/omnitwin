import { and, eq, gt, notExists, sql, type SQL } from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";
import { SUPPLIER_DIETARY_NEEDS, SupplierDietaryCountsSchema, supplierDietaryNeeds, type SupplierDietaryFacts } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { configurationSheetSnapshots, handoffPacks, sheetLineChanges } from "../db/schema.js";

// ---------------------------------------------------------------------------
// What an approved plan holds of the guests' dietary needs, as far as anybody
// outside the venue may be told of it: six counts, and whether there are words
// beside them.
//
// The words themselves never leave the database for this. Whether there are
// any is asked in SQL, so none can reach a pass, an answer, an error or a log
// line by way of the code that writes for suppliers. The words that count are
// those which can hold an allergy: the plan's own note on allergies, and the
// notes on its chairs and tables. Where two plans are compared, a digest of
// each note's words is asked for instead, which tells whether two are the
// same. It stays in the comparison, as the words stay in the database.
//
// An allergy can stand elsewhere too, in the special instructions, the access
// notes or a seat's name, where nobody expects one. The office is told which
// of those the plan has, before it makes a pass, and again never a word of them.
// It is told too where a line of the sheet was given another note since the
// approval, which is on record beside the plan and never in it.
// ---------------------------------------------------------------------------

const DIETARY = "{instructions,dietary}";
const DIETARY_NOTE = "{instructions,dietary,otherAllergies}";
const KEYS = sql.join(SUPPLIER_DIETARY_NEEDS.map(({ key }) => sql`${key}`), sql`, `);

// In a regular expression of a JSON path \\S is written with two backslashes.
const PIECE_NOTES = '$.floorPlan.objects[*] ? (@.category == "chair" || @.category == "table").note ? (@ like_regex "\\\\S")';
const ROW_NOTES = '$.phases[*].zones[*].rows[*] ? (@.category == "chair" || @.category == "table").notes ? (@ like_regex "\\\\S")';

/** The six counts of a sheet's payload and none of its words, as a JSON
 *  object; null where what stands there is no dietary summary at all. */
export function planDietaryCounts(payload: AnyPgColumn | SQL): SQL {
  return sql`case
    when jsonb_typeof(${payload} #> ${DIETARY}) = 'object' then coalesce((
      select jsonb_object_agg(need.key, need.value) from jsonb_each(${payload} #> ${DIETARY}) as need where need.key in (${KEYS})
    ), '{}'::jsonb)
    when coalesce(jsonb_typeof(${payload} #> ${DIETARY}), 'null') = 'null' then '{}'::jsonb
  end`;
}

/** Whether any of the six counts of a sheet's payload is above nought. */
export function planCountsNeeds(payload: AnyPgColumn | SQL): SQL<boolean> {
  return sql<boolean>`exists (select 1 from jsonb_each(${planDietaryCounts(payload)}) as counted where counted.value <> '0'::jsonb)`;
}

/** A sheet from before the plan was drawn on it has its pieces' notes on its rows alone. */
const notDrawn = (payload: AnyPgColumn | SQL): SQL => sql`coalesce(jsonb_typeof(${payload} -> 'floorPlan'), 'null') = 'null'`;

/** Whether a sheet's payload has words that can hold an allergy. */
export function planHasDietaryNotes(payload: AnyPgColumn | SQL): SQL<boolean> {
  return sql<boolean>`(coalesce(${payload} #>> ${DIETARY_NOTE}, '') ~ '\\S'
    or jsonb_path_exists(${payload}, ${PIECE_NOTES}::jsonpath)
    or (${notDrawn(payload)} and jsonb_path_exists(${payload}, ${ROW_NOTES}::jsonpath)))`;
}

/** Words with every run of blanks made one, and '' for none: two that differ in blanks alone are the same. */
const wordsOf = (text: SQL): SQL => sql`btrim(regexp_replace(coalesce(${text}, ''), '\\s+', ' ', 'g'))`;
const digestOf = (text: SQL): SQL<string | null> => sql<string | null>`encode(sha256(convert_to(nullif(${wordsOf(text)}, ''), 'UTF8')), 'hex')`;

/** A digest of the note on allergies in a plan or in an event's details; null where there is none. */
export const allergyNoteDigest = (from: AnyPgColumn): SQL<string | null> => digestOf(sql`${from} #>> ${DIETARY_NOTE}`);

/** A digest of each note on a sheet's chairs and tables, those that planHasDietaryNotes looks for. */
export function pieceNoteDigests(payload: AnyPgColumn): SQL<readonly string[]> {
  return sql<readonly string[]>`(select coalesce(jsonb_agg(distinct ${digestOf(sql`piece.note #>> '{}'`)}), '[]'::jsonb) from (
    select jsonb_path_query(${payload}, ${PIECE_NOTES}::jsonpath) as note
    union all select jsonb_path_query(${payload}, ${ROW_NOTES}::jsonpath) where ${notDrawn(payload)}
  ) as piece)`;
}

/** Whether an event's details as they stand (configurations.metadata) have needs under dietary needs: a number, or a note. */
export function needsWrittenIn(details: AnyPgColumn): SQL<boolean> {
  return sql<boolean>`(${planCountsNeeds(details)} or coalesce(${details} #>> ${DIETARY_NOTE}, '') ~ '\\S')`;
}

const CHAIRS = '$.floorPlan.objects[*] ? (@.category == "chair")';
const CHAIR_ROWS = '$.phases[*].zones[*].rows[*] ? (@.category == "chair")';
/** A seat's name that says nothing of a guest: its number, or "Chair 12". */
const NUMBERED_SEAT = "^\\s*((chair|seat)\\s*)?([0-9]+|[a-z])?\\s*$";

/** Whether a sheet's payload has words where nobody looks for an allergy, by where they stand. */
export function wordsElsewhereInPlan(payload: AnyPgColumn): Record<"specialInstructions" | "accessNotes" | "seatNames", SQL<boolean>> {
  const has = (path: string): SQL<boolean> => sql<boolean>`coalesce(${payload} #>> ${path}, '') ~ '\\S'`;
  return {
    specialInstructions: has("{instructions,specialInstructions}"),
    accessNotes: has("{instructions,accessNotes}"),
    // The planner offers a piece the name of its model, which is nobody's.
    seatNames: sql<boolean>`exists (select 1 from (
      select chair ->> 'label' as called, chair ->> 'name' as model from jsonb_path_query(${payload}, ${CHAIRS}::jsonpath) as chair
      union all
      select label #>> '{}', chair ->> 'name' from jsonb_path_query(${payload}, ${CHAIR_ROWS}::jsonpath) as chair, jsonb_path_query(chair, '$.labels[*]') as label
    ) as seat where seat.called !~* ${NUMBERED_SEAT} and lower(btrim(seat.called)) is distinct from lower(btrim(seat.model)))`,
  };
}

/**
 * What a layout's Event details have now that they had not when a sheet of it
 * was approved, by where it stands. An approved layout's details can still be
 * changed, and it is never approved again, so no sheet of it will say so.
 * Something taken out is not told: a plan's needs stand until another says less.
 */
export function detailsSincePlan(details: AnyPgColumn, payload: AnyPgColumn): Record<"needsSince" | "specialInstructionsSince" | "accessNotesSince", SQL<boolean>> {
  const words = (from: AnyPgColumn, path: string): SQL => wordsOf(sql`${from} #>> ${path}`);
  const other = (path: string): SQL<boolean> => sql<boolean>`(${words(details, path)} <> '' and ${words(details, path)} <> ${words(payload, path)})`;
  const counted = (from: AnyPgColumn): SQL => sql`(select jsonb_object_agg(need.key, need.value) from jsonb_each(${planDietaryCounts(from)}) as need where need.value <> '0'::jsonb)`;
  return {
    needsSince: sql<boolean>`((${planCountsNeeds(details)} and ${counted(details)} is distinct from ${counted(payload)}) or ${other(DIETARY_NOTE)})`,
    specialInstructionsSince: other("{instructions,specialInstructions}"),
    accessNotesSince: other("{instructions,accessNotes}"),
  };
}

/** Whether a line of an approved sheet has a note for this event that it was given after the approval (change-sheet-line.ts).
 *  One that was put back to the approved words is none: it has them from change 0. */
export async function noteChangedOn(db: Pick<Database, "select">, sheetId: string, eventId: string): Promise<boolean> {
  const later = alias(sheetLineChanges, "later");
  const [row] = await db.select({ id: sheetLineChanges.id })
    .from(sheetLineChanges)
    .where(and(
      eq(sheetLineChanges.snapshotId, sheetId),
      eq(sheetLineChanges.eventId, eventId),
      sql`${sheetLineChanges.note} ~ '\\S'`,
      sql`${sheetLineChanges.noteFrom} is distinct from 0`,
      notExists(db.select({ id: later.id }).from(later).where(and(
        eq(later.snapshotId, sheetLineChanges.snapshotId),
        eq(later.eventId, sheetLineChanges.eventId),
        eq(later.rowKey, sheetLineChanges.rowKey),
        eq(later.noteChanged, true),
        gt(later.number, sheetLineChanges.number),
      ))),
    ))
    .limit(1);
  return row !== undefined;
}

/** A row's counts and its answer about notes as facts, or null where the counts cannot be read. */
export function dietaryFactsOf(row: { readonly counts: unknown; readonly notes: boolean }): SupplierDietaryFacts | null {
  const counts = SupplierDietaryCountsSchema.safeParse(row.counts);
  return counts.success ? { counts: counts.data, notes: row.notes } : null;
}

/** The needs that somebody has by a row's counts ("6 vegetarian"), or null where the counts cannot be read. */
export function dietaryNumbersOf(counts: unknown): readonly string[] | null {
  const facts = dietaryFactsOf({ counts, notes: false });
  return facts === null ? null : supplierDietaryNeeds(facts.counts);
}

/** What the approved plan behind a handoff pack says; null where there is no such pack or its counts cannot be read. */
export async function readPlanDietaryFacts(db: Pick<Database, "select">, handoffPackId: string): Promise<SupplierDietaryFacts | null> {
  const [row] = await db.select({
    counts: planDietaryCounts(configurationSheetSnapshots.payload),
    notes: planHasDietaryNotes(configurationSheetSnapshots.payload),
  })
    .from(handoffPacks)
    .innerJoin(configurationSheetSnapshots, eq(configurationSheetSnapshots.id, handoffPacks.snapshotId))
    .where(eq(handoffPacks.id, handoffPackId))
    .limit(1);
  return row === undefined ? null : dietaryFactsOf(row);
}
