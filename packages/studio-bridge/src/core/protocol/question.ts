import { PLAN_ERASED_WORD } from "@omnitwin/types/plan-texts";
import type { WordInDoubt } from "../records/types.js";
import { goneFrom } from "./removals.js";

// ---------------------------------------------------------------------------
// What the question names about words that may have been taken out of the plan (contract 4.6).
//
// One answer is for all of them. "Take them out" costs little where a text stood in the plan: what the plan has there now
// takes its place. It costs more where the person has written on, about somebody else perhaps, and only a name goes from
// the text. So each of those is named, however many there are, and by just the words that would go. Of the others so many
// are named as tell the person what it is about, and the rest is counted.
// ---------------------------------------------------------------------------

/** How many are named, where not each has to be. */
const NAMED = 10;

/** Whoever goes from a text that is not in doubt as a whole; and of the others the ones that the person has written. */
function namedIn({ text, instead, own }: WordInDoubt): readonly string[] {
  if (instead === null) return own ? [text] : [];
  const gone = goneFrom(text, instead.split(PLAN_ERASED_WORD)).filter((words) => words !== PLAN_ERASED_WORD);
  return gone.length > 0 ? gone : [text];
}

/** What goes from a text when they take the words out: all of it, or whoever is named in it, because the rest is their own. */
export const wouldGo = (word: WordInDoubt): readonly string[] => (word.instead === null ? [word.text] : namedIn(word));

export function askedAbout(inDoubt: readonly WordInDoubt[]): { readonly named: readonly string[]; readonly more: number } {
  const each = new Set(inDoubt.flatMap(namedIn));
  const whole = [...new Set(inDoubt.filter(({ instead }) => instead === null).map(({ text }) => text))].filter((text) => !each.has(text));
  const room = Math.max(3, NAMED - each.size);
  return { named: [...each, ...whole.slice(0, room)], more: Math.max(0, whole.length - room) };
}
