import { clipListedText, type PlanListedTextField } from "@omnitwin/types/plan-texts";
import { ERASED_TEXT, isAddress, namePatterns } from "./people-erasure-text.js";

// ---------------------------------------------------------------------------
// A name that somebody stopped in the middle of (T-934).
//
// The planner logs a piece's words whenever the typing rests, so a rest inside
// a name leaves "Next to Isla Er" in the change history, and perhaps in a saved
// revision, one change before "Next to Isla Erasable by the door". No search
// for the name finds that text.
//
// Nothing here is guessed. A text holds a name half typed only where the
// history shows it typed on into that name: on one piece, in one field, by one
// person within one stretch of typing, each change taking up the very text the
// one before it left and carrying the same beginning on, until the whole name
// stands there. It is reworded only there, and only while it stood; not at all
// where an undo put it back, which plays the change's own words again. The same
// words anywhere else, a slip, or a family name alone can be another guest's:
// they stay, and the operator's list says how to look for them
// (docs/operations/erasure-requests.md).
//
// Everything here is pure: people-erasure.ts reads the changes and writes them.
// ---------------------------------------------------------------------------

/** What one change did to one text of a piece. */
export interface TypedChange {
  /** Its place in the change history. */
  readonly ordinal: number;
  /** The save it was sent with. The revision of that save shows it, unless it was made while that save was on its way. */
  readonly revision: number;
  readonly configurationId: string;
  readonly piece: string;
  readonly field: PlanListedTextField;
  readonly before: string | null;
  readonly after: string | null;
  /** Who typed it; null for a change that nobody typed (a layout put back as it was). */
  readonly typedBy: string | null;
  /** When it was closed, by the sender's own clock, in milliseconds. */
  readonly at: number;
}

/** From one place in the history, or one revision, to another, both with it. */
interface Span {
  readonly first: number;
  readonly last: number;
}

/** A text that held a name half typed: where and for how long it stood, and what an erasure leaves of it. */
export interface HalfTypedText extends Pick<TypedChange, "configurationId" | "piece" | "field"> {
  readonly words: string;
  readonly half: string;
  readonly without: string;
  /** From the change that brought it to the one that took it away. */
  readonly changes: Span;
  /** The revisions saved in that time. */
  readonly revisions: Span;
}

/**
 * The longest rest inside one stretch of typing: two minutes. A change is timed as it is closed, by the next one or by
 * the save three seconds after it, so this is close to how long nobody typed. Somebody who looks a spelling up is back
 * by then; after longer the words may have been meant as they stood, for a guest whose place another has taken since.
 */
const ONE_STRETCH_MS = 2 * 60_000;

/** A name begun, past its first word: a first name alone is anybody's. */
const NAME_BEGUN = /^\S+\s+\S/u;
/** The first two words of the part before the "@", which are a full name, or all of that part. */
const ADDRESS_BEGUN = /^(?:[^@._%+-]+[._%+-]+[\p{L}\p{N}]|[^@]+@)/u;

/** Where a name, or the half of one, stands in a text. */
interface Place {
  readonly from: number;
  readonly to: number;
  readonly address: boolean;
}

/** The half in `before` that `after` carries on: the same words up to it, a shorter beginning of what stands in `after`
 *  at one of these places, and behind it nothing, or the very words that stand behind that place. */
function halfCarriedOn(before: string, after: string, places: readonly Place[]): Place | null {
  let same = 0;
  while (same < before.length && before[same] === after[same]) same += 1;
  let sameEnd = 0;
  while (sameEnd < before.length && before[before.length - 1 - sameEnd] === after[after.length - 1 - sameEnd]) sameEnd += 1;
  for (const { from, to, address } of places) {
    for (const behind of [0, after.length - to]) {
      const end = before.length - behind;
      if (end >= to || end > same || behind > sameEnd) continue;
      if ((address ? ADDRESS_BEGUN : NAME_BEGUN).test(before.slice(from, end))) return { from, to: end, address };
    }
  }
  return null;
}

/** For each change of one text, how the words it took away came to stand there again: by the save of the change that
 *  brought them, or by an undo; none when they never did. */
function backAgainBy(changes: readonly TypedChange[]): readonly (number | "undo" | undefined)[] {
  const next = new Map<string | null, number | "undo">();
  return [...changes].reverse().map(({ before, after, revision }, back) => {
    const again = next.get(before);
    next.set(after, revision);
    // Words that no change brought came with an undo, which the history tells without them.
    const last = changes[changes.length - 2 - back];
    if (last !== undefined && last.after !== before) next.set(before, "undo");
    return again;
  }).reverse();
}

/** The texts that held one of the names half typed, from the changes of a history in their order. */
export function halfTypedTexts(changes: readonly TypedChange[], names: readonly string[]): readonly HalfTypedText[] {
  const patterns = namePatterns(names);
  const texts = new Map<string, TypedChange[]>();
  for (const change of changes) {
    const text = JSON.stringify([change.configurationId, change.piece, change.field]);
    const others = texts.get(text);
    if (others === undefined) texts.set(text, [change]);
    else others.push(change);
  }
  const found: HalfTypedText[] = [];
  for (const ofOneText of texts.values()) {
    const backAgain = backAgainBy(ofOneText);
    for (const [last, { after: whole }] of ofOneText.entries()) {
      let places: readonly Place[] = patterns.flatMap((pattern) => [...(whole ?? "").matchAll(pattern)]
        .map((name) => ({ from: name.index, to: name.index + name[0].length, address: isAddress(name[0]) })));
      // Back from the whole name, one rest at a time, for as long as each change took up what the one before it left.
      for (let at = last; at > 0 && places.length > 0; at -= 1) {
        const [brought, taken] = [ofOneText[at - 1], ofOneText[at]];
        if (brought === undefined || taken === undefined) break;
        const { configurationId, piece, field, before: words, after } = taken;
        if (words === null || after === null || words !== brought.after) break;
        const rest = taken.at - brought.at;
        if (brought.typedBy === null || brought.typedBy !== taken.typedBy || rest < 0 || rest > ONE_STRETCH_MS) break;
        const half = halfCarriedOn(words, after, places);
        if (half === null) break;
        places = [half];
        // An undo puts the words back out of this very change: reworded there, they would be gone for as long as they stood after it too.
        const again = backAgain[at];
        if (again === "undo") continue;
        // The save that took it away can still show it, when it was on its way already; not to be told from the same words put back by then.
        const untold = again !== undefined && again <= taken.revision;
        found.push({ configurationId, piece, field, words, half: words.slice(half.from, half.to).trim().replace(/\s+/gu, " "),
          without: clipListedText(field, `${words.slice(0, half.from)}${ERASED_TEXT}${words.slice(half.to)}`),
          changes: { first: brought.ordinal, last: taken.ordinal }, revisions: { first: brought.revision, last: taken.revision - (untold ? 1 : 0) } });
      }
    }
  }
  return found;
}

/** Of these texts, those that stood on this layout at one of its changes, or in one of its revisions. */
export function halvesThatStood(texts: readonly HalfTypedText[], during: "changes" | "revisions", configurationId: string, at: number): readonly HalfTypedText[] {
  return texts.filter((text) => text.configurationId === configurationId && text[during].first <= at && at <= text[during].last);
}

/** The key each text of a piece has on its row; in the history and in a stored document it is the field's own name. */
export const ROW_KEYS: Readonly<Record<PlanListedTextField, string>> = { notes: "notes", label: "displayLabel", chairStyle: "chairStyle", centerpiece: "centerpiece" };

/** A change, a saved revision or a part of one without these halves, on their own pieces and in their own fields alone;
 *  the same value when it holds none. `onPiece` are those of the piece whose record this is a part of. */
export function withoutHalfTyped<T>(value: T, texts: readonly HalfTypedText[], onPiece: readonly HalfTypedText[] = []): T {
  if (texts.length === 0 || typeof value !== "object" || value === null) return value;
  const id: unknown = "id" in value ? value.id : undefined;
  const here = typeof id === "string" ? texts.filter(({ piece }) => piece === id) : onPiece;
  const entries: readonly (readonly [string, unknown])[] = Object.entries(value);
  const next = entries.map(([key, item]) => [key, typeof item === "string"
    ? here.find(({ field, words }) => words === item && (key === field || key === ROW_KEYS[field]))?.without ?? item
    : withoutHalfTyped(item, texts, here)] as const);
  if (next.every(([, item], index) => item === entries[index]?.[1])) return value;
  return (Array.isArray(value) ? next.map(([, item]) => item) : Object.fromEntries(next)) as T;
}
