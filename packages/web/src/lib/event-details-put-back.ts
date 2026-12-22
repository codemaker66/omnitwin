import type { EventInstructions, ReadInstructions, UnreadInstruction } from "@omnitwin/types";
import type { InstructionsCollision } from "./event-details-conflict.js";
import { AS_FIRST_ADDED, isRecord, readsTheSame, readsTheSameAt, sameValue } from "./event-details-saved-values.js";

// ---------------------------------------------------------------------------
// A field somebody put back, after a save of Event details that had no answer
// (T-1016)
//
// A save with no answer changed a field from its opening words. The layout is
// read again before the next save, and holds the opening words there. Either
// that save never arrived, and sending it again is right; or it did, or somebody
// else changed the field, and it was then put back to exactly how this sheet
// opened it. The API cannot tell the two apart: what is stored is what the save
// is merged from, so it writes over it and asks nobody.
//
// What else the reading shows can tell them apart. A save writes all its fields
// or none, so where another field of that save is on the layout, this one was
// there too and was put back. A field read with other words since the sheet
// opened was put back as well. Otherwise it goes by the time the layout was last
// written, which every one of these moves: a save of event details, a move of a
// table, a gangway review, the kind of event, a review of the layout, a claim.
// All but the first leave something else changed on the layout. So the time
// counts only where it has moved and nothing else has: then somebody saved
// event details, and left every one of them as it was. One write passes for that
// and is not: the kind of event the layout already had, chosen or sent again.
//
// Where something else has changed too, nobody is asked, since a table moved
// alone looks the same. The same fields put back beside a table moved are then
// still written over (the task's record, Open).
//
// The rows are compared as they were read and not by which is later: only this
// API writes them, and a copy written since is another copy.
// ---------------------------------------------------------------------------

/** One reading of a layout, kept to hold the next one against. */
export interface LayoutReading {
  /** When the layout was last written, as the API says it. */
  readonly writtenAt: string;
  /** What else a write to the layout can change: its event details and its pieces apart, which the revision stands for. */
  readonly rest: unknown;
  readonly details: EventInstructions;
  /** Those of its event details that do not read, and are blank in `details`. */
  readonly unread: readonly UnreadInstruction[];
}

/** The layout's own fields that some write changes (api/configurations.ts, ConfigurationResponseSchema). */
const WRITTEN = [
  "revision", "name", "userId", "reviewStatus", "submittedAt", "approvedAt", "reviewNote",
  "state", "layoutStyle", "guestCount", "visibility", "isTemplate",
] as const;

/**
 * A layout as the API answered with it, and its event details as the sheet
 * reads them. Null where the answer does not say when the layout was written,
 * or its details do not read: nothing can be told from it then.
 */
export function layoutReading(layout: unknown, details: ReadInstructions | null | undefined): LayoutReading | null {
  if (!isRecord(layout) || typeof layout["updatedAt"] !== "string" || details === null || details === undefined) return null;
  const metadata = isRecord(layout["metadata"]) ? layout["metadata"] : {};
  return {
    writtenAt: layout["updatedAt"],
    rest: [WRITTEN.map((key) => layout[key] ?? null), Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== "instructions"))],
    details: details.instructions,
    unread: details.unread,
  };
}

/** A record to look inside, or one of Martyn's Law's, absent when nothing in it is filled in. */
function isBlock(value: unknown): value is Readonly<Record<string, unknown>> | undefined {
  return value === undefined || isRecord(value);
}

/**
 * The fields that a save with no answer changed and somebody has put back since
 * (see the top), each with what the layout holds there. `opened` is the copy the
 * sheet stands on, `sent` what that save sent; `before` is the reading the sheet
 * stood on when it was sent, `now` the one just made. A field that does not read
 * is none of them: it is blank only because it can't be shown, and nobody could
 * have put that there from a sheet.
 */
export function putBackSince(opened: EventInstructions, sent: EventInstructions, before: LayoutReading | null, now: LayoutReading | null): readonly InstructionsCollision[] {
  if (now === null) return [];
  let landed = false;
  const asOpened: { readonly at: string; readonly stored: unknown; readonly readOtherwise: boolean }[] = [];
  const look = (was: unknown, mine: unknown, held: unknown, read: unknown, path: readonly string[]): void => {
    if (readsTheSameAt(path, mine, was)) return;
    // As the API merges: a block added since is taken from how it looks when first added, and a contact is one value where the names differ.
    const added = AS_FIRST_ADDED[path[0] ?? ""];
    const from = was === null && isRecord(mine) && isRecord(held) ? added : was;
    if (isBlock(from) && isBlock(mine) && isBlock(held) && readsTheSame(mine?.["name"], held?.["name"])) {
      const inside = path.length === 1 && read === null ? added : read;
      for (const key of new Set([...Object.keys(from ?? {}), ...Object.keys(mine ?? {})])) {
        look(from?.[key], mine?.[key], held?.[key], isRecord(inside) ? inside[key] : undefined, [...path, key]);
      }
      return;
    }
    const at = path.join(".");
    if (readsTheSameAt(path, held, mine)) landed = true;
    else if (readsTheSameAt(path, held, was) && !now.unread.some((one) => one.at === at)) asOpened.push({ at, stored: held, readOtherwise: before !== null && !readsTheSameAt(path, read, held) });
  };
  look(opened, sent, now.details, before?.details, []);
  const onlyWritten = before !== null && before.writtenAt !== now.writtenAt && sameValue([before.rest, before.unread], [now.rest, now.unread]) && readsTheSame(before.details, now.details);
  return asOpened.filter(({ readOtherwise }) => landed || onlyWritten || readOtherwise).map(({ at, stored }) => ({ at, stored }));
}
