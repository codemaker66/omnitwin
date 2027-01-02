import type { z } from "zod";
import { DietarySummarySchema } from "./event-requirements.js";

// ---------------------------------------------------------------------------
// What a caterer is told of the guests' dietary needs: how many need what.
//
// Six numbers from the approved plan and nothing else. Who they are, the words
// that anybody wrote about them, and how many such notes there are stay with
// the venue: the line says only that there are notes, and whom to ask.
//
// Six numbers are never all there is to know: an allergy can stand in a note,
// or nobody may have written it down. So every line ends by saying so, and by
// asking the caterer to ask before they order.
//
// The line is one text, written here and read back here, so that the office's
// sheet, the pass and the supplier's page cannot come to say it differently.
// A page reads the numbers back to give them as a list; whatever it cannot
// read, it shows as it was written.
// ---------------------------------------------------------------------------

/** The six counts of a plan's dietary summary, without the words beside them. */
export const SupplierDietaryCountsSchema = DietarySummarySchema.omit({ otherAllergies: true });
export type SupplierDietaryCounts = z.infer<typeof SupplierDietaryCountsSchema>;

/** Each need by its count, in the order and the words a caterer reads it. */
export const SUPPLIER_DIETARY_NEEDS = [
  { key: "vegetarian", word: "vegetarian" },
  { key: "vegan", word: "vegan" },
  { key: "glutenFree", word: "gluten free" },
  { key: "nutFree", word: "no nuts" },
  { key: "halal", word: "halal" },
  { key: "kosher", word: "kosher" },
] as const satisfies readonly { readonly key: keyof SupplierDietaryCounts; readonly word: string }[];

/** Said once, beside more than one number: they are never added up. */
const ONE_GUEST_MORE_THAN_ONE_NEED = "One guest can be in more than one of these.";

/** What is said of the notes, never how many there are or a word of them. */
const NOTES_BESIDES = "The venue has written notes besides the numbers, and they can be about allergies.";
const NOTES_ALONE = "The venue has written notes, and they can be about allergies.";

/** How the line ends: that it may not be everything, and to ask, once. */
const ENDS = {
  numbers: "These numbers may not be everything: ask the office about allergies before you order.",
  numbersAndNotes: "These numbers may not be everything: ask the office about the notes and any allergies before you order.",
  notes: "Ask the office about the notes and any allergies before you order.",
  nothing: "Ask the office about allergies before you order.",
  unread: "Ask the office for them, and about any allergies, before you order.",
} as const;
const AFTER_THE_PLAN: ReadonlySet<string> = new Set([NOTES_BESIDES, NOTES_ALONE, ...Object.values(ENDS)]);

/** What a plan holds, as far as a caterer may know it. */
export interface SupplierDietaryFacts {
  readonly counts: SupplierDietaryCounts;
  /** Whether the plan has words besides the numbers: a note about allergies, or one on a chair or a table. */
  readonly notes: boolean;
}

const BETWEEN = " \u00b7 ";

/** The needs somebody has: "6 vegetarian". A count of nought is no claim that nobody has it, so it is not said. */
export function supplierDietaryNeeds(counts: SupplierDietaryCounts): readonly string[] {
  return SUPPLIER_DIETARY_NEEDS.filter(({ key }) => counts[key] > 0).map(({ key, word }) => `${String(counts[key])} ${word}`);
}

/** Needs in one run: "6 vegetarian · 2 no nuts". */
export function needsInOneRow(needs: readonly string[]): string {
  return needs.join(BETWEEN);
}

/** The line, a sentence to each row: "6 vegetarian · 2 vegan · 2 no nuts" first, where there are numbers. `facts`: null where the plan's cannot be read. */
export function supplierDietaryDetail(facts: SupplierDietaryFacts | null): string {
  if (facts === null) return ["The dietary needs in this plan could not be read.", ENDS.unread].join("\n");
  const { counts, notes } = facts;
  const needs = supplierDietaryNeeds(counts);
  if (needs.length === 0) {
    return (notes
      ? ["No numbers are filled in under dietary needs in this plan.", NOTES_ALONE, ENDS.notes]
      : ["Nothing is filled in under dietary needs in the approved plan. That does not mean there are none.", ENDS.nothing]).join("\n");
  }
  return [
    needsInOneRow(needs),
    ...(needs.length > 1 ? [ONE_GUEST_MORE_THAN_ONE_NEED] : []),
    ...(notes ? [NOTES_BESIDES, ENDS.numbersAndNotes] : [ENDS.numbers]),
  ].join("\n");
}

/** How a row begins that tells of an earlier plan of the room. Whatever it
 *  says stands lighter on the page than what the page's own plan has. */
export const EARLIER_PLAN = "An earlier plan";

/** The line with what is said of the plan it comes from: beside the numbers,
 *  and before the sentences that ask, which stay its last. */
export function withPlanSaid(detail: string, sentences: readonly string[]): string {
  const rows = detail.split("\n");
  const found = rows.findIndex((row) => AFTER_THE_PLAN.has(row));
  const at = found === -1 ? rows.length : found;
  return [...rows.slice(0, at), ...sentences, ...rows.slice(at)].join("\n");
}

const WORDS = SUPPLIER_DIETARY_NEEDS.map(({ word }) => word).join("|");
const ONE_NEED = new RegExp(`^[1-9]\\d{0,4} (?:${WORDS})$`, "u");

/**
 * The line read back: each need with its number ("6 vegetarian"), and the
 * sentences after them. Null where it does not begin with numbers, or was
 * written in other words: it is then shown as it stands.
 */
export function readSupplierDietaryDetail(detail: string): { readonly needs: readonly string[]; readonly rest: readonly string[] } | null {
  const [first = "", ...rest] = detail.split("\n");
  const needs = first.split(BETWEEN);
  return needs.every((need) => ONE_NEED.test(need)) ? { needs, rest } : null;
}

/**
 * The needs (`supplierDietaryNeeds`) that more guests are counted for than the
 * event has, as a sentence for the office. Such a number is never refused or
 * corrected: which of the two is wrong is not for the page to say. Null where
 * there is none, or where nobody has recorded how many guests come.
 */
export function dietaryNeedsAboveGuests(needs: readonly string[], guests: number | null): string | null {
  if (guests === null) return null;
  const above = needs.filter((need) => Number.parseInt(need, 10) > guests);
  if (above.length === 0) return null;
  const said = above.length === 1 ? above.join("") : `${above.slice(0, -1).join(", ")} and ${above.at(-1) ?? ""}`;
  return `${said} ${above.length === 1 ? "is" : "are each"} more than the ${String(guests)} ${guests === 1 ? "guest" : "guests"} recorded.`;
}
