import { asc, eq, inArray, lt, sql } from "drizzle-orm";
import { NIGHT_PHOTO_MONTHS } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { venueNightItemPhotos, venueNightItems, venueNights } from "../db/schema.js";

// ---------------------------------------------------------------------------
// A night's photographs (T-1065): how long one is kept, and how it is let go.
//
// A photograph of a broken chair can show the people who sat on it, and
// nobody can search a picture for a face. So it is kept for a year after its
// night and no longer, and goes with the booking's own person when they ask
// to be erased. Letting one go takes it off its item, which then says that it
// had one; the nightly pass over files that nothing names deletes the picture
// itself, the stored object first (services/cleanup.ts).
// ---------------------------------------------------------------------------

/** The upload context of a photograph kept with a night; its context id is the venue's. */
export const NIGHT_PHOTO_CONTEXT = "night_close";

type Conn = Pick<Database, "select" | "update" | "delete">;

/**
 * Takes every photograph off these items, and marks each that had one. The
 * item's revision moves on, so a page opened before cannot put one back on it
 * while its file still waits for the nightly pass; an erasure also keeps it
 * from going on another (night-erasure.ts). Returns how many were let go.
 */
export async function releaseNightPhotos(conn: Conn, itemIds: readonly string[], now: Date): Promise<number> {
  if (itemIds.length === 0) return 0;
  const gone = await conn.delete(venueNightItemPhotos).where(inArray(venueNightItemPhotos.itemId, [...itemIds]))
    .returning({ itemId: venueNightItemPhotos.itemId });
  const had = [...new Set(gone.map((row) => row.itemId))];
  if (had.length > 0) await conn.update(venueNightItems).set({ photosGoneAt: now, revision: sql`${venueNightItems.revision} + 1` }).where(inArray(venueNightItems.id, had));
  return gone.length;
}

/** Lets go the photographs of every night more than a year past. */
export async function releaseLapsedNightPhotos(db: Database, now: Date = new Date()): Promise<number> {
  return db.transaction(async (tx) => {
    const lapsed = await tx.select({ itemId: venueNightItemPhotos.itemId, nightId: venueNightItems.nightId }).from(venueNightItemPhotos)
      .innerJoin(venueNightItems, eq(venueNightItems.id, venueNightItemPhotos.itemId))
      .innerJoin(venueNights, eq(venueNights.id, venueNightItems.nightId))
      .where(lt(venueNights.boardDay, sql`((${now.toISOString()}::timestamptz AT TIME ZONE 'UTC')::date - make_interval(months => ${NIGHT_PHOTO_MONTHS}))::date`));
    if (lapsed.length === 0) return 0;
    // The nights before what is on them, as everybody who writes on one takes them.
    await tx.select({ id: venueNights.id }).from(venueNights)
      .where(inArray(venueNights.id, lapsed.map((row) => row.nightId))).orderBy(asc(venueNights.id)).for("update");
    return releaseNightPhotos(tx, [...new Set(lapsed.map((row) => row.itemId))], now);
  });
}
