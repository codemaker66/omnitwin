import type { PlanDocumentV1, StoredPlanDocumentV1 } from "./plan-document.js";

// ---------------------------------------------------------------------------
// The texts of a plan document a person writes (T-926): the list, their
// bounds, and the rewrite an erasure makes of a stored document.
//
// An erasure takes a person's name out wherever it stands. These are the
// places in a document where one can stand: a test reads the document's own
// schema, place by place, and fails for a text nobody has put on this list.
// ---------------------------------------------------------------------------

/** Equal to ERASED_TEXT in packages/api/src/services/people-erasure-text.ts; a test here reads that file, and a test in the API holds them equal. */
export const PLAN_ERASED_WORD = "Erased" as const;
export const PLAN_LISTED_TEXT_FIELDS: readonly ["notes", "label", "chairStyle", "centerpiece"] = ["notes", "label", "chairStyle", "centerpiece"];
export type PlanListedTextField = (typeof PLAN_LISTED_TEXT_FIELDS)[number];
export interface PlanListedText { readonly id: string; readonly field: PlanListedTextField; readonly text: string }

/** The listed texts as a piece or a stack member may hold them, and what the server alone keeps for it. */
type Written = { readonly [Field in PlanListedTextField]?: string | null | undefined } & { readonly carried?: Readonly<Record<string, unknown>> | undefined };

/** Every text a person wrote in the document, with its piece or stack member: each piece's, then its stack's, in the document's order. An empty text is none. */
export function planListedTexts(document: PlanDocumentV1): readonly PlanListedText[] {
  const textsOf = (piece: Written & { readonly id: string }): PlanListedText[] => PLAN_LISTED_TEXT_FIELDS.flatMap((field) => {
    const text = piece[field];
    return typeof text === "string" && text !== "" ? [{ id: piece.id, field, text }] : [];
  });
  return document.room.pieces.flatMap((piece) => [...textsOf(piece), ...(piece.stacked ?? []).flatMap(textsOf)]);
}

export const PLAN_TEXT_BOUNDS: Readonly<Record<PlanListedTextField, number>> = { notes: 500, label: 80, chairStyle: 40, centerpiece: 80 };

/** Whether a character outside the first plane, written as a pair, starts here. */
function pairAt(text: string, at: number): boolean {
  return (text.charCodeAt(at) & 0xfc00) === 0xd800 && (text.charCodeAt(at + 1) & 0xfc00) === 0xdc00;
}

/** The text as its field holds it at most: its first characters, up to the field's bound. A length is counted as the document's schema counts it, a character outside the first plane once, so such a character is kept whole or not at all. */
export function clipListedText(field: PlanListedTextField, text: string): string {
  const bound = PLAN_TEXT_BOUNDS[field];
  if (text.length <= bound) return text;
  let end = 0;
  for (let characters = 0; end < text.length && characters < bound; characters += 1) end += pairAt(text, end) ? 2 : 1;
  return text.slice(0, end);
}

/** The text without what no document and no row holds: a null character and half of a pair. A rewrite that takes whole words out leaves neither; this keeps the promise for any rewrite, in a listed text and in a carried one. */
function storable(text: string): string {
  return text.replaceAll("\u0000", "").replace(/\p{Surrogate}/gu, "");
}

/** A record with every text in it, at any depth, through the rewrite; the same record when nothing changed. Keys are left as they are, as they are on a row. */
function recordRewritten(record: Readonly<Record<string, unknown>>, rewrite: (text: string) => string): Readonly<Record<string, unknown>> {
  const entries = Object.entries(record);
  const mapped = entries.map(([key, item]): [string, unknown] => [key, deepRewritten(item, rewrite)]);
  return mapped.some(([, item], index) => item !== entries[index]?.[1]) ? Object.fromEntries(mapped) : record;
}

function deepRewritten(value: unknown, rewrite: (text: string) => string): unknown {
  if (typeof value === "string") return rewrite(value);
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;
    const mapped = items.map((item) => deepRewritten(item, rewrite));
    return mapped.some((item, index) => item !== items[index]) ? mapped : value;
  }
  if (typeof value === "object" && value !== null) return recordRewritten(value as Readonly<Record<string, unknown>>, rewrite);
  return value;
}

/** A piece or a stack member with its texts through the rewrite; the same one when nothing changed. */
function pieceRewritten<Piece extends Written>(piece: Piece, rewrite: (text: string) => string): Piece {
  const next = new Map<string, unknown>(Object.entries(piece));
  let changed = false;
  for (const field of PLAN_LISTED_TEXT_FIELDS) {
    const text = piece[field];
    if (typeof text !== "string") continue;
    const rewritten = clipListedText(field, rewrite(text));
    if (rewritten === text) continue;
    changed = true;
    // A label cannot be empty: one with nothing left of it is no label.
    if (field === "label" && rewritten === "") next.delete(field);
    else next.set(field, rewritten);
  }
  if (piece.carried !== undefined) {
    const carried = recordRewritten(piece.carried, rewrite);
    if (carried !== piece.carried) {
      changed = true;
      next.set("carried", carried);
    }
  }
  return changed ? (Object.fromEntries(next) as Piece) : piece;
}

/**
 * For the erasure service: every listed text of a stored document, and every text at any depth of each piece's and each stack member's `carried`, through `rewrite`. The listed texts are then clipped to their bounds; a carried text has none. The result is still a valid stored document. Without the second half a name under a carried key stays in the stored document, and the next save's projection lays it on the row again.
 *
 * A stored document holds no note: a note is on its piece's own row, and the erasure rewrites it there. When nothing changed, `stored` is the document that was given.
 */
export function rewriteStoredTexts(stored: StoredPlanDocumentV1, rewrite: (text: string) => string): { readonly stored: StoredPlanDocumentV1; readonly changed: boolean } {
  const whole = (text: string): string => storable(rewrite(text));
  const pieces = stored.room.pieces.map((piece) => {
    const base = pieceRewritten(piece, whole);
    const stacked = piece.stacked?.map((member) => pieceRewritten(member, whole));
    return stacked?.some((member, index) => member !== piece.stacked?.[index]) === true ? { ...base, stacked } : base;
  });
  const changed = pieces.some((piece, index) => piece !== stored.room.pieces[index]);
  return changed ? { stored: { ...stored, room: { ...stored.room, pieces } }, changed } : { stored, changed };
}
