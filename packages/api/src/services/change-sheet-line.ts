import { createHash } from "node:crypto";
import { and, asc, eq, inArray, isNull, lte, notExists, sql } from "drizzle-orm";
import {
  SHEET_LINE_REFUSALS,
  lineChangeWords,
  lineNumberWords,
  sheetLineSource,
  toEventPlanAudienceRole,
  type ChangeSheetLine,
  type HallkeeperSheetV2,
  type LineChangedSince,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import {
  configurationSheetSnapshots,
  configurations,
  eventPlanChangeAcknowledgements,
  eventPlanChanges,
  events,
  sheetLineChanges,
} from "../db/schema.js";
import { tickTurnKey } from "../lib/hallkeeper-progress.js";
import { lineOf, lineStateOf, noteFromOf, type LineChangeRecord } from "../lib/sheet-line-changes.js";
import { clipName } from "../utils/clip-name.js";
import { dropUnreadBells } from "./booking-move-feed.js";
import { recordEventPlanChange } from "./event-plan-lifecycle.js";
import { eventsGoingAhead, linkedEventIds } from "./hallkeeper-sheet-v2-data.js";
import { approvedSheet, changesOnRecord, versionInForce } from "./sheet-line-changes.js";

// ---------------------------------------------------------------------------
// One line of an approved sheet, changed by the venue
//
// Puts a change on record and tells the floor of it, in one transaction, and
// touches nothing of the plan: no layout, piece, approved sheet, version or
// hash. The change is laid over the approved sheet when that is read
// (services/sheet-line-changes.ts).
//
// It takes the turn that a check of the same line takes, then the event, then
// looks at the layout, which is the order those writes keep too. Holding the
// event also puts the changes of its sheets one after the other, so their
// numbers have no gap.
// ---------------------------------------------------------------------------

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export interface ChangeLineInput {
  readonly configId: string;
  readonly venueId: string;
  readonly actor: { readonly id: string; readonly role: string; readonly name: string };
  readonly pressKey: string;
  readonly change: ChangeSheetLine;
}

export type ChangeLineOutcome =
  | { readonly kind: "made"; readonly replay: boolean; readonly number: number }
  | { readonly kind: "refused"; readonly status: 409 | 422; readonly body: { readonly error: string; readonly code: string; readonly details?: LineChangedSince | { readonly version: number } } };

function refused(status: 409 | 422, code: string, error: string, details?: LineChangedSince | { readonly version: number }): ChangeLineOutcome {
  return { kind: "refused", status, body: { error, code, ...(details === undefined ? {} : { details }) } };
}

/** A note as it is kept: one line of words, as the planner's own notes are. */
function noteWords(note: string): string {
  return note.replace(/\s+/gu, " ").trim();
}

/**
 * Changes one line of the approved sheet in force, for one event, or says why
 * not. The same press sent twice makes one change and is answered twice.
 */
export async function changeSheetLine(db: Database, input: ChangeLineInput): Promise<ChangeLineOutcome> {
  const { venueId, actor, pressKey } = input;
  // An address or a page may write an id in capitals; the database never does.
  const configId = input.configId.toLowerCase();
  const change = { ...input.change, forEvent: input.change.forEvent.toLowerCase() };
  const note = change.note === undefined ? undefined : noteWords(change.note);
  const why = noteWords(change.why ?? "") === "" ? null : (change.why ?? "").trim();
  return db.transaction(async (tx): Promise<ChangeLineOutcome> => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${tickTurnKey({ configId, eventId: change.forEvent, rowKey: change.rowKey })}, 0))`);
    const [event] = await tx.select({ venueId: events.venueId }).from(events).where(eq(events.id, change.forEvent)).for("no key update");

    const [pressed] = await tx.select({
      configurationId: sheetLineChanges.configurationId,
      eventId: sheetLineChanges.eventId,
      rowKey: sheetLineChanges.rowKey,
      number: sheetLineChanges.number,
      nowQuantity: sheetLineChanges.nowQuantity,
      noteChanged: sheetLineChanges.noteChanged,
      note: sheetLineChanges.note,
      why: sheetLineChanges.why,
      wordsRemovedAt: sheetLineChanges.wordsRemovedAt,
      changedBy: sheetLineChanges.changedBy,
      snapshotId: sheetLineChanges.snapshotId,
      version: configurationSheetSnapshots.version,
    })
      .from(sheetLineChanges)
      .innerJoin(configurationSheetSnapshots, eq(configurationSheetSnapshots.id, sheetLineChanges.snapshotId))
      .where(and(eq(sheetLineChanges.venueId, venueId), eq(sheetLineChanges.pressKey, pressKey)))
      .limit(1);
    if (pressed !== undefined) {
      // Words removed since cannot be compared.
      const same = pressed.configurationId === configId && pressed.eventId === change.forEvent
        && pressed.rowKey === change.rowKey && pressed.version === change.version && pressed.changedBy === actor.id
        && pressed.nowQuantity === change.quantity
        && (pressed.wordsRemovedAt !== null || noteWords(pressed.why ?? "") === noteWords(why ?? ""))
        && (pressed.noteChanged
          ? note !== undefined && (pressed.note === null || noteWords(pressed.note) === note)
          : note === undefined || await wasItsNote(tx, pressed, note));
      return same
        ? { kind: "made", replay: true, number: pressed.number }
        : refused(409, SHEET_LINE_REFUSALS.keyReused, "This press already made another change. Read the sheet again before you change this line.");
    }

    // Held until this is written, so that a version approved in the same moment comes before it or after it, never between.
    const [layout] = await tx.select({ id: configurations.id })
      .from(configurations)
      .where(and(eq(configurations.id, configId), eq(configurations.venueId, venueId), isNull(configurations.deletedAt)))
      .limit(1)
      .for("share");
    const version = layout === undefined ? null : await versionInForce(tx, configId);
    if (version === null) {
      return refused(409, SHEET_LINE_REFUSALS.notApproved, "This sheet is not approved any more, so a line of it cannot be changed. Nothing was changed.");
    }
    if (version.version !== change.version) {
      return refused(409, SHEET_LINE_REFUSALS.newerVersion, `Version ${String(version.version)} is in force now. Nothing was changed. Read the sheet again.`, { version: version.version });
    }
    // A layout can be lent to another venue's event: that one is theirs to be told of.
    if (event?.venueId !== venueId || !(await eventsGoingAhead(tx, await linkedEventIds(tx, configId))).includes(change.forEvent)) {
      return refused(409, SHEET_LINE_REFUSALS.eventNotServed, "The event is not going ahead, or no longer uses this layout. Nothing was changed.");
    }
    const sheet = await approvedSheet(tx, version.snapshotId);
    const line = sheet === null ? undefined : lineOf(sheet, change.rowKey);
    if (sheet === null || line === undefined) {
      return refused(422, SHEET_LINE_REFUSALS.noSuchLine, "This sheet has no such line. Nothing was changed. Read the sheet again.");
    }

    const made = (await changesOnRecord(tx, configId, change.forEvent)).filter((row) => row.snapshotId === version.snapshotId);
    const says = lineStateOf(sheet, line.row, made);
    if (says.last !== change.read) {
      const last = made.find((earlier) => earlier.number === says.last);
      // Read further than there is: a page of another sheet. It is told what the line says, as approved.
      if (last === undefined) return refused(422, SHEET_LINE_REFUSALS.noSuchLine, "This line does not read as your page has it. Nothing was changed. Read the sheet again.");
      return refused(
        409, SHEET_LINE_REFUSALS.changedSince,
        `${last.by ?? "Somebody"} changed ${last.rowKey === change.rowKey ? "this line" : "the note on this line"} after you read it. It says ${lineNumberWords(says.quantity)} now. Nothing of yours was changed.`,
        { quantity: says.quantity, note: says.note ?? "", by: last.by, at: last.at.toISOString(), last: last.number },
      );
    }
    const noteChanged = note !== undefined && note !== noteWords(says.note ?? "");
    if (!noteChanged && change.quantity === says.quantity) {
      return refused(422, SHEET_LINE_REFUSALS.changesNothing, `This line says ${lineNumberWords(says.quantity)} already. Nothing was changed.`);
    }

    const number = made.length + 1;
    const newNote = noteChanged ? (note === noteWords(line.row.notes) ? line.row.notes : note) : null;
    const feedChangeId = await tellTheFloor(tx, {
      configId, venueId, eventId: change.forEvent, actor, sheet, line: { rowKey: change.rowKey, name: line.row.name, zone: line.zone },
      version: version.version, snapshotId: version.snapshotId, made, was: says.quantity, now: change.quantity, noteChanged,
    });
    await tx.insert(sheetLineChanges).values({
      venueId,
      configurationId: configId,
      snapshotId: version.snapshotId,
      eventId: change.forEvent,
      number,
      rowKey: change.rowKey,
      wasQuantity: says.quantity,
      nowQuantity: change.quantity,
      noteChanged,
      note: newNote,
      noteFrom: newNote === null ? says.noteFrom : noteFromOf(sheet, made, change.rowKey, newNote, number),
      why,
      changedBy: actor.id,
      pressKey,
      feedChangeId,
    });
    return { kind: "made", replay: false, number };
  });
}

/** Whether the note that a press sent, and that changed nothing, was the line's when it was pressed: then the press is the same one. Words removed since cannot be compared. */
async function wasItsNote(tx: Transaction, pressed: { readonly configurationId: string; readonly eventId: string; readonly snapshotId: string; readonly rowKey: string; readonly number: number }, note: string): Promise<boolean> {
  const sheet = await approvedSheet(tx, pressed.snapshotId);
  const line = sheet === null ? undefined : lineOf(sheet, pressed.rowKey);
  if (sheet === null || line === undefined) return false;
  const made = (await changesOnRecord(tx, pressed.configurationId, pressed.eventId))
    .filter((change) => change.snapshotId === pressed.snapshotId && change.number < pressed.number);
  const then = lineStateOf(sheet, line.row, made).note;
  return then === null || noteWords(then) === note;
}

/** Somebody at the venue has seen, on another plan of the room, that it does not have these changes. */
export async function lookedAtLineChanges(db: Database, input: { readonly venueId: string; readonly snapshotId: string; readonly eventId: string; readonly last: number; readonly by: string }): Promise<void> {
  await db.update(sheetLineChanges)
    .set({ lookedAt: sql`clock_timestamp()`, lookedBy: input.by })
    .where(and(
      eq(sheetLineChanges.venueId, input.venueId),
      eq(sheetLineChanges.snapshotId, input.snapshotId),
      eq(sheetLineChanges.eventId, input.eventId),
      lte(sheetLineChanges.number, input.last),
      isNull(sheetLineChanges.lookedAt),
    ));
}

// -------------------------------------------------------- telling the floor --
//
// A change goes into its event's own list of changes, for the floor to
// acknowledge once, as a move in the Diary does (booking-move-feed.ts). A line
// changed again before anybody has acknowledged the last change is one thing
// to look at, not two: the earlier entry stays as history that nobody need
// acknowledge, and the new one says what the line said when the floor last
// knew it, and what it says now.
//
// The entry never repeats a note or a reason: either can be about somebody's
// health, and the list is read by more people than the sheet is. It says that
// the note was changed, and leads to it.
// ---------------------------------------------------------------------------

/** What names one line of one layout in the event's list: the same for each of its changes, and nothing to read. */
export function lineSourceId(configId: string, rowKey: string): string {
  return sheetLineSource(createHash("sha256").update(`${configId.toLowerCase()}:${rowKey}`, "utf8").digest("hex").slice(0, 40));
}

interface TellInput {
  readonly configId: string;
  readonly venueId: string;
  readonly eventId: string;
  readonly actor: ChangeLineInput["actor"];
  readonly sheet: HallkeeperSheetV2;
  readonly line: { readonly rowKey: string; readonly name: string; readonly zone: string };
  readonly version: number;
  readonly snapshotId: string;
  readonly made: readonly LineChangeRecord[];
  readonly was: number;
  readonly now: number;
  readonly noteChanged: boolean;
}

/** "13 × 6ft Round Table", as the sheet's line reads. */
function amountWords(quantity: number, name: string): string {
  return quantity === 0 ? `${name}: ${lineNumberWords(0)}` : `${String(quantity)} × ${name}`;
}

/** Puts the change in the event's list and answers its id. */
async function tellTheFloor(tx: Transaction, input: TellInput): Promise<string> {
  const sourceId = lineSourceId(input.configId, input.line.rowKey);
  // Held: a "Got it" pressed in the same moment is there already, or waits for this and finds its entry replaced.
  const candidates = await tx.select({ id: eventPlanChanges.id })
    .from(eventPlanChanges)
    .where(and(
      eq(eventPlanChanges.venueId, input.venueId),
      eq(eventPlanChanges.eventId, input.eventId),
      eq(eventPlanChanges.sourceKind, "event"),
      eq(eventPlanChanges.sourceId, sourceId),
      eq(eventPlanChanges.requiresHallkeeperAcknowledgement, true),
      notExists(tx.select({ id: eventPlanChangeAcknowledgements.id })
        .from(eventPlanChangeAcknowledgements)
        .where(eq(eventPlanChangeAcknowledgements.changeId, eventPlanChanges.id))),
    ))
    .orderBy(asc(eventPlanChanges.createdAt), asc(eventPlanChanges.id))
    .for("update");
  const candidateIds = candidates.map((row) => row.id);
  const acknowledged = new Set(candidateIds.length === 0 ? [] : (await tx.select({ changeId: eventPlanChangeAcknowledgements.changeId })
    .from(eventPlanChangeAcknowledgements)
    .where(inArray(eventPlanChangeAcknowledgements.changeId, candidateIds))).map((row) => row.changeId));
  const waiting = candidateIds.filter((id) => !acknowledged.has(id));

  // Where anything waits, the floor last knew the line as the last change it
  // acknowledged left it, or as it was approved: each entry was folded into the
  // one after it, so the one that waits stands for all of them since.
  const own = input.made.filter((change) => change.rowKey === input.line.rowKey);
  const seen = waiting.length === 0 ? [] : await tx.select({ number: sheetLineChanges.number })
    .from(sheetLineChanges)
    .innerJoin(eventPlanChangeAcknowledgements, eq(eventPlanChangeAcknowledgements.changeId, sheetLineChanges.feedChangeId))
    .where(and(eq(sheetLineChanges.snapshotId, input.snapshotId), eq(sheetLineChanges.eventId, input.eventId), eq(sheetLineChanges.rowKey, input.line.rowKey)));
  const lastSeen = Math.max(0, ...seen.map((change) => change.number));
  const unseen = waiting.length === 0 ? [] : own.filter((change) => change.number > lastSeen);
  const known = unseen[0]?.wasQuantity ?? input.was;
  const noteChanged = input.noteChanged || unseen.some((change) => change.noteChanged);

  if (waiting.length > 0) {
    await tx.update(eventPlanChanges)
      .set({ requiresHallkeeperAcknowledgement: false, riskLevel: "info" })
      .where(inArray(eventPlanChanges.id, waiting));
    await dropUnreadBells(tx, waiting);
  }

  const room = input.sheet.space.name;
  const words = known === input.now
    ? `${input.line.name}, ${input.line.zone}: ${noteChanged ? "the note was changed." : `${lineNumberWords(input.now)} again. It said ${lineNumberWords(input.was)} for a while.`}`
    : lineChangeWords({ name: input.line.name, place: input.line.zone, wasQuantity: known, nowQuantity: input.now, ...(noteChanged ? { note: { was: null, now: null } } : {}) });
  const entry = await recordEventPlanChange(tx, {
    eventId: input.eventId,
    venueId: input.venueId,
    configurationId: input.configId,
    actorUserId: input.actor.id,
    actorRole: toEventPlanAudienceRole(input.actor.role),
    actorLabel: input.actor.name.trim() === "" ? "The office" : clipName(input.actor.name.trim()),
    sourceKind: "event",
    sourceId,
    title: "One line of the setup sheet changed",
    summary: `${words} ${room}, version ${String(input.version)} of the sheet.`.slice(0, 1000),
    beforeSummary: known === input.now ? null : amountWords(known, input.line.name),
    afterSummary: known === input.now ? null : amountWords(input.now, input.line.name),
    affectedSurfaces: ["furniture"],
    audienceRoles: ["staff", "hallkeeper"],
    riskLevel: "attention",
    requiresHallkeeperAcknowledgement: true,
    actionPath: `/ops/events/${input.eventId}`,
  });
  return entry.id;
}
