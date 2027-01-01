import { isEmptyPlanBrief, type PlanActivity, type PlanBrief } from "@omnitwin/types/plan-brief";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { FIRST_REMOVALS } from "./account.js";
import { emptyDocument, serverWith, type ServerPlan, type ServerState } from "./server.js";
import { NOW } from "./world.js";

// ---------------------------------------------------------------------------
// The plan the made-up sessions are held over: two tables and a chair, and
// words only where a case is about them.
// ---------------------------------------------------------------------------

type Piece = PlanSentDocumentV1["room"]["pieces"][number];

export const PLAN = "b0000000-0000-4000-8000-000000000001";
export const OTHER_PLAN = "b0000000-0000-4000-8000-000000000002";
export const pieceId = (count: number): string => `c0000000-0000-4000-8000-${count.toString().padStart(12, "0")}`;
/** Of no kind the older planner numbers. */
const KIND = "d0000000-0000-4000-8000-000000000001";

export function piece(count: number, more: Partial<Piece> = {}): Piece {
  return { id: pieceId(count), assetDefinitionId: KIND, positionX: 0, positionY: 0, positionZ: count, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, ...more };
}

/** One thing that happens at the event, under a key of its own. */
export const activity = (count: number, more: Partial<PlanActivity> = {}): PlanActivity => ({
  key: `e0000000-0000-4000-8000-${count.toString().padStart(12, "0")}`, room: "grand-hall", use: "Dinner", time: "19:00", fold: 0, setup: "", finish: "", layout: "dinner", guests: "", covers: "", coversReview: false, ...more,
});
/** What somebody has said of the event, over what was said before. Null where that is nothing. */
export function briefOf(more: Partial<PlanBrief>, over: PlanBrief | null = null): PlanBrief | null {
  const brief = { title: "", date: "", guests: "", exclusive: false, schedule: [], ...over, ...more };
  return isEmptyPlanBrief(brief) ? null : brief;
}

export function documentOf(...pieces: readonly Piece[]): PlanSentDocumentV1 {
  const empty = emptyDocument();
  return { ...empty, room: { ...empty.room, pieces: [...pieces] } };
}

export function planOf(document: PlanSentDocumentV1, more: Partial<ServerPlan> = {}): ServerPlan {
  return {
    id: PLAN, code: "event2", spaceSlug: "grand-hall", format: 2, owner: "anna", secret: null, review: "draft", sentAt: null, removals: FIRST_REMOVALS, notesRemovedAt: 0,
    versions: [{ revision: 1, document, by: "the start", at: NOW, saveId: null }], saves: {}, ...more,
  };
}

/** Anna's plan, as she last left it. */
export const annasPlan = (more: Partial<ServerPlan> = {}, server: Partial<Omit<ServerState, "plans">> = {}): ServerState => serverWith([planOf(documentOf(piece(1), piece(2)), more)], server);

export type Change = (document: PlanSentDocumentV1) => PlanSentDocumentV1;
const changePiece = (count: number, change: (piece: Piece) => Piece): Change => (document) => ({
  ...document, room: { ...document.room, pieces: document.room.pieces.map((one) => (one.id === pieceId(count) ? change(one) : one)) },
});

/** Something is said of the event. */
export const said = (more: Partial<PlanBrief>): Change => (document) => ({ ...document, brief: briefOf(more, document.brief) });
/** The first piece is put somewhere else. */
export const moved = (to: number, count = 1): Change => changePiece(count, (one) => ({ ...one, positionX: to }));
/** Words on a piece, or none. */
export const worded = (count: number, words: Partial<Pick<Piece, "notes" | "label" | "chairStyle" | "centerpiece">>): Change => changePiece(count, (one) => ({ ...one, ...words }));
export const added = (count: number, more: Partial<Piece> = {}): Change => (document) => ({ ...document, room: { ...document.room, pieces: [...document.room.pieces, piece(count, more)] } });
export const without = (count: number): Change => (document) => ({ ...document, room: { ...document.room, pieces: document.room.pieces.filter((one) => one.id !== pieceId(count)) } });
