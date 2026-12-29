import { PLAN_BRIEF_LIMITS, isEmptyPlanBrief, type PlanActivity, type PlanBrief } from "./plan-brief.js";
import {
  PlanCenterpieceSchema,
  PlanChairStyleSchema,
  PlanGroupIdSchema,
  PlanLabelSchema,
  PlanNoteSchema,
  type PlanDocumentV1,
  type StoredPlanDocumentV1,
} from "./plan-document.js";
import { isPlanOpaqueGroupId } from "./plan-projection.js";

// ---------------------------------------------------------------------------
// The texts of a plan document a person writes (T-926): the list, their
// bounds, and the rewrite an erasure makes of a stored document and of a
// plan's rows.
//
// An erasure takes a person's name out wherever it stands. These are the
// places in a document where one can stand: a test reads the document's own
// schema, place by place, and fails for a text nobody has put on this list.
// A group's id is one of them: a client may make it of any words. The event's
// name and what each activity is called are two more (plan-brief.ts); they
// stand in the document alone, and on no row.
//
// A document plan's rows are written from its document, so the two are
// reworded by one set of rules (rewriteStoredTexts, rewritePlanRowTexts): the
// rows of a reworded document are its rows, reworded. A property test holds
// them together, for any rewrite that leaves a word where it takes one out.
// ---------------------------------------------------------------------------

/** Equal to ERASED_TEXT in packages/api/src/services/people-erasure-text.ts; a test here reads that file, and a test in the API holds them equal. */
export const PLAN_ERASED_WORD = "Erased" as const;
export const PLAN_LISTED_TEXT_FIELDS: readonly ["notes", "label", "chairStyle", "centerpiece"] = ["notes", "label", "chairStyle", "centerpiece"];
/** Of the brief: the event's name, and what an activity is called. */
export const PLAN_BRIEF_TEXT_FIELDS: readonly ["title", "use"] = ["title", "use"];
export type PlanPieceTextField = (typeof PLAN_LISTED_TEXT_FIELDS)[number];
export type PlanBriefTextField = (typeof PLAN_BRIEF_TEXT_FIELDS)[number];
export type PlanListedTextField = PlanPieceTextField | PlanBriefTextField;
/** Where the event's own name stands, in place of a piece's id: a plan has one event. */
export const PLAN_BRIEF_TEXT_ID = "brief" as const;
/** `id` is the piece's or the stack member's, the activity's key, or PLAN_BRIEF_TEXT_ID. */
export interface PlanListedText { readonly id: string; readonly field: PlanListedTextField; readonly text: string }

/** The listed texts as a piece or a stack member may hold them, its group's id, and what the server alone keeps for it. */
type Written = { readonly [Field in PlanPieceTextField]?: string | null | undefined } & {
  readonly groupId?: string | null | undefined;
  readonly carried?: Readonly<Record<string, unknown>> | undefined;
};

/** The texts of a brief: the event's name, then each activity's, in their order. */
function briefTexts(brief: PlanBrief | null): readonly PlanListedText[] {
  if (brief === null) return [];
  const title: readonly PlanListedText[] = brief.title === "" ? [] : [{ id: PLAN_BRIEF_TEXT_ID, field: "title", text: brief.title }];
  return [...title, ...brief.schedule.map(({ key, use }): PlanListedText => ({ id: key, field: "use", text: use }))];
}

/**
 * Every text a person wrote in the document, with its piece or stack member: each piece's, then its stack's, in the
 * document's order, and after them the brief's. An empty text is none.
 */
export function planListedTexts(document: PlanDocumentV1): readonly PlanListedText[] {
  const textsOf = (piece: Written & { readonly id: string }): PlanListedText[] => PLAN_LISTED_TEXT_FIELDS.flatMap((field) => {
    const text = piece[field];
    return typeof text === "string" && text !== "" ? [{ id: piece.id, field, text }] : [];
  });
  return [...document.room.pieces.flatMap((piece) => [...textsOf(piece), ...(piece.stacked ?? []).flatMap(textsOf)]), ...briefTexts(document.brief)];
}

export const PLAN_TEXT_BOUNDS: Readonly<Record<PlanListedTextField, number>> = {
  notes: 500, label: 80, chairStyle: 40, centerpiece: 80, title: PLAN_BRIEF_LIMITS.title, use: PLAN_BRIEF_LIMITS.use,
};
/** The brief's texts are counted in the units of a JavaScript text, as Studio counts them, and hold no room at their ends. */
const isBriefText = (field: PlanListedTextField): field is PlanBriefTextField => (PLAN_BRIEF_TEXT_FIELDS as readonly string[]).includes(field);

/** Whether a character outside the first plane, written as a pair, starts here. */
function pairAt(text: string, at: number): boolean {
  return (text.charCodeAt(at) & 0xfc00) === 0xd800 && (text.charCodeAt(at + 1) & 0xfc00) === 0xdc00;
}

/** The text as its field holds it at most: its first characters, up to the field's bound. A length is counted as the document's schema counts it, a character outside the first plane once, so such a character is kept whole or not at all. */
export function clipListedText(field: PlanListedTextField, text: string): string {
  const bound = PLAN_TEXT_BOUNDS[field];
  if (isBriefText(field)) {
    const trimmed = text.trim();
    // Never half of a pair at the end.
    return trimmed.slice(0, trimmed.length > bound && pairAt(trimmed, bound - 1) ? bound - 1 : bound).trimEnd();
  }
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

/** The longest a group's id may be, its characters counted as the document's schema counts them. */
const GROUP_ID_BOUND = 120;

/**
 * A group's id through the rewrite, and still an id: what comes back loses its spaces and every "@", and is held to its
 * bound; with nothing left it is the erasure's word. The answer depends on the id alone, so every place that names one
 * group goes on naming one group. Two groups told apart only by a person's name become one, as they do on a row plan.
 * An id of the opaque form is nobody's words: it is left as it is, and never handed to the rewrite; and none is made
 * here, because no document may hold one yet that the reading of its rows did not give it (contract section 10).
 */
function groupIdRewritten(groupId: string, rewrite: (text: string) => string): string {
  if (isPlanOpaqueGroupId(groupId)) return groupId;
  const rewritten = Array.from(rewrite(groupId).replace(/[\s@]/gu, "")).slice(0, GROUP_ID_BOUND).join("");
  return rewritten === "" || isPlanOpaqueGroupId(rewritten) ? PLAN_ERASED_WORD : rewritten;
}

/** The key a row has each listed text by, and what the document's own field takes. */
const LISTED_ON_A_ROW: ReadonlyMap<string, { readonly field: PlanPieceTextField; readonly takes: (text: string) => boolean }> = new Map([
  ["notes", { field: "notes", takes: (text) => PlanNoteSchema.safeParse(text).success }],
  ["displayLabel", { field: "label", takes: (text) => PlanLabelSchema.safeParse(text).success }],
  ["chairStyle", { field: "chairStyle", takes: (text) => PlanChairStyleSchema.safeParse(text).success }],
  ["centerpiece", { field: "centerpiece", takes: (text) => PlanCenterpieceSchema.safeParse(text).success }],
]);

/**
 * A row's details through the rewrite, key by key as the document's own fields are. A listed text its field takes is
 * clipped to the field's bound afterwards, so the document can still take it, and a label with nothing left is no
 * label; a group's id stays an id. Everything else, a text no field takes among it, is what the server carries for the
 * piece: every text in it, at any depth, through the rewrite and whole. The same record when nothing changed.
 */
function detailsRewritten(details: Readonly<Record<string, unknown>>, rewrite: (text: string) => string): Readonly<Record<string, unknown>> {
  const next: [string, unknown][] = [];
  let changed = false;
  for (const [key, value] of Object.entries(details)) {
    const listed = LISTED_ON_A_ROW.get(key);
    let rewritten: unknown;
    if (typeof value === "string" && listed?.takes(value) === true) {
      rewritten = clipListedText(listed.field, rewrite(value));
      if (rewritten === "" && listed.field === "label") {
        changed = true;
        continue;
      }
    } else if (typeof value === "string" && key === "groupId" && PlanGroupIdSchema.safeParse(value).success) {
      rewritten = groupIdRewritten(value, rewrite);
    } else {
      rewritten = deepRewritten(value, rewrite);
    }
    changed ||= rewritten !== value;
    next.push([key, rewritten]);
  }
  return changed ? Object.fromEntries(next) : details;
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
  if (typeof piece.groupId === "string") {
    const groupId = groupIdRewritten(piece.groupId, rewrite);
    if (groupId !== piece.groupId) {
      changed = true;
      next.set("groupId", groupId);
    }
  }
  if (piece.carried !== undefined) {
    const carried = detailsRewritten(piece.carried, rewrite);
    if (carried !== piece.carried) {
      changed = true;
      next.set("carried", carried);
    }
  }
  return changed ? (Object.fromEntries(next) as Piece) : piece;
}

/**
 * A brief with its texts through the rewrite; the same one when nothing changed. An activity is always called
 * something: one with nothing left of its name has the erasure's word. A brief with nothing left in it is none.
 */
function briefRewritten(brief: PlanBrief, rewrite: (text: string) => string): PlanBrief | null {
  const title = clipListedText("title", rewrite(brief.title));
  const schedule = brief.schedule.map((activity): PlanActivity => {
    const use = clipListedText("use", rewrite(activity.use)) || PLAN_ERASED_WORD;
    return use === activity.use ? activity : { ...activity, use };
  });
  if (title === brief.title && schedule.every((activity, index) => activity === brief.schedule[index])) return brief;
  const reworded = { ...brief, title, schedule };
  return isEmptyPlanBrief(reworded) ? null : reworded;
}

/**
 * For the erasure service: every listed text of a stored document, each group's id wherever the document names the group (its pieces and its table sets), and every text at any depth of each piece's and each stack member's `carried`, through `rewrite`. The listed texts are then clipped to their bounds; a carried text has none, unless it stands under a listed text's own key and that field could hold it. The result is still a valid stored document. Without the last of the three a name under a carried key stays in the stored document, and the next save's projection lays it on the row again.
 *
 * A stored document holds no note: a note is on its piece's own row, and the erasure rewrites it there (rewritePlanRowTexts). When nothing changed, `stored` is the document that was given.
 */
export function rewriteStoredTexts(stored: StoredPlanDocumentV1, rewrite: (text: string) => string): { readonly stored: StoredPlanDocumentV1; readonly changed: boolean } {
  const whole = (text: string): string => storable(rewrite(text));
  const pieces = stored.room.pieces.map((piece) => {
    const base = pieceRewritten(piece, whole);
    const stacked = piece.stacked?.map((member) => pieceRewritten(member, whole));
    return stacked?.some((member, index) => member !== piece.stacked?.[index]) === true ? { ...base, stacked } : base;
  });
  const sets = stored.room.tableSets;
  const tableSets = sets?.map((set) => {
    const groupId = groupIdRewritten(set.groupId, whole);
    return groupId === set.groupId ? set : { ...set, groupId };
  }) ?? null;
  const brief = stored.brief === null ? null : briefRewritten(stored.brief, whole);
  const changed = brief !== stored.brief || pieces.some((piece, index) => piece !== stored.room.pieces[index])
    || tableSets?.some((set, index) => set !== sets?.[index]) === true;
  return changed ? { stored: { ...stored, room: { ...stored.room, pieces, tableSets }, brief }, changed } : { stored, changed };
}

/**
 * For the erasure service: the details of one of a plan's rows (`placed_objects.metadata`), the note among them, through `rewrite`, by the rules rewriteStoredTexts holds the document to. So a document plan's rows are still its document's after an erasure; a row plan's rows are reworded the same way, and can still be read into a document. Details that are no record are the server's to carry, and are reworded whole. When nothing changed, what is given back is what was given.
 */
export function rewritePlanRowTexts<Metadata>(metadata: Metadata, rewrite: (text: string) => string): Metadata {
  const whole = (text: string): string => storable(rewrite(text));
  const isRecord = typeof metadata === "object" && metadata !== null && !Array.isArray(metadata);
  return (isRecord ? detailsRewritten(metadata as Readonly<Record<string, unknown>>, whole) : deepRewritten(metadata, whole)) as Metadata;
}
