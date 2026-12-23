import type { DietarySummary } from "@omnitwin/types";
import { countLabel } from "./count-label.js";

// ---------------------------------------------------------------------------
// What the dietary counts add up to, beside the guests expected.
//
// A count typed with a nought too many went to the kitchen as it was, because
// nothing on the sheet set the counts beside the size of the event. It is said,
// and never refused: one guest may be both vegan and nut-free, so counts that
// add up to more than the guests can be right. One count above them cannot.
// ---------------------------------------------------------------------------

export const DIETARY_FIELDS = [
  { key: "vegetarian", label: "Vegetarian" },
  { key: "vegan", label: "Vegan" },
  { key: "glutenFree", label: "Gluten-free" },
  { key: "nutFree", label: "Nut-free" },
  { key: "halal", label: "Halal" },
  { key: "kosher", label: "Kosher" },
] as const satisfies readonly { readonly key: keyof DietarySummary; readonly label: string }[];

export interface DietaryTotal {
  /** "The counts add up to 12. 80 guests are expected." */
  readonly words: string;
  /** What the two figures leave to look at; null when nothing. */
  readonly look: string | null;
}

/**
 * How many guests are expected, or why no number can be given. "not recorded" is for an event that was read and has none.
 * "unknown" is said of nothing: the event is still being read, or this page has none it may read, whoever recorded what.
 */
export type GuestsExpected = number | "not recorded" | "unknown" | "not read";

const WITHOUT_A_NUMBER: Readonly<Record<Exclude<GuestsExpected, number>, string>> = {
  "not recorded": " How many guests are expected is not recorded.",
  "unknown": "",
  "not read": " The event's guest count couldn't be read.",
};

function inWords(labels: readonly string[]): string {
  return labels.length < 2 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1) ?? ""}`;
}

export function dietaryTotal(counts: DietarySummary, guests: GuestsExpected): DietaryTotal {
  const total = DIETARY_FIELDS.reduce((sum, { key }) => sum + counts[key], 0);
  const adds = `The counts add up to ${total.toLocaleString("en-GB")}.`;
  if (typeof guests !== "number") return { words: `${adds}${WITHOUT_A_NUMBER[guests]}`, look: null };
  const above = DIETARY_FIELDS.filter(({ key }) => counts[key] > guests).map(({ label }) => label);
  return {
    words: `${adds} ${countLabel(guests, "guest")} ${guests === 1 ? "is" : "are"} expected.`,
    look: above.length > 0
      ? `${inWords(above)} ${above.length === 1 ? "is" : "are"} above the guests expected: check ${above.length === 1 ? "that count" : "those counts"}, or the guests.`
      : total > guests ? "That is more than the guests expected, which is right where one guest has more than one of these." : null,
  };
}
