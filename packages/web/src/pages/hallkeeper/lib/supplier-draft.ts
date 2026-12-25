import type { SupplierArrival } from "@omnitwin/types";
import { fieldStanding } from "../../../lib/saved-or-yours.js";
import { msToWallInput } from "../../diary/lib/board-time.js";

// ---------------------------------------------------------------------------
// What is typed in a supplier's form, against the supplier as they are saved.
// Pure: a Save made from an older copy is refused, so once the supplier is read
// again the form takes what changed in the boxes nobody typed in, keeps what
// was typed, and asks about a box that both changed.
// ---------------------------------------------------------------------------

export interface Draft {
  readonly supplierName: string;
  readonly category: string;
  readonly arrives: string;
  readonly leaves: string;
  readonly entrance: string;
  readonly contact: string;
  readonly note: string;
}
export type DraftField = keyof Draft;

export const EMPTY_DRAFT: Draft = { supplierName: "", category: "", arrives: "", leaves: "", entrance: "", contact: "", note: "" };
export const DRAFT_FIELDS = ["supplierName", "category", "arrives", "leaves", "entrance", "contact", "note"] as const satisfies readonly DraftField[];
export const DRAFT_LABELS: Readonly<Record<DraftField, string>> = {
  supplierName: "Supplier",
  category: "What they do",
  arrives: "Arrives",
  leaves: "Leaves by",
  entrance: "Door",
  contact: "Contact on the day",
  note: "Note",
};

/** The supplier as they stand, as the form's boxes would say it. */
export function draftOf(arrival: SupplierArrival, timeZone: string): Draft {
  const clock = (iso: string | null): string => (iso === null ? "" : msToWallInput(Date.parse(iso), timeZone).slice(11, 16));
  return {
    supplierName: arrival.supplierName,
    category: arrival.category ?? "",
    arrives: clock(arrival.arrivesAt),
    leaves: clock(arrival.leavesBy),
    entrance: arrival.entrance ?? "",
    contact: arrival.contact ?? "",
    note: arrival.note ?? "",
  };
}

/** Whether both would be saved as the same words. */
const same = (field: DraftField, one: Draft, other: Draft): boolean => one[field].trim() === other[field].trim();

/** Whether anything but space was typed into a form. */
export function anythingTyped(draft: Draft): boolean {
  return DRAFT_FIELDS.some((field) => draft[field].trim().length > 0);
}

/** A change's boxes, with the copy they were opened from. */
export interface SupplierWords {
  /** The supplier as the form last had them saved. */
  readonly was: Draft;
  readonly draft: Draft;
  /** Boxes typed in here and changed there, waiting for the person's choice. */
  readonly asked: readonly DraftField[];
}

/** The boxes that would save something else than what is saved. */
export function changedBoxes({ was, draft }: SupplierWords): readonly DraftField[] {
  return DRAFT_FIELDS.filter((field) => !same(field, draft, was));
}

/** The boxes still to be settled: one typed since to say what is saved is no question any more. */
export function boxesToSettle(words: SupplierWords): readonly DraftField[] {
  return words.asked.filter((field) => !same(field, words.draft, words.was));
}

/** The supplier read again, `now`, under a form that saves from an older copy.
 *  Any of `sent` may have been saved though its answer never came: what stands
 *  there now and was sent from here is nobody else's change. */
export function meetSaved(words: SupplierWords, now: Draft, sent: readonly Draft[]): SupplierWords {
  const own = (field: DraftField): boolean => sent.some((one) => same(field, one, now));
  const boxes = (pick: (field: DraftField) => string): Draft => ({
    supplierName: pick("supplierName"),
    category: pick("category"),
    arrives: pick("arrives"),
    leaves: pick("leaves"),
    entrance: pick("entrance"),
    contact: pick("contact"),
    note: pick("note"),
  });
  const shown = boxes((field) => (own(field) ? now[field] : words.was[field]));
  const { take, ask } = fieldStanding<Draft, DraftField>(DRAFT_FIELDS, same, { shown, now, typed: words.draft });
  return {
    was: now,
    draft: boxes((field) => (take.includes(field) ? now[field] : words.draft[field])),
    asked: DRAFT_FIELDS.filter((field) => ask.includes(field) || (words.asked.includes(field) && !same(field, words.draft, now))),
  };
}

/** One box settled. The saved copy is already what a Save goes from, so
 *  keeping one's own words needs nothing more. */
export function settleBox(words: SupplierWords, field: DraftField, choice: "saved" | "yours"): SupplierWords {
  return {
    ...words,
    draft: choice === "saved" ? { ...words.draft, [field]: words.was[field] } : words.draft,
    asked: words.asked.filter((one) => one !== field),
  };
}
