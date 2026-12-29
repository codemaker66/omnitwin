import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { HallkeeperSheetV2 } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { configurationSheetSnapshots, configurations, sheetLineChanges, users } from "../db/schema.js";
import { anyLineDiffers, type ChangesLeftBehind, type LineChangeRecord, type LineChangesMade } from "../lib/sheet-line-changes.js";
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

export interface RecordRow extends LineChangeRecord {
  readonly snapshotId: string;
  readonly version: number;
  readonly lookedAt: Date | null;
}

/** A layout's changes for these events, by version and then in their order. */
export async function changesOnRecord(db: Connection, configId: string, eventIds: readonly string[]): Promise<readonly (RecordRow & { readonly eventId: string })[]> {
  if (eventIds.length === 0) return [];
  const rows = await db.select({
    eventId: sheetLineChanges.eventId,
    snapshotId: sheetLineChanges.snapshotId,
    version: configurationSheetSnapshots.version,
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
    .leftJoin(users, eq(users.id, sheetLineChanges.changedBy))
    .where(and(eq(sheetLineChanges.configurationId, configId), inArray(sheetLineChanges.eventId, [...eventIds])))
    .orderBy(asc(configurationSheetSnapshots.version), asc(sheetLineChanges.eventId), asc(sheetLineChanges.number));
  return rows.map(({ byName, byDisplayName, ...row }) => ({ ...row, by: nameOf(byDisplayName) ?? nameOf(byName) }));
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
export async function changesInForce(db: Connection, configId: string, eventId: string | null): Promise<{ readonly version: number | null; readonly made: readonly LineChangeRecord[] }> {
  if (eventId === null) return { version: null, made: [] };
  const rows = await changesOnRecord(db, configId, [eventId]);
  // Most sheets have none, and then nothing more is asked.
  if (rows.length === 0) return { version: null, made: [] };
  const read = await versionInForce(db, configId);
  return { version: read?.version ?? null, made: read === null ? [] : rows.filter((row) => row.snapshotId === read.snapshotId) };
}

/** What a sheet read for one event has laid over it. */
export interface LineChangesRead {
  readonly eventId: string | null;
  readonly made: readonly LineChangeRecord[];
  readonly earlier: ChangesLeftBehind | null;
}

export const NO_LINE_CHANGES: LineChangesRead = { eventId: null, made: [], earlier: null };

/**
 * The changes of one sheet for one event: those of the version read, and those
 * of the last version before it that nobody has looked at since. `read` is
 * null for a sheet that is not approved: every approved version is before it.
 */
export async function lineChangesFor(db: Database, configId: string, eventId: string | null, read: VersionRead | null): Promise<LineChangesRead> {
  if (eventId === null) return NO_LINE_CHANGES;
  const rows = await changesOnRecord(db, configId, [eventId]);
  const made = read === null ? [] : rows.filter((row) => row.snapshotId === read.snapshotId);
  const before = rows.filter((row) => row.lookedAt === null && (read === null || row.version < read.version));
  const last = before.at(-1);
  // Changes that had been changed back leave nothing behind.
  const left = last === undefined ? [] : before.filter((row) => row.snapshotId === last.snapshotId);
  if (last === undefined || !anyLineDiffers(left)) return { eventId, made, earlier: null };
  const sheet = await approvedSheet(db, last.snapshotId);
  return { eventId, made, earlier: sheet === null ? null : { version: last.version, sheet, made: left } };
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
