import { PlanGuestCardSchema, PlanWaitingGuestSchema, type PlanGuestSet, type PlanGuestsMark } from "@omnitwin/types/plan-guests";
import { count, known, listOf, oneOf, orNull, shape, text, yesOrNo, type Check, type Checks } from "./checks.js";
import { dayText } from "./dated.js";
import { readEvent } from "./event.js";
import { besideGuests, guestTexts, lastDay, readGuests, type GuestTexts } from "./guest-cards.js";
import { asOneName, madeWhole, mergeGuests, sameGuests, type Missing } from "./guest-merge.js";
import { GUEST_RECORDS } from "./names.js";
import { parsed } from "./studio-texts.js";
import type { Changes } from "./together.js";
import type { Brings, GuestsLook, PlacingGuests } from "./types.js";
import { EXPIRES, GONE, GUESTS, STUDIO, TAKEN } from "./working-copy.js";

// ---------------------------------------------------------------------------
// What the bridge knows of a plan's guests beside Studio's own two records of
// them (contract 7.4): the set as the platform last had it, which tells later
// who was changed here and who was changed there; the saves that nobody has
// answered; and whether somebody at this device has said yes to the notice.
//
// Without it the names on a device are the device's alone, as they were before
// a plan could keep any. One that cannot be read is never written over, and
// nothing is sent beside it.
//
// Studio takes its records away by itself once their day has come. That says
// nothing of the guests: it must never be taken for somebody who took the names
// out, or the platform would lose them for everybody. So whatever takes a record
// away without a person's doing leaves a mark, and what it held is put back from
// what was last written down here, once the platform's guests have been read again.
// ---------------------------------------------------------------------------

export const CARDS = `${STUDIO}cards`;
export const PEOPLE = `${STUDIO}people`;

/** The platform's set, as it was when this device last had the same. */
export interface GuestsBase extends PlanGuestsMark { readonly set: PlanGuestSet }
/** A save with no answer: it may have been made, and while the platform has the revision that it was made against, it still may be. */
export interface GuestsSent {
  readonly saveId: string;
  readonly expectedRevision: number;
  readonly removals: number;
  /** Everybody was to go: whoever went by it is gone for good, and where it was made the platform counts one removal more. */
  readonly removal: boolean;
  readonly set: PlanGuestSet;
}

export interface GuestsRecordV1 {
  readonly v: 1;
  /** Studio's number for the room, which its records carry: whoever reads them with no plan open needs it. */
  readonly slot: string;
  readonly base: GuestsBase | null;
  /** Oldest first, at most UNANSWERED_MOST. */
  readonly unanswered: readonly GuestsSent[];
  /**
   * The version of the notice that somebody has said yes to here. Null: what was written down here before stays here.
   * TAKEN_BACK: so does what is written down from now on, and everybody that the platform has is still to go from it.
   */
  readonly yes: string | null;
  /** The day all of it is taken away, as the platform last said. */
  readonly removeOn: string | null;
}

/** Somebody has taken every name out of the plan, and the platform has not said yet that they are gone: with them went the yes. */
export const TAKEN_BACK = "";

/** Each of them holds every guest, and a browser keeps five million characters for everything. */
export const UNANSWERED_MOST = 3;

const day: Check = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value) && Number.isFinite(Date.parse(value));
const set = shape({ cards: listOf(known(PlanGuestCardSchema)), waiting: listOf(known(PlanWaitingGuestSchema)) } satisfies Checks<PlanGuestSet>);
const guestsRecord = shape({
  v: oneOf(1), slot: text, yes: orNull(text), removeOn: orNull(day),
  base: orNull(shape({ revision: count, removals: count, set } satisfies Checks<GuestsBase>)),
  unanswered: listOf(shape({ saveId: text, expectedRevision: count, removals: count, removal: yesOrNo, set } satisfies Checks<GuestsSent>)),
} satisfies Checks<GuestsRecordV1>);

export type ReadGuests = { readonly kind: "none" } | { readonly kind: "record"; readonly record: GuestsRecordV1 } | { readonly kind: "unreadable" };

export function readGuestsRecord(stored: string | null): ReadGuests {
  if (stored === null) return { kind: "none" };
  const record = parsed(stored);
  return guestsRecord(record) ? { kind: "record", record: record as GuestsRecordV1 } : { kind: "unreadable" };
}

/** The moment that the day of this record begins, as the device counts it. Null where the platform has said none. */
export const goesOn = (record: GuestsRecordV1 | null): number | null => (record === null || record.removeOn === null ? null : Date.parse(`${record.removeOn}T00:00:00Z`));

/** The record as it is written, with the day on which it goes and takes Studio's two with it. */
export function guestsChanges(record: GuestsRecordV1 | null): Changes {
  return new Map([[GUESTS, record === null ? null : JSON.stringify(record)], [`${EXPIRES}guests`, dayText(goesOn(record))]]);
}

type Texts = ReadonlyMap<string, string>;
export const guestTextsIn = (texts: Texts): GuestTexts => ({ cards: texts.get(CARDS) ?? null, people: texts.get(PEOPLE) ?? null });

/** Which of Studio's two records went from here by itself. Somebody may have begun it again since, with one guest in it. A person who takes the last guest away leaves the record of the cards with nobody in it. Where it is not there at all, something else took it. */
export function missingIn(texts: Texts): Missing {
  const cards = texts.has(GUESTS) && (!texts.has(CARDS) || texts.has(`${GONE}cards`));
  return { cards, people: texts.has(GUESTS) && (texts.has(`${GONE}people`) || (!texts.has(PEOPLE) && !texts.has(CARDS))) };
}

/** What this device last wrote down of the guests beside Studio's records: what it sent last, and where nobody is waiting for an answer, what the platform had. */
export const lastWritten = (record: GuestsRecordV1 | null): PlanGuestSet => record?.unanswered.at(-1)?.set ?? record?.base?.set ?? { cards: [], waiting: [] };

const NOTHING_GONE: Changes = new Map([...GUEST_RECORDS, "guests"].map((name) => [GONE + name, null]));

const ROOM = `${STUDIO}room`;
const EVENT = `${STUDIO}event`;
/** What a look at the guests is told from: everything that names them, the room, which tells at which table a chair stands, and the event's date. */
export const guestsLookedAt = (texts: Texts): readonly (string | null)[] => ["guests", ...[CARDS, PEOPLE, GUESTS, ...NOTHING_GONE.keys(), ROOM, EVENT].map((name) => texts.get(name) ?? null)];

function dateIn(texts: Texts): string | null {
  const event = readEvent(texts.get(EVENT) ?? null), day = event === null || typeof event === "string" ? null : event.plan["date"];
  return typeof day === "string" && day !== "" ? day : null;
}

/** What the texts of a copy say of its guests. `cannotSay`: a change of them was written down that nobody here can read. */
export function guestsIn(texts: Texts, slot: string, cannotSay: boolean): Pick<GuestsLook, "record" | "here" | "missing" | "wentOn" | "eventDate" | "beside"> {
  const record: ReadGuests = cannotSay ? { kind: "unreadable" } : readGuestsRecord(texts.get(GUESTS) ?? null);
  const known = record.kind === "record" ? record.record.base?.set ?? null : null, beside = besideGuests(guestTextsIn(texts), slot);
  return {
    record, missing: missingIn(texts), wentOn: texts.get(`${GONE}guests`) ?? null, eventDate: dateIn(texts), beside: { tables: beside.cards !== null, apart: beside.people !== null },
    here: cannotSay ? "guests-unreadable" : readGuests(guestTextsIn(texts), { slot, room: texts.get(ROOM) ?? null, known }),
  };
}

const namesIn = (sets: readonly PlanGuestSet[]): ReadonlySet<string> => new Set(sets.flatMap(({ cards, waiting }) => [...cards, ...waiting].flatMap(({ guestName }) => (guestName === "" ? [] : [asOneName(guestName)]))));
/** Who was here, or on the platform as far as this device has heard, and is nowhere in what stays. */
function goneNames(record: GuestsRecordV1 | null, here: PlanGuestSet | "guests-unreadable", stays: PlanGuestSet): ReadonlySet<string> {
  const left = namesIn([stays]), had = namesIn([...(record?.base ? [record.base.set] : []), ...(record?.unanswered ?? []).map((sent) => sent.set), ...(here === "guests-unreadable" ? [] : [here])]);
  return new Set([...had].filter((name) => !left.has(name)));
}

/** The texts that put these guests there. Null where something stands there that cannot be read: it may hold a name that is nowhere else. */
export function guestsPut(texts: Texts, { slot, set, record, removal = false }: Pick<PlacingGuests, "slot" | "set" | "record" | "removal">, now: number): Changes | null {
  const before = readGuestsRecord(texts.get(GUESTS) ?? null);
  if (before.kind === "unreadable") return null;
  const gone = [...(set !== undefined || record === null ? NOTHING_GONE : []), ...(removal ? [[TAKEN, String(Number(texts.get(TAKEN) ?? "0") + 1)] as const] : [])];
  if (set === undefined) return new Map([...guestsChanges(record), ...gone]);
  const eventDate = dateIn(texts), had = before.kind === "record" ? before.record : null, over = guestTextsIn(texts), of = { slot, room: texts.get(ROOM) ?? null, known: had?.base?.set ?? null };
  const written = guestTexts(set, over, of, { eventDate, now, ...(removal ? { gone: goneNames(had, readGuests(over, of), set) } : {}) });
  if (written === "guests-unreadable") return null;
  // By the platform's day alone, where it has said one: the venue may have moved the event, and by the plan's own date its guests would have gone long ago.
  const last = dayText(goesOn(record) ?? lastDay(eventDate, now));
  return new Map([
    ...guestsChanges(record), ...gone, [CARDS, written.cards], [`${EXPIRES}cards`, last], [PEOPLE, written.people], [`${EXPIRES}people`, written.people === null ? null : last],
  ]);
}

/**
 * Guests who were written down here with nobody signed in (`left`), beside those whom somebody has who asked for them.
 * Whoever was here first keeps their seat, and whoever comes to it waits for one. Null where there is nothing to join:
 * one of the two has nobody, or cannot be read. Nobody has said yes to keeping them with the plan, so that is asked anew.
 */
export function guestsBrought(left: Texts, own: Texts, { slot, newId }: NonNullable<Brings["guests"]>, now: number): Changes | null {
  const [theirs, mine] = [guestTextsIn(left), guestTextsIn(own)], read = readGuestsRecord(own.get(GUESTS) ?? null);
  if ((mine.cards === null && mine.people === null) || read.kind === "unreadable") return null;
  const room = own.get(ROOM) ?? null, there = readGuests(theirs, { slot, room: left.get(ROOM) ?? null, known: null }), here = readGuests(mine, { slot, room, known: null });
  if (there === "guests-unreadable" || here === "guests-unreadable") return null;
  const beside = besideGuests(theirs, slot), { set } = mergeGuests({ cards: [], waiting: [] }, there, here, newId), eventDate = dateIn(own), record = read.kind === "record" ? { ...read.record, yes: null } : null;
  const written = guestTexts(set, { cards: mine.cards ?? beside.cards, people: mine.people ?? beside.people }, { slot, room, known: null }, { eventDate, now });
  if (written === "guests-unreadable") return null;
  const last = dayText(goesOn(record) ?? lastDay(eventDate, now));
  return new Map([...(record === null ? [] : guestsChanges(record)), [CARDS, written.cards], [`${EXPIRES}cards`, last], [PEOPLE, written.people], [`${EXPIRES}people`, written.people === null ? null : last]]);
}

/** What a change of Studio's leaves beside it where it took one of the two away by itself. Whoever takes guests out writes the cards in the same change. */
export function wentByItself(changes: Changes, has: Texts): Changes {
  const [cards, people] = GUEST_RECORDS;
  const went = [...(changes.get(CARDS) === null ? [cards] : []), ...(changes.get(PEOPLE) === null && typeof changes.get(CARDS) !== "string" ? [people] : [])];
  return new Map(has.has(GUESTS) ? went.map((name) => [GONE + name, "1"]) : []);
}

/**
 * What goes of a copy's guests when their person signs out (5.3), or null where somebody is written down here as the
 * platform does not have them: then all of it stays, for them alone. What never travels, the names of tables and who is
 * to be kept apart, stays in any case.
 */
export function sentGuests(has: Texts): Changes | null {
  const read = readGuestsRecord(has.get(GUESTS) ?? null);
  if (read.kind !== "record" || read.record.base === null || read.record.unanswered.length > 0) return null;
  const { slot, base } = read.record, texts = guestTextsIn(has);
  const here = readGuests(texts, { slot, room: null, known: base.set });
  if (here === "guests-unreadable" || !sameGuests(madeWhole(base.set, missingIn(has), here, () => "").set, base.set)) return null;
  const left = Object.entries(besideGuests(texts, slot)) as readonly (readonly [string, string | null])[];
  return new Map([...left.flatMap(([name, rest]) => [[STUDIO + name, rest] as const, ...(rest === null ? [[EXPIRES + name, null] as const] : [])]), ...guestsChanges(null), ...NOTHING_GONE, [TAKEN, null]]);
}

/** Names were taken out of a copy since it was read before, by another tab or because their day has come. */
export const wereTaken = (before: Texts, now: Texts): boolean => (now.get(TAKEN) ?? null) !== (before.get(TAKEN) ?? null) || (before.has(GUESTS) && !now.has(GUESTS));
