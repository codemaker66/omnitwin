import { z } from "zod";
import { eventNumbersOf } from "./event-numbers.js";
import type { HallkeeperSheetV2 } from "./hallkeeper-v2.js";

// ---------------------------------------------------------------------------
// How many a setup sheet is for (T-1091)
//
// Two numbers can be on a sheet, and they are not the same thing. The event
// has its own: what the room is set for, and how many are expected
// (event-numbers.ts). The layout has the number it was drawn with, which
// approval freezes with it. The person setting the room needs the event's, as
// it stands now, so it is read each time a sheet is opened, as its hours are,
// and is never written into an approved copy.
//
// Said in one set of words wherever it is read: the page, its PDF, the day's
// cover and the handoff pack all take them from here. What nobody has given is
// said to be missing, the layout's own number is said to be the layout's, and
// nothing here works one number out from another or says whether the chairs
// that are drawn are enough.
// ---------------------------------------------------------------------------

const HeadcountSchema = z.number().int().positive().nullable();

/** The numbers of the event a sheet is for, each null while nobody has given it. */
export const SheetEventNumbersSchema = z.object({
  /** What the room is set for. */
  setFor: HeadcountSchema,
  /** How many are expected. */
  expected: HeadcountSchema,
});
export type SheetEventNumbers = z.infer<typeof SheetEventNumbersSchema>;

/**
 * What a sheet carries of a stored event's three numbers. The number the
 * client guarantees is left out: it is what is paid for, and the office's.
 */
export function sheetEventNumbersOf(row: Parameters<typeof eventNumbersOf>[0]): SheetEventNumbers {
  const { headcountSetFor, headcountExpected } = eventNumbersOf(row);
  return { setFor: headcountSetFor, expected: headcountExpected };
}

/** What a sheet's number of guests is read from. */
export interface GuestsOnSheet {
  /**
   * The numbers of the event that gives the sheet its times; null when there
   * is no such event. Left out by a server from before they were served: the
   * layout's number is then said as it was, and nobody is told whose it is.
   */
  readonly numbers: SheetEventNumbers | null | undefined;
  /** The number the layout was drawn with; 0 when nobody gave it one. */
  readonly layout: number;
  /** An approved layout: its number is what it was approved with. */
  readonly approved: boolean;
}

/** Whose number is said: the event's, the layout's own, or nobody's. */
export type GuestsSource = "set_for" | "expected" | "layout" | "nobody";

export interface SheetGuests {
  readonly source: GuestsSource;
  /** The number the room goes by; null when nobody has given one. */
  readonly count: number | null;
  /** "Set for 130", "126 expected", "Layout for 120", "Guests not set", "No number on this layout". */
  readonly words: string;
  /** "126 expected", beside a room set for another number; else null. */
  readonly beside: string | null;
  /** The same words where a sheet prints a number large, under a label and over a caption. */
  readonly figure: { readonly label: string; readonly value: string; readonly caption: string };
  /** The number the layout was approved with, where the room is set for another or more are expected; else null. */
  readonly approvedWith: number | null;
}

/** A number of guests as it is written: "1,250". */
export function guestFigures(count: number): string {
  return count.toLocaleString("en-GB");
}

const given = (count: number | null | undefined): number | null => (typeof count === "number" && count > 0 ? count : null);

/** An event of the reader's own venue that nobody has given a number. */
export const GUESTS_NOT_SET = "Guests not set";

/**
 * A layout without a number, on a sheet that is told of no event's: whoever
 * reads it may not be told, or no booking of the event stands in the room, so
 * it claims no gap in what the venue knows.
 */
export const NO_NUMBER_ON_LAYOUT = "No number on this layout";

/** How many a sheet is for, in the words every sheet uses. */
export function guestsOnSheet({ numbers, layout, approved }: GuestsOnSheet): SheetGuests {
  const setFor = given(numbers?.setFor);
  const expected = given(numbers?.expected);
  const drawn = given(layout);
  // A room is laid for what was said, to the place. While nobody has said, a few more places than are expected is how
  // rooms are laid, and only more people than were drawn is something to ask about.
  const another = drawn !== null && (setFor !== null ? drawn !== setFor : expected !== null && expected > drawn);
  const approvedWith = approved && another ? drawn : null;
  if (setFor !== null) {
    const beside = expected === null || expected === setFor ? null : `${guestFigures(expected)} expected`;
    return {
      source: "set_for", count: setFor, words: `Set for ${guestFigures(setFor)}`, beside, approvedWith,
      figure: { label: "Set for", value: guestFigures(setFor), caption: beside ?? "" },
    };
  }
  if (expected !== null) {
    return {
      source: "expected", count: expected, words: `${guestFigures(expected)} expected`, beside: null, approvedWith,
      figure: { label: "Guests", value: guestFigures(expected), caption: "expected" },
    };
  }
  if (drawn === null) {
    const [words, caption] = numbers === null ? [NO_NUMBER_ON_LAYOUT, "none on this layout"] : [GUESTS_NOT_SET, "not set"];
    return { source: "nobody", count: null, words, beside: null, approvedWith, figure: { label: "Guests", value: "—", caption } };
  }
  return numbers === undefined
    ? {
      source: "layout", count: drawn, words: drawn === 1 ? "1 guest" : `${guestFigures(drawn)} guests`, beside: null, approvedWith,
      figure: { label: "Guests", value: guestFigures(drawn), caption: "" },
    }
    : {
      source: "layout", count: drawn, words: `Layout for ${guestFigures(drawn)}`, beside: null, approvedWith,
      figure: { label: "Layout for", value: guestFigures(drawn), caption: "" },
    };
}

/** What a served sheet says of its guests. */
export function sheetGuests(sheet: Pick<HallkeeperSheetV2, "config" | "approval" | "eventNumbers">): SheetGuests {
  return guestsOnSheet({ numbers: sheet.eventNumbers, layout: sheet.config.guestCount, approved: sheet.approval !== null });
}

/** The words with what stands beside them: "Set for 130 · 126 expected". */
export function guestsInOneLine(guests: Pick<SheetGuests, "words" | "beside">): string {
  return guests.beside === null ? guests.words : `${guests.words} · ${guests.beside}`;
}

/** "This layout was approved with 120.", where the room is set for another number or more are expected; else null. */
export function approvedWithWords(guests: Pick<SheetGuests, "approvedWith">): string | null {
  return guests.approvedWith === null ? null : `This layout was approved with ${guestFigures(guests.approvedWith)}.`;
}

/** What the person setting the room does about it: the drawing stands until somebody draws it again. */
export const SET_WHAT_IS_DRAWN = "Set what is drawn, and ask the duty manager.";

/** Both, as a sheet says them: "This layout was approved with 120. Set what is drawn, and ask the duty manager."; null where there is nothing to ask. */
export function drawnForAnotherWords(guests: Pick<SheetGuests, "approvedWith">): string | null {
  const words = approvedWithWords(guests);
  return words === null ? null : `${words} ${SET_WHAT_IS_DRAWN}`;
}

/**
 * The largest number on a sheet, and whose it is: what the lines about the
 * people in the building go by. Null when the sheet has none. The venue may
 * know a larger one that a sheet is not given: what the client guarantees, or
 * what another room of the event was drawn for.
 */
export function largestGuests({ numbers, layout }: Pick<GuestsOnSheet, "numbers" | "layout">): { readonly count: number; readonly source: Exclude<GuestsSource, "nobody"> } | null {
  const known = ([["set_for", given(numbers?.setFor)], ["expected", given(numbers?.expected)], ["layout", given(layout)]] as const)
    .flatMap(([source, count]) => (count === null ? [] : [{ source, count }]));
  // The first of two alike: the event's own number before the layout's.
  return known.reduce<(typeof known)[number] | null>((most, one) => (most === null || one.count > most.count ? one : most), null);
}
