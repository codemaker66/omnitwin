import { and, asc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { NIGHT_ITEM_WORDS_MAX, NIGHT_REVIEW_NOTE_MAX } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { files, venueNightItemPhotos, venueNightItems, venueNights } from "../db/schema.js";
import { releaseNightPhotos } from "./night-photos.js";
import { mentionPatterns, withoutNames } from "./people-erasure-text.js";

// ---------------------------------------------------------------------------
// What an erasure takes out of the nights a venue closed (T-1065).
//
// Whatever a colleague wrote of a night can name the person whose party it
// was, whether or not they chose the booking: so every night of the venue is
// looked through, not only the nights of the person's own bookings. Their
// full name and their addresses leave the words, and the record of what was
// used, broken and charged stays. The photographs of things written down
// against their own bookings go: a picture cannot be searched for a face.
// ---------------------------------------------------------------------------

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export interface NightErasure {
  readonly venueId: string;
  /** Their names and addresses, without those another living person at the venue goes by; none leaves the words alone. */
  readonly names: readonly string[];
  /** Their own bookings, whose photographs go; never one that is another person's. */
  readonly bookingIds: readonly string[];
}

/** Takes the person out of the venue's nights. Returns what changed, as "table:id". */
export async function eraseFromNights(tx: Tx, erasure: NightErasure, now: Date = new Date()): Promise<readonly string[]> {
  const { venueId, names } = erasure;
  // Somebody filed under one word has no name to look for, and still has bookings whose photographs go.
  if (names.length === 0 && erasure.bookingIds.length === 0) return [];
  // Found in SQL, so that years of nights are never read or held whole: more than names them, and never less.
  const patterns = mentionPatterns(names);
  const mentions = (column: SQL): SQL => or(...patterns.map((pattern) => sql`lower(${column}) like lower(${pattern})`)) ?? sql`false`;
  const itemsNaming = and(
    eq(venueNightItems.venueId, venueId),
    or(mentions(sql`${venueNightItems.words}`), mentions(sql`${venueNightItems.chargeNote}`)),
  );
  const theirsWithPhotos = erasure.bookingIds.length === 0 ? sql`false` : and(
    eq(venueNightItems.venueId, venueId),
    inArray(venueNightItems.bookingId, [...erasure.bookingIds]),
  );

  // The nights first, each held in the order of their ids: whoever writes on a night holds it before anything on it.
  const nightIds = [...new Set([
    ...(await tx.select({ id: venueNightItems.nightId }).from(venueNightItems).where(or(itemsNaming, theirsWithPhotos))).map((row) => row.id),
    ...(await tx.select({ id: venueNights.id }).from(venueNights)
      .where(and(eq(venueNights.venueId, venueId), mentions(sql`${venueNights.reviewNote}`)))).map((row) => row.id),
  ])];
  if (nightIds.length === 0) return [];
  const nights = await tx.select({ id: venueNights.id, reviewNote: venueNights.reviewNote }).from(venueNights)
    .where(inArray(venueNights.id, nightIds)).orderBy(asc(venueNights.id)).for("update");

  const changed = new Set<string>();
  for (const night of nights) {
    const reviewNote = withoutNames(night.reviewNote, names)?.slice(0, NIGHT_REVIEW_NOTE_MAX) ?? null;
    if (reviewNote === night.reviewNote) continue;
    // The review's moment moves on by the least there is: a page opened before the erasure names the one it showed, and is
    // refused instead of saving the name back.
    await tx.update(venueNights).set({ reviewNote, reviewedAt: sql`${venueNights.reviewedAt} + interval '1 millisecond'` })
      .where(eq(venueNights.id, night.id));
    changed.add(`venue_nights:${night.id}`);
  }

  if (erasure.bookingIds.length > 0) {
    const pictured = await tx.selectDistinct({ id: venueNightItemPhotos.itemId }).from(venueNightItemPhotos)
      .innerJoin(venueNightItems, eq(venueNightItems.id, venueNightItemPhotos.itemId))
      .where(and(inArray(venueNightItems.nightId, nightIds), theirsWithPhotos));
    const ids = pictured.map((row) => row.id);
    // Each file waits for the nightly pass, which goes by its context alone. Pointed away from the venue meanwhile, it
    // cannot be put with a new thing by a page that still shows it.
    await tx.update(files).set({ contextId: sql`${venueNightItemPhotos.itemId}` }).from(venueNightItemPhotos)
      .where(and(eq(venueNightItemPhotos.fileId, files.id), inArray(venueNightItemPhotos.itemId, ids)));
    await releaseNightPhotos(tx, ids, now);
    for (const id of ids) changed.add(`venue_night_items:${id}`);
  }

  const items = await tx.select({
    id: venueNightItems.id, words: venueNightItems.words, chargeNote: venueNightItems.chargeNote, revision: venueNightItems.revision,
  }).from(venueNightItems).where(inArray(venueNightItems.nightId, nightIds)).orderBy(asc(venueNightItems.id));
  for (const item of items) {
    const words = withoutNames(item.words, names)?.slice(0, NIGHT_ITEM_WORDS_MAX) ?? item.words;
    const chargeNote = withoutNames(item.chargeNote, names)?.slice(0, NIGHT_REVIEW_NOTE_MAX) ?? null;
    if (words === item.words && chargeNote === item.chargeNote) continue;
    // Counted on, so that a page opened before the erasure is refused instead of saving the name back. What the office
    // decided stands: it was about the thing, and only a name has left the words.
    await tx.update(venueNightItems)
      .set({ words, chargeNote, revision: item.revision + 1, changedAt: now, changedByName: null })
      .where(eq(venueNightItems.id, item.id));
    changed.add(`venue_night_items:${item.id}`);
  }
  return [...changed];
}
