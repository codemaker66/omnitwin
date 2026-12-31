import { randomUUID } from "node:crypto";
import { planContentDigest, planDocumentDigest, type StoredPlanDocumentV1 } from "@omnitwin/types";
import { planStoredContentDigest, storedFromSent, travelFromStored } from "@omnitwin/types/plan-held";
import { projectPlanDocument } from "@omnitwin/types/plan-projection";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { describe, expect, it } from "vitest";
import { untrueIn, type HistoryAsker, type OpenedPlan, type PlanHistory, type PlanState, type SentSave, type Untrue } from "./helpers/plan-history-check.js";
import { asSent, composeSave, withPieces, type DeviceCopy } from "./helpers/plan-saving.js";
import { storedPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// The judge of plan-save-history-postgres.test.ts, on a short history written
// here by hand: it finds nothing wrong in it, and each way of making it untrue
// is found under its own name. A judge that finds nothing is worth what it
// would have found.
// ---------------------------------------------------------------------------

const PLAN = randomUUID();
const VENUE = randomUUID();
const OWNER = randomUUID();
const STAFF: HistoryAsker = { user: { id: randomUUID(), role: "staff", venueId: VENUE }, secret: false };
const LINK: HistoryAsker = { user: null, secret: false };

/** A plan as one transaction left it. */
function state(seq: number, stored: StoredPlanDocumentV1, notes: ReadonlyMap<string, string>, over: {
  readonly plan?: Partial<NonNullable<PlanState["plan"]>>; readonly saveIds?: readonly string[];
} = {}): PlanState {
  const saveIds = over.saveIds ?? [];
  return {
    seq, planId: PLAN,
    plan: { revision: 1 + saveIds.length, removals: 1, review_status: "draft", venue_id: VENUE, user_id: OWNER, is_public_preview: true, deleted_at: null, ...over.plan },
    document: stored, contentDigest: planStoredContentDigest(stored),
    rows: projectPlanDocument(stored).map((row) => ({ ...row, metadata: { ...row.metadata, ...(notes.has(row.id) ? { notes: notes.get(row.id) } : {}) } })),
    saves: saveIds.map((saveId, n) => ({ saveId, revision: n + 2, notesInId: false })),
    entries: saveIds.map((_, n) => ({ revision: n + 2, source: "plan_document" })),
  };
}

const planted = storedPlan("carried-keys");
const carried = new Map(planted.stored.room.pieces.flatMap((piece) => [piece, ...(piece.stacked ?? [])]).map((piece) => [piece.id, piece.carried]));
const [noted] = [...planted.notes.keys()];
if (noted === undefined) throw new Error("A plan with a note is needed");
const NO_NOTES: ReadonlyMap<string, string> = new Map();

/** What a device holds of a state. */
function copyFrom(of: PlanState, stored: StoredPlanDocumentV1, notes: ReadonlyMap<string, string>, shown: boolean): DeviceCopy {
  const document = travelFromStored(stored, (id) => notes.get(id));
  const seen = withPieces(asSent(document), (pieces) => pieces.map(({ notes: note, ...piece }) => (shown && note !== undefined ? { ...piece, notes: note } : piece)));
  return {
    planId: PLAN, revision: of.plan?.revision ?? 0, removals: of.plan?.removals ?? 0, withheld: shown ? [] : ["notes", "brief"],
    digest: shown ? planDocumentDigest(document) : planContentDigest(document), document: seen,
  };
}
const moved = (document: PlanSentDocumentV1, to: number, label: string): PlanSentDocumentV1 =>
  withPieces(document, (pieces) => pieces.map((piece, n) => (n === 0 ? { ...piece, positionX: to, label } : piece)));
const kept = (document: PlanSentDocumentV1): StoredPlanDocumentV1 => storedFromSent(document, (id) => carried.get(id));

function save(device: string, asker: HistoryAsker, at: number, composed: ReturnType<typeof composeSave>, answer: Partial<SentSave>): SentSave {
  return { kind: "save", device, asker, planId: PLAN, sentAt: at, answeredAt: at + 1, saveId: composed.saveId, body: composed.body, status: 200, code: null, details: null, saved: null, ...answer };
}
const stored = (composed: ReturnType<typeof composeSave>, revision: number, more: Partial<NonNullable<SentSave["saved"]>> = {}): Partial<SentSave> =>
  ({ saved: { revision, currentRevision: revision, digest: composed.body.digest, replayed: false, ...more } });
const refused = (code: string, details: unknown = null): Partial<SentSave> => ({ status: 409, code, details });
const conflict = (expectedRevision: number, currentRevision: number, previousSaveLanded: object = { state: "none" }): Partial<SentSave> =>
  refused("REVISION_CONFLICT", { expectedRevision, currentRevision, changedAt: null, changedBy: null, previousSaveLanded });

// --- The history: staff move a table; a guest by the link, who made theirs from the same version, is refused, opens the
// plan again and saves; the note's date comes; the staff's old copy is refused; and what they make of the new one stands.
const start = state(1, planted.stored, planted.notes);
const staffHad = copyFrom(start, planted.stored, planted.notes, true);
const guestHad = copyFrom(start, planted.stored, planted.notes, false);
const one = composeSave(staffHad, moved(staffHad.document, 2, "staff 1"));
const late = composeSave(guestHad, moved(guestHad.document, 3, "guest 1"));
const second = state(2, kept(one.body.document), planted.notes, { saveIds: [one.saveId] });
const guestHas = copyFrom(second, second.document as StoredPlanDocumentV1, planted.notes, false);
const two = composeSave(guestHas, moved(guestHas.document, 1, "guest 2"));
const third = state(3, kept(two.body.document), planted.notes, { saveIds: [one.saveId, two.saveId] });
const without = state(4, third.document as StoredPlanDocumentV1, NO_NOTES, { saveIds: [one.saveId, two.saveId], plan: { removals: 2 } });
const staffHeld = copyFrom(third, third.document as StoredPlanDocumentV1, planted.notes, true);
const old = composeSave(staffHeld, moved(staffHeld.document, -1, "staff 2"));
const staffHas = copyFrom(without, without.document as StoredPlanDocumentV1, NO_NOTES, true);
const three = composeSave(staffHas, moved(staffHas.document, -2, "staff 3"));
const fourth = state(5, kept(three.body.document), NO_NOTES, { saveIds: [one.saveId, two.saveId, three.saveId], plan: { removals: 2 } });

const opened = (device: string, asker: HistoryAsker, at: number, copy: DeviceCopy): OpenedPlan =>
  ({ kind: "open", device, asker, planId: PLAN, sentAt: at, answeredAt: at + 1, revision: copy.revision, removals: copy.removals, digest: copy.digest, notesShown: !copy.withheld.includes("notes") });

const STATES = [start, second, third, without, fourth] as const;
const ASKED = {
  one: save("staff", STAFF, 10, one, stored(one, 2)),
  late: save("a guest", LINK, 12, late, conflict(1, 2)),
  openedByLink: opened("a guest", LINK, 14, guestHas),
  two: save("a guest", LINK, 16, two, stored(two, 3)),
  twoAgain: save("a guest", LINK, 18, two, stored(two, 3, { replayed: true })),
  old: save("staff", STAFF, 20, old, refused("WORDS_REMOVED", { removals: 2, notesRemovedAt: 2 })),
  openedByStaff: opened("staff", STAFF, 22, staffHas),
  three: save("staff", STAFF, 24, three, stored(three, 4)),
};
type Name = keyof typeof ASKED;

/** The history with some of what was asked, or of what stood, changed. */
function history(change: { readonly asked?: Partial<Record<Name, Partial<SentSave> | Partial<OpenedPlan> | null>>; readonly more?: PlanHistory["asked"]; readonly states?: readonly PlanState[]; readonly ended?: number } = {}): PlanHistory {
  const asked = (Object.keys(ASKED) as Name[]).flatMap((name) => {
    const over = change.asked?.[name];
    return over === null ? [] : [{ ...ASKED[name], ...over } as SentSave | OpenedPlan];
  });
  return { states: change.states ?? STATES, asked: [...asked, ...(change.more ?? [])], ended: change.ended ?? 0 };
}
const rules = (of: PlanHistory): readonly string[] => [...new Set(untrueIn(of).map(({ rule }) => rule))].sort();
const inPlace = (at: number, instead: PlanState): readonly PlanState[] => STATES.map((each, n) => (n === at ? instead : each));

describe("the judge of a history of saves", () => {
  it("finds nothing wrong in a history that can be true", () => {
    expect(untrueIn(history())).toEqual([]);
  });

  const other = composeSave(staffHad, moved(staffHad.document, 0.5, "staff in the older tab"));
  const overIt = state(3, kept(other.body.document), planted.notes, { saveIds: [one.saveId, other.saveId] });
  const swept: PlanState = { ...start, seq: 2, plan: null, document: null, contentDigest: null, rows: [], saves: [], entries: [] };
  const guestTwoDocument = two.body.document;
  const stranger: HistoryAsker = { user: { id: randomUUID(), role: "client", venueId: null }, secret: false };

  const UNTRUE: readonly (readonly [string, Untrue["rule"], PlanHistory])[] = [
    ["a save stored over a version its sender never had", "lost",
      { states: [start, second, overIt], asked: [ASKED.one, save("staff's older tab", STAFF, 12, other, stored(other, 3))], ended: 0 }],
    ["a save stored on a copy that only said it was this version", "lost",
      { states: [start, second], asked: [{ ...ASKED.one, body: { ...one.body, baseDigest: "0".repeat(64) } }], ended: 0 }],
    ["a version passed over", "lost", { states: [start, third], asked: [], ended: 0 }],
    ["a piece moved and no version stored", "lost", { states: [start, { ...second, plan: start.plan, saves: [], entries: [] }], asked: [], ended: 0 }],
    ["a save answered as stored that is nowhere", "stored", { states: [start], asked: [ASKED.one], ended: 0 }],
    ["a save answered as stored under another's version", "stored", history({ asked: { two: stored(two, 2, { currentRevision: 3 }) } })],
    ["one save answered twice as stored for the first time", "stored", history({ asked: { twoAgain: stored(two, 3) } })],
    ["another digest than the document's in the answer", "stored", history({ asked: { one: stored(one, 2, { digest: "0".repeat(64) }) } })],
    ["a document that is not the one that was sent", "stored",
      { states: [start, state(2, kept(moved(one.body.document, 2, "somebody else's")), planted.notes, { saveIds: [one.saveId] })], asked: [ASKED.one], ended: 0 }],
    ["a version nobody sent", "invented", history({ asked: { three: null } })],
    ["a version with no save record", "invented", { states: [start, { ...second, saves: [] }], asked: [], ended: 0 }],
    ["a version with no entry in the history", "invented", { states: [start, { ...second, entries: [] }], asked: [ASKED.one], ended: 0 }],
    ["a plan written to after it was deleted", "invented", { states: [swept, { ...start, seq: 3 }], asked: [], ended: 0 }],
    ["one save in two versions", "invented", history({ states: inPlace(2, { ...third, saves: [one.saveId, one.saveId].map((saveId, n) => ({ saveId, revision: n + 2, notesInId: false })) }) })],
    ["rows that are not the document's", "rows", history({ states: inPlace(4, { ...fourth, rows: fourth.rows.slice(1) }) })],
    ["another document's digest beside the document", "rows", history({ states: inPlace(4, { ...fourth, contentDigest: third.contentDigest }) })],
    ["a save stored while the plan was with the venue", "admitted",
      { states: [{ ...start, plan: { ...start.plan, review_status: "submitted" } as PlanState["plan"] }, second], asked: [ASKED.one], ended: 0 }],
    ["a stranger's save stored in a private plan", "admitted",
      { states: [start, second].map((each) => ({ ...each, plan: { ...each.plan, is_public_preview: false } as PlanState["plan"] })), asked: [{ ...ASKED.one, asker: stranger }], ended: 0 }],
    ["a copy from before a removal stored after it", "admitted",
      { states: [{ ...start, plan: { ...start.plan, removals: 2 } as PlanState["plan"] }, { ...second, plan: { ...second.plan, removals: 2 } as PlanState["plan"] }], asked: [ASKED.one], ended: 0 }],
    ["a removed note back again", "words", history({ states: inPlace(4, state(5, kept(three.body.document), planted.notes, { saveIds: [one.saveId, two.saveId, three.saveId], plan: { removals: 2 } })) })],
    ["a note lost to a sender who was not shown it", "words",
      { states: [second, state(3, kept(guestTwoDocument), NO_NOTES, { saveIds: [one.saveId, two.saveId] })], asked: [ASKED.one, ASKED.two], ended: 0 }],
    ["a refusal for a change nobody had made", "conflict",
      { states: [start], asked: [save("staff", STAFF, 10, one, conflict(1, 1))], ended: 0 }],
    ["a refusal that names a version there never was", "conflict", history({ asked: { late: conflict(1, 9) } })],
    ["a refusal that names a version already left behind", "conflict", history({ more: [save("a guest", LINK, 30, late, conflict(1, 2))] })],
    ["an earlier save that had been stored, and was not told", "conflict",
      history({ more: [save("staff", STAFF, 30, composeSave(staffHad, moved(staffHad.document, 4, "staff 4"), { previousSaveIds: [one.saveId] }), conflict(1, 4))] })],
    ["an earlier save told as stored that was not", "conflict",
      history({ asked: { late: conflict(1, 2, { state: "landed", saveId: late.saveId, revision: 2 }) } })],
    ["a stored save sent again and refused as if it were another", "conflict", history({ asked: { twoAgain: { ...conflict(2, 3, { state: "cannot-say" }), saved: null } } })],
    ["nobody can say, though the record does", "conflict",
      history({ more: [save("staff", STAFF, 30, composeSave(staffHad, moved(staffHad.document, 4, "staff 4"), { previousSaveIds: [one.saveId] }), conflict(1, 4, { state: "cannot-say" }))] })],
    ["words removed that nobody removed", "conflict", history({ asked: { old: refused("WORDS_REMOVED", { removals: 7, notesRemovedAt: 7 }) } })],
    ["a review there never was", "conflict", history({ asked: { late: refused("CONFIG_LOCKED") } })],
    ["a plan said to be gone that is there", "conflict", history({ asked: { late: { status: 404, code: "PLAN_NOT_FOUND" } } })],
    ["a plan opened as it never stood", "opened", history({ asked: { openedByLink: { digest: "0".repeat(64) } } })],
    ["a plan opened as it stood before something already told", "opened", history({ more: [opened("a guest", LINK, 40, guestHas)] })],
    ["an answer no device should get", "answers", history({ asked: { late: { status: 429, code: "RATE_LIMITED" } } })],
    ["a failure though no connection was ended", "answers", history({ asked: { late: { status: 500, code: "INTERNAL_ERROR", details: null } } })],
  ];
  it.each(UNTRUE)("%s: found as %s", (_what, rule, broken) => {
    expect(rules(broken)).toContain(rule);
  });

  it("a failure for each connection that was ended, and a plan the sweep has taken, are no faults", () => {
    expect(untrueIn(history({ asked: { late: { status: 500, code: "INTERNAL_ERROR", details: null } }, ended: 1 }))).toEqual([]);
    expect(untrueIn({ states: [start, swept], asked: [save("a guest", LINK, 12, late, { status: 404, code: "PLAN_NOT_FOUND" })], ended: 0 })).toEqual([]);
  });
});
