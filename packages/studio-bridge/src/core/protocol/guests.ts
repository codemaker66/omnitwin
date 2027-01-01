import { PLAN_GUEST_NOTICE_VERSION, planGuestDayHasCome, type PlanGuestsMark, type PlanGuestSeat, type PlanGuestSet, type PlanGuestsSaveRequest } from "@omnitwin/types/plan-guests";
import { isTooMany, madeWhole, mergeGuests, sameGuests, stillThere, withoutRemoved, type MergedGuests, type Missing } from "../records/guest-merge.js";
import { lastWritten, TAKEN_BACK, UNANSWERED_MOST, type GuestsBase, type GuestsRecordV1, type GuestsSent } from "../records/guests-record.js";
import type { GuestsLook, PlacingGuests } from "../records/types.js";
import type { Heard } from "./answers.js";
import { meaningOfGuestsRead, meaningOfGuestsSaved, type CameGuests } from "./guests-answers.js";
import { withoutErased } from "./guests-erased.js";
import { TIMING } from "./timing.js";

// ---------------------------------------------------------------------------
// Guests' names and needs kept with a plan (contract 7): a machine of its own,
// beside the plan's. Typing a name and moving furniture never clash.
//
// Nothing is sent before somebody here has said yes to how names are kept.
// What the platform has is laid beside what this device has, and nobody is lost
// by it (guest-merge.ts). What the platform took away goes from here first, and
// only then is anything sent.
//
// The guests themselves stand in the device's records and not in this state,
// which any part of the page may hold: each step is given them afresh. What the
// platform has just said of them is here until it is written down, and no
// longer. The plan goes first and its guests after it, so a guest never comes
// to have a seat in a room that the platform has not got.
// ---------------------------------------------------------------------------

const NOBODY: PlanGuestSet = { cards: [], waiting: [] };
const isNobody = ({ cards, waiting }: PlanGuestSet): boolean => cards.length + waiting.length === 0;
const setOf = ({ cards, waiting }: PlanGuestSet): PlanGuestSet => ({ cards, waiting });

/** A save with no answer is given up as never made once the platform has been without it for this long. */
const LOST_MS = 60_000;
/** Clashes one after another are answered at once this often, and then with a wait. */
const AT_ONCE = 3;

/** Why guests that are to be kept with the plan are not. Each ends with what it waits for, and is then tried again. */
export type GuestsStop =
  /** The platform does not take one of them. Until somebody here is changed. */
  | { readonly why: "refused" }
  /** What two people have written down is more than a plan keeps. Until somebody here is changed. */
  | { readonly why: "too-many" }
  /** The device takes nothing more. */
  | { readonly why: "no-room" }
  /** The words about how names are kept are of another version than this page's, which has to be loaded again. */
  | { readonly why: "out-of-date" }
  /** The day on which they are taken away is here. Until the plan has another date: `revision` is the version that had this one. */
  | { readonly why: "day-passed"; readonly eventDay: string | null; readonly removeOn: string; readonly revision: number | null };

/** Somebody who was given a seat here that another guest had been saved at first. */
export interface MovedHere { readonly tableId: string; readonly seatId: string; readonly waiting: string }

export interface GuestsAsk {
  readonly request: number;
  /** A sign-in that was not taken is shown once more with a new token. */
  readonly fresh: boolean;
  /** Null: what the platform has is read. */
  readonly save: PlanGuestsSaveRequest | null;
}

export interface GuestsState {
  /** What whoever is here may see and keep with this plan, as the platform last said. */
  readonly may: "unknown" | "closed" | "unreadable" | "seats" | "names";
  /** The seats that somebody has, for whoever is told no more than that. */
  readonly taken: readonly PlanGuestSeat[];
  /** The platform's mark, where it had nobody and nothing was written down here of it. */
  readonly stands: PlanGuestsMark | null;
  /** The mark for which a read has shown nothing: it is not read for that one again. */
  readonly silentAt: string | null;
  /** Said by the platform, and not laid beside what is here yet. */
  readonly came: CameGuests | null;
  /** The platform may have others than this device knows of: they are read before anything is sent. */
  readonly unread: boolean;
  readonly ask: GuestsAsk | null;
  /** How often in a row no answer came, and how often in a row there was a clash. */
  readonly tries: number;
  readonly clashes: number;
  /** By a clock that only goes on. Null: nothing waits. */
  readonly waitsTill: number | null;
  /** The first change that is not sent. */
  readonly since: number | null;
  /** The last save that nobody answered, or this page's beginning. */
  readonly lostAt: number;
  readonly stop: GuestsStop | null;
  readonly moved: readonly MovedHere[];
  /** The event's date when the platform last said until when they are kept. Undefined: not known to be this one. */
  readonly dated: string | null | undefined;
  /** The day on which all of it is taken away, as the platform last said. Null while nothing dates it. */
  readonly until: string | null;
  /** Somebody who was written down here was taken off the plan for good while this page, or this device, was away. */
  readonly takenOff: boolean;
  /** How often something was taken away from here because the platform had taken it away: an editor forgets what it could bring back. */
  readonly gone: number;
  readonly requests: number;
}

export const guestsBegun = (now: number): GuestsState => ({
  may: "unknown", taken: [], stands: null, silentAt: null, came: null, unread: false, ask: null, tries: 0, clashes: 0, waitsTill: null, since: null, lostAt: now, stop: null, moved: [], dated: undefined, until: null, takenOff: false, gone: 0, requests: 0,
});

/** How the plan itself stands on this page. */
export interface GuestsPlace {
  /** Studio's number for the room. */
  readonly slot: string;
  /** This tab sends, and whoever the plan was opened for is signed in. */
  readonly sends: boolean;
  readonly online: boolean;
  /** The plan's version on this page, and whether the platform has a later one. */
  readonly revision: number | null;
  readonly isBehind: boolean;
  /** The plan waits for a reload, for whatever reason, and until then this page opens no later version of it. */
  readonly isLeft: boolean;
  /** Nothing of the plan itself waits to be saved or decided. */
  readonly isSaved: boolean;
}

export interface GuestsHere { readonly at: GuestsPlace; readonly look: GuestsLook; readonly now: number; readonly newId: () => string }

export type GuestsEvent =
  /** With the plan, when this page opened it. */
  | { readonly type: "came"; readonly came: CameGuests }
  /** The plan is asked about once a minute, and this comes with it. */
  | { readonly type: "marked"; readonly mark: PlanGuestsMark | null }
  /** Somebody here has written a guest down or taken one out, in this tab or in another. */
  | { readonly type: "changed" }
  /** The plan stands otherwise than before, or what this machine asked for has been written down. */
  | { readonly type: "stands" }
  /** They have come back to the page, or the connection has. */
  | { readonly type: "looked" }
  | { readonly type: "hidden" }
  | { readonly type: "waited" }
  | { readonly type: "answered"; readonly request: number; readonly answer: Heard }
  /** Their yes to how names are kept. */
  | { readonly type: "keep" }
  | { readonly type: "remove-all" };

export type GuestsEffect =
  | { readonly type: "ask"; readonly ask: GuestsAsk }
  | { readonly type: "wait"; readonly afterMs: number }
  /** The plan's own machine finds out how it stands. */
  | { readonly type: "check-plan" };

/** What is to stand on the device from now on. It is written before the effects are carried out, and where it cannot be, they are not. */
export type GuestsPlacing = Pick<PlacingGuests, "set" | "record" | "removal">;
export interface GuestsTold { readonly state: GuestsState; readonly place: GuestsPlacing | null; readonly effects: readonly GuestsEffect[] }

const still = (state: GuestsState): GuestsTold => ({ state, place: null, effects: [] });
const places = (state: GuestsState, place: GuestsPlacing, effects: readonly GuestsEffect[] = []): GuestsTold => ({ state, place, effects });
/** The device took nothing of it. What came is read again once there may be room. */
export const notPlaced = (state: GuestsState): GuestsState => ({ ...state, ask: null, unread: true, stop: { why: "no-room" } });

const recordOf = ({ record }: GuestsLook): GuestsRecordV1 | null => (record.kind === "record" ? record.record : null);
/** Something here cannot be read. It may hold a name that is nowhere else, so nothing is written over it and nothing is sent beside it. */
export const isUnreadable = ({ record, here }: GuestsLook): boolean => record.kind === "unreadable" || here === "guests-unreadable";
const hereOf = ({ here }: GuestsLook): PlanGuestSet => (here === "guests-unreadable" ? NOBODY : here);
const isShort = ({ cards, people }: Missing): boolean => cards || people;
/** Everybody here, with those who stood in a record that went from here by itself. */
const wholeOf = (look: GuestsLook, newId: () => string): MergedGuests => madeWhole(lastWritten(recordOf(look)), look.missing, hereOf(look), newId);

/** What the platform had when this device last knew the same. Null where it has not said yet. */
function baseOf({ stands }: GuestsState, look: GuestsLook): GuestsBase | null {
  return recordOf(look)?.base ?? (stands === null ? null : { ...stands, set: NOBODY });
}

/** Whether somebody here has said yes to the words that this page shows of how names are kept. */
export const hasSaidYes = (look: GuestsLook): boolean => recordOf(look)?.yes === PLAN_GUEST_NOTICE_VERSION;

/** Whom the platform is to have. Without a yes that is nobody whom it has not had: whoever was taken out here goes from it, and nothing that was written here leaves. */
function goingOf(yes: string | null, base: PlanGuestSet, here: PlanGuestSet): PlanGuestSet {
  return yes === PLAN_GUEST_NOTICE_VERSION || isNobody(here) ? here : stillThere(base, here, yes === TAKEN_BACK);
}

/** Once everybody is gone from the platform who was to go with it, the yes that was taken back is over. */
const yesAfter = (yes: string | null, base: PlanGuestSet, here: PlanGuestSet): string | null => (yes === TAKEN_BACK && sameGuests(goingOf(yes, base, here), base) ? null : yes);

/** What of the guests here is to go, and whether some of them stay on this device because nobody has said yes. */
export function guestsOwed(state: GuestsState, look: GuestsLook): { readonly goes: boolean; readonly stays: boolean } {
  const base = baseOf(state, look)?.set ?? NOBODY, here = wholeOf(look, () => "").set, going = goingOf(recordOf(look)?.yes ?? null, base, here);
  return { goes: !sameGuests(going, base), stays: !sameGuests(going, here) };
}

function waits(state: GuestsState, afterMs: number, now: number, effects: readonly GuestsEffect[] = []): GuestsTold {
  return { state: { ...state, waitsTill: now + afterMs }, place: null, effects: [...effects, { type: "wait", afterMs }] };
}
const backoff = (tries: number): number => 1_000 * (TIMING.retryWaitsS[Math.min(tries, TIMING.retryWaitsS.length) - 1] ?? 1);

function asks(state: GuestsState, save: PlanGuestsSaveRequest | null, fresh = false): GuestsTold {
  const ask: GuestsAsk = { request: state.requests + 1, fresh, save };
  return { state: { ...state, ask, waitsTill: null, requests: ask.request }, place: null, effects: [{ type: "ask", ask }] };
}

/** What came says no more than this page knows. */
function isOld({ guests }: CameGuests, base: GuestsBase | null): boolean {
  return base !== null && guests !== null && guests !== "unreadable" && guests.as === "names" && guests.revision === base.revision && guests.removals === base.removals;
}

/** Whether the platform's guests have to be read and laid beside those here before anything of them goes. What was read last says more than that it was to be read. */
export function waitsForRoom(state: GuestsState, look: GuestsLook): boolean {
  const base = baseOf(state, look);
  return (state.came === null ? state.unread || base === null : !isOld(state.came, base)) || isShort(look.missing);
}

/** The guests that the platform has sit in a later room than the one that is shown here, and only a reload shows that one. A page that waits for one for another reason learns it from what came. */
export const isLate = ({ came }: GuestsState, at: GuestsPlace): boolean => at.isBehind || (at.isLeft && came !== null && came.planRevision !== at.revision);

/** What there is to do now, if anything. */
function next(state: GuestsState, here: GuestsHere): GuestsTold {
  const { at, look, now } = here, { stop, came } = state;
  if (!at.sends || state.ask !== null || isUnreadable(look) || stop?.why === "no-room" || stop?.why === "too-many") return still(state);
  // While the plan has a later version nothing is laid beside what is here: that room is the one that they have their seats in.
  // What is written down meanwhile goes all the same, over what this page last read of them.
  if (isLate(state, at) && waitsForRoom(state, look)) return still(state);
  if (isLate(state, at) && came !== null) return next({ ...state, came: null, unread: false, tries: 0 }, here);
  if (came !== null) return lays({ ...state, came: null }, came, here);
  if (state.may !== "names") return still(state);
  if (stop?.why === "day-passed" && stop.revision !== at.revision) return next({ ...state, stop: null, unread: true }, here);
  if (!at.online || !at.isSaved || (state.waitsTill !== null && now < state.waitsTill)) return still(state);
  const base = baseOf(state, look);
  // Records that went from here by themselves come back first: what is left would be taken for all that there is.
  if (state.unread || base === null || isShort(look.missing)) return asks({ ...state, unread: true }, null);
  // Nobody has to have read anything to take everybody away, and no day is too late for it.
  if (guestsOwed(state, look).goes) return stop === null || isNobody(goingOf(recordOf(look)?.yes ?? null, base.set, hereOf(look))) ? sends(state, base, here) : still(state);
  // The event was given another date, and with it they are kept until another day.
  if (!isNobody(base.set) && state.dated !== look.eventDate && !at.isBehind) return asks({ ...state, unread: true }, null);
  return still({ ...state, since: null, waitsTill: null });
}

const isSent = ({ saveId }: GuestsSent, save: PlanGuestsSaveRequest): boolean => saveId === save.saveId;

/** All of them go, each time. It is written down first that they may have gone: whatever the platform takes away later may have been among them. */
function sends(state: GuestsState, base: GuestsBase, { at, look, newId }: GuestsHere): GuestsTold {
  const record = recordOf(look), set = setOf(goingOf(record?.yes ?? null, base.set, hereOf(look))), { revision: expectedRevision, removals } = base;
  // The same once more is the same save: it is made once, and known by its number.
  const again = record?.unanswered.find((one) => one.expectedRevision === expectedRevision && one.removals === removals && sameGuests(one.set, set));
  const saveId = again?.saveId ?? newId(), save = { saveId, expectedRevision, removals, noticeVersion: isNobody(set) ? "" : PLAN_GUEST_NOTICE_VERSION, cards: [...set.cards], waiting: [...set.waiting] };
  const unanswered = [...(record?.unanswered ?? []).filter((one) => !isSent(one, save)), { saveId, expectedRevision, removals, set }].slice(-UNANSWERED_MOST);
  const asked = asks({ ...state, since: null }, save);
  return places(asked.state, { record: { v: 1, slot: at.slot, base, unanswered, yes: record?.yes ?? null, removeOn: record?.removeOn ?? null } }, asked.effects);
}

/** What the platform has is laid beside what is here. */
function lays(state: GuestsState, { planRevision, at: platformTime, guests }: CameGuests, here: GuestsHere): GuestsTold {
  const { at, look, now, newId } = here;
  if (guests === null || guests === "unreadable") return next({ ...state, unread: false }, here);
  // Of another version of the room than this page shows. The plan's own machine opens a later one, and then they come with it.
  if (planRevision !== at.revision) {
    const tries = state.tries + 1;
    return waits({ ...state, unread: true, tries }, backoff(tries), now, [{ type: "check-plan" }]);
  }
  if (guests.as === "seats") return forgets(state, here);
  const record = recordOf(look), base = record?.base ?? null, theirs = setOf(guests), { revision, removals, removeOn } = guests;
  const rests = { ...state, unread: false, tries: 0, waitsTill: null };
  // Asked for before the last of them was saved, or of a platform that was put back to an earlier day: nothing here goes by it.
  if (base !== null && (revision < base.revision || removals < base.removals)) {
    const tries = state.tries + 1;
    return waits({ ...state, tries }, backoff(tries), now);
  }
  // A save that is made moves the revision by one, and the platform says which saves made the last of them. Of one that is
  // longer ago it cannot be said any more: nobody is lost by it, and whatever the platform took away may have been in it.
  const made = ({ saveId, expectedRevision }: GuestsSent): boolean | null => (expectedRevision >= revision ? false : guests.saves.length < revision - expectedRevision ? null : guests.saves[revision - expectedRevision - 1] === saveId);
  const mark = { revision, removals }, sent = record?.unanswered ?? [], last = sent.filter((one) => made(one) === true).pop();
  const had = [...(base === null ? [] : [base.set]), ...sent.filter((one) => made(one) !== false).map(({ set }) => set)];
  if (planGuestDayHasCome(removeOn, platformTime.slice(0, 10))) {
    const stop: GuestsStop = { why: "day-passed", eventDay: null, removeOn: removeOn ?? "", revision: at.revision };
    return leaves({ ...rests, stands: mark, stop, dated: datedBy(here) }, [...had, theirs], NOBODY, here);
  }

  const isRemoval = base !== null && removals !== base.removals, all = together(had);
  const rid = isRemoval ? withoutErased(all, theirs) : (set: PlanGuestSet): PlanGuestSet => set;
  const whole = wholeOf(look, newId), mine = rid(isRemoval ? withoutRemoved(all, theirs, whole.set) : whole.set);
  // Whoever was taken out here since a save that was made does not come back.
  const merged = mergeGuests(rid(last?.set ?? base?.set ?? NOBODY), mine, theirs, newId), waiting = new Set(merged.set.waiting.map(({ id }) => id));
  if (isTooMany(merged.set)) return still({ ...rests, stop: { why: "too-many" } });
  const settled: GuestsState = {
    ...rests, stands: mark, silentAt: null, stop: state.stop?.why === "out-of-date" ? state.stop : null, dated: datedBy(here), gone: state.gone + Number(isRemoval),
    takenOff: state.takenOff || !sameGuests(mine, whole.set),
    // By their numbers alone: whoever was taken away has none any more, and no line brings their name back to the screen.
    moved: [...state.moved, ...[...whole.moved, ...merged.moved].map((one) => ({ ...one.seat, waiting: one.waiting }))].filter((one) => waiting.has(one.waiting)),
  };
  if (record === null && isNobody(theirs)) return next(settled, here);
  const hasOwn = !sameGuests(merged.set, theirs), isKnown = guests.noticeVersion === PLAN_GUEST_NOTICE_VERSION && !isNobody(theirs);
  const goesOn: GuestsRecordV1 = {
    v: 1, slot: at.slot, base: { ...mark, set: theirs }, removeOn, unanswered: sent.filter((one) => one.expectedRevision >= revision && one.removals === removals),
    // Names that were written down here and never sent wait for a yes at this device. Where there are none, the plan's has been given, and it goes with the last of them.
    yes: isKnown && !hasOwn ? PLAN_GUEST_NOTICE_VERSION : isNobody(theirs) && !hasOwn && base !== null && !isNobody(base.set) ? null : yesAfter(record?.yes ?? null, theirs, merged.set),
  };
  const isOther = isRemoval || isShort(look.missing) || !sameGuests(merged.set, hereOf(look));
  if (!isOther && JSON.stringify(goesOn) === JSON.stringify(record)) return next(settled, here);
  return places(settled, { record: goesOn, ...(isOther ? { set: merged.set } : {}), ...(isRemoval ? { removal: true } : {}) });
}

/** The event's date that the platform went by, where it has the one that stands here. */
const datedBy = ({ at, look }: GuestsHere): string | null | undefined => (at.isSaved ? look.eventDate : undefined);

const together = (sets: readonly PlanGuestSet[]): PlanGuestSet => ({ cards: sets.flatMap(({ cards }) => cards), waiting: sets.flatMap(({ waiting }) => waiting) });

/** Everybody that the platform had goes from here, and who was never there stays. */
function leaves(state: GuestsState, had: readonly PlanGuestSet[], has: PlanGuestSet, { look }: GuestsHere): GuestsTold {
  const record = recordOf(look), mine = hereOf(look), set = withoutRemoved(together(had), has, mine);
  if (record === null && sameGuests(set, mine)) return still(state);
  return places({ ...state, moved: [], gone: state.gone + 1 }, { set, record: null, removal: true });
}

/** Whoever is here is told of taken seats and no more. They may have seen names before, and have them on this device. */
function forgets(state: GuestsState, here: GuestsHere): GuestsTold {
  const record = recordOf(here.look), rests = { ...state, unread: false, tries: 0, waitsTill: null };
  return record?.base ? leaves(rests, [record.base.set, ...record.unanswered.map(({ set }) => set)], NOBODY, here) : still(rests);
}

/** The platform's word on whether names are kept here at all, as soon as it is heard. */
function told(state: GuestsState, came: CameGuests): GuestsState {
  const { guests } = came;
  if (guests === null || guests === "unreadable") return { ...state, may: guests === null ? "closed" : "unreadable", taken: [], until: null, came: null };
  return { ...state, may: guests.as, taken: guests.as === "seats" ? guests.taken : [], until: guests.as === "names" ? guests.removeOn : null, came };
}

export function onGuests(state: GuestsState, event: GuestsEvent, here: GuestsHere): GuestsTold {
  const { look, now, at } = here;
  switch (event.type) {
    case "came": return next(told(state, event.came), here);
    case "marked": return marked(state, event.mark, here);
    case "stands": return next(state, here);
    case "waited": return next({ ...state, waitsTill: null }, here);
    case "looked": return next(comesBack(state), here);
    case "hidden": return next(state.since === null ? state : { ...state, waitsTill: null }, here);
    case "answered": return state.ask?.request === event.request ? answered({ ...state, ask: null }, state.ask, event.answer, here) : still(state);
    case "changed": return changed(state, here);
    case "keep": {
      if (state.may !== "names" || isUnreadable(look)) return still(state);
      const record = recordOf(look);
      return places({ ...state, waitsTill: null }, {
        record: { v: 1, slot: at.slot, base: baseOf(state, look), unanswered: record?.unanswered ?? [], yes: PLAN_GUEST_NOTICE_VERSION, removeOn: record?.removeOn ?? null },
      });
    }
    case "remove-all": {
      if (isUnreadable(look) || isNobody(hereOf(look))) return still(state);
      const { stop } = state, isHeld = stop?.why === "no-room" || stop?.why === "too-many", record = recordOf(look);
      // As easily as it was given the yes is taken back: whoever is written down after this is not kept with the plan unasked.
      const isThere = record !== null && (!isNobody(record.base?.set ?? NOBODY) || record.unanswered.length > 0), yes = isThere ? TAKEN_BACK : null;
      return places({ ...state, moved: [], takenOff: false, since: now, waitsTill: null, gone: state.gone + 1, unread: state.unread || isHeld, stop: isHeld || stop?.why === "refused" ? null : stop }, { set: NOBODY, record: record === null ? null : { ...record, yes }, removal: true });
    }
  }
}

/** They look at the page again: what it had given up is tried once more. The venue may have moved the event in its diary, which is no change of the plan. */
function comesBack(state: GuestsState): GuestsState {
  const { stop } = state, looksAgain = { ...state, waitsTill: null, tries: 0, clashes: 0 };
  return stop?.why === "no-room" || stop?.why === "day-passed" ? { ...looksAgain, stop: null, unread: true } : looksAgain;
}

/** Somebody here was written down, changed or taken out. It goes as a change of the room does: a moment after the last, and not much later than the first. */
function changed(state: GuestsState, here: GuestsHere): GuestsTold {
  const { look, now } = here, hasRoom = state.stop?.why === "no-room" || state.stop?.why === "too-many", waiting = new Set(hereOf(look).waiting.map(({ id }) => id));
  const since = state.since ?? now, left = Math.max(0, Math.min(now + TIMING.quietMs, since + TIMING.latestMs) - now);
  const stands: GuestsState = { ...state, since, unread: state.unread || hasRoom, stop: hasRoom || state.stop?.why === "refused" ? null : state.stop, moved: state.moved.filter((one) => waiting.has(one.waiting)) };
  // What waits for a platform that did not answer goes on waiting: another name is no reason to ask it sooner.
  if (state.waitsTill !== null && (state.tries > 0 || state.clashes > 0)) return still(stands);
  return waits(stands, left, now);
}

/** A minute has passed, and the plan was asked about. */
function marked(state: GuestsState, mark: PlanGuestsMark | null, here: GuestsHere): GuestsTold {
  const { look, now } = here;
  // What is on its way, or was heard and not written down yet, says more than this does.
  if (state.ask !== null || state.came !== null || state.may === "unreadable") return still(state);
  if (mark === null) return still(state.may === "names" ? { ...state, may: "closed" } : state);
  const at = `${String(mark.revision)} ${String(mark.removals)}`;
  if (state.may !== "names") return state.silentAt === at ? still(state) : next({ ...state, may: "names", unread: true, silentAt: at, waitsTill: null }, here);
  const base = baseOf(state, look), record = recordOf(look);
  if (base === null || mark.revision !== base.revision || mark.removals !== base.removals) return next({ ...state, unread: true }, here);
  // Long enough after the last of them, and the platform still has what it had: none of them was made.
  if (record === null || record.unanswered.length === 0 || now - state.lostAt < LOST_MS || isUnreadable(look) || !here.at.sends) return next(state, here);
  return places(state, { record: { ...record, unanswered: [] } });
}

function answered(state: GuestsState, ask: GuestsAsk, answer: Heard, here: GuestsHere): GuestsTold {
  const { at, look, now } = here, { save } = ask;
  // Whoever it was asked for has gone, and their records with them, or what is left of them is not this page's to write.
  if (!at.sends) return still({ ...state, unread: true, lostAt: now });
  const again = (): GuestsTold => {
    const tries = state.tries + 1;
    return waits({ ...state, tries }, backoff(tries), now);
  };
  const meaning = save === null ? meaningOfGuestsRead(answer) : meaningOfGuestsSaved(answer);
  if (meaning.kind === "read") return next(told(state, meaning.came), here);
  if (meaning.kind === "signed-out" && !ask.fresh) return asks(state, save, true);
  const record = recordOf(look);
  if (meaning.kind === "ok" && save !== null) {
    const { revision, removeOn } = meaning, settled = { ...state, tries: 0, clashes: 0, dated: datedBy(here), until: removeOn, stop: null };
    // The guests went from here meanwhile, or another tab has read later ones.
    if (record?.base === null || record === null || isUnreadable(look) || record.base.revision > revision) return next({ ...settled, unread: true }, here);
    return places(settled, { record: { ...record, yes: yesAfter(record.yes, setOf(save), hereOf(look)), base: { revision, removals: save.removals, set: setOf(save) }, removeOn, unanswered: record.unanswered.filter((one) => one.expectedRevision >= revision && !isSent(one, save)) } });
  }
  if (save === null) {
    if (meaning.kind === "wait") return waits({ ...state, tries: state.tries + 1 }, 1_000 * (meaning.seconds ?? 0) || backoff(state.tries + 1), now);
    return meaning.kind === "lost" || meaning.kind === "unsent" ? again() : checksPlan(again());
  }
  // It may have been made. What the platform has now says whether it was, and not what was read while it was on its way.
  if (meaning.kind === "lost") {
    const tries = state.tries + 1;
    return waits({ ...state, came: null, unread: true, lostAt: now, tries }, backoff(tries), now);
  }
  if (meaning.kind === "ok") return still(state);
  // This one was not made. The same may have gone before without an answer, so it stays among those that may have been.
  return refused(state, meaning, here, again);
}

const checksPlan = ({ state, place, effects }: GuestsTold): GuestsTold => ({ state, place, effects: [...effects, { type: "check-plan" }] });

/** A save that the platform did not make, and has said so. */
function refused(state: GuestsState, meaning: Exclude<ReturnType<typeof meaningOfGuestsSaved | typeof meaningOfGuestsRead>, { readonly kind: "ok" | "read" | "lost" }>, { at, now }: GuestsHere, again: () => GuestsTold): GuestsTold {
  switch (meaning.kind) {
    case "wait": return meaning.seconds === null ? again() : waits({ ...state, tries: state.tries + 1 }, 1_000 * meaning.seconds, now);
    case "unsent": return again();
    case "signed-out":
    case "denied": return checksPlan(again());
    case "read-again": {
      const clashes = state.clashes + 1;
      return waits({ ...state, unread: true, clashes }, clashes < AT_ONCE ? 0 : backoff(clashes - AT_ONCE + 1), now);
    }
    case "closed": return still({ ...state, may: "closed" });
    case "other-notice": return still({ ...state, stop: { why: "out-of-date" } });
    case "day-passed": return still({ ...state, stop: { why: "day-passed", eventDay: meaning.eventDay, removeOn: meaning.removeOn, revision: at.revision } });
    case "refused": return still({ ...state, stop: { why: "refused" } });
  }
}
