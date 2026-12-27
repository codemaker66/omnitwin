import { and, asc, count, desc, eq, exists, gt, gte, inArray, isNotNull, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import {
  NIGHTS_PAGE,
  NIGHT_FUTURE_TOLERANCE_MS,
  NIGHT_GRACE_MS,
  NIGHT_ITEMS_MAX,
  addRotaDays,
  latestObservation,
  nightItemIsChargeable,
  nightStanding,
  nightWindow,
  rotaInstant,
  type CloseNight,
  type Night,
  type NightItem,
  type NightRoom,
  type Nights,
  type NightSummary,
  type RemoveNightItem,
  type ReopenNight,
  type ReviewNightData,
  type SetLastGuest,
  type WriteNightItemData,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import {
  bookingObservations,
  bookingSupplierArrivals,
  bookings,
  eventMissionPhases,
  eventMissions,
  files,
  generalAuditLog,
  spaces,
  venueNightCloses,
  venueNightItemPhotos,
  venueNightItems,
  venueNights,
} from "../db/schema.js";
import { RECORD_NAME_MAX, clipName } from "../utils/clip-name.js";
import { canAdministerVenue, canManageVenue, canRecordObservation } from "../utils/query.js";
import { isCheckDeny, readBuildingChecks, venueClock, type VenueClock } from "./building-checks.js";
import { NIGHT_PHOTO_CONTEXT, releaseNightPhotos } from "./night-photos.js";
import type { RequestActor } from "./requests.js";

// ---------------------------------------------------------------------------
// The night's close (T-1065): one for a venue's whole board day.
//
// Everything written to a night holds the night's row first, so what one
// person writes, another's close and the office's review follow one another.
// Whatever a tablet kept without signal can be sent again: an item is one by
// the id its device made, a close by its press, and a second sending is
// answered with the night as it stands. It is judged by the moment it was
// written, not by when it arrived (nightWindow).
//
// Nothing a colleague wrote is replaced unseen. A change names the revision
// it was made from; the office's review names every item as it read it; and a
// close that somebody has taken back is not made good by an older press that
// arrives late.
//
// The office's figures and its notes are read by the office alone. They
// charge nobody: they are what a later invoice is made from.
// ---------------------------------------------------------------------------

export interface NightDeny {
  readonly ok: false;
  readonly status: 400 | 403 | 404 | 409;
  readonly code: string;
  readonly error: string;
}

function deny(status: NightDeny["status"], code: string, error: string): NightDeny {
  return { ok: false, status, code, error };
}

export function isNightDeny(value: unknown): value is NightDeny {
  return typeof value === "object" && value !== null && "ok" in value && value.ok === false;
}

/** A refusal met inside a transaction: thrown, so that nothing of the press stays, not even the night's own row. */
class Refused extends Error {
  constructor(readonly answer: NightDeny) {
    super(answer.code);
    this.name = "Refused";
  }
}

function refuse(status: NightDeny["status"], code: string, error: string): never {
  throw new Refused(deny(status, code, error));
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type NightRow = typeof venueNights.$inferSelect;
type ItemRow = typeof venueNightItems.$inferSelect;
type CloseRow = typeof venueNightCloses.$inferSelect;

/** Where a photograph is read for the next few minutes, or null where no private store is set up. */
export type ReadPhoto = (fileKey: string) => Promise<string | null>;

const FORBIDDEN = (): NightDeny => deny(403, "FORBIDDEN", "Forbidden");
const VENUE_NOT_FOUND = (): NightDeny => deny(404, "VENUE_NOT_FOUND", "Venue not found.");

function actorName(actor: RequestActor): string {
  const name = clipName(actor.name.trim(), RECORD_NAME_MAX).trim();
  return name === "" ? "Someone" : name;
}

/** The hours a board day covers, on the venue's own clock. */
function nightHours(day: string, clock: VenueClock): { readonly startMs: number; readonly endMs: number } {
  return {
    startMs: rotaInstant(day, clock.dayBoundaryHour * 60, clock.timeZone),
    endMs: rotaInstant(addRotaDays(day, 1), clock.dayBoundaryHour * 60, clock.timeZone),
  };
}

/** Refuses what may not go on that night, by the moment it was written. */
function refuseOutsideWindow(day: string, atMs: number, now: Date, clock: VenueClock, office: boolean): void {
  const window = nightWindow(day, atMs, now.getTime(), clock, office);
  if (window === "open") return;
  if (window === "ahead") {
    refuse(400, "NIGHT_CLOCK_AHEAD", "This device's clock is ahead of the venue's. Put its time right and send this again.");
  }
  if (window === "not_yet") refuse(400, "NIGHT_NOT_YET", "That night has not begun yet.");
  refuse(409, "NIGHT_OVER", office
    ? "That night is too long ago to write on."
    : "That night can no longer be written on from the floor. The office can still add to it.");
}

/**
 * The person's own moment, and never later than the server's now: a device a few minutes fast is let through, and a
 * moment still to come would have every close by a right clock refused as older than a reopening until it had passed.
 * What a thing, a close and a reopening say of each other holds only while all three are kept this way.
 */
function noLaterThan(now: Date, moment: string): Date {
  return new Date(Math.min(Date.parse(moment), now.getTime()));
}

/** The night's row, made on the first thing written, and held until the write is done. */
async function holdNight(tx: Tx, venueId: string, day: string): Promise<NightRow> {
  await tx.insert(venueNights).values({ venueId, boardDay: day })
    .onConflictDoNothing({ target: [venueNights.venueId, venueNights.boardDay] });
  const [night] = await tx.select().from(venueNights)
    .where(and(eq(venueNights.venueId, venueId), eq(venueNights.boardDay, day)))
    .limit(1)
    .for("update");
  if (night === undefined) throw new Error("the night's own row is missing");
  return night;
}

async function liveClose(conn: Pick<Database, "select">, nightId: string): Promise<CloseRow | null> {
  const [close] = await conn.select().from(venueNightCloses)
    .where(and(eq(venueNightCloses.nightId, nightId), isNull(venueNightCloses.undoneAt)))
    .limit(1);
  return close ?? null;
}

async function standingItems(conn: Pick<Database, "select">, nightId: string): Promise<readonly ItemRow[]> {
  return conn.select().from(venueNightItems)
    .where(and(eq(venueNightItems.nightId, nightId), isNull(venueNightItems.removedAt)))
    .orderBy(asc(venueNightItems.writtenAt), asc(venueNightItems.id));
}

function standingOf(night: NightRow, close: CloseRow | null, items: readonly ItemRow[]): Night["standing"] {
  return nightStanding({
    closed: close !== null,
    reviewedAt: night.reviewedAt?.toISOString() ?? null,
    // A decision taken off counts too: the thing it was about may be gone, and then nothing else says that it was made.
    undecided: items.filter((item) => item.decidedAt === null).length + (night.decisionTakenOff ? 1 : 0),
  });
}

/** The office's own change or removal takes its decision on a thing off: the night is one to look through again. */
async function takeDecisionOff(tx: Tx, item: ItemRow): Promise<void> {
  if (item.decidedAt === null) return;
  await tx.update(venueNights).set({ decisionTakenOff: true }).where(eq(venueNights.id, item.nightId));
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** The rooms used that night and what the product already knows of each: the board's bookings, without show-rounds. */
async function nightRooms(db: Database, venueId: string, hours: { readonly startMs: number; readonly endMs: number }): Promise<readonly NightRoom[]> {
  const rows = await db.select({
    bookingId: bookings.id, spaceId: spaces.id, spaceName: spaces.name, title: bookings.title,
    startsAt: bookings.startsAt, endsAt: bookings.endsAt, eventId: bookings.eventId,
  }).from(bookings)
    .innerJoin(spaces, eq(spaces.id, bookings.spaceId))
    .where(and(
      eq(bookings.venueId, venueId),
      isNull(bookings.deletedAt),
      eq(bookings.status, "active"),
      notInArray(bookings.kind, ["prospect", "viewing"]),
      lt(bookings.startsAt, new Date(hours.endMs)),
      gt(bookings.endsAt, new Date(hours.startMs)),
    ))
    .orderBy(asc(bookings.startsAt), asc(spaces.name), asc(bookings.id));
  if (rows.length === 0) return [];

  const facts = await db.select({
    bookingId: bookingObservations.bookingId, kind: bookingObservations.kind,
    observedAt: bookingObservations.observedAt, recordedAt: bookingObservations.recordedAt,
  }).from(bookingObservations)
    .where(and(eq(bookingObservations.venueId, venueId), inArray(bookingObservations.bookingId, rows.map((row) => row.bookingId))));
  const factsOf = new Map<string, { kind: (typeof facts)[number]["kind"]; observedAt: string; recordedAt: string }[]>();
  for (const fact of facts) {
    const known = factsOf.get(fact.bookingId) ?? [];
    known.push({ kind: fact.kind, observedAt: fact.observedAt.toISOString(), recordedAt: fact.recordedAt.toISOString() });
    factsOf.set(fact.bookingId, known);
  }

  const ended = await eventEnds(db, venueId, [...new Set(rows.flatMap((row) => (row.eventId === null ? [] : [row.eventId])))]);
  return rows.map(({ eventId, ...row }) => {
    const known = factsOf.get(row.bookingId) ?? [];
    const latest = latestObservation(known);
    // A room set going again after Done is not done: the latest fact decides, as on the board.
    const over = latest !== null && (latest.kind === "done" || latest.kind === "cleaned");
    const done = over ? latestObservation(known.filter((fact) => fact.kind === "done")) : null;
    const end = eventId === null ? undefined : ended.get(eventId);
    // An event over several days ends once: its end belongs to the night it fell on.
    const thatNight = end !== undefined && end.getTime() >= hours.startMs && end.getTime() < hours.endMs + NIGHT_GRACE_MS;
    return {
      ...row,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      doneAt: done?.observedAt ?? null,
      cleanedAt: latest?.kind === "cleaned" ? latest.observedAt : null,
      eventEndedAt: thatNight ? end.toISOString() : null,
    };
  });
}

/** When each event's own record of the day says it ended: its last part's end once every part has one, or when it was completed. */
async function eventEnds(db: Database, venueId: string, eventIds: readonly string[]): Promise<ReadonlyMap<string, Date>> {
  if (eventIds.length === 0) return new Map();
  const missions = await db.select({ id: eventMissions.id, eventId: eventMissions.eventId, completedAt: eventMissions.completedAt })
    .from(eventMissions)
    .where(and(eq(eventMissions.venueId, venueId), inArray(eventMissions.eventId, [...eventIds]), isNull(eventMissions.cancelledAt)))
    .orderBy(asc(eventMissions.createdAt), asc(eventMissions.id));
  if (missions.length === 0) return new Map();
  const parts = await db.select({ missionId: eventMissionPhases.missionId, endedAt: eventMissionPhases.actualEndedAt })
    .from(eventMissionPhases)
    .where(inArray(eventMissionPhases.missionId, missions.map((mission) => mission.id)));
  const ends = new Map<string, Date>();
  // The newest record of an event is the one that counts.
  for (const mission of missions) {
    const own = parts.filter((part) => part.missionId === mission.id);
    const times = own.flatMap((part) => (part.endedAt === null ? [] : [part.endedAt.getTime()]));
    const end = own.length > 0 && times.length === own.length ? new Date(Math.max(...times)) : mission.completedAt;
    if (end === null) ends.delete(mission.eventId);
    else ends.set(mission.eventId, end);
  }
  return ends;
}

async function suppliersStillIn(db: Database, venueId: string, hours: { readonly startMs: number; readonly endMs: number }): Promise<number> {
  const [row] = await db.select({ still: count() }).from(bookingSupplierArrivals).where(and(
    eq(bookingSupplierArrivals.venueId, venueId),
    isNotNull(bookingSupplierArrivals.arrivedAt),
    isNull(bookingSupplierArrivals.leftAt),
    gte(bookingSupplierArrivals.arrivesAt, new Date(hours.startMs)),
    lt(bookingSupplierArrivals.arrivesAt, new Date(hours.endMs)),
  ));
  return row?.still ?? 0;
}

/** The night as it stands. Reading one that nobody has written on makes nothing. */
export async function readNight(db: Database, actor: RequestActor, venueId: string, day: string, readPhoto: ReadPhoto): Promise<Night | NightDeny> {
  if (!canManageVenue(actor, venueId)) return FORBIDDEN();
  const clock = await venueClock(db, venueId);
  if (clock === null) return VENUE_NOT_FOUND();
  const hours = nightHours(day, clock);
  const figuresShown = canAdministerVenue(actor, venueId);
  const [night] = await db.select().from(venueNights)
    .where(and(eq(venueNights.venueId, venueId), eq(venueNights.boardDay, day))).limit(1);
  const [rooms, checks, stillIn] = await Promise.all([
    nightRooms(db, venueId, hours),
    readBuildingChecks(db, actor, venueId, day),
    suppliersStillIn(db, venueId, hours),
  ]);
  if (isCheckDeny(checks)) return FORBIDDEN();
  const known = {
    day,
    rooms: [...rooms],
    lockup: { ticked: checks.lockup.filter((check) => check.mark !== null).length, of: checks.lockup.length },
    suppliersStillIn: stillIn,
    figuresShown,
    currency: "GBP" as const,
  };
  if (night === undefined) return { ...known, standing: "open", lastGuest: null, items: [], close: null, review: null };

  const [close, items] = await Promise.all([liveClose(db, night.id), standingItems(db, night.id)]);
  const photos = items.length === 0 ? [] : await db.select({ itemId: venueNightItemPhotos.itemId, id: files.id, fileKey: files.fileKey })
    .from(venueNightItemPhotos)
    .innerJoin(files, eq(files.id, venueNightItemPhotos.fileId))
    .where(inArray(venueNightItemPhotos.itemId, items.map((item) => item.id)))
    .orderBy(asc(venueNightItemPhotos.sortOrder), asc(files.id));
  const shown = await Promise.all(photos.map(async (photo) => ({ itemId: photo.itemId, id: photo.id, readUrl: await readPhoto(photo.fileKey) })));
  return {
    ...known,
    standing: standingOf(night, close, items),
    lastGuest: night.lastGuestLeftAt === null || night.lastGuestSaidByName === null
      ? null : { leftAt: night.lastGuestLeftAt.toISOString(), saidByName: night.lastGuestSaidByName },
    items: items.map((item): NightItem => ({
      id: item.id, kind: item.kind, words: item.words, quantity: item.quantity, bookingId: item.bookingId, spaceId: item.spaceId,
      photos: shown.filter((photo) => photo.itemId === item.id).map(({ id, readUrl }) => ({ id, readUrl })),
      photosGone: item.photosGoneAt !== null,
      writtenAt: item.writtenAt.toISOString(), writtenByUserId: item.writtenByUserId, writtenByName: item.writtenByName,
      revision: item.revision,
      afterClose: close !== null && item.writtenAt.getTime() > close.closedAt.getTime(),
      decided: item.decidedAt !== null,
      chargeMinor: figuresShown ? item.chargeMinor : null,
      chargeNote: figuresShown ? item.chargeNote : null,
    })),
    close: close === null ? null
      : { id: close.id, closedAt: close.closedAt.toISOString(), closedByUserId: close.closedByUserId, closedByName: close.closedByName },
    review: night.reviewedAt === null || night.reviewedByName === null ? null
      : {
        at: night.reviewedAt.toISOString(), byName: night.reviewedByName, note: figuresShown ? night.reviewNote : null,
        decisionTakenOff: night.decisionTakenOff,
      },
  };
}

/** The office's list: each night that holds something, the newest first. */
export async function readNights(
  db: Database, actor: RequestActor, venueId: string, before: string | undefined,
): Promise<Nights | NightDeny> {
  if (!canAdministerVenue(actor, venueId)) return FORBIDDEN();
  if (await venueClock(db, venueId) === null) return VENUE_NOT_FOUND();
  const closed = db.select({ one: sql`1` }).from(venueNightCloses)
    .where(and(eq(venueNightCloses.nightId, venueNights.id), isNull(venueNightCloses.undoneAt)));
  const written = db.select({ one: sql`1` }).from(venueNightItems)
    .where(and(eq(venueNightItems.nightId, venueNights.id), isNull(venueNightItems.removedAt)));
  const undecided = db.select({ one: sql`1` }).from(venueNightItems)
    .where(and(eq(venueNightItems.nightId, venueNights.id), isNull(venueNightItems.removedAt), isNull(venueNightItems.decidedAt)));
  const [rows, waiting] = await Promise.all([
    db.select().from(venueNights).where(and(
      eq(venueNights.venueId, venueId),
      before === undefined ? undefined : lt(venueNights.boardDay, before),
      sql`(${exists(closed)} OR ${exists(written)} OR ${isNotNull(venueNights.lastGuestLeftAt)})`,
    )).orderBy(desc(venueNights.boardDay)).limit(NIGHTS_PAGE + 1),
    // The nights that `standingOf` calls closed, over the whole venue: a page of the list cannot tell of the others.
    db.select({ nights: count() }).from(venueNights).where(and(
      eq(venueNights.venueId, venueId), exists(closed),
      or(isNull(venueNights.reviewedAt), eq(venueNights.decisionTakenOff, true), exists(undecided)),
    )),
  ]);
  const toLookThrough = waiting[0]?.nights ?? 0;
  const page = rows.slice(0, NIGHTS_PAGE);
  if (page.length === 0) return { nights: [], more: false, toLookThrough };
  const ids = page.map((night) => night.id);
  const [closes, items] = await Promise.all([
    db.select().from(venueNightCloses).where(and(inArray(venueNightCloses.nightId, ids), isNull(venueNightCloses.undoneAt))),
    db.select().from(venueNightItems).where(and(inArray(venueNightItems.nightId, ids), isNull(venueNightItems.removedAt))),
  ]);
  return {
    more: rows.length > NIGHTS_PAGE,
    toLookThrough,
    nights: page.map((night): NightSummary => {
      const close = closes.find((row) => row.nightId === night.id) ?? null;
      const own = items.filter((item) => item.nightId === night.id);
      const of = (kind: ItemRow["kind"]): number => own.filter((item) => item.kind === kind).length;
      const standing = standingOf(night, close, own);
      return {
        day: night.boardDay,
        standing,
        closedAt: close?.closedAt.toISOString() ?? null,
        closedByName: close?.closedByName ?? null,
        reviewedByName: standing === "reviewed" ? night.reviewedByName : null,
        used: of("used"), damage: of("damage"), building: of("building"),
        chargeMinor: own.reduce((sum, item) => sum + (item.chargeMinor ?? 0), 0),
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

export interface NightPress {
  readonly db: Database;
  readonly actor: RequestActor;
  readonly venueId: string;
  readonly day: string;
  readonly readPhoto: ReadPhoto;
  readonly now?: (() => Date) | undefined;
}

interface Held {
  readonly tx: Tx;
  readonly night: NightRow;
  readonly clock: VenueClock;
  readonly now: Date;
  /** Whether the presser is the office, beside being on the floor. */
  readonly office: boolean;
}

/** One press on a night, under its row: refused whole, or done and answered with the night as it now stands. */
async function press(input: NightPress, office: boolean, write: (held: Held) => Promise<void>, bookingId: string | null = null): Promise<Night | NightDeny> {
  const { db, actor, venueId, day } = input;
  const administers = canAdministerVenue(actor, venueId);
  if (office ? !administers : !canRecordObservation(actor, venueId)) return FORBIDDEN();
  const clock = await venueClock(db, venueId);
  if (clock === null) return VENUE_NOT_FOUND();
  const now = (input.now ?? (() => new Date()))();
  try {
    await db.transaction(async (tx) => {
      // A booking the press names is held before the night, as an erasure takes them: the other way round, the two could wait for each other.
      if (bookingId !== null) await tx.select({ id: bookings.id }).from(bookings).where(eq(bookings.id, bookingId)).for("key share");
      await write({ tx, night: await holdNight(tx, venueId, day), clock, now, office: administers });
    });
  } catch (error) {
    if (error instanceof Refused) return error.answer;
    throw error;
  }
  // Read after it is committed: were this to fail, the same press sent again finds itself done.
  return readNight(db, actor, venueId, day, input.readPhoto);
}

async function photoIdsOf(tx: Tx, itemId: string): Promise<readonly string[]> {
  const rows = await tx.select({ id: venueNightItemPhotos.fileId }).from(venueNightItemPhotos)
    .where(eq(venueNightItemPhotos.itemId, itemId))
    .orderBy(asc(venueNightItemPhotos.sortOrder), asc(venueNightItemPhotos.fileId));
  return rows.map((row) => row.id);
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** Puts the photographs with the item in this order. One taken off is left to the nightly pass, which deletes what no item names. */
async function keepPhotos(tx: Tx, venueId: string, itemId: string, wanted: readonly string[], had: readonly string[]): Promise<void> {
  if (sameList(wanted, had)) return;
  const added = wanted.filter((id) => !had.includes(id));
  if (added.length > 0) {
    // Held, so that the nightly pass, which passes over a row somebody holds, cannot take one that is being put with an item.
    const found = await tx.select({ id: files.id, contentType: files.contentType }).from(files)
      .where(and(inArray(files.id, added), eq(files.context, NIGHT_PHOTO_CONTEXT), eq(files.contextId, venueId), eq(files.visibility, "private")))
      .orderBy(asc(files.id))
      .for("update");
    const taken = await tx.select({ id: venueNightItemPhotos.fileId }).from(venueNightItemPhotos).where(inArray(venueNightItemPhotos.fileId, added));
    if (found.length !== added.length || taken.length > 0 || found.some((file) => !file.contentType.startsWith("image/"))) {
      refuse(409, "NIGHT_PHOTO_GONE", "One of the photographs is no longer there to keep with this. Add it again.");
    }
  }
  await tx.delete(venueNightItemPhotos).where(eq(venueNightItemPhotos.itemId, itemId));
  if (wanted.length > 0) {
    await tx.insert(venueNightItemPhotos).values(wanted.map((fileId, index) => ({ fileId, venueId, itemId, sortOrder: index })));
  }
}

/** A booking or a room an item names has to be this venue's own, and the booking on that night. */
async function refuseStrangers(held: Held, venueId: string, day: string, names: { readonly bookingId: string | null; readonly spaceId: string | null }): Promise<void> {
  const { tx, clock } = held;
  if (names.bookingId !== null) {
    const hours = nightHours(day, clock);
    const [booking] = await tx.select({ id: bookings.id }).from(bookings).where(and(
      eq(bookings.id, names.bookingId), eq(bookings.venueId, venueId), isNull(bookings.deletedAt),
      lt(bookings.startsAt, new Date(hours.endMs)), gt(bookings.endsAt, new Date(hours.startMs)),
    )).limit(1);
    if (booking === undefined) refuse(409, "NIGHT_BOOKING_NOT_THERE", "That booking is not on that night now. Choose another, or none.");
  }
  if (names.spaceId !== null) {
    const [space] = await tx.select({ id: spaces.id }).from(spaces)
      .where(and(eq(spaces.id, names.spaceId), eq(spaces.venueId, venueId), isNull(spaces.deletedAt))).limit(1);
    if (space === undefined) refuse(409, "NIGHT_ROOM_NOT_THERE", "That room is not one of this venue's now. Choose another, or none.");
  }
}

/** The item under that id, held; refused where the id belongs to another night or venue, saying no more than that it is used. */
async function holdItem(tx: Tx, night: NightRow, itemId: string): Promise<ItemRow | null> {
  const [item] = await tx.select().from(venueNightItems).where(eq(venueNightItems.id, itemId)).limit(1).for("update");
  if (item === undefined) return null;
  if (item.nightId !== night.id) refuse(409, "NIGHT_ITEM_ID_USED", "That id is already used for something else.");
  return item;
}

/** Whether the presser may change or take away what stands: whoever wrote it until the office has decided on it, and the office. */
function refuseOthersItem(held: Held, actor: RequestActor, item: ItemRow): void {
  if (held.office) return;
  if (item.decidedAt !== null) refuse(409, "NIGHT_ITEM_DECIDED", "The office has looked at this one, so only the office can change it now.");
  if (item.writtenByUserId !== actor.id) {
    refuse(403, "NIGHT_ITEM_NOT_YOURS", `${item.writtenByName} wrote this. Only they, or the office, can change it.`);
  }
}

/** Writes one thing used, damaged or noted, or changes it from the revision the page showed. */
export async function writeNightItem(input: NightPress, itemId: string, item: WriteNightItemData): Promise<Night | NightDeny> {
  const { actor, venueId, day } = input;
  return press(input, false, async (held) => {
    const { tx, night, now } = held;
    const stands = await holdItem(tx, night, itemId);
    const had = stands === null ? [] : await photoIdsOf(tx, itemId);
    const content = { kind: item.kind, words: item.words, quantity: item.quantity, bookingId: item.bookingId, spaceId: item.spaceId };
    const writtenAt = new Date(item.writtenAt);

    if (stands !== null) {
      if (stands.removedAt !== null) {
        refuse(409, "NIGHT_ITEM_REMOVED", `${stands.removedByName ?? "Someone"} took this away since you opened it. Write it as a new one if it should stay.`);
      }
      const same = stands.kind === content.kind && stands.words === content.words && stands.quantity === content.quantity
        && stands.bookingId === content.bookingId && stands.spaceId === content.spaceId && sameList(item.photoIds, had);
      // It stands as this press left it, or would leave it: sent again, it is done.
      if (same) return;
      if (item.revision !== stands.revision) {
        refuse(409, "NIGHT_ITEM_CHANGED", "This has changed since you opened it.");
      }
      refuseOutsideWindow(day, writtenAt.getTime(), now, held.clock, held.office);
      refuseOthersItem(held, actor, stands);
      await refuseStrangers(held, venueId, day, {
        bookingId: content.bookingId === stands.bookingId ? null : content.bookingId,
        spaceId: content.spaceId === stands.spaceId ? null : content.spaceId,
      });
      await tx.update(venueNightItems).set({
        ...content, revision: stands.revision + 1, changedAt: writtenAt, changedByName: actorName(actor),
        // What the office decided was about the words as they were.
        decidedAt: null, chargeMinor: null, chargeNote: null,
      }).where(eq(venueNightItems.id, itemId));
      await takeDecisionOff(tx, stands);
      await keepPhotos(tx, venueId, itemId, item.photoIds, had);
      return;
    }

    if (item.revision !== null) refuse(404, "NIGHT_ITEM_NOT_FOUND", "That is not on this night.");
    refuseOutsideWindow(day, writtenAt.getTime(), now, held.clock, held.office);
    const [written] = await tx.select({ rows: count() }).from(venueNightItems).where(eq(venueNightItems.nightId, night.id));
    if ((written?.rows ?? 0) >= NIGHT_ITEMS_MAX) refuse(409, "NIGHT_FULL", `A night holds up to ${String(NIGHT_ITEMS_MAX)} things.`);
    await refuseStrangers(held, venueId, day, content);
    const made = await tx.insert(venueNightItems).values({
      id: itemId, venueId, nightId: night.id, ...content,
      writtenAt: noLaterThan(now, item.writtenAt), writtenByUserId: actor.id, writtenByName: actorName(actor),
    }).onConflictDoNothing({ target: venueNightItems.id }).returning({ id: venueNightItems.id });
    // Another night's, written in the same moment: the night's row does not hold that one back.
    if (made.length === 0) refuse(409, "NIGHT_ITEM_ID_USED", "That id is already used for something else.");
    await keepPhotos(tx, venueId, itemId, item.photoIds, []);
  }, item.bookingId);
}

/** Takes one away. It stays on record with who did, is shown nowhere, and lets its photographs go. */
export async function removeNightItem(input: NightPress, itemId: string, body: RemoveNightItem): Promise<Night | NightDeny> {
  const { actor, day } = input;
  return press(input, false, async (held) => {
    const { tx, night, now } = held;
    const stands = await holdItem(tx, night, itemId);
    if (stands === null) refuse(404, "NIGHT_ITEM_NOT_FOUND", "That is not on this night.");
    if (stands.removedAt !== null) return;
    if (body.revision !== stands.revision) refuse(409, "NIGHT_ITEM_CHANGED", "This has changed since you opened it.");
    const removedAt = new Date(body.removedAt);
    refuseOutsideWindow(day, removedAt.getTime(), now, held.clock, held.office);
    refuseOthersItem(held, actor, stands);
    await releaseNightPhotos(tx, [itemId], now);
    await tx.update(venueNightItems).set({
      removedAt, removedByUserId: actor.id, removedByName: actorName(actor), revision: stands.revision + 1,
      decidedAt: null, chargeMinor: null, chargeNote: null,
    }).where(eq(venueNightItems.id, itemId));
    await takeDecisionOff(tx, stands);
  });
}

function sameMoment(a: Date | null, b: string | null): boolean {
  return a === null || b === null ? a === null && b === null : a.getTime() === Date.parse(b);
}

/** When the last guest left, as somebody on the floor says it. */
export async function setLastGuest(input: NightPress, body: SetLastGuest): Promise<Night | NightDeny> {
  const { actor, day } = input;
  return press(input, false, async (held) => {
    const { tx, night, now, clock } = held;
    if (sameMoment(night.lastGuestLeftAt, body.leftAt)) return;
    if (!sameMoment(night.lastGuestLeftAt, body.was)) {
      refuse(409, "NIGHT_CHANGED", `${night.lastGuestSaidByName ?? "Someone"} has changed when the last guest left since you opened this.`);
    }
    refuseOutsideWindow(day, Date.parse(body.writtenAt), now, clock, held.office);
    if (body.leftAt !== null) {
      const hours = nightHours(day, clock);
      const leftMs = Date.parse(body.leftAt);
      if (leftMs < hours.startMs || leftMs >= hours.endMs + NIGHT_GRACE_MS || leftMs > now.getTime() + NIGHT_FUTURE_TOLERANCE_MS) {
        refuse(400, "NIGHT_LAST_GUEST_NOT_THAT_NIGHT", "That time is not on this night.");
      }
    }
    await tx.update(venueNights).set(body.leftAt === null
      ? { lastGuestLeftAt: null, lastGuestSaidAt: null, lastGuestSaidByUserId: null, lastGuestSaidByName: null }
      : {
        lastGuestLeftAt: new Date(body.leftAt), lastGuestSaidAt: new Date(body.writtenAt),
        lastGuestSaidByUserId: actor.id, lastGuestSaidByName: actorName(actor),
      }).where(eq(venueNights.id, night.id));
  });
}

/** Closes the night. A second press reads the first back, and one older than a close taken back does not close it again. */
export async function closeNight(input: NightPress, body: CloseNight): Promise<Night | NightDeny> {
  const { actor, venueId, day } = input;
  return press(input, false, async (held) => {
    const { tx, night, now } = held;
    const [earlier] = await tx.select({ nightId: venueNightCloses.nightId }).from(venueNightCloses)
      .where(and(eq(venueNightCloses.venueId, venueId), eq(venueNightCloses.pressKey, body.key))).limit(1);
    if (earlier !== undefined) {
      if (earlier.nightId !== night.id) refuse(409, "IDEMPOTENCY_KEY_REUSED", "This press was already used for another night.");
      return;
    }
    if (await liveClose(tx, night.id) !== null) return;
    refuseOutsideWindow(day, Date.parse(body.closedAt), now, held.clock, held.office);
    const closedAt = noLaterThan(now, body.closedAt);
    const [undone] = await tx.select({ at: venueNightCloses.undoneAt, by: venueNightCloses.undoneByName }).from(venueNightCloses)
      .where(and(eq(venueNightCloses.nightId, night.id), isNotNull(venueNightCloses.undoneAt)))
      .orderBy(desc(venueNightCloses.undoneAt)).limit(1);
    if (undone !== undefined && undone.at !== null && undone.at.getTime() > closedAt.getTime()) {
      refuse(409, "NIGHT_REOPENED_SINCE", `${undone.by ?? "Someone"} opened this night again after you closed it. Look through it and close it again.`);
    }
    await tx.insert(venueNightCloses).values({
      venueId, nightId: night.id, pressKey: body.key, closedAt, closedByUserId: actor.id, closedByName: actorName(actor),
    });
  });
}

/** Takes a close back: whoever made it, while the floor may still write on the night, or the office until it is looked through. */
export async function reopenNight(input: NightPress, body: ReopenNight): Promise<Night | NightDeny> {
  const { actor, day } = input;
  return press(input, false, async (held) => {
    const { tx, night, now } = held;
    const [close] = await tx.select().from(venueNightCloses)
      .where(and(eq(venueNightCloses.id, body.closeId), eq(venueNightCloses.nightId, night.id))).limit(1);
    if (close === undefined) refuse(404, "NIGHT_CLOSE_NOT_FOUND", "That close is not on this night.");
    if (close.undoneAt !== null) return;
    refuseOutsideWindow(day, Date.parse(body.reopenedAt), now, held.clock, held.office);
    const undoneAt = noLaterThan(now, body.reopenedAt);
    if (!held.office && close.closedByUserId !== actor.id) {
      refuse(403, "NIGHT_CLOSE_NOT_YOURS", `${close.closedByName} closed this night. Only they, or the office, can open it again.`);
    }
    // Also where something came in after the review: the office's decisions and its note are not the floor's to undo.
    if (night.reviewedAt !== null) {
      refuse(409, "NIGHT_REVIEWED", "The office has looked through this night. What comes in now is added to it as it stands.");
    }
    await tx.update(venueNightCloses).set({
      // Never before the close itself, whatever two devices' clocks say.
      undoneAt: new Date(Math.max(undoneAt.getTime(), close.closedAt.getTime())),
      undoneByUserId: actor.id, undoneByName: actorName(actor),
    }).where(eq(venueNightCloses.id, close.id));
  });
}

/** The general audit log's record of a night looked through: ids and pence, never anybody's words. */
export const NIGHT_REVIEWED = "venue_night.reviewed";

/** The office's look through a closed night: a figure or nothing for each thing, all in one press. */
export async function reviewNight(input: NightPress, body: ReviewNightData): Promise<Night | NightDeny> {
  const { actor, venueId, day } = input;
  return press(input, true, async (held) => {
    const { tx, night, now } = held;
    const close = await liveClose(tx, night.id);
    if (close === null) refuse(409, "NIGHT_NOT_CLOSED", "This night is open again. It can be looked through once it is closed.");
    const items = await standingItems(tx, night.id);
    const asked = new Map(body.items.map((item) => [item.id, item]));
    if (close.id !== body.closeId || items.length !== asked.size || items.some((item) => asked.get(item.id)?.revision !== item.revision)) {
      refuse(409, "NIGHT_CHANGED", "Something on this night has changed since you opened it. Look at it again before you decide.");
    }
    if (items.some((item) => !nightItemIsChargeable(item.kind) && (asked.get(item.id)?.chargeMinor ?? null) !== null)) {
      refuse(400, "NIGHT_ITEM_NOT_CHARGEABLE", "A note about the building is not something to charge for.");
    }
    const unchanged = night.reviewedAt !== null && !night.decisionTakenOff && night.reviewNote === body.note && items.every((item) => {
      const decision = asked.get(item.id);
      return item.decidedAt !== null && item.chargeMinor === decision?.chargeMinor && item.chargeNote === decision.note;
    });
    // The same decisions sent again: they stand, under the name and the time they were made.
    if (unchanged) return;
    if (!sameMoment(night.reviewedAt, body.was)) {
      // Somebody else's look, or the note without a name an erasure took out: true of both.
      const last = night.reviewedByName === null ? "" : `, last looked through by ${night.reviewedByName},`;
      refuse(409, "NIGHT_CHANGED", `This night${last} has changed since you opened it. Read it again before you change it.`);
    }
    for (const item of items) {
      const decision = asked.get(item.id);
      await tx.update(venueNightItems)
        .set({ decidedAt: now, chargeMinor: decision?.chargeMinor ?? null, chargeNote: decision?.note ?? null })
        .where(eq(venueNightItems.id, item.id));
    }
    await tx.update(venueNights)
      .set({ reviewedAt: now, reviewedByUserId: actor.id, reviewedByName: actorName(actor), reviewNote: body.note, decisionTakenOff: false })
      .where(eq(venueNights.id, night.id));
    await tx.insert(generalAuditLog).values({
      actorUserId: actor.id,
      action: NIGHT_REVIEWED,
      targetType: "venue_night",
      targetId: night.id,
      summary: "A closed night looked through.",
      metadata: { venueId, day, charges: body.items.flatMap((item) => (item.chargeMinor === null ? [] : [{ itemId: item.id, minor: item.chargeMinor }])) },
    });
  });
}
