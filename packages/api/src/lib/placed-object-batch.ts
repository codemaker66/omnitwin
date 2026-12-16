import { randomUUID } from "node:crypto";
import { and, eq, getTableColumns, inArray, notInArray, sql } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { placedObjects } from "../db/schema.js";

// ---------------------------------------------------------------------------
// Full-sync layout batches (authenticated and guest planner saves).
//
// A save rewrites every object in the layout, so the rewrite is one set-based
// UPDATE instead of one statement per object: a 300-object autosave used to
// make ~300 sequential round trips while holding the configuration's revision
// lock. Each updated row still receives its own coordinate write token, which
// migration 0044's trigger requires for any X/Z change.
//
// A piece the planner has not yet had answered goes with an identity the
// planner made for it (`newId`), the same every time it is sent, and is stored
// under it, or the save is refused whole: never under any other id. So a save
// sent again after its answer was lost means the same thing twice: a piece it
// placed is that row, never a second one (ownIdentities). An identity that is
// a row of another layout is never touched, and refuses the save
// (identityTakenRefusal).
// ---------------------------------------------------------------------------

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type PlacedObjectRow = typeof placedObjects.$inferSelect;

/** One validated batch item, as both batch routes parse it. */
export interface PlacedObjectBatchItem {
  readonly id?: string | undefined;
  /** For a piece sent without `id`: the identity its planner made for it, which it is stored under. */
  readonly newId?: string | undefined;
  readonly assetDefinitionId: string;
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly rotationX: number;
  readonly rotationY: number;
  readonly rotationZ: number;
  readonly scale: number;
  readonly sortOrder: number;
  readonly metadata?: Record<string, unknown> | null | undefined;
}

/**
 * How a piece is named in a batch: by its row's id, or, for one its planner
 * has not had answered, by the identity made for it. Never both: which of the
 * two was meant could not be told.
 */
export function namedOneWay(item: Pick<PlacedObjectBatchItem, "id" | "newId">): boolean {
  return item.id === undefined || item.newId === undefined;
}
export const NAMED_BOTH_WAYS = "A piece is sent by its id or by the identity its planner made for it, not both";

/**
 * The refusal of a save with a new piece whose identity is a row of another
 * layout. Nothing of the save is stored: under any other id the piece could
 * not be known again by its planner if this answer were lost, and the save
 * sent again would place it twice. The planner makes the piece a new identity
 * and sends the save again. Identities are random, so this is a piece put back
 * under an id another layout has taken since, or a fault in what was sent.
 *
 * It names only identities this save sent. Whoever holds an id learns from it
 * that the id is in use somewhere; ids are 122 random bits, so none can be
 * found by trying.
 */
export function identityTakenRefusal(identities: readonly string[]) {
  return {
    error: "Nothing was saved: a piece could not be added. Try again.",
    code: "PIECE_IDENTITY_TAKEN",
    details: { identities },
  } as const;
}

/**
 * The batch with each piece whose identity (`newId`) is already a row of this
 * layout sent as that row (`id`): a save stored while its answer was lost and
 * sent again, or a piece put back under the id it had. The guest-note settling
 * and the write then treat it as the row it is. A row the batch names more
 * than once, by its identity among them, is one piece, its last entry, and is
 * written, answered and logged once: a planner that has read its own piece
 * back can send it by both. Must run inside the save's transaction, after its
 * revision is advanced, so that no other save of this layout adds or removes a
 * row before the batch is written.
 */
export async function ownIdentities<T extends PlacedObjectBatchItem>(
  tx: Transaction,
  configurationId: string,
  items: readonly T[],
): Promise<readonly T[]> {
  const identities = [...new Set(items.flatMap((item) => (item.id === undefined && item.newId !== undefined ? [item.newId] : [])))];
  if (identities.length === 0) return items;
  const rows = await tx.select({ id: placedObjects.id })
    .from(placedObjects)
    .where(and(eq(placedObjects.configurationId, configurationId), inArray(placedObjects.id, identities)));
  if (rows.length === 0) return items;
  const here = new Set(rows.map((row) => row.id));
  const named = items.map((item) => (item.id === undefined && item.newId !== undefined && here.has(item.newId)
    ? underIdentity(item)
    : item));
  const lastEntry = new Map<string, number>();
  named.forEach((item, index) => { if (item.id !== undefined) lastEntry.set(item.id, index); });
  return named.filter((item, index) => item.id === undefined || !here.has(item.id) || lastEntry.get(item.id) === index);
}

/**
 * A piece as the floor rule looks it up (lib/placement-validation.ts): by its
 * id, else by its identity. So a row of this layout sent again under its
 * identity where it stands is not judged again, as for an id, and any other
 * piece with an identity is judged as new.
 */
export function underIdentity<T extends PlacedObjectBatchItem>(item: T): T {
  if (item.id !== undefined || item.newId === undefined) return item;
  const named: T = { ...item, id: item.newId };
  return named;
}

/**
 * Makes the configuration's placed objects exactly the batch: deletes objects
 * it omits, rewrites the listed ones (ids from other configurations are
 * ignored) and inserts the new ones, each under its identity where it has one
 * (ownIdentities has already made one that is a row here into that row).
 * Returns the rewritten rows in batch order followed by the inserted rows in
 * batch order, as the per-object writes did. When an id repeats, its last
 * entry wins, as it did when each entry was written in turn, and so does an
 * identity. A new piece whose identity is another layout's row ends the save
 * through `refuseTaken`, which must roll the caller's transaction back: by
 * then rows have been removed and rewritten. Must run inside that transaction.
 */
export async function syncPlacedObjectBatch(
  tx: Transaction,
  configurationId: string,
  items: readonly PlacedObjectBatchItem[],
  refuseTaken: (identities: readonly string[]) => never,
): Promise<PlacedObjectRow[]> {
  const latestById = new Map<string, PlacedObjectBatchItem>();
  const toInsert: PlacedObjectBatchItem[] = [];
  for (const item of items) {
    if (item.id === undefined) toInsert.push(item);
    else latestById.set(item.id, item);
  }
  const batchIds = [...latestById.keys()];

  await tx.delete(placedObjects).where(batchIds.length > 0
    ? and(eq(placedObjects.configurationId, configurationId), notInArray(placedObjects.id, batchIds))
    : eq(placedObjects.configurationId, configurationId));

  const results: PlacedObjectRow[] = [];
  if (batchIds.length > 0) {
    // Values travel as one JSON parameter; numbers keep the exact text the
    // per-object writes sent, so numeric(p, s) rounding is unchanged.
    const rows = batchIds.map((id) => {
      const item = latestById.get(id);
      if (item === undefined) throw new Error("Batch id without an item");
      return {
        id,
        asset_definition_id: item.assetDefinitionId,
        position_x: String(item.positionX),
        position_y: String(item.positionY),
        position_z: String(item.positionZ),
        rotation_x: String(item.rotationX),
        rotation_y: String(item.rotationY),
        rotation_z: String(item.rotationZ),
        scale: String(item.scale),
        sort_order: item.sortOrder,
        metadata: item.metadata ?? null,
        coordinate_write_token: randomUUID(),
      };
    });
    const updated = await tx.update(placedObjects)
      .set({
        assetDefinitionId: sql`batch.asset_definition_id`,
        positionX: sql`batch.position_x`,
        positionY: sql`batch.position_y`,
        positionZ: sql`batch.position_z`,
        rotationX: sql`batch.rotation_x`,
        rotationY: sql`batch.rotation_y`,
        rotationZ: sql`batch.rotation_z`,
        scale: sql`batch.scale`,
        sortOrder: sql`batch.sort_order`,
        metadata: sql`batch.metadata`,
        coordinateWriteToken: sql`batch.coordinate_write_token`,
      })
      .from(sql`jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as batch(
        id uuid, asset_definition_id uuid,
        position_x numeric, position_y numeric, position_z numeric,
        rotation_x numeric, rotation_y numeric, rotation_z numeric,
        scale numeric, sort_order integer, metadata jsonb, coordinate_write_token uuid)`)
      .where(and(eq(placedObjects.id, sql`batch.id`), eq(placedObjects.configurationId, configurationId)))
      .returning(getTableColumns(placedObjects));

    const updatedById = new Map(updated.map((row) => [row.id, row]));
    for (const item of items) {
      if (item.id === undefined) continue;
      const row = updatedById.get(item.id);
      if (row !== undefined) results.push(row);
    }
  }

  if (toInsert.length > 0) results.push(...await insertPieces(tx, configurationId, toInsert, refuseTaken));

  return results;
}

/** A new row's values: under the id given, or without one under one of the database's. */
function newRow(configurationId: string, item: PlacedObjectBatchItem, id: string | undefined) {
  return {
    ...(id === undefined ? {} : { id }),
    configurationId,
    assetDefinitionId: item.assetDefinitionId,
    positionX: String(item.positionX),
    positionY: String(item.positionY),
    positionZ: String(item.positionZ),
    rotationX: String(item.rotationX),
    rotationY: String(item.rotationY),
    rotationZ: String(item.rotationZ),
    scale: String(item.scale),
    sortOrder: item.sortOrder,
    metadata: item.metadata ?? null,
    coordinateWriteToken: randomUUID(),
  };
}

/**
 * The one place the batch inserts rows, each built by newRow with a fresh
 * coordinate write token. Under identities, a row that already has one of
 * them (another layout's, or one being committed at this moment: the insert
 * waits for it) is left as it is and not returned.
 */
async function insertRows(
  tx: Transaction,
  rows: readonly ReturnType<typeof newRow>[],
  underIdentities: boolean,
): Promise<PlacedObjectRow[]> {
  const insert = tx.insert(placedObjects).values([...rows]);
  return underIdentities ? insert.onConflictDoNothing({ target: placedObjects.id }).returning() : insert.returning();
}

/**
 * Inserts the new pieces and returns their rows in batch order. A piece with
 * an identity is stored under it, and the same identity twice is one piece,
 * its last entry. An identity that is already a row (another layout's, or one
 * another save is committing at this moment: the insert waits for it) is
 * never touched, and ends the save (`refuseTaken`). Identities are inserted in
 * one order whatever the batch's, so two layouts' saves that hold the same
 * ones wait one behind the other, never each for the other.
 */
async function insertPieces(
  tx: Transaction,
  configurationId: string,
  items: readonly PlacedObjectBatchItem[],
  refuseTaken: (identities: readonly string[]) => never,
): Promise<PlacedObjectRow[]> {
  const lastEntry = new Map<string, number>();
  items.forEach((item, index) => { if (item.newId !== undefined) lastEntry.set(item.newId, index); });
  const pieces = items.filter((item, index) => item.newId === undefined || lastEntry.get(item.newId) === index);
  const identified = pieces.flatMap((item) => (item.newId === undefined ? [] : [{ item, identity: item.newId }]))
    .sort((one, other) => (one.identity < other.identity ? -1 : 1));
  const storedUnder = identified.length === 0
    ? []
    : await insertRows(tx, identified.map(({ item, identity }) => newRow(configurationId, item, identity)), true);
  const rowUnder = new Map(storedUnder.map((row) => [row.id, row]));
  const taken = identified.flatMap(({ identity }) => (rowUnder.has(identity) ? [] : [identity]));
  if (taken.length > 0) return refuseTaken(taken);
  const others = pieces.filter((item) => item.newId === undefined);
  const storedElse = others.length === 0 ? [] : await insertRows(tx, others.map((item) => newRow(configurationId, item, undefined)), false);
  let next = 0;
  return pieces.flatMap((item) => {
    if (item.newId !== undefined) {
      const row = rowUnder.get(item.newId);
      return row === undefined ? [] : [row];
    }
    const made = storedElse[next];
    next += 1;
    return made === undefined ? [] : [made];
  });
}
