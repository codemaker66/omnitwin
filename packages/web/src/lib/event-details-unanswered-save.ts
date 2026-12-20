import { EventInstructionsSchema, type EventInstructions } from "@omnitwin/types";
import { ApiError } from "../api/client.js";
import { asOpened } from "./event-details-conflict.js";
import { AS_FIRST_ADDED, isRecord, sameValue } from "./event-details-saved-values.js";

// ---------------------------------------------------------------------------
// An Event details save that ended without an answer (T-935)
//
// Such a save may be on the layout all the same. The sheet cannot go on as if
// it were not: a field the person has since put back to how the sheet opened
// would count as nobody's change, and the next save would leave the words they
// took out on the layout. So the layout is read again before the next save, and
// the copy the sheet opened with is put right from it, field by field.
//
// The draft is never touched: what was typed stays typed, and is compared with
// the copy put right.
// ---------------------------------------------------------------------------

/** Whether a save that failed may be stored all the same: nothing came back to say that it was refused. */
export function saveMayBeStored(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status < 400 || error.status >= 500;
}

/** The sheet's opening copy once the layout has been read after an unanswered save. */
export interface CheckedSave {
  readonly opened: EventInstructions;
  /** Something that save changed is on the layout: it was stored. */
  readonly stored: boolean;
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
 * Where that is neither the opening value nor the one sent, somebody has
 * changed it since, and whether the save came first cannot be known. The sheet
 * then stands on whichever of its two values the draft does not show, so that
 * what it does show counts as this person's, and they are asked.
 */
export function openedAfterUnanswered(opened: EventInstructions, sent: EventInstructions, held: EventInstructions, draft: EventInstructions): CheckedSave | null {
  let stored = false;
  const settled = (was: unknown, mine: unknown, now: unknown, shown: unknown, block: string): unknown => {
    if (sameValue(mine, was)) return was;
    if (sameValue(now, mine)) {
      stored = true;
      return mine;
    }
    if (sameValue(now, was)) return was;
    // As the API merges: a block added since is taken from how it looks when first added, and a contact is one value where the names differ.
    const from = was === null && isRecord(mine) && isRecord(now) ? AS_FIRST_ADDED[block] : was;
    if (isBlock(from) && isBlock(mine) && isBlock(now) && mine?.["name"] === now?.["name"]) {
      // Added by that save and taken off again, the block shows what it did before either.
      const inside = isRecord(shown) ? shown : was === null && isRecord(from) ? from : {};
      const keys = [...new Set([from, mine, now].flatMap((copy) => Object.keys(copy ?? {})))];
      const out = Object.fromEntries(keys.map((key) => [key, settled(from?.[key], mine?.[key], now?.[key], inside[key], key)]));
      // Nothing of that save was there after all: the block had not been added yet when the sheet opened.
      return was === null && sameValue(out, from) ? null : out;
    }
    return sameValue(shown, was) ? mine : was;
  };
  const copy = settled(opened, sent, held, draft, "");
  const read = EventInstructionsSchema.safeParse(copy);
  return read.success ? { opened: asOpened(read.data), stored } : null;
}
