import type { z } from "zod";
import { DietarySummarySchema } from "./event-requirements.js";

// ---------------------------------------------------------------------------
// What a caterer is told of the guests' dietary needs: how many need what.
//
// Six numbers from the approved plan and nothing else. Who they are, the words
// that anybody wrote about them, and how many such notes there are stay with
// the venue: the line says only that there are notes, and whom to ask.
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
export const ONE_GUEST_MORE_THAN_ONE_NEED = "One guest can be in more than one of these.";

/** What a plan holds, as far as a caterer may know it. */
export interface SupplierDietaryFacts {
  readonly counts: SupplierDietaryCounts;
  /** Whether the plan has words besides the numbers: a note about allergies, or one on a chair or a table. */
  readonly notes: boolean;
}

const BETWEEN = " \u00b7 ";

/** The needs somebody has. A count of nought is no claim that nobody has it, so it is not said. */
function counted(counts: SupplierDietaryCounts): readonly string[] {
  return SUPPLIER_DIETARY_NEEDS.filter(({ key }) => counts[key] > 0).map(({ key, word }) => `${String(counts[key])} ${word}`);
}

/** The line, a sentence to each row: "6 vegetarian · 2 vegan · 2 no nuts" first, where there are numbers. */
export function supplierDietaryDetail({ counts, notes }: SupplierDietaryFacts): string {
  const needs = counted(counts);
  if (needs.length === 0) {
    return notes
      ? "No numbers are recorded in this plan.\nThe venue has written notes. Ask the office about them before you order."
      : "No dietary needs are recorded in this plan. Ask the venue whether there are any.";
  }
  return [
    needs.join(BETWEEN),
    ...(needs.length > 1 ? [ONE_GUEST_MORE_THAN_ONE_NEED] : []),
    ...(notes ? ["The venue has written notes besides the numbers. Ask the office about them."] : []),
  ].join("\n");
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
 * The needs that more guests are counted for than the event has, as a sentence
 * for the office before it makes the pass. Such a number is never refused or
 * corrected: which of the two is wrong is not for the page to say. Null where
 * there is none, or where nobody has recorded how many guests come.
 */
export function dietaryNeedsAboveGuests(counts: SupplierDietaryCounts, guests: number | null): string | null {
  if (guests === null) return null;
  const above = SUPPLIER_DIETARY_NEEDS.filter(({ key }) => counts[key] > guests).map(({ key, word }) => `${String(counts[key])} ${word}`);
  if (above.length === 0) return null;
  const said = above.length === 1 ? above.join("") : `${above.slice(0, -1).join(", ")} and ${above.at(-1) ?? ""}`;
  return `${said} ${above.length === 1 ? "is" : "are each"} more than the ${String(guests)} ${guests === 1 ? "guest" : "guests"} recorded. The pass says it as the plan has it, so check the plan first.`;
}
