import { and, asc, eq, gt, inArray, isNull, lt, or } from "drizzle-orm";
import { resolveRotaTimeZone, supplierPassesChasedUntil, type SupplierPassesToSend } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import {
  bookingSupplierArrivals, bookings, configurations, events, handoffPacks, supplierCoordinationPacks, supplierCoordinationShareTokens, suppliers, venues,
} from "../db/schema.js";
import { STANDING_HANDOFF_PACK_STATUSES } from "./newest-handoff-pack.js";
import { GOING_AHEAD } from "./numbers-seen.js";
import { BOOKING_LIVE } from "./supplier-arrivals.js";
import { readPassEmails } from "./supplier-pass-emailed.js";
import { normalisedHolder } from "./supplier-passes.js";

// ---------------------------------------------------------------------------
// The first screen's line for suppliers: the events of the days ahead for which
// a firm on file is due at the door and has no page that opens.
//
// It counts only what one press can mend from here. Without a compiled plan no
// pass can be made; a firm that is not on file might have its page under any
// name, so nobody could tell; and one that stands at the door needs none.
// ---------------------------------------------------------------------------

const NOTHING: SupplierPassesToSend = { events: 0, soonest: null };

/** The passes of these events that somebody holds a link of that opens now: an
 *  email that is known not to have gone gave it to nobody. */
async function passesHeld(db: Database, eventIds: readonly string[], now: Date) {
  const links = supplierCoordinationShareTokens;
  const open = await db.select({
    linkId: links.id, packId: links.packId, eventId: supplierCoordinationPacks.eventId,
    supplierId: supplierCoordinationPacks.supplierId, title: supplierCoordinationPacks.title,
  }).from(links)
    .innerJoin(supplierCoordinationPacks, eq(supplierCoordinationPacks.id, links.packId))
    .where(and(
      inArray(supplierCoordinationPacks.eventId, [...eventIds]), isNull(supplierCoordinationPacks.revokedAt),
      isNull(links.revokedAt), or(isNull(links.expiresAt), gt(links.expiresAt, now)),
    ));
  const emails = await readPassEmails(db, { packIds: [...new Set(open.map(({ packId }) => packId))] });
  const never = new Set(emails.filter(({ said }) => said.email.state === "not_sent").map(({ said }) => said.id));
  return open.filter(({ linkId }) => !never.has(linkId));
}

export async function readSupplierPassesToSend(db: Database, venueId: string, nowMs: number): Promise<SupplierPassesToSend> {
  const [venue] = await db.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, venueId)).limit(1);
  const now = new Date(nowMs), until = new Date(supplierPassesChasedUntil(nowMs, resolveRotaTimeZone(venue?.timeZone)));
  const due = await db.selectDistinct({
    eventId: events.id, startsAt: events.startsAt, firm: bookingSupplierArrivals.supplierName,
  }).from(bookingSupplierArrivals)
    .innerJoin(bookings, eq(bookings.id, bookingSupplierArrivals.bookingId))
    .innerJoin(events, eq(events.id, bookings.eventId))
    .innerJoin(handoffPacks, eq(handoffPacks.eventId, events.id))
    .innerJoin(configurations, eq(configurations.id, handoffPacks.configId))
    .where(and(
      eq(bookingSupplierArrivals.venueId, venueId), isNull(bookingSupplierArrivals.arrivedAt), eq(bookings.venueId, venueId), BOOKING_LIVE,
      eq(events.venueId, venueId), isNull(events.deletedAt), inArray(events.status, [...GOING_AHEAD]),
      lt(events.startsAt, until), or(gt(events.endsAt, now), and(isNull(events.endsAt), gt(events.startsAt, now))),
      inArray(handoffPacks.status, [...STANDING_HANDOFF_PACK_STATUSES]), eq(configurations.venueId, venueId), isNull(configurations.deletedAt),
    ))
    .orderBy(asc(events.startsAt), asc(events.id));
  if (due.length === 0) return NOTHING;

  const onFile = await db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers)
    .where(and(eq(suppliers.venueId, venueId), isNull(suppliers.deletedAt)));
  const held = await passesHeld(db, [...new Set(due.map(({ eventId }) => eventId))], now);
  const waiting = [...new Set(due.filter(({ eventId, firm }) => {
    const name = normalisedHolder(firm);
    const records = new Set(onFile.filter((supplier) => normalisedHolder(supplier.name) === name).map(({ id }) => id));
    return records.size > 0 && !held.some((pass) => pass.eventId === eventId
      && (pass.supplierId === null ? normalisedHolder(pass.title) === name : records.has(pass.supplierId)));
  }).map(({ eventId }) => eventId))];
  return { events: waiting.length, soonest: waiting[0] ?? null };
}
