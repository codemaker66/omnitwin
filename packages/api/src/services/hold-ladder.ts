import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { bookings } from "../db/schema.js";
import type { BookingDbConn, BookingMutationDeny, BookingRow } from "./booking-mutations.js";
import { holdsBeside } from "./booking-readiness.js";
import { resequenceLaddersAfterExit, type KeepsPlace, type LadderHold, type ResequenceResult, type WindowedLadderHold } from "./hold-hygiene.js";
import { lockRoomOptions, optionRefusal } from "./hold-option.js";
import {
  jointlyPromoted,
  writeConfirmedOverNotices,
  writeFreedNotices,
  writePromotionNotices,
  type HoldExit,
  type PromotionNotice,
  type PromotionNoticeRoles,
} from "./hold-promotion.js";
import type { HoldTakenBack } from "./hold-undo.js";

// ---------------------------------------------------------------------------
// The ladder a hold leaves and the one it joins.
//
// A room's holds for one time stand in order, and each client is told their
// place. Every writer that changes a place goes through here: a hold released,
// cancelled or put back to interest only, a hold moved to another time or
// room, a change of its option, a client's proposed time moved.
//
// The order the locks are taken in, the same for every one of them, is written
// in docs/engineering/diary.md: the rooms' options by room id, the bookings by
// id, then the room, the enquiry and the events.
//
// Two rules decide the rest:
//   - a hold never loses its place because of a change to another. When one
//     goes, those behind it move up; when one is given a later option, those
//     it goes behind move up. One that is moved or edited changes nobody who
//     stood ahead of it or beside it;
//   - nobody is given a place another hold has. The refusal names who has it
//     and the next free one (services/hold-option.ts).
// One thing goes before both: a hold moved straight back, the Diary's Undo,
// finds the ladder as it left it (services/hold-undo.ts).
// ---------------------------------------------------------------------------

/** Where a hold stands: its room and time, its option, and whether it shares it. */
export interface HoldPlace {
  readonly spaceId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly rank: number | null;
  readonly jointFlag: boolean;
}

/** The bookings already locked for a change of place, and the rooms they are in. */
export interface LockedLadders {
  readonly spaceIds: ReadonlySet<string>;
  readonly holds: readonly BookingRow[];
}

/**
 * The options of these rooms, in one order whichever is left and whichever is
 * joined, and then their live holds by id. Two moves that cross, and a move
 * beside a release, wait for one another here and never while holding what the
 * other needs. Taken before any other lock of the transaction.
 */
export async function lockLadders(conn: BookingDbConn, spaceIds: readonly string[]): Promise<LockedLadders> {
  const rooms = [...new Set(spaceIds)].sort();
  for (const spaceId of rooms) await lockRoomOptions(conn, spaceId);
  const holds = await conn
    .select()
    .from(bookings)
    .where(and(
      inArray(bookings.spaceId, rooms),
      eq(bookings.kind, "hold"),
      eq(bookings.status, "active"),
      isNull(bookings.deletedAt),
    ))
    .orderBy(asc(bookings.id))
    .for("update");
  return { spaceIds: new Set(rooms), holds };
}

export function cross(a: { readonly startsAt: Date; readonly endsAt: Date }, b: { readonly startsAt: Date; readonly endsAt: Date }): boolean {
  // Half-open: touching edges contest nothing.
  return a.startsAt.getTime() < b.endsAt.getTime() && b.startsAt.getTime() < a.endsAt.getTime();
}

/** A hold that joins others at one option stands behind those already there. */
const JOINED_LAST = new Date(8_640_000_000_000_000);

export interface LadderClosing {
  readonly resequence: ResequenceResult;
  /** Holds whose joint mark ends: nobody shares their place any more. */
  readonly jointEnded: ReadonlySet<string>;
  /** Holds that share their place with another once this is done. */
  readonly joint: ReadonlySet<string>;
  /** The option of the hold itself, when it stays in the room: the one it was
   *  given, or its joint partners' when their shared place moves up. */
  readonly stayedRank: number | null;
}

/**
 * How the holds of a room stand once one of them is no live hold any more:
 * released, lost, cancelled, put back to interest only. The whole of what it
 * stood in closes up, as the page foretells before it is done. Pure.
 */
export function ladderAfterLeaving(others: readonly WindowedLadderHold[], left: WindowedLadderHold): LadderClosing {
  return closedUp(others, left, null, () => false);
}

/**
 * How they stand once one of them has moved, or has another option or mark.
 * Only those that stood behind it move up. A 2nd option whose 1st was confirmed
 * stays 2nd when a 3rd is moved: nobody ahead of it has gone. Pure.
 *
 * `stays` is where it goes, when that is in the same room: it is then counted
 * at its new place, so a 1st option moved by an hour is still ahead of the 2nd
 * it crosses, and one given 2nd goes behind the hold that was 2nd, which moves
 * up. Its own option is the one it was given and is never closed up, unless it
 * `joins` a hold that moves up: said to share that place, it goes with it.
 */
export function ladderAfterMove(
  others: readonly WindowedLadderHold[],
  left: WindowedLadderHold,
  stays: HoldPlace | null,
  joins = false,
): LadderClosing {
  const behind = (hold: LadderHold): boolean => left.rank !== null && (hold.rank === null || hold.rank > left.rank);
  const withPartner = joins && stays !== null
    && others.some((hold) => hold.rank === stays.rank && behind(hold) && cross(hold, stays));
  return closedUp(others, left, stays, (hold) => hold.id === left.id ? !withPartner : !behind(hold));
}

/** A joint mark ends for a hold that shared with the one that left, or that
 *  moves up, and now shares its place with nobody. One that has not moved keeps
 *  its mark: its partner may not have been written yet. */
function closedUp(
  others: readonly WindowedLadderHold[],
  left: WindowedLadderHold,
  stays: HoldPlace | null,
  keeps: KeepsPlace,
): LadderClosing {
  const moved = stays === null ? null : {
    ...left, startsAt: stays.startsAt, endsAt: stays.endsAt, rank: stays.rank, jointFlag: stays.jointFlag, createdAt: JOINED_LAST,
  };
  const reckoned = resequenceLaddersAfterExit(moved === null ? others : [...others, moved], left, left.id, keeps);
  const toRank = new Map(reckoned.changes.map((change) => [change.id, change.toRank]));
  const placed = <T extends WindowedLadderHold>(hold: T): T => ({ ...hold, rank: toRank.get(hold.id) ?? hold.rank });
  const after = others.map(placed);
  const itself = moved === null ? null : placed(moved);
  const joint = jointlyPromoted(itself === null ? after : [...after, itself]);
  const sharedBefore = jointlyPromoted([...others, left]);
  return {
    resequence: {
      changes: reckoned.changes.filter((change) => change.id !== left.id),
      promotedToFirst: reckoned.promotedToFirst.filter((hold) => hold.id !== left.id),
    },
    jointEnded: new Set(others
      .filter((hold) => hold.jointFlag && !joint.has(hold.id) && (sharedBefore.has(hold.id) || toRank.has(hold.id)))
      .map((hold) => hold.id)),
    joint,
    stayedRank: itself?.rank ?? null,
  };
}

/**
 * Whether a hold that changes its place is still joint. Its mark is about the
 * holds it shares with, marked themselves or not, so it ends when it leaves
 * every one of them; one that shares with nobody yet keeps it. What the person
 * says now comes first.
 */
export function jointAfterMove(
  others: readonly WindowedLadderHold[],
  left: WindowedLadderHold,
  to: Omit<HoldPlace, "jointFlag">,
  staysInRoom: boolean,
  given: boolean | undefined,
): boolean {
  if (given !== undefined || !left.jointFlag) return given ?? false;
  const partners = others.filter((hold) => hold.rank !== null && hold.rank === left.rank && cross(hold, left));
  return partners.length === 0 || (staysInRoom && partners.some((hold) => hold.rank === to.rank && cross(hold, to)));
}

/** The next free option for a room and time: behind every hold there, with a
 *  ladder that has just closed up counted as it stands now. */
export function nextOption(
  holds: readonly BookingRow[],
  place: Pick<HoldPlace, "spaceId" | "startsAt" | "endsAt">,
  closing?: LadderClosing,
): number {
  const ranks = new Map((closing?.resequence.changes ?? []).map((change) => [change.id, change.toRank]));
  return 1 + Math.max(0, ...holds
    .filter((hold) => hold.spaceId === place.spaceId && cross(hold, place))
    .map((hold) => ranks.get(hold.id) ?? hold.rank ?? 0));
}

export interface PlannedMove {
  readonly closing: LadderClosing;
  readonly rank: number | null;
  readonly jointFlag: boolean;
  /** The other holds of the rooms it leaves and joins, as they stand after it. */
  readonly others: readonly BookingRow[];
}

/** Nothing closes up. */
const asItStands = (rank: number | null): LadderClosing => ({
  resequence: { changes: [], promotedToFirst: [] }, jointEnded: new Set(), joint: new Set(), stayedRank: rank,
});

/**
 * A hold changing its place, judged before anything is written: how the ladder
 * it leaves closes, and whether the option it brings is free where it goes. Only
 * a joint mark given with this very change shares an option it finds there: the
 * one it has was given for the holds it stood beside. Those are no reason to
 * refuse while it still crosses them, and nor is one it stood level with by
 * mistake, as two may be stored from before places were judged.
 *
 * `back` is what a move straight back gives back: the option in `to` is then
 * its own again, and nothing is judged.
 */
export function planHoldMove(
  ladders: LockedLadders,
  hold: BookingRow,
  to: Omit<HoldPlace, "jointFlag">,
  jointGiven: boolean | undefined,
  back: HoldTakenBack | null = null,
): PlannedMove | BookingMutationDeny {
  const others = back?.others ?? ladders.holds.filter((other) => other.id !== hold.id);
  const here = others.filter((other) => other.spaceId === hold.spaceId);
  const staysInRoom = to.spaceId === hold.spaceId;
  const jointFlag = back?.jointFlag ?? jointAfterMove(here, hold, to, staysInRoom, jointGiven);
  const closing = back?.settled === true ? asItStands(to.rank) : ladderAfterMove(here, hold, staysInRoom ? { ...to, jointFlag } : null, jointGiven === true);
  const rank = staysInRoom ? closing.stayedRank : to.rank;
  const ranks = new Map(closing.resequence.changes.map((change) => [change.id, change.toRank]));

  if (rank !== null && jointGiven !== true && back === null) {
    const standing = (staysInRoom ? here : others.filter((other) => other.spaceId === to.spaceId))
      .filter((other) => cross(other, to))
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || (a.id < b.id ? -1 : 1))
      .map((other) => ({ title: other.title, rank: ranks.get(other.id) ?? other.rank, was: other }));
    const already = (was: BookingRow): boolean =>
      staysInRoom && !(hold.jointFlag && jointGiven === false) && was.rank === hold.rank && hold.rank === rank && cross(was, hold);
    const refused = optionRefusal(standing, rank, (other) => already(other.was));
    if (refused !== null) return refused;
  }
  return {
    closing,
    rank,
    jointFlag,
    others: others.map((other) => ({ ...other, rank: ranks.get(other.id) ?? other.rank, jointFlag: other.jointFlag && !closing.jointEnded.has(other.id) })),
  };
}

/**
 * The closed ladder written, and the new 1st options' owners told, in the
 * transaction of whatever closed it: a promotion is never silent, and a notice
 * never outlives a change that was rolled back. Nothing is emailed here.
 */
export async function closeLadder(
  conn: BookingDbConn,
  input: {
    readonly venueId: string;
    readonly spaceId: string;
    readonly holds: readonly BookingRow[];
    readonly closing: LadderClosing;
    readonly exit: HoldExit;
    readonly actorUserId: string;
    readonly roles: PromotionNoticeRoles;
  },
): Promise<readonly PromotionNotice[]> {
  const { resequence, jointEnded, joint } = input.closing;
  const ranks = new Map(resequence.changes.map((change) => [change.id, change.toRank]));
  const byId = new Map(input.holds.map((hold) => [hold.id, hold]));
  for (const id of new Set([...ranks.keys(), ...jointEnded])) {
    const rank = ranks.get(id);
    await conn
      .update(bookings)
      .set({ ...(rank === undefined ? {} : { rank }), ...(jointEnded.has(id) ? { jointFlag: false } : {}), updatedAt: new Date() })
      .where(eq(bookings.id, id));
  }
  return writePromotionNotices(conn, {
    venueId: input.venueId,
    spaceId: input.spaceId,
    exit: input.exit,
    actorUserId: input.actorUserId,
    promoted: resequence.promotedToFirst.flatMap((promoted) => {
      const hold = byId.get(promoted.id);
      return hold === undefined ? [] : [{
        id: hold.id, title: hold.title, ownerUserId: hold.ownerUserId, jointFlag: joint.has(hold.id), startsAt: hold.startsAt, endsAt: hold.endsAt,
      }];
    }),
    roles: input.roles,
  });
}

/**
 * A hold is confirmed. Nobody moves up and nobody is told: the ones behind it
 * keep their places until it goes. But its own place is no option any more, so
 * a hold that shared it with nobody else is not joint. `ladder` is the room's
 * holds as they were locked, the confirmed one among them.
 */
export async function endMarksSharedWith(conn: BookingDbConn, confirmedId: string, ladder: readonly BookingRow[]): Promise<void> {
  const others = ladder.filter((hold) => hold.id !== confirmedId);
  const shared = jointlyPromoted(ladder), still = jointlyPromoted(others);
  const alone = others.filter((hold) => hold.jointFlag && shared.has(hold.id) && !still.has(hold.id)).map((hold) => hold.id);
  if (alone.length === 0) return;
  await conn.update(bookings).set({ jointFlag: false, updatedAt: new Date() }).where(inArray(bookings.id, alone));
}

/**
 * A booking is confirmed under the venue's rule (T-1116): the owner of each hold
 * on its room at a time that crosses its own is told, once, that it is. Their
 * hold stands where it stood: nothing is released and nobody moves up. Call
 * once the booking is written.
 */
export async function tellHoldsBeside(
  conn: BookingDbConn,
  input: { readonly confirmed: BookingRow; readonly actorUserId: string; readonly roles: PromotionNoticeRoles },
): Promise<readonly PromotionNotice[]> {
  const { confirmed, actorUserId, roles } = input;
  return writeConfirmedOverNotices(conn, {
    venueId: confirmed.venueId, spaceId: confirmed.spaceId, actorUserId, roles, holds: await holdsBeside(conn, confirmed),
  });
}

/**
 * A confirmed booking has gone from a room and time. The owner of a 1st option
 * under it was told there was nothing to offer the client yet, so they are told
 * now, unless another confirmed booking still stands over the hold. Call with
 * the room's options locked, once the booking is written.
 */
export async function tellFreedHolds(
  conn: BookingDbConn,
  input: {
    readonly venueId: string;
    readonly spaceId: string;
    readonly gone: { readonly id: string; readonly title: string; readonly startsAt: Date; readonly endsAt: Date };
    readonly exit: HoldExit;
    readonly actorUserId: string;
    readonly roles: PromotionNoticeRoles;
  },
): Promise<readonly PromotionNotice[]> {
  const first = (await conn
    .select()
    .from(bookings)
    .where(and(
      eq(bookings.spaceId, input.spaceId),
      eq(bookings.kind, "hold"),
      eq(bookings.status, "active"),
      eq(bookings.rank, 1),
      isNull(bookings.deletedAt),
    ))
    .orderBy(asc(bookings.id)))
    .filter((hold) => cross(hold, input.gone));
  const joint = jointlyPromoted(first);
  // Not itself, put back to provisional: it is the one that went.
  const holds = first.filter((hold) => hold.id !== input.gone.id).map((hold) => ({ ...hold, jointFlag: joint.has(hold.id) }));
  return writeFreedNotices(conn, { ...input, holds });
}
