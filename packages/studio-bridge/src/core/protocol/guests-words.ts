import { planGuestRemovalDay, type PlanGuestSet } from "@omnitwin/types/plan-guests";
import type { Action, Guests, GuestsNotice, Status } from "../../ports/studio-surface.js";
import { holdsGuests } from "../records/names.js";
import type { BridgeRecordV1, GuestsLook } from "../records/types.js";
import { guestsOwed, hasSaidYes, isLate, isUnreadable, waitsForRoom, type GuestsPlace, type GuestsState } from "./guests.js";
import { isAClients } from "./phase.js";
import type { BridgeState } from "./state.js";
import { venueOf } from "./status.js";
import { ACTION_WORDS, dayAndYear, GUEST_WORDS, inThisTab, RELOAD_WORDS, STATE_WORDS } from "./words.js";

// ---------------------------------------------------------------------------
// What the person is told of their guests' names, from what is known of them
// (contract 7.5). It decides nothing. The plan's line says "Saved" only once
// the names are saved too, and says so where only the names are not.
// ---------------------------------------------------------------------------

/** Why names that are to be kept with the plan are not, or cannot be shown here. */
export type GuestsTrouble = keyof typeof GUEST_WORDS.stopped;
const TROUBLES = Object.keys(GUEST_WORDS.stopped);
export const isTrouble = (said: unknown): said is GuestsTrouble => typeof said === "string" && TROUBLES.includes(said);

export interface GuestsSeen {
  readonly state: GuestsState;
  readonly look: GuestsLook;
  readonly at: GuestsPlace;
  readonly record: BridgeRecordV1;
  /** What the tab that saves has said of it, for one that does not. */
  readonly elsewhere: GuestsTrouble | null;
  /** How often another tab has taken names away for good. */
  readonly goneElsewhere: number;
  /** Studio's own records of them are open to it. */
  readonly canWrite: boolean;
}

/** So often in a row no answer came that it is said. */
const SILENT_AFTER = 3;
/** So many sentences about a seat are read, and the others are counted. */
const MOVED_MOST = 3;

const NOBODY: PlanGuestSet = { cards: [], waiting: [] };
const isNobody = ({ cards, waiting }: PlanGuestSet): boolean => cards.length + waiting.length === 0;
const hereOf = ({ here }: GuestsLook): PlanGuestSet => (here === "guests-unreadable" ? NOBODY : here);
const baseSet = ({ record }: GuestsLook): PlanGuestSet => (record.kind === "record" ? record.record.base?.set ?? NOBODY : NOBODY);

/** Where the guests of this plan are. Null where nobody has said that it keeps any. */
function whereOf({ state, look }: GuestsSeen): Guests["where"] | null {
  if (state.may === "seats") return "seats";
  if (state.may === "unreadable" || hasSaidYes(look) || !isNobody(baseSet(look))) return "plan";
  return state.may === "names" ? "device" : null;
}

/** After their day, whatever is written down here is this device's alone. */
const isOver = ({ state }: GuestsSeen): boolean => state.stop?.why === "day-passed";
const owes = (seen: GuestsSeen): boolean => !isOver(seen) && seen.state.may !== "seats" && guestsOwed(seen.state, seen.look).goes;

export function troubleOf(seen: GuestsSeen): GuestsTrouble | null {
  const { state, look, at, elsewhere } = seen, where = whereOf(seen);
  if (where === null || where === "seats") return null;
  if (state.may === "unreadable") return "unknown";
  if (isUnreadable(look)) return "unreadable";
  if (state.stop !== null && state.stop.why !== "day-passed") return state.stop.why;
  if (!owes(seen)) return null;
  if (state.may === "closed") return "closed";
  if (!at.online) return "offline";
  if (at.sends && at.isLeft && isLate(state, at) && waitsForRoom(state, look)) return "behind";
  return state.tries >= SILENT_AFTER ? "no-answer" : at.sends ? null : elsewhere;
}

/** Whether something of the guests is on no platform yet, and is meant to be. */
export const isOwing = (seen: GuestsSeen | null): boolean => seen !== null && owes(seen);

const wordsOf = ({ look }: GuestsSeen): ((words: string) => string) => (look.keptOn === "tab" ? inThisTab : (words) => words);

/**
 * The plan's own state as its standing lines are told from it: names that are kept with the plan do not stay on this
 * device, and what Studio keeps beside them still does.
 */
export function withoutKept(state: BridgeState, seen: GuestsSeen | null): BridgeState {
  if (seen === null || whereOf(seen) !== "plan" || isOver(seen) || isUnreadable(seen.look) || seen.state.may !== "names" || guestsOwed(seen.state, seen.look).stays) return state;
  const { beside } = seen.look;
  const left = (names: readonly string[]): readonly string[] => {
    const isHere = names.some(holdsGuests);
    return [
      ...names.filter((name) => !holdsGuests(name) && name !== "list"), ...(names.includes("list") ? ["guests/list"] : []),
      ...(isHere && beside.tables ? ["guests/tables"] : []), ...(isHere && beside.apart ? ["guests/apart"] : []),
    ];
  };
  // What can be done with the plan goes by who sits in its room, and not by where their names are kept.
  const isSeated = state.names.some((name) => holdsGuests(name) || name === "list");
  return { ...state, names: [...left(state.names), ...(isSeated ? ["guests/seated"] : [])], onlyHere: left(state.onlyHere) };
}

/** The plan's line, with what is so of its guests. Where the plan itself is not saved, that is said and nothing beside it. */
export function withGuests(status: Status, seen: GuestsSeen | null): Status {
  if (seen === null || (status.state !== "saved" && status.state !== "view-only")) return status;
  const trouble = troubleOf(seen), inWords = wordsOf(seen);
  if (trouble === null && !owes(seen)) return status;
  const says = trouble === null ? (status.state === "view-only" ? GUEST_WORDS.saving : null) : inWords(GUEST_WORDS.stopped[trouble]);
  // One sentence asks for the reload, and it says what for.
  const own = trouble === "behind" ? status.detail?.replace(RELOAD_WORDS.newer, "").trim() ?? "" : status.detail ?? "";
  const detail = [says ?? "", own].filter((line) => line !== "").join(" "), told = { ...status, detail: detail === "" ? null : detail, actions: [...status.actions, ...actionFor(trouble, seen, status)] };
  if (status.state === "view-only") return told;
  if (trouble === null) return { ...told, state: "saving", words: STATE_WORDS.saving };
  const isAway = trouble === "offline" || trouble === "no-answer";
  return { ...told, state: "not-saved", cause: trouble === "offline" ? "offline" : trouble === "no-answer" ? "unreachable" : "refused", words: isAway ? inWords(STATE_WORDS.offline) : GUEST_WORDS.notSaved };
}

/** What a press can do about it, in the tab that saves. */
export const actionOn = (trouble: GuestsTrouble | null): "retry" | "reload" | null =>
  trouble === "no-answer" || trouble === "no-room" ? "retry" : trouble === "out-of-date" || trouble === "unknown" || trouble === "behind" ? "reload" : null;

function actionFor(trouble: GuestsTrouble | null, { at }: GuestsSeen, { actions }: Status): readonly Action[] {
  const id = actionOn(trouble);
  return id === null || (id === "retry" && !at.sends) || actions.some((action) => action.id === id) ? [] : [{ id, label: ACTION_WORDS[id] }];
}

/** Who can see them, and until when. */
function lineOf(seen: GuestsSeen, where: Guests["where"]): string | null {
  const { state, look, record } = seen, here = hereOf(look), inWords = wordsOf(seen);
  if (where === "seats") return state.taken.length === 0 ? null : GUEST_WORDS.seats(state.taken.length);
  const went = look.wentOn ?? (state.stop?.why === "day-passed" && state.gone > 0 ? state.stop.removeOn : null);
  if (isNobody(here)) return went === null ? null : GUEST_WORDS.went(dayAndYear(went), look.eventDate !== null && planGuestRemovalDay({ diaryDay: null, briefDay: look.eventDate, enquiryDay: null, changedDay: null }) === went);
  if (isOver(seen)) return inWords(GUEST_WORDS.tooLate);
  if (where === "device") return inWords(GUEST_WORDS.only);
  if (guestsOwed(state, look).stays) return inWords(GUEST_WORDS.some);
  if (state.may !== "names") return null;
  const { seenBy } = GUEST_WORDS, until = (look.record.kind === "record" ? look.record.record.removeOn : null) ?? state.until;
  const who = record.about.reader === "owner" ? seenBy.owner(venueOf(record)) : isAClients(record) ? seenBy.client : seenBy.colleagues;
  return until === null ? who : `${who} ${GUEST_WORDS.until(dayAndYear(until))}`;
}

/** What is read before anything of them leaves this device. */
function noticeOf({ state, look, record }: GuestsSeen): GuestsNotice {
  const says = GUEST_WORDS.notice, { eventDate } = look;
  // The platform's own day, where it goes by the date that stands here. One that it was not told of yet is in nobody's diary.
  const until = state.until !== null && state.dated === eventDate ? (eventDate === null ? says.untilThen : says.untilAfter)(dayAndYear(state.until)) : eventDate === null ? says.untilNone : says.untilSome;
  return {
    title: says.title,
    lines: [
      { lead: null, text: says.what },
      { lead: says.who, text: record.about.reader === "owner" ? says.seenByOwner(venueOf(record)) : isAClients(record) ? says.seenByClient : says.seenByColleagues },
      { lead: says.when, text: until }, { lead: says.changed, text: says.take }, { lead: null, text: says.stays },
    ],
    small: says.small, yes: says.yes, no: says.no,
  };
}

/** Who waits because their seat had been given to somebody else first. */
function movedOf({ state: { moved }, look }: GuestsSeen): readonly string[] {
  const { cards, waiting } = hereOf(look);
  const lines = moved.flatMap(({ seatId, waiting: id }) => {
    const before = waiting.find((guest) => guest.id === id)?.guestName ?? "", now = cards.find((card) => card.seatId === seatId)?.guestName ?? "";
    return before === "" ? [] : [GUEST_WORDS.moved(now === "" ? null : now, before)];
  });
  return lines.length <= MOVED_MOST ? lines : [...lines.slice(0, MOVED_MOST), GUEST_WORDS.movedMore(lines.length - MOVED_MOST)];
}

export function guestsOf(seen: GuestsSeen): Guests | null {
  const where = whereOf(seen);
  if (where === null) return null;
  const { state, look, goneElsewhere } = seen, trouble = troubleOf(seen), says = GUEST_WORDS.remove, isHere = state.may === "names" && !isUnreadable(look) && !isNobody(hereOf(look));
  return {
    where, canWrite: seen.canWrite && where !== "seats", line: lineOf(seen, where), taken: where === "seats" ? state.taken : null, moved: movedOf(seen), gone: state.gone + goneElsewhere,
    detail: trouble !== null ? wordsOf(seen)(GUEST_WORDS.stopped[trouble]) : state.takenOff ? GUEST_WORDS.takenOff : null,
    offer: isHere && !isOver(seen) && guestsOwed(state, look).stays ? { label: GUEST_WORDS.offer, notice: noticeOf(seen) } : null,
    remove: isHere && where === "plan" ? { label: says.label, asks: { title: says.title, text: says.text, yes: says.yes, no: says.no } } : null,
  };
}
