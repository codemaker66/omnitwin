import { and, asc, desc, eq, isNotNull, isNull, ne, type SQL } from "drizzle-orm";
import type { HallkeeperSheetV2, OtherPlanChanges } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { configurationSheetSnapshots, configurations, sheetLineChanges, users } from "../db/schema.js";
import { changesOnOtherPlan, type ChangesHeld, type LineChangeRecord, type LineChangesMade, type OtherPlanRecord } from "../lib/sheet-line-changes.js";
import { parseHallkeeperSnapshotPayload } from "./layout-coordinate-space.js";

// ---------------------------------------------------------------------------
// The lines of an approved sheet that the venue changed, as they are read
//
// Every reader of a sheet gets its changes here, and lays them over it with
// lib/sheet-line-changes.ts. The one write is services/change-sheet-line.ts.
// ---------------------------------------------------------------------------

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Connection = Database | Transaction;

/** The approved version a sheet is read as. */
export interface VersionRead { readonly snapshotId: string; readonly version: number }

export interface RecordRow extends OtherPlanRecord {
  readonly snapshotId: string;
  readonly planName: string;
}

/** The changes of these sheets, by when each was approved and then in their order. */
async function recordsOf(db: Connection, where: SQL | undefined): Promise<readonly RecordRow[]> {
  const rows = await db.select({
    snapshotId: sheetLineChanges.snapshotId,
    planName: configurations.name,
    number: sheetLineChanges.number,
    rowKey: sheetLineChanges.rowKey,
    wasQuantity: sheetLineChanges.wasQuantity,
    nowQuantity: sheetLineChanges.nowQuantity,
    noteChanged: sheetLineChanges.noteChanged,
    note: sheetLineChanges.note,
    noteFrom: sheetLineChanges.noteFrom,
    why: sheetLineChanges.why,
    byId: sheetLineChanges.changedBy,
    byName: users.name,
    byDisplayName: users.displayName,
    at: sheetLineChanges.changedAt,
    pressKey: sheetLineChanges.pressKey,
    lookedAt: sheetLineChanges.lookedAt,
  })
    .from(sheetLineChanges)
    .innerJoin(configurationSheetSnapshots, eq(configurationSheetSnapshots.id, sheetLineChanges.snapshotId))
    .innerJoin(configurations, eq(configurations.id, sheetLineChanges.configurationId))
    .leftJoin(users, eq(users.id, sheetLineChanges.changedBy))
    .where(where)
    .orderBy(asc(configurationSheetSnapshots.approvedAt), asc(sheetLineChanges.snapshotId), asc(sheetLineChanges.number));
  return rows.map(({ byName, byDisplayName, ...row }) => ({ ...row, by: nameOf(byDisplayName) ?? nameOf(byName) }));
}

/** A layout's changes for one event, by version and then in their order. */
export function changesOnRecord(db: Connection, configId: string, eventId: string): Promise<readonly RecordRow[]> {
  return recordsOf(db, and(eq(sheetLineChanges.configurationId, configId), eq(sheetLineChanges.eventId, eventId)));
}

function nameOf(name: string | null): string | null {
  return name === null || name.trim() === "" ? null : name.trim();
}

/**
 * The approved version a layout's sheet is served from, or null: the layout is
 * not approved, is deleted, or its approval and its newest approved version do
 * not belong together. The sheet's own rule (hallkeeper-sheet-v2-data.ts
 * loadLatestApprovedSnapshot), for whoever needs only to know which it is.
 */
export async function versionInForce(db: Connection, configId: string): Promise<VersionRead | null> {
  const [row] = await db.select({
    snapshotId: configurationSheetSnapshots.id,
    version: configurationSheetSnapshots.version,
    approvedAt: configurationSheetSnapshots.approvedAt,
    layoutApprovedAt: configurations.approvedAt,
  })
    .from(configurationSheetSnapshots)
    .innerJoin(configurations, eq(configurations.id, configurationSheetSnapshots.configurationId))
    .where(and(
      eq(configurationSheetSnapshots.configurationId, configId),
      isNotNull(configurationSheetSnapshots.approvedAt),
      eq(configurations.reviewStatus, "approved"),
      isNull(configurations.deletedAt),
    ))
    .orderBy(desc(configurationSheetSnapshots.version))
    .limit(1);
  if (row === undefined || row.layoutApprovedAt === null || row.approvedAt?.getTime() !== row.layoutApprovedAt.getTime()) return null;
  return { snapshotId: row.snapshotId, version: row.version };
}

/** The changes a layout's checks are read with: those of the version in force, for one event. None without either. */
export async function changesInForce(db: Connection, configId: string, eventId: string | null): Promise<ChangesHeld & { readonly version: number | null }> {
  const none = { version: null, sheet: null, made: [] };
  if (eventId === null) return none;
  const rows = await changesOnRecord(db, configId, eventId);
  // Most sheets have none, and then nothing more is asked.
  if (rows.length === 0) return none;
  const read = await versionInForce(db, configId);
  if (read === null) return none;
  const made = rows.filter((row) => row.snapshotId === read.snapshotId);
  // Which cloths repeat a note is on the sheet itself, and is asked only once a note was changed.
  return { version: read.version, sheet: made.some((row) => row.noteChanged) ? await approvedSheet(db, read.snapshotId) : null, made };
}

/** What a sheet read for one event has laid over it. */
export interface LineChangesRead {
  readonly eventId: string | null;
  readonly made: readonly LineChangeRecord[];
  /** Where it was read for no event: whether a line of it was changed for one that it serves. */
  readonly changedForAnEvent: boolean;
}

export const NO_LINE_CHANGES: LineChangesRead = { eventId: null, made: [], changedForAnEvent: false };

/** The changes of one sheet for one event. `read` is null for a sheet that is not approved, which has none. */
export async function lineChangesFor(db: Database, configId: string, eventId: string | null, read: VersionRead | null): Promise<LineChangesRead> {
  if (eventId === null) return NO_LINE_CHANGES;
  const rows = read === null ? [] : await changesOnRecord(db, configId, eventId);
  return { eventId, made: rows.filter((row) => row.snapshotId === read?.snapshotId), changedForAnEvent: false };
}

/**
 * The lines changed for the same event on other plans of the same room, that
 * the sheet read here does not have and nobody has looked at since.
 *
 * An approved layout is never approved again: when its plan has to change, the
 * venue keeps a new one, has that approved and links it to the event. The new
 * sheet then has the plan's numbers, and says which had been changed.
 */
export async function changesOnOtherPlans(
  db: Database,
  { configId, eventId, read, userId }: { readonly configId: string; readonly eventId: string; readonly read: VersionRead | null; readonly userId: string | null },
): Promise<readonly OtherPlanChanges[]> {
  const rows = await recordsOf(db, and(
    eq(sheetLineChanges.eventId, eventId),
    ne(sheetLineChanges.configurationId, configId),
    isNull(configurations.deletedAt),
    eq(configurations.spaceId, db.select({ id: configurations.spaceId }).from(configurations).where(eq(configurations.id, configId))),
  ));
  // Most events have none, and then nothing more is asked.
  if (rows.length === 0) return [];
  const [here] = read === null ? [] : await db.select({ approvedAt: configurationSheetSnapshots.approvedAt })
    .from(configurationSheetSnapshots)
    .where(eq(configurationSheetSnapshots.id, read.snapshotId))
    .limit(1);
  const plans: OtherPlanChanges[] = [];
  for (const snapshotId of new Set(rows.map((row) => row.snapshotId))) {
    const own = rows.filter((row) => row.snapshotId === snapshotId);
    const sheet = await approvedSheet(db, snapshotId);
    const made = sheet === null ? [] : changesOnOtherPlan(sheet, own, here?.approvedAt ?? null, userId);
    if (made.length > 0) plans.push({ snapshotId, name: own[0]?.planName ?? "", made: [...made] });
  }
  return plans;
}

/** The changes made to one version of a layout's sheet, for every event that has any and for each of `servedIds`. */
export async function lineChangesOfVersion(db: Database, snapshotId: string, servedIds: readonly string[]): Promise<readonly (LineChangesMade & { readonly served: boolean })[]> {
  const rows = await db.select({
    eventId: sheetLineChanges.eventId,
    number: sheetLineChanges.number,
    rowKey: sheetLineChanges.rowKey,
    wasQuantity: sheetLineChanges.wasQuantity,
    nowQuantity: sheetLineChanges.nowQuantity,
    noteChanged: sheetLineChanges.noteChanged,
    noteFrom: sheetLineChanges.noteFrom,
    byId: sheetLineChanges.changedBy,
    at: sheetLineChanges.changedAt,
    pressKey: sheetLineChanges.pressKey,
  })
    .from(sheetLineChanges)
    .where(eq(sheetLineChanges.snapshotId, snapshotId))
    .orderBy(asc(sheetLineChanges.eventId), asc(sheetLineChanges.number));
  const made = new Map<string, LineChangeRecord[]>(servedIds.map((eventId) => [eventId, []]));
  for (const { eventId, ...row } of rows) {
    const own = made.get(eventId) ?? [];
    // A public address asks this, so it is given no words and no name to hold.
    own.push({ ...row, note: null, why: null, by: null });
    made.set(eventId, own);
  }
  return [...made].map(([eventId, changes]) => ({ eventId, made: changes, served: servedIds.includes(eventId) }));
}

/** An approved version's own sheet, as it was frozen; null when it cannot be read. */
export async function approvedSheet(db: Connection, snapshotId: string): Promise<HallkeeperSheetV2 | null> {
  const [row] = await db.select({ payload: configurationSheetSnapshots.payload, coordinateSpace: configurationSheetSnapshots.coordinateSpace })
    .from(configurationSheetSnapshots)
    .where(eq(configurationSheetSnapshots.id, snapshotId))
    .limit(1);
  return row === undefined ? null : parseHallkeeperSnapshotPayload(row.payload, row.coordinateSpace);
}
