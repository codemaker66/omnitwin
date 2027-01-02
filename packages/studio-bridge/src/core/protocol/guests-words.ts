import { planGuestRemovalDay, type PlanGuestEvent, type PlanGuestSet } from "@omnitwin/types/plan-guests";
import type { Action, Guests, GuestsNotice, Status } from "../../ports/studio-surface.js";
import { guestBy, onlyHere } from "../records/guest-merge.js";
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
  /** The venue has the plan, and its date with it. */
  readonly isShut: boolean;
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
/** A day that somebody gave is on its way, or waits for its turn. */
export const isSayingDay = (seen: GuestsSeen | null): boolean => seen?.state.said?.is === "goes";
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

/** Nobody is left here, and the platform is still to take them out. */
const isGoingOut = (seen: GuestsSeen): boolean => !isUnreadable(seen.look) && isNobody(hereOf(seen.look)) && owes(seen);
const saysOf = (trouble: GuestsTrouble, seen: GuestsSeen): string => wordsOf(seen)((isGoingOut(seen) ? { ...GUEST_WORDS.stopped, ...GUEST_WORDS.goingOut } : GUEST_WORDS.stopped)[trouble]);

/** Whether something of the guests is on no platform yet, and is meant to be. */
export const isOwing = (seen: GuestsSeen | null): boolean => seen !== null && owes(seen);

/** Whether all of the guests are with the plan as they stand here, and nothing beside them, such as who should sit apart, is this device's alone. */
export const isAllKept = (seen: GuestsSeen): boolean => isWithPlan(seen) && !owes(seen) && !seen.look.beside.tables && !seen.look.beside.apart;
/** Of everybody who is written down here the plan keeps what is said of them, now or in a moment. */
const isWithPlan = (seen: GuestsSeen): boolean => whereOf(seen) === "plan" && !isOver(seen) && !isUnreadable(seen.look) && seen.state.may === "names" && !guestsOwed(seen.state, seen.look).stays;

/** The day on which the guests of an event of that day are taken away. */
const isAfter = (day: string | null, removeOn: string): boolean => day !== null && planGuestRemovalDay({ diaryDay: day, briefDay: null, enquiryDay: null, changedDay: null }) === removeOn;
/** Until when the plan keeps them, as the platform last said. */
const untilOf = ({ state, look }: GuestsSeen): string | null => {
  const written = look.record.kind === "record" ? look.record.record.removeOn : null;
  // Where nothing can be written down any more, what this page was told last is newer.
  return state.stop?.why === "no-room" ? state.until ?? written : written ?? state.until;
};

/** What has become of "Remove all names", said where it was pressed. `where`: where they were until then. */
export function saidOfRemoval(seen: GuestsSeen, where: Guests["where"]): string {
  const says = GUEST_WORDS.removed, trouble = troubleOf(seen);
  if (trouble === "no-room" || !isNobody(hereOf(seen.look))) return says.notHere;
  if (where === "seats" || !owes(seen)) return wordsOf(seen)(says.here);
  return trouble === null ? says.going : trouble === "offline" ? says.offline : says.stillThere;
}

const wordsOf = ({ look }: GuestsSeen): ((words: string) => string) => (look.keptOn === "tab" ? inThisTab : (words) => words);

/**
 * The plan's own state as its standing lines are told from it: names that are kept with the plan do not stay on this
 * device, and what Studio keeps beside them still does.
 */
export function withoutKept(state: BridgeState, seen: GuestsSeen | null): BridgeState {
  if (seen === null || !isWithPlan(seen)) return state;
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
  const isOut = isGoingOut(seen), says = trouble !== null ? saysOf(trouble, seen) : status.state !== "view-only" ? null : isOut ? GUEST_WORDS.removing : GUEST_WORDS.saving;
  // One sentence asks for the reload, and it says what for.
  const own = trouble === "behind" ? status.detail?.replace(RELOAD_WORDS.newer, "").replace(RELOAD_WORDS.newerHere, "").trim() ?? "" : status.detail ?? "";
  const detail = [says ?? "", own].filter((line) => line !== "").join(" "), told = { ...status, detail: detail === "" ? null : detail, actions: [...status.actions, ...actionFor(trouble, seen, status)] };
  if (status.state === "view-only") return told;
  if (trouble === null) return { ...told, state: "saving", words: STATE_WORDS.saving };
  const isAway = trouble === "offline" || trouble === "no-answer";
  return { ...told, state: "not-saved", cause: trouble === "offline" ? "offline" : trouble === "no-answer" ? "unreachable" : "refused", words: isAway ? inWords(STATE_WORDS.offline) : isOut ? GUEST_WORDS.notRemoved : GUEST_WORDS.notSaved };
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
  const { state, look, record, at } = seen, here = hereOf(look), inWords = wordsOf(seen);
  if (where === "seats") {
    const lines = [...(state.taken.length === 0 ? [] : [GUEST_WORDS.seats(state.taken.length)]), ...(isNobody(here) ? [] : [inWords(GUEST_WORDS.stillHere)])];
    return lines.length === 0 ? null : lines.join(" ");
  }
  const went = look.wentOn ?? (state.stop?.why === "day-passed" && state.gone > 0 ? state.stop.removeOn : null);
  const isHeldUp = (troubleOf(seen) !== null || at.isHeld) && owes(seen);
  if (isNobody(here)) return went === null ? (isHeldUp ? GUEST_WORDS.stillThere : null) : GUEST_WORDS.went(dayAndYear(went), isAfter(look.eventDate, went) || isAfter(state.stop?.why === "day-passed" ? state.stop.eventDay : null, went));
  if (isOver(seen)) return inWords(look.eventDate !== null || (state.stop?.why === "day-passed" && state.stop.eventDay !== null) ? GUEST_WORDS.tooLate : GUEST_WORDS.dayHasCome);
  if (where === "device") return inWords(GUEST_WORDS.only);
  if (guestsOwed(state, look).stays) {
    const { news, changed } = onlyHere(baseSet(look), here);
    return inWords(!changed ? GUEST_WORDS.some : news ? GUEST_WORDS.someAndChanges : GUEST_WORDS.changes);
  }
  if (state.may !== "names") return null;
  // Nobody is told that others can see what only this device has.
  if (isNobody(baseSet(look))) return GUEST_WORDS.noneYet;
  if (isHeldUp) return GUEST_WORDS.notAllYet;
  const { seenBy } = GUEST_WORDS, until = untilOf(seen);
  const who = record.about.reader === "owner" ? seenBy.owner(venueOf(record)) : isAClients(record) ? seenBy.client : seenBy.colleagues;
  return until === null ? who : `${who} ${GUEST_WORDS.until(dayAndYear(until))}`;
}

/** Without a day of the event every change moves the day on which they go: then the rule is said, and no day. */
function untilIn(event: PlanGuestEvent | null, until: string | null): string {
  const says = GUEST_WORDS.notice;
  if (event === null || until === null) return says.untilNone;
  return (isAfter(event.day, until) ? says.untilAfter : says.untilThen)(dayAndYear(until));
}

/** What is read before anything of them leaves this device. */
function noticeOf({ state, look, record }: GuestsSeen): GuestsNotice {
  const says = GUEST_WORDS.notice, { eventDate } = look, { event } = state;
  // The platform's own day, where it goes by the date that stands here. One that it was not told of yet is in nobody's diary.
  const until = state.dated === eventDate && event !== undefined ? untilIn(event, state.until) : eventDate === null ? says.untilNone : says.untilSome;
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

/** Who waits because their seat had been given to somebody else first, and who was taken out here and has stayed. */
function movedOf({ state: { moved, stayed }, look }: GuestsSeen): readonly string[] {
  const { cards, waiting } = hereOf(look);
  const lines = moved.flatMap(({ seatId, waiting: id }) => {
    const before = waiting.find((guest) => guest.id === id)?.guestName ?? "", now = cards.find((card) => card.seatId === seatId)?.guestName ?? "";
    return before === "" ? [] : [GUEST_WORDS.moved(now === "" ? null : now, before)];
  });
  const stay = stayed.flatMap((key) => {
    const name = guestBy(hereOf(look), key) ?? "";
    return name === "" ? [] : [GUEST_WORDS.stayed(name)];
  });
  return [...(lines.length <= MOVED_MOST ? lines : [...lines.slice(0, MOVED_MOST), GUEST_WORDS.movedMore(lines.length - MOVED_MOST)]), ...stay.slice(0, MOVED_MOST)];
}

/** The day of the event, where nobody but them can say it: the plan's own date is shut, and the diary has none. */
function dayOf({ state, look, at, record, isShut }: GuestsSeen, where: Guests["where"]): Guests["day"] {
  const { event } = state, says = GUEST_WORDS.day;
  if (!isShut || where !== "plan" || isUnreadable(look) || state.may !== "names" || !at.sends || isNobody(baseSet(look)) || event === undefined || event?.inDiary === true) return null;
  const isTheirs = record.about.reader === "owner";
  // Nothing has moved that never had a day.
  const { label, title } = event === null ? says.none : says;
  return { label, asks: { title, text: `${says.text} ${isTheirs ? says.notTold(venueOf(record)) : says.nothingElse}`, field: says.field, value: event?.day ?? null, yes: says.yes, no: says.no } };
}

const diaryHasIt = ({ record }: GuestsSeen, day: string): string => GUEST_WORDS.day.said["in-diary"](day, record.about.reader === "owner" ? venueOf(record) : null);

/** The window for it stood open until the day could be given here no more: nobody is left to think that it was saved. */
export const whyNoDay = (seen: GuestsSeen | null, day: string): string => (seen?.state.event?.inDiary === true ? diaryHasIt(seen, day) : GUEST_WORDS.day.notHere);

/** What became of the day that somebody gave here. "taken" is over as soon as another day counts, in whichever tab that was said. */
function dayToldOf(seen: GuestsSeen, where: Guests["where"], isOffered: boolean): Guests["dayTold"] {
  const { state: { said } } = seen, { again } = GUEST_WORDS.day;
  if (said === null || where === "seats" || (said.is === "taken" && untilOf(seen) !== seen.state.until)) return null;
  const day = dayAndYear(said.day), text = said.is === "in-diary" ? diaryHasIt(seen, day) : GUEST_WORDS.day.said[said.is](day);
  // Nobody is told to give it again where they cannot, and then it is read and goes.
  return said.is === "unheard" || said.is === "offline" || said.is === "refused" ? { text: isOffered ? `${text} ${again[said.is]}` : text, stays: isOffered } : { text, stays: said.is !== "taken" };
}

export function guestsOf(seen: GuestsSeen): Guests | null {
  const where = whereOf(seen);
  if (where === null) return null;
  const { state, look, goneElsewhere } = seen, day = dayOf(seen, where), trouble = troubleOf(seen), isHere = !isUnreadable(look) && !isNobody(hereOf(look)), isNamed = isHere && state.may === "names", says = where === "seats" ? GUEST_WORDS.removeHere : GUEST_WORDS.remove;
  return {
    where, canWrite: seen.canWrite && where !== "seats", line: lineOf(seen, where), taken: where === "seats" ? state.taken : null, moved: movedOf(seen), until: where === "plan" ? untilOf(seen) : null, gone: state.gone + goneElsewhere,
    detail: trouble !== null ? saysOf(trouble, seen) : state.takenOff ? GUEST_WORDS.takenOff : null,
    offer: isNamed && !isOver(seen) && guestsOwed(state, look).stays ? { label: GUEST_WORDS.offer, notice: noticeOf(seen) } : null,
    day, dayTold: dayToldOf(seen, where, day !== null),
    remove: (isNamed && where === "plan") || (isHere && where === "seats") ? { label: says.label, asks: { title: says.title, text: wordsOf(seen)(says.text), yes: says.yes, no: says.no } } : null,
  };
}
