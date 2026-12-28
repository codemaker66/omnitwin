import { EventInstructionsSchema, type EventInstructions } from "@omnitwin/types";
import { ApiError } from "../api/client.js";
import { asOpened } from "./event-details-conflict.js";
import { AS_FIRST_ADDED, isRecord, readsTheSame, readsTheSameAt, sameValue } from "./event-details-saved-values.js";

// ---------------------------------------------------------------------------
// An Event details save that ended without an answer (T-935)
//
// Such a save may be on the layout all the same, or still on its way to it. The
// sheet cannot go on as if it were not: a field the person has since put back to
// how the sheet opened would count as nobody's change, and the next save would
// leave the words they took out on the layout. So the layout is read again
// before the next save, and the copy the sheet opened with is put right from it,
// field by field.
//
// A reading proves nothing while the save could still land: one that does not
// show it may be older than its landing, and one that shows it may show a
// colleague's same words. The API writes such a save within ten seconds of
// receiving it or not at all (INSTRUCTIONS_WRITE_WITHIN_MS in the API), so a
// save the sheet heard nothing of can land until a little after that, counted
// from when the sheet gave up on it. Until then, where a late landing would leave
// something the person no longer wants, the layout is read once more when that
// time is past.
//
// The draft is never touched: what was typed stays typed, and is compared with
// the copy put right.
// ---------------------------------------------------------------------------

/** How long after the sheet gave up on a save it may still land: the API's ten seconds, and two more for the write itself. */
export const UNANSWERED_SAVE_MAY_LAND_MS = 12_000;

/** A save that ended with no answer. */
export interface UnansweredSave {
  /** The instructions it sent, and the copy it was merged from. */
  readonly sent: EventInstructions;
  readonly base: EventInstructions;
  /** Until when, on Date.now()'s scale, it may still land. */
  readonly until: number;
}

/** The API's answer to a save it received too late to write: nothing was written. */
export const SAVE_TOO_LATE = "INSTRUCTIONS_SAVE_TOO_LATE";

/** Whether a save that failed may be stored all the same: nothing came back to say that it was refused. */
export function saveMayBeStored(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  if (error.code === SAVE_TOO_LATE) return false;
  return error.status < 400 || error.status >= 500;
}

/**
 * A field that a save with no answer changed, where the layout holds neither
 * of its two values, or does not hold that save's yet. Whether that save came
 * first, or will still land, cannot be known. So whichever of the person's two
 * values the sheet shows counts as their change from the other one: over a
 * colleague's value they are asked, and words taken out are taken out.
 */
export interface Unsettled {
  /** Its place, as the API names it ("dietary.vegan"). */
  readonly at: string;
  /** Its value in the copy that save was merged from. */
  readonly was: unknown;
  /** The value that save sent. */
  readonly mine: unknown;
}

/** The sheet's opening copy once the layout has been read after an unanswered save. */
export interface CheckedSave {
  /** The copy to save from, holding `was` at each unsettled place (see openedFor). */
  readonly opened: EventInstructions;
  /** Something that save changed is on the layout: it was stored. */
  readonly stored: boolean;
  readonly unsettled: readonly Unsettled[];
  /** Landing late, that save could leave something the draft no longer holds, whether or not the layout shows its words. */
  readonly mayStillLand: boolean;
}

/** A record to look inside, or one of Martyn's Law's, absent when nothing in it is filled in. */
function isBlock(value: unknown): value is Readonly<Record<string, unknown>> | undefined {
  return value === undefined || isRecord(value);
}

/**
 * `opened` is the copy the unanswered save was merged from, `sent` what it
 * sent, `held` what the layout holds now, `draft` what the sheet would save
 * next. Only fields that save changed are looked at: each goes by what the
 * layout holds there.
 *
 * Where the layout holds neither the value the save was merged from nor the
 * one it sent, somebody has changed the field since: it is unsettled.
 */
export function openedAfterUnanswered(opened: EventInstructions, sent: EventInstructions, held: EventInstructions, draft: EventInstructions): CheckedSave | null {
  let stored = false;
  let mayStillLand = false;
  const unsettled: Unsettled[] = [];
  /** Each field that save changed, on its own: the person may take one of them out and leave the others. */
  const keepInMind = (was: unknown, mine: unknown, path: readonly string[]): void => {
    if (readsTheSameAt(path, mine, was)) return;
    if (isBlock(was) && isBlock(mine) && readsTheSame(was?.["name"], mine?.["name"])) {
      for (const key of new Set([...Object.keys(was ?? {}), ...Object.keys(mine ?? {})])) keepInMind(was?.[key], mine?.[key], [...path, key]);
      return;
    }
    unsettled.push({ at: path.join("."), was, mine });
  };
  const settled = (was: unknown, mine: unknown, now: unknown, shown: unknown, path: readonly string[]): unknown => {
    if (sameValue(mine, was)) return was;
    if (sameValue(now, mine)) {
      stored = true;
      // There, or a colleague saved the same, with that save still on its way: landing late, it would write this again
      // over whatever the draft holds here instead.
      if (!sameValue(shown, mine)) mayStillLand = true;
      return mine;
    }
    if (sameValue(now, was)) {
      // Not there. Landing late, it would write what it sent here: harmless only where the draft would send the same. Even
      // then it is kept in mind until a save goes through: should the person take those words out first, that is a change.
      if (!sameValue(shown, mine)) mayStillLand = true;
      else keepInMind(was, mine, path);
      return was;
    }
    // As the API merges: a block added since is taken from how it looks when first added, and a contact is one value where the names differ.
    const from = was === null && isRecord(mine) && isRecord(now) ? AS_FIRST_ADDED[path[0] ?? ""] : was;
    if (isBlock(from) && isBlock(mine) && isBlock(now) && readsTheSame(mine?.["name"], now?.["name"])) {
      // A block the draft no longer holds holds none of what that save sent.
      const inside = isRecord(shown) ? shown : {};
      const keys = [...new Set([from, mine, now].flatMap((copy) => Object.keys(copy ?? {})))];
      const before = unsettled.length;
      const out = Object.fromEntries(keys.map((key) => [key, settled(from?.[key], mine?.[key], now?.[key], inside[key], [...path, key])]));
      // Nothing of that save was there after all, and nothing is left to ask: the block had not been added yet when the sheet opened.
      return was === null && unsettled.length === before && sameValue(out, from) ? null : out;
    }
    // A colleague's value. A late landing would meet it and, by the API's merge, be refused, unless it carries the person's
    // leave to replace it, as "Replace with mine" does.
    mayStillLand = true;
    unsettled.push({ at: path.join("."), was, mine });
    return was;
  };
  const copy = settled(opened, sent, held, draft, []);
  const read = EventInstructionsSchema.safeParse(copy);
  return read.success ? { opened: asOpened(read.data), stored, unsettled, mayStillLand } : null;
}

function valueAt(copy: unknown, path: readonly string[]): unknown {
  return path.reduce<unknown>((held, key) => isRecord(held) ? held[key] : undefined, copy);
}

/** The copy with one value changed; a block not there yet is filled in from how it looks when first added, as the API takes it. */
function withValueAt(copy: unknown, [key, ...rest]: readonly string[], value: unknown, block: string): unknown {
  if (key === undefined) return value;
  const added = AS_FIRST_ADDED[block];
  const record = isRecord(copy) ? copy : isRecord(added) ? added : {};
  return { ...record, [key]: withValueAt(record[key], rest, value, key) };
}

/**
 * The copy a save of `draft` is merged from: `opened`, with each unsettled
 * place holding whichever of the person's two values the draft does not show.
 * So the API refuses that save where a colleague has changed the field, and the
 * person is asked, whether they kept their words, put the old ones back, or
 * typed their words again after being asked. Put back but for a space is put
 * back: the API reads the two as the same, and would keep what is stored. With nothing unsettled, `opened`
 * itself.
 */
export function openedFor(opened: EventInstructions, unsettled: readonly Unsettled[], draft: EventInstructions): EventInstructions {
  let copy: unknown = opened;
  for (const { at, was, mine } of unsettled) {
    const path = at.split(".");
    const base = readsTheSameAt(path, valueAt(draft, path), was) ? mine : was;
    if (!sameValue(valueAt(copy, path), base)) copy = withValueAt(copy, path, base, "");
  }
  if (copy === opened) return opened;
  const read = EventInstructionsSchema.safeParse(copy);
  return read.success ? asOpened(read.data) : opened;
}

/** The unsettled places that none of `places` covers: what is still unsettled once those are. So for any list of places. */
export function unsettledApartFrom<T extends { readonly at: string }>(unsettled: readonly T[], places: readonly string[]): readonly T[] {
  const covers = (place: string, at: string): boolean => at === place || at.startsWith(`${place}.`) || place.startsWith(`${at}.`);
  return unsettled.filter(({ at }) => !places.some((place) => covers(place, at)));
}
