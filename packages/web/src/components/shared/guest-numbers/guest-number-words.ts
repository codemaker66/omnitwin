import {
  EVENT_NUMBER_FIELDS, MOST_EVENT_GUESTS, anyNumber, stillToTell,
  type EventNumberField, type EventNumbers, type EventNumbersReading, type EventNumbersSeen, type EventNumbersWritten,
} from "@omnitwin/types";
import { listed } from "../../../lib/listed.js";

// ---------------------------------------------------------------------------
// What the guest numbers' form reads out of its boxes, and what it says: which
// records will take a new number and which keep the one they have, before
// anybody presses Save, and what became of them after.
// ---------------------------------------------------------------------------

/** The three numbers in the order they are asked for. */
export const NUMBERS_IN_ORDER = ["headcountExpected", "headcountGuaranteed", "headcountSetFor"] as const satisfies readonly EventNumberField[];

export const NUMBER_LABELS: Readonly<Record<EventNumberField, string>> = {
  headcountExpected: "Expected",
  headcountGuaranteed: "Guaranteed",
  headcountSetFor: "Room set for",
};

export const NUMBER_HINTS: Readonly<Record<EventNumberField, string>> = {
  headcountExpected: "The number every desk works with",
  headcountGuaranteed: "What the client pays for at least",
  headcountSetFor: "How many places are laid",
};

/** The three boxes as they are typed. */
export type TypedNumbers = Readonly<Record<EventNumberField, string>>;

export function typedAs(numbers: EventNumbers): TypedNumbers {
  const text = (count: number | null): string => (count === null ? "" : String(count));
  return {
    headcountExpected: text(numbers.headcountExpected),
    headcountGuaranteed: text(numbers.headcountGuaranteed),
    headcountSetFor: text(numbers.headcountSetFor),
  };
}

/** A count in figures, "1200" or as people write it, "1,200" and "1 200"; null for an empty box and for anything else. */
export function countTyped(text: string): number | null {
  const trimmed = text.trim();
  if (!/^(?:\d+|\d{1,3}(?:[, ]\d{3})+)$/u.test(trimmed)) return null;
  const count = Number(trimmed.replace(/[, ]/gu, ""));
  return count >= 1 && count <= MOST_EVENT_GUESTS ? count : null;
}

export function countRefusal(text: string): string {
  const figures = /^[\d, ]+$/u.test(text.trim()) ? Number(text.replace(/[, ]/gu, "")) : null;
  if (figures === 0) return "Leave this empty while nobody has said.";
  if (figures !== null && figures > MOST_EVENT_GUESTS) return `The most this can be is ${MOST_EVENT_GUESTS.toLocaleString("en-GB")}.`;
  return "Write whole guests in figures, such as 120.";
}

/** Whether a box holds something that is no count. An empty one says that nobody knows. */
export function unreadable(text: string): boolean {
  return text.trim() !== "" && countTyped(text) === null;
}

/** Whether two boxes say the same number, however it is written. */
export function sameCount(one: string, other: string): boolean {
  if (unreadable(one) || unreadable(other)) return one.trim() === other.trim();
  return countTyped(one) === countTyped(other);
}

/** The numbers the boxes change, and what was shown of exactly those; null when they change none. */
export function changeIn(typed: TypedNumbers, shown: EventNumbers): { readonly given: EventNumbersSeen; readonly seen: EventNumbersSeen } | null {
  const moved = EVENT_NUMBER_FIELDS.filter((field) => countTyped(typed[field]) !== shown[field]);
  if (moved.length === 0) return null;
  return {
    given: Object.fromEntries(moved.map((field) => [field, countTyped(typed[field])])),
    seen: Object.fromEntries(moved.map((field) => [field, shown[field]])),
  };
}

const guests = (count: number): string => count.toLocaleString("en-GB");

/** What holds a copy of the expected number: the deal, and the client's enquiries. */
function copiesOf({ follows }: EventNumbersReading): readonly { readonly id: string; readonly name: string; readonly was: number | null }[] {
  return [
    ...(follows.deal === null ? [] : [{ id: follows.deal.id, name: "The deal", was: follows.deal.guests }]),
    ...follows.enquiries.map((enquiry) => ({ id: enquiry.id, name: `The enquiry from ${enquiry.name}`, was: enquiry.guests })),
  ];
}

/** Those that say another number than their event: written before one Save gave it to all of them, or beside it. */
const copiesApart = (reading: EventNumbersReading) =>
  copiesOf(reading).filter((copy) => (copy.was ?? 0) !== (reading.numbers.headcountExpected ?? 0));

/** Whether every copy says what the event says. One taken away is nobody's to bring along: a copy keeps its own then. */
export const saidByAll = (reading: EventNumbersReading): boolean =>
  reading.numbers.headcountExpected === null || copiesApart(reading).length === 0;

/**
 * What a Save sends: the numbers the boxes change, and the event's own expected
 * one with them where a copy says another, so that Save brings it along. The
 * API puts the copy right and asks nobody to acknowledge a number that stands.
 */
export function sentWith(typed: TypedNumbers, reading: EventNumbersReading): { readonly given: EventNumbersSeen; readonly seen: EventNumbersSeen } | null {
  const changed = changeIn(typed, reading.numbers);
  if (changed?.given.headcountExpected !== undefined || saidByAll(reading)) return changed;
  const { headcountExpected } = reading.numbers;
  return { given: { ...changed?.given, headcountExpected }, seen: { ...changed?.seen, headcountExpected } };
}

const startingLarge = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** Why the page and the form say two numbers, while a copy is apart; null while all say one. */
export function apartWords(reading: EventNumbersReading): string | null {
  const event = reading.numbers.headcountExpected;
  const apart = copiesApart(reading);
  if (apart.length === 0) return null;
  const count = (was: number | null): string => (was === null || was === 0 ? "none" : guests(was));
  const beside = (copy: (typeof apart)[number]): string => `${copy.name.charAt(0).toLowerCase()}${copy.name.slice(1)} ${count(copy.was)}`;
  return event === null
    ? `The event has no number of its own yet. ${listed(apart.map((copy, at) => (at === 0 ? `${copy.name} says ${count(copy.was)}` : beside(copy))))}.`
    : `The event says ${guests(event)}, ${listed(apart.map(beside))}. Save the numbers to bring them together.`;
}

export interface NumberFollowing {
  readonly id: string;
  /** "The deal", "The enquiry from Anna Sinclair", "Dinner". */
  readonly name: string;
  readonly was: number | null;
  readonly now: number | null;
}

export interface NumberConsequences {
  /** The records that take the new expected number, each with what it says now. */
  readonly follow: readonly NumberFollowing[];
  /** What keeps a number other than the new one, each in a sentence. */
  readonly keep: readonly { readonly id: string; readonly words: string }[];
  /** Fewer places laid than guests expected, or null. */
  readonly short: string | null;
}

/**
 * What a proposal goes on saying of the numbers a Save changes, as its client
 * reads it; null where it says the new ones. Its price went by the number
 * guaranteed, and in one sent before anybody guaranteed one, by the expected.
 */
function sentWithWords(sent: EventNumbersReading["keeps"]["proposals"][number], given: EventNumbersSeen): string | null {
  const other = (held: number | null | undefined, now: number | null | undefined): held is number =>
    held !== null && held !== undefined && now !== undefined && held !== now;
  const { headcountExpected, headcountGuaranteed } = given;
  const least = other(sent.guestsGuaranteed, headcountGuaranteed) ? `${guests(sent.guestsGuaranteed)} guaranteed` : null;
  const pricedByExpected = sent.guestsGuaranteed === undefined && headcountGuaranteed !== null;
  if (!other(sent.guests, headcountExpected) && !(pricedByExpected && other(sent.guests, headcountGuaranteed))) return least;
  return least === null ? guests(sent.guests) : `${guests(sent.guests)} expected, ${least}`;
}

/** What a Save of `given` will do beside the three numbers themselves. */
export function consequencesOf(reading: EventNumbersReading, given: EventNumbersSeen): NumberConsequences {
  const numbers = { ...reading.numbers, ...given };
  const now = given.headcountExpected;
  const was = reading.numbers.headcountExpected;
  const short = numbers.headcountSetFor !== null && numbers.headcountExpected !== null && numbers.headcountSetFor < numbers.headcountExpected
    ? `The room is set for ${guests(numbers.headcountExpected - numbers.headcountSetFor)} fewer than are expected.` : null;
  const { follows, keeps } = reading;
  const proposals = keeps.proposals.flatMap((sent) => {
    const held = sentWithWords(sent, given);
    if (held === null) return [];
    // An accepted one takes no further version, so none is promised.
    return [{ id: sent.id, words: sent.accepted === true
      ? `The client accepted the proposal “${sent.name}” with ${held}, and it stays so.`
      : `The proposal “${sent.name}” was sent with ${held}. The client goes on seeing that until you send another version.` }];
  });
  if (now === undefined) return { follow: [], keep: proposals, short };
  const everybody = copiesOf(reading);
  // A number taken away takes nothing from the deal or the client's enquiry; a
  // part of the day that held it is left with none.
  const copies: NumberFollowing[] = now === null ? [] : everybody.map((copy) => ({ ...copy, now }));
  return {
    follow: [
      ...copies.filter((copy) => copy.was !== now),
      ...(was === now ? [] : follows.phases.map((part) => ({ id: part.id, name: part.name, was, now }))),
    ],
    keep: [
      ...keeps.phases.flatMap((part) => (part.guests === null || part.guests === now ? [] : [{ id: part.id, words: `${part.name} has a number of its own, ${guests(part.guests)}.` }])),
      ...proposals,
      ...keeps.layouts.flatMap((layout) => (layout.guests === null || layout.guests === now ? []
        : [{ id: layout.id, words: `The layout “${layout.name}” was approved with ${guests(layout.guests)}. Its sheet goes on saying that.` }])),
    ],
    short,
  };
}

/** The three as they stand, in one line; what nobody has given is left out. */
export function standingWords(numbers: EventNumbers): string {
  const said = [
    ...(numbers.headcountExpected === null ? [] : [`${guests(numbers.headcountExpected)} expected`]),
    ...(numbers.headcountGuaranteed === null ? [] : [`${guests(numbers.headcountGuaranteed)} guaranteed`]),
    ...(numbers.headcountSetFor === null ? [] : [`room set for ${guests(numbers.headcountSetFor)}`]),
  ];
  return said.length === 0 ? "no number given" : listed(said);
}

/** The departments that the venue tells, each with the numbers it was last told: from the reading. An API before T-1160 leaves them out. */
type Departments = EventNumbersReading["departments"];

/** Whom the person tells of numbers themselves, by name; once the last is taken away, whoever was told one. */
const toldByHand = (departments: Departments, numbers: EventNumbers): readonly string[] => stillToTell(departments ?? [], numbers);
/** What they are told of numbers of which none is left. */
const noneNow = (numbers: EventNumbers): string => (anyNumber(numbers) ? "" : " that there is no number any more");

/** Said of new numbers before they are saved: whom the change asks by itself, and whom somebody tells. */
export function askedWords({ numbers, departments }: EventNumbersReading, given: EventNumbersSeen): string {
  const next = { ...numbers, ...given };
  const tell = toldByHand(departments, next);
  return `The floor will be asked to acknowledge it.${tell.length === 0 ? "" : ` You tell ${listed(tell)} yourself${noneNow(next)}: nothing is sent to them.`}`;
}

/** Whether somebody has to be told after a Save that moved the event's own numbers. */
export const somebodyToTell = (written: EventNumbers, moved: boolean, departments: Departments): boolean => moved && toldByHand(departments, written).length > 0;

/** After a Save: how the three stand, what took the new one, and who is asked. Nobody is, where the event's own numbers stayed. */
export function savedWords(written: EventNumbersWritten, moved: boolean, departments?: Departments): string {
  const { carried } = written;
  const took = [
    ...(carried.deal === null ? [] : ["the deal"]),
    ...(carried.enquiries.length === 0 ? [] : [carried.enquiries.length === 1 ? "the enquiry" : "the enquiries"]),
    ...(carried.phases.length > 3 ? [`${String(carried.phases.length)} parts of the day`] : carried.phases.map((part) => part.name)),
  ];
  const now = written.headcountExpected;
  const tell = moved ? toldByHand(departments, written) : [];
  const verb = took.length === 1 && carried.enquiries.length < 2 && carried.phases.length < 2 ? "says" : "say";
  return [
    `Saved: ${standingWords(written)}.`,
    ...(took.length === 0 || now === null ? [] : [`${startingLarge(listed(took))} now ${verb} ${guests(now)}.`]),
    ...(moved ? ["The floor is asked to acknowledge it."] : []),
    ...(tell.length === 0 ? [] : [`You tell ${listed(tell)} yourself${noneNow(written)}: once they know, say so on the event’s page.`]),
  ].join(" ");
}
