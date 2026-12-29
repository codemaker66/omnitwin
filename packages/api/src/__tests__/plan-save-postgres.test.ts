import { randomUUID } from "node:crypto";
import { PLAN_DOCUMENT_LIMITS, planDocumentDigest, type PlanDocumentV1, type PlanEnvelopeV1, type PlanReader } from "@omnitwin/types";
import { planOpaqueGroupId } from "@omnitwin/types/plan-rows";
import {
  DocumentInvalidDetailsSchema, IdentityTakenDetailsSchema, PlanSaveAnswerSchema, RateLimitedDetailsSchema, RevisionConflictDetailsSchema,
  WordsRemovedDetailsSchema, type PlanSaveRequest, type PlanSentDocumentV1,
} from "@omnitwin/types/plan-save";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { subscribe } from "../observability/event-bus.js";
import { GuestSaveBudget } from "../services/guest-save-budget.js";
import { documentSaving } from "../services/plan-document-write.js";
import { verifyPlanProjections } from "../services/plan-verify.js";
import {
  PLAN_ASKERS, PLAN_CHAIR, PLAN_TABLE, disposablePlatformDatabase, watchedPlanRoutes, type PlanAsker, type PlantedPlan,
} from "./helpers/plan-readers.js";
import {
  asSent, composeSave, copyOf, everythingStoredOf, nudged, savingBench, withPieces, type Answered, type ComposedSave, type DeviceCopy, type PlantOptions, type SavingBench,
} from "./helpers/plan-saving.js";
import { STORED_CARRIED, STORED_EVENT, STORED_NOTE, STORED_PLAN_NAMES, storedPlan, type StoredPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// Saving a plan kept as one document, with the save route open: PUT
// /plans/:id/document through the whole app on the migrated database (T-926).
//
// Three things are held of every save. What it is answered is true of the
// database: a save that is answered 200 is there whole, its document, its
// rows, its record and its entry in the history, and one that is refused has
// changed nothing. The rows are what the document says, by the judgement of
// the nightly check and not of the writer. And nobody learns from a save what
// the load would not have told them.
//
// The device is helpers/plan-saving.ts: it sends what a load gave it. What a
// save meets when somebody else writes at the same moment is in
// plan-save-races-postgres.test.ts.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan saving tests");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const STAFF = PLAN_ASKERS["the venue's staff"];
const OWNER = PLAN_ASKERS["the owner"];
const MAKER = PLAN_ASKERS["its maker"];
const LINK = PLAN_ASKERS["a link"];
/** The five readers, and whether the plan they save is a public preview. */
const READERS: readonly (readonly [PlanReader, PlanAsker, boolean])[] = [
  ["venue", STAFF, false], ["platform", PLAN_ASKERS["a platform administrator"], false], ["owner", OWNER, false], ["maker", MAKER, true], ["link", LINK, true],
];

const newPiece = (positionX: number, positionZ: number, assetDefinitionId = PLAN_CHAIR) =>
  ({ id: randomUUID(), assetDefinitionId, positionX, positionY: 0, positionZ, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 });
const adding = (document: PlanSentDocumentV1, ...pieces: PlanSentDocumentV1["room"]["pieces"]): PlanSentDocumentV1 => withPieces(document, (all) => [...all, ...pieces]);
type Noted = { readonly id: string; readonly notes?: string | undefined };
const walk = (document: PlanSentDocumentV1 | PlanDocumentV1): readonly Noted[] => document.room.pieces.flatMap((piece) => [piece, ...(piece.stacked ?? [])]);
const notesIn = (document: PlanSentDocumentV1 | PlanDocumentV1): Record<string, string> =>
  Object.fromEntries(walk(document).flatMap(({ id, notes }) => (notes === undefined ? [] : [[id, notes]])));
/** The document with each piece's own note changed: `undefined` takes it away. */
const renoted = (document: PlanSentDocumentV1, note: (id: string, notes: string | undefined) => string | undefined): PlanSentDocumentV1 => {
  const change = <Piece extends Noted>({ notes, ...piece }: Piece): Piece => {
    const said = note(piece.id, notes);
    return (said === undefined ? piece : { ...piece, notes: said }) as Piece;
  };
  return withPieces(document, (pieces) => pieces.map((piece) => (piece.stacked === undefined ? change(piece) : { ...change(piece), stacked: piece.stacked.map(change) })));
};
const bareOf = (document: PlanSentDocumentV1): PlanSentDocumentV1 => renoted(document, () => undefined);

interface Held {
  readonly plan: Readonly<Record<string, unknown>>;
  readonly document: { readonly document: PlanDocumentV1; readonly updated_by: string | null; readonly content_digest: string } | null;
  readonly saves: readonly Readonly<Record<string, unknown>>[] | null;
  readonly history: readonly { readonly revision: number; readonly source: string; readonly actor_user_id: string | null; readonly payload: Readonly<Record<string, unknown>> }[] | null;
  readonly rows: readonly { readonly id: string; readonly metadata: Readonly<Record<string, unknown>> | null }[] | null;
}

describe.skipIf(target === undefined)("saving a plan kept as one document, on the migrated database", { timeout: 30_000 }, () => {
  let bench: SavingBench;
  const charged = vi.spyOn(GuestSaveBudget.prototype, "charge");

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_save");
  }, 180_000);
  beforeEach(() => {
    bench.nextMinute();
    charged.mockClear();
  });
  afterAll(async () => {
    charged.mockRestore();
    await bench?.close();
  });

  const all = (planId: string): Promise<string> => everythingStoredOf(bench.pool, planId);
  const held = async (planId: string): Promise<Held> => JSON.parse(await all(planId)) as Held;
  const as = (asker: PlanAsker, plan: PlantedPlan): Record<string, string> => bench.them.headersFor(asker, plan);
  const saved = (answer: Answered) => {
    expect(answer.statusCode, answer.body).toBe(200);
    return PlanSaveAnswerSchema.parse(answer.json()).data;
  };
  const refusal = (answer: Answered) => ({ status: answer.statusCode, ...answer.json<{ code: string; details?: unknown }>() });
  /** Sends a save that must be refused with `code`, and shows that nothing the plan holds has changed. */
  async function refusedWith(plan: PlantedPlan, status: number, code: string, send: () => Promise<Answered>): Promise<{ readonly details?: unknown; readonly error?: string }> {
    const before = await all(plan.id);
    const answer = refusal(await send());
    expect(answer, JSON.stringify(answer)).toMatchObject({ status, code });
    expect(await all(plan.id)).toBe(before);
    return answer;
  }
  /** A document plan, who opens it, and what they hold of it. */
  async function opened(description: StoredPlan, asker: PlanAsker = STAFF, options: PlantOptions = { ownerId: bench.them.readers.owner.id }): Promise<{
    readonly plan: PlantedPlan; readonly headers: Record<string, string>; readonly envelope: PlanEnvelopeV1; readonly copy: DeviceCopy;
  }> {
    const plan = await bench.plant(description, options);
    const headers = as(asker, plan);
    const envelope = await bench.open(plan.id, headers);
    return { plan, headers, envelope, copy: copyOf(envelope) };
  }
  /** Changes a row as only its three writers may. */
  async function asRowsWriter(statement: string, values: readonly unknown[]): Promise<void> {
    const client = await bench.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('venviewer.plan_rows_writer', 'retention', true)");
      await client.query(statement, [...values]);
      await client.query("COMMIT");
    } finally {
      client.release();
    }
  }

  it.each(READERS)("a save by its %s is stored whole, and what it is answered is what the next load gives", async (reader, asker, preview) => bench.whileOpen(async () => {
    const description = storedPlan("stack-of-ten");
    const { plan, headers, envelope, copy } = await opened(description, asker, preview ? { preview: true } : { ownerId: bench.them.readers.owner.id });
    expect(envelope.access).toMatchObject({ as: reader, mode: "edit", viewReason: null });
    const sent = adding(nudged(copy.document), newPiece(6, 1));
    const save = composeSave(copy, sent);
    const answer = await bench.send(plan.id, save, headers);
    const data = saved(answer);
    expect(data).toMatchObject({ revision: 2, currentRevision: 2, replayed: false });
    expect(answer.headers["idempotency-replay"]).toBe("false");
    expect(answer.headers["cache-control"]).toBe("private, no-store");

    const after = await bench.open(plan.id, headers);
    expect(asSent(after.document)).toEqual(sent);
    expect({ digest: after.digest, revision: after.plan.revision, savedAt: after.plan.savedAt, removals: after.plan.removals })
      .toEqual({ digest: data.digest, revision: 2, savedAt: data.savedAt, removals: 1 });
    // A reader who was shown no note has taken none away.
    expect(notesIn((await bench.open(plan.id, as(STAFF, plan))).document)).toEqual(Object.fromEntries(description.notes));

    const user = asker.user === undefined ? null : bench.them.readers[asker.user].id;
    const now = await held(plan.id);
    expect(now.document).toMatchObject({ document: bareOf(sent), updated_by: user });
    expect(now.saves).toEqual([expect.objectContaining({ save_id: save.saveId, stands_for: save.saveId, revision: 2, notes_in_id: reader !== "link" })]);
    expect(now.history).toEqual([expect.objectContaining({ revision: 2, source: "plan_document", actor_user_id: user })]);
    const { document, objects } = now.history?.[0]?.payload ?? {};
    expect(document).toEqual(bareOf(sent));
    expect(Object.fromEntries((objects as readonly { id: string; metadata: { notes: string } }[]).map(({ id, metadata }) => [id, metadata.notes]))).toEqual(Object.fromEntries(description.notes));
    expect(now.rows).toHaveLength(12);
    expect(await verifyPlanProjections(bench.db as never)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
  }));

  it.each(STORED_PLAN_NAMES)("whatever a document holds comes back as it was sent, to the last digit: %s", async (name) => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("empty-document"));
    const sent = asSent(storedPlan(name).answered);
    const data = saved(await bench.send(plan.id, composeSave(copy, sent), headers));
    const after = await bench.open(plan.id, headers);
    expect(after.document).toEqual(sent);
    expect(after.digest).toBe(data.digest);
    expect(data.digest).toBe(planDocumentDigest(sent));
    expect(await verifyPlanProjections(bench.db as never)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
  }));

  it("saves one after another, each from what the last was answered, with no load between them", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), LINK, { preview: true });
    let now = copy;
    for (let turn = 2; turn <= 5; turn += 1) {
      const document = adding(now.document, newPiece(turn, 3));
      const { revision, digest } = saved(await bench.send(plan.id, composeSave(now, document), headers));
      expect(revision).toBe(turn);
      now = { ...now, revision, digest, document };
    }
    expect(asSent((await bench.open(plan.id, headers)).document)).toEqual(now.document);
    expect(await verifyPlanProjections(bench.db as never)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
  }));

  it("the same request again is the first answer, marked as a replay, and stores nothing more", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"));
    const save = composeSave(copy, nudged(copy.document));
    const first = saved(await bench.send(plan.id, save, headers));
    const stands = await all(plan.id);
    const again = await bench.send(plan.id, save, headers);
    expect(saved(again)).toEqual({ ...first, replayed: true });
    expect(again.headers["idempotency-replay"]).toBe("true");
    expect(await all(plan.id)).toBe(stands);

    // A colleague saves on top of it: the first save still landed where it did, and the answer says where the plan stands.
    const colleague = copyOf(await bench.open(plan.id, as(PLAN_ASKERS["the venue's manager"], plan)));
    saved(await bench.send(plan.id, composeSave(colleague, nudged(colleague.document)), as(PLAN_ASKERS["the venue's manager"], plan)));
    expect(saved(await bench.send(plan.id, save, headers))).toEqual({ ...first, currentRevision: 3, replayed: true });
  }));

  it("the same document on two plans is two saves", async () => bench.whileOpen(async () => {
    const one = await opened(storedPlan("empty-document"));
    const other = await opened(storedPlan("empty-document"));
    const saves = [composeSave(one.copy), composeSave(other.copy)];
    expect(saves[0]?.body).toEqual(saves[1]?.body);
    expect(saved(await bench.send(one.plan.id, composeSave(one.copy), one.headers))).toMatchObject({ revision: 2, replayed: false });
    expect(saved(await bench.send(other.plan.id, composeSave(other.copy), other.headers))).toMatchObject({ revision: 2, replayed: false });
    // And an id worked out for one plan is no save of the other.
    await refusedWith(other.plan, 400, "DIGEST_MISMATCH", () => bench.send(other.plan.id, composeSave(one.copy), other.headers));
  }));

  it("the same request twice at once is one revision, and one of the two is a replay", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"));
    const save = composeSave(copy, nudged(copy.document));
    const both = (await Promise.all([bench.send(plan.id, save, headers), bench.send(plan.id, save, headers)])).map(saved);
    expect(both.map(({ replayed }) => replayed).sort()).toEqual([false, true]);
    expect(new Set(both.map(({ revision, digest, savedAt }) => JSON.stringify([revision, digest, savedAt]))).size).toBe(1);
    const now = await held(plan.id);
    expect([now.plan["revision"], now.saves?.length, now.history?.length]).toEqual([2, 1, 1]);
  }));

  it("a random id already taken by a save from another revision is not that save again", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), LINK, { preview: true });
    const noted = adding(copy.document, { ...newPiece(3, 3), notes: "CANARYNEW for the band" });
    const first = composeSave(copy, noted);
    const { revision, digest } = saved(await bench.send(plan.id, first, headers));
    for (const document of [adding(noted, newPiece(4, 3)), noted]) {
      const next = composeSave({ ...copy, revision, digest }, document);
      await refusedWith(plan, 400, "DIGEST_MISMATCH", () => bench.send(plan.id, { ...next, saveId: first.saveId }, headers));
    }
  }));

  it("a random id already taken by a save of another document is not that save again", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), LINK, { preview: true });
    const piece = { ...newPiece(3, 3), notes: "CANARYNEW for the band" };
    const first = composeSave(copy, adding(copy.document, piece));
    const answer = saved(await bench.send(plan.id, first, headers));
    // Another document from the same version: the piece stands somewhere else, or its note is worded otherwise.
    for (const other of [{ ...piece, positionX: 4 }, { ...piece, notes: `${piece.notes}, by the door` }]) {
      await refusedWith(plan, 400, "DIGEST_MISMATCH", () => bench.send(plan.id, { ...composeSave(copy, adding(copy.document, other)), saveId: first.saveId }, headers));
    }
    // The very save is still answered as saved, to whoever sends it: here somebody who may read the notes by now.
    expect(saved(await bench.send(plan.id, first, headers))).toEqual({ ...answer, replayed: true });
    expect(saved(await bench.send(plan.id, first, as(MAKER, plan)))).toMatchObject({ revision: 2, replayed: true });
    expect(notesIn((await bench.open(plan.id, as(MAKER, plan))).document)[piece.id]).toBe(piece.notes);
  }));

  it("a save stored with the notes kept is not the save that clears them, though both have one id", async () => bench.whileOpen(async () => {
    const description = storedPlan("stack-of-ten");
    const { plan, headers, copy } = await opened(description, MAKER, { preview: true });
    const link = as(LINK, plan);
    // Somebody by the link who says that nothing was withheld from their copy. No page does.
    const unsaid = composeSave({ ...copyOf(await bench.open(plan.id, link)), withheld: [] });
    const clearing = composeSave(copy, bareOf(copy.document));
    expect(unsaid.saveId).toBe(clearing.saveId);
    const first = saved(await bench.send(plan.id, unsaid, link));
    expect(saved(await bench.send(plan.id, unsaid, link))).toEqual({ ...first, replayed: true });

    // The maker is not told that their notes went when they did not, and nobody can say whose that save was.
    const conflict = async (save: ComposedSave) => RevisionConflictDetailsSchema.parse((await refusedWith(plan, 409, "REVISION_CONFLICT", () => bench.send(plan.id, save, headers))).details);
    expect(await conflict(clearing)).toMatchObject({ expectedRevision: 1, currentRevision: 2 });
    expect((await conflict(composeSave(copy, nudged(copy.document), { previousSaveIds: [clearing.saveId] }))).previousSaveLanded).toEqual({ state: "cannot-say" });
    const now = await bench.open(plan.id, headers);
    expect(notesIn(now.document)).toEqual(Object.fromEntries(description.notes));

    // Made from the version that stands, the same change is stored.
    saved(await bench.send(plan.id, composeSave(copyOf(now), bareOf(asSent(now.document))), headers));
    expect(notesIn((await bench.open(plan.id, headers)).document)).toEqual({});
  }));

  // --- A conflict ----------------------------------------------------------

  it("a save made from an older version is a conflict that says which stands, and whether this device's own save landed", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"));
    const landed = composeSave(copy, nudged(copy.document));
    saved(await bench.send(plan.id, landed, headers));
    const conflict = async (previousSaveIds: readonly string[]) => RevisionConflictDetailsSchema.parse(
      (await refusedWith(plan, 409, "REVISION_CONFLICT", () => bench.send(plan.id, composeSave(copy, nudged(copy.document, 0.5), { previousSaveIds }), headers))).details,
    );
    const told = await conflict([randomUUID(), landed.saveId]);
    expect(told).toMatchObject({ expectedRevision: 1, currentRevision: 2, previousSaveLanded: { state: "landed", saveId: landed.saveId, revision: 2 } });
    // Another save made that version, so none of this device's did.
    expect((await conflict([randomUUID()])).previousSaveLanded).toEqual({ state: "none" });
    // After thirty days nothing is left to say it by.
    await bench.pool.query("DELETE FROM plan_document_saves WHERE configuration_id = $1", [plan.id]);
    expect((await conflict([landed.saveId])).previousSaveLanded).toEqual({ state: "cannot-say" });
    // A version that no document save made was none of this device's saves.
    await bench.pool.query("UPDATE configuration_layout_revisions SET source = 'authenticated_batch' WHERE configuration_id = $1", [plan.id]);
    expect((await conflict([landed.saveId])).previousSaveLanded).toEqual({ state: "none" });
    await bench.pool.query("DELETE FROM configuration_layout_revisions WHERE configuration_id = $1", [plan.id]);
    expect((await conflict([landed.saveId])).previousSaveLanded).toEqual({ state: "cannot-say" });
  }));

  it("a browser's own save, sent again once it has lost the plan's claim secret, is a conflict that does not say that nothing landed", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), MAKER, { preview: true });
    const save = composeSave(copy, nudged(copy.document));
    const first = saved(await bench.send(plan.id, save, headers));
    const told = async (sent: ComposedSave) => RevisionConflictDetailsSchema.parse(
      (await refusedWith(plan, 409, "REVISION_CONFLICT", () => bench.send(plan.id, sent, as(LINK, plan)))).details,
    ).previousSaveLanded;
    expect(await told(save)).toEqual({ state: "cannot-say" });
    // A later save from the same version that names it is told where it landed, and one that names neither, that none did.
    const later = nudged(copy.document, 0.5);
    expect(await told(composeSave(copy, later, { previousSaveIds: [save.saveId] }))).toEqual({ state: "landed", saveId: save.saveId, revision: 2 });
    expect(await told(composeSave(copy, later))).toEqual({ state: "none" });
    // With the secret it is that save again.
    expect(saved(await bench.send(plan.id, save, headers))).toEqual({ ...first, replayed: true });
  }));

  it("who changed the plan is told to its venue and the platform, and to a client only of themselves; when, to everybody", async () => bench.whileOpen(async () => {
    const { plan, copy } = await opened(storedPlan("rigid-groups"), OWNER);
    const manager = PLAN_ASKERS["the venue's manager"];
    saved(await bench.send(plan.id, composeSave(copyOf(await bench.open(plan.id, as(manager, plan)))), as(manager, plan)));
    const { id: userId, name } = bench.them.readers.manager;
    const told = async (asker: PlanAsker, from: DeviceCopy = copy) => {
      const { changedAt, changedBy } = RevisionConflictDetailsSchema.parse(
        (await refusedWith(plan, 409, "REVISION_CONFLICT", () => bench.send(plan.id, composeSave(from, nudged(copy.document)), as(asker, plan)))).details,
      );
      expect(changedAt).not.toBeNull();
      return changedBy;
    };
    expect(await told(STAFF)).toEqual({ userId, name, you: false });
    expect(await told(PLAN_ASKERS["a platform administrator"])).toEqual({ userId, name, you: false });
    // The manager, whose own other device is behind.
    expect(await told(manager)).toEqual({ userId, name, you: true });
    expect(await told(OWNER)).toBeNull();
    // The owner's own newer version is told to them as theirs.
    const second = copyOf(await bench.open(plan.id, as(OWNER, plan)));
    saved(await bench.send(plan.id, composeSave(second, nudged(second.document)), as(OWNER, plan)));
    expect(await told(OWNER)).toEqual({ userId: bench.them.readers.owner.id, name: bench.them.readers.owner.name, you: true });
  }));

  it("a plan whose document changed without a new version is a conflict by its digest", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"));
    await bench.pool.query("UPDATE plan_documents SET document = jsonb_set(document, '{counts,plannedGuests}', '90') WHERE configuration_id = $1", [plan.id]);
    const { details } = await refusedWith(plan, 409, "REVISION_CONFLICT", () => bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers));
    expect(details).toMatchObject({ expectedRevision: 1, currentRevision: 1, previousSaveLanded: { state: "none" } });
  }));

  it("a colleague's change of any part of the document makes a save from before it a conflict, even under the same revision", async () => bench.whileOpen(async () => {
    const parts: readonly (readonly [string, (stored: PlanDocumentV1) => unknown])[] = [
      ["a place", (one) => withPieces(one, (pieces) => pieces.map((piece, n) => (n === 0 ? { ...piece, positionX: 0.125 } : piece)))],
      ["a cloth", (one) => withPieces(one, (pieces) => pieces.map((piece, n) => (n === 0 ? { ...piece, clothStyle: "black" as const } : piece)))],
      ["a label", (one) => withPieces(one, (pieces) => pieces.map((piece, n) => (n === 0 ? { ...piece, label: "Bar" } : piece)))],
      ["a setting", (one) => withPieces(one, (pieces) => pieces.map((piece, n) => (n === 0 ? { ...piece, tableSetting: "dinner" as const } : piece)))],
      ["a stack", (one) => withPieces(one, (pieces) => pieces.map((piece, n) => (n === 1 ? { ...piece, stacked: [newPiece(1, 0)] } : piece)))],
      ["the table sets", (one) => ({ ...one, room: { ...one.room, tableSets: [] } })],
      ["the rigid groups", (one) => ({ ...one, rigidGroups: null })],
      ["the planned guests", (one) => ({ ...one, counts: { plannedGuests: 3 } })],
    ];
    for (const [part, change] of parts) {
      const { plan, headers, copy } = await opened(storedPlan("rigid-groups"));
      await bench.pool.query("UPDATE plan_documents SET document = $2::jsonb WHERE configuration_id = $1", [plan.id, JSON.stringify(change((await held(plan.id)).document?.document as PlanDocumentV1))]);
      const answer = await refusedWith(plan, 409, "REVISION_CONFLICT", () => bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers));
      expect(answer.details, part).toMatchObject({ currentRevision: 1 });
    }
  }));

  // --- Notes, and words removed ---------------------------------------------

  it("a save that was not shown the notes keeps them, adds one where there is none, and can neither change one nor leave its piece out", async () => bench.whileOpen(async () => {
    const description = storedPlan("stack-of-ten");
    const { plan, headers, copy } = await opened(description, LINK, { preview: true });
    const [heldPiece] = [...description.notes.keys()];
    if (heldPiece === undefined) throw new Error("A plan with a note is needed");
    await refusedWith(plan, 409, "NOTE_HELD", () => bench.send(plan.id, composeSave(copy, renoted(copy.document, (id, notes) => (id === heldPiece ? "another" : notes))), headers));
    // Both held pieces: a member of a stack, and the loose piece beside it.
    const [base, loose] = copy.document.room.pieces;
    if (base === undefined || loose === undefined) throw new Error("A plan with two loose pieces is needed");
    const { stacked: _members, ...unstacked } = base;
    for (const pieces of [[base], [unstacked, loose]]) {
      const without = withPieces(copy.document, () => pieces);
      await refusedWith(plan, 409, "HELD_PIECE_OMITTED", () => bench.send(plan.id, composeSave(copy, without), headers));
    }
    const chair = { ...newPiece(5, 2), notes: "CANARYNEW for the band" };
    const data = saved(await bench.send(plan.id, composeSave(copy, adding(copy.document, chair)), headers));
    const { notes: _note, ...bareChair } = chair;
    expect(data.digest).toBe(planDocumentDigest(adding(copy.document, bareChair)));
    expect((await bench.open(plan.id, headers)).digest).toBe(data.digest);
    expect(notesIn((await bench.open(plan.id, as(MAKER, plan))).document)).toEqual({ ...Object.fromEntries(description.notes), [chair.id]: chair.notes });
  }));

  it("a save made from a copy with the notes takes them as sent: changed, cleared, and gone with their piece", async () => bench.whileOpen(async () => {
    const description = storedPlan("stack-of-ten");
    const { plan, headers, copy } = await opened(description);
    const [inStack, loose] = [...description.notes.keys()];
    if (inStack === undefined || loose === undefined) throw new Error("A plan with two notes is needed");
    const changed = renoted(copy.document, (id, notes) => (id === inStack ? "CANARYNEW mended" : id === loose ? "" : notes));
    const first = saved(await bench.send(plan.id, composeSave(copy, changed), headers));
    expect((await bench.open(plan.id, headers)).digest).toBe(first.digest);
    expect(notesIn((await bench.open(plan.id, headers)).document)).toEqual({ [inStack]: "CANARYNEW mended" });

    const without = withPieces(changed, (pieces) => pieces.filter(({ id }) => id === loose));
    saved(await bench.send(plan.id, composeSave({ ...copy, revision: 2, digest: first.digest }, without), headers));
    expect((await held(plan.id)).rows?.map(({ id }) => id)).toEqual([loose]);
  }));

  it("a note no document can hold stays until a note is written in its place, and its piece cannot be left out", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"));
    const [table, chair] = copy.document.room.pieces;
    if (table === undefined || chair === undefined) throw new Error("A plan with pieces is needed");
    const long = `CANARYLONG ${"word ".repeat(120)}`;
    await asRowsWriter("UPDATE placed_objects SET metadata = metadata || jsonb_build_object('notes', $2::text) WHERE id = $1", [table.id, long]);
    await asRowsWriter("UPDATE placed_objects SET metadata = metadata || '{\"notes\": {\"by\": \"CANARYSERVICE\"}}'::jsonb WHERE id = $1", [chair.id]);
    const noteOf = async (id: string) => (await held(plan.id)).rows?.find((row) => row.id === id)?.metadata?.["notes"];

    await refusedWith(plan, 409, "HELD_PIECE_OMITTED", () => bench.send(plan.id, composeSave(copy, withPieces(copy.document, (pieces) => pieces.slice(1))), headers));
    const first = saved(await bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers));
    expect([await noteOf(table.id), await noteOf(chair.id)]).toEqual([long, { by: "CANARYSERVICE" }]);
    // What is not text is copied to no entry of the history; the long note is, where the note-keeping pass looks.
    expect((await held(plan.id)).history?.[0]?.payload["objects"]).toEqual([{ id: table.id, metadata: { notes: long } }]);

    const written = renoted(nudged(copy.document), (id, notes) => (id === table.id ? "Now it is short" : notes));
    saved(await bench.send(plan.id, composeSave({ ...copy, revision: 2, digest: first.digest }, written), headers));
    expect([await noteOf(table.id), await noteOf(chair.id)]).toEqual(["Now it is short", { by: "CANARYSERVICE" }]);
  }));

  it("a note is in no stored document and in no history entry but under objects", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("carried-keys"));
    expect(JSON.stringify(copy.document)).toContain(STORED_NOTE);
    saved(await bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers));
    const { document, history } = await held(plan.id);
    expect(JSON.stringify(document)).not.toContain(STORED_NOTE);
    expect(JSON.stringify(history?.[0]?.payload["document"])).not.toContain(STORED_NOTE);
    expect(JSON.stringify(history?.[0]?.payload["objects"])).toContain(STORED_NOTE);
  }));

  it("nobody who is not shown the notes can try one, against the base, the save's id or the conflict", async () => bench.whileOpen(async () => {
    const description = storedPlan("carried-keys");
    const { plan, copy: whole } = await opened(description, MAKER, { preview: true });
    const link = as(LINK, plan);
    const guessing = (note: string): DeviceCopy => {
      const document = renoted(whole.document, (_id, notes) => (notes === undefined ? undefined : note));
      return { ...whole, document, digest: planDocumentDigest(document) };
    };
    // The right note and a wrong one, each as the base of a save that says it was read with the notes.
    const bodies = async (send: (copy: DeviceCopy) => Promise<Answered>) => {
      const answers = [refusal(await send(guessing(STORED_NOTE))), refusal(await send(guessing("a wrong guess at the note")))];
      expect(answers[0]).toEqual(answers[1]);
      return answers[0];
    };
    const before = await all(plan.id);
    expect(await bodies((copy) => bench.send(plan.id, composeSave(copy, bareOf(nudged(copy.document))), link))).toMatchObject({ code: "REVISION_CONFLICT" });

    // The maker saves with the note. Whoever sends that very save again, or names it, is told what a wrong guess is told.
    saved(await bench.send(plan.id, composeSave(whole, nudged(whole.document)), as(MAKER, plan)));
    const cannotSay = { code: "REVISION_CONFLICT", details: { previousSaveLanded: { state: "cannot-say" } } };
    expect(await bodies((copy) => bench.send(plan.id, composeSave(copy, nudged(copy.document)), link))).toMatchObject(cannotSay);
    expect(await bodies((copy) => bench.send(plan.id, composeSave(copy, bareOf(copy.document), {
      previousSaveIds: [composeSave(copy, nudged(copy.document)).saveId],
    }), link))).toMatchObject(cannotSay);
    expect(await all(plan.id)).not.toBe(before);
    // The maker is shown the notes, and is told.
    expect(saved(await bench.send(plan.id, composeSave(whole, nudged(whole.document)), as(MAKER, plan)))).toMatchObject({ revision: 2, replayed: true });
  }));

  it("nor can they try a note that somebody else by the link has written, who said that nothing was withheld", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), LINK, { preview: true });
    const piece = newPiece(3, 3);
    const saying = (notes: string): ComposedSave => composeSave({ ...copy, withheld: [] }, adding(copy.document, { ...piece, notes }));
    expect(saved(await bench.send(plan.id, saying("CANARYNEW for the band"), headers)).revision).toBe(2);
    const [right, wrong] = [refusal(await bench.send(plan.id, saying("CANARYNEW for the band"), headers)), refusal(await bench.send(plan.id, saying("a wrong guess at it"), headers))];
    expect(right).toMatchObject({ status: 409, code: "REVISION_CONFLICT", details: { previousSaveLanded: { state: "cannot-say" } } });
    expect(right).toEqual(wrong);
  }));

  // --- What the plan is for ------------------------------------------------

  it("what the plan is for is saved with it, shown to whoever may see its notes, and taken away again", async () => bench.whileOpen(async () => {
    const { brief } = storedPlan("event-details").answered;
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), OWNER);
    const first = saved(await bench.send(plan.id, composeSave(copy, { ...copy.document, brief }), headers));
    expect(first.revision).toBe(2);
    for (const asker of [OWNER, STAFF, PLAN_ASKERS["a platform administrator"]]) {
      const { document, digest } = await bench.open(plan.id, as(asker, plan));
      expect([document.brief, digest]).toEqual([brief, first.digest]);
    }
    const now = await held(plan.id);
    expect(now.document?.document.brief).toEqual(brief);
    // It is kept in the document, and in no row and no entry's objects.
    expect(JSON.stringify([now.rows, now.history?.map(({ payload }) => payload["objects"]), now.plan["name"]])).not.toMatch(/CANARYEVENT|CANARYUSE/u);
    // Nothing on the floor moved, so nothing that goes by where the pieces stand has ended.
    expect(now.history?.at(-1)?.payload["earlier"]).toBeUndefined();

    const second = composeSave({ ...copy, revision: 2, digest: first.digest, document: { ...copy.document, brief } }, { ...copy.document, brief: null });
    expect(saved(await bench.send(plan.id, second, headers))).toMatchObject({ revision: 3, digest: copy.digest });
    expect((await bench.open(plan.id, headers)).document.brief).toBeNull();
    expect(await verifyPlanProjections(bench.db)).toMatchObject({ mismatched: 0, unread: 0 });
  }));

  it("the guest count is the room's own, else the event's; it goes with the event's, and stays when the room alone had said one", async () => bench.whileOpen(async () => {
    const { brief } = storedPlan("event-details").answered;
    if (brief === null) throw new Error("no brief");
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), OWNER);
    let now = copy;
    const guestsOf = async (document: PlanSentDocumentV1): Promise<unknown> => {
      const { revision, digest } = saved(await bench.send(plan.id, composeSave(now, document), headers));
      now = { ...now, revision, digest, document };
      return (await held(plan.id)).plan["guest_count"];
    };
    const saying = (plannedGuests: number | null, guests: string): PlanSentDocumentV1 => ({ ...copy.document, counts: { plannedGuests }, brief: { ...brief, guests } });
    expect(await guestsOf(saying(62, "96"))).toBe(62);
    expect(await guestsOf(saying(null, "96"))).toBe(96);
    // Somebody has taken the number out of the event, and nobody says another.
    expect(await guestsOf(saying(null, ""))).toBe(0);
    // A room that is cleared says nothing of how many come.
    expect(await guestsOf(saying(40, ""))).toBe(40);
    expect(await guestsOf(saying(null, ""))).toBe(40);
    // The whole event goes, and its number with it.
    expect(await guestsOf(saying(null, "50"))).toBe(50);
    expect(await guestsOf({ ...copy.document, counts: { plannedGuests: null }, brief: null })).toBe(0);
    expect(await guestsOf({ ...copy.document, counts: { plannedGuests: null }, brief: null })).toBe(0);
  }));

  it("a save from a copy that was read without it keeps it, whoever sends it, and says a digest without it", async () => bench.whileOpen(async () => {
    const description = storedPlan("event-details");
    const { plan, headers, copy } = await opened(description, LINK, { preview: true });
    expect(copy.document.brief).toBeNull();
    const moved = nudged(copy.document);
    const answer = saved(await bench.send(plan.id, composeSave(copy, moved), headers));
    expect(answer.digest).toBe(planDocumentDigest((await bench.open(plan.id, headers)).document));
    const whole = await bench.open(plan.id, as(MAKER, plan));
    expect(whole.document.brief).toEqual(description.answered.brief);
    // The maker's own copy may have been read by the link, before the browser had its secret back: it is not a word that the event is gone.
    const older = copyOf(await bench.open(plan.id, headers));
    expect(saved(await bench.send(plan.id, composeSave(older, nudged(older.document)), as(MAKER, plan))).revision).toBe(3);
    const after = await bench.open(plan.id, as(MAKER, plan));
    expect(after.document.brief).toEqual(description.answered.brief);
    expect(after.plan.guestCount).toBe(96);
  }));

  it("a brief beside a copy that was read without it is refused by its place, whether or not the plan has one", async () => bench.whileOpen(async () => {
    const { brief } = storedPlan("event-details").answered;
    for (const name of ["event-details", "rigid-groups"] as const) {
      const { plan, copy } = await opened(storedPlan(name), LINK, { preview: true });
      const mine = composeSave(copy, { ...copy.document, brief });
      const { details, error } = await refusedWith(plan, 422, "FIELD_HELD", () => bench.send(plan.id, mine, as(LINK, plan)));
      expect(DocumentInvalidDetailsSchema.parse(details)).toEqual({ issues: [{ path: ["document", "brief"], rule: "field_held" }] });
      expect(error).not.toContain("CANARY");
      // Nor from somebody who may see it, while what they hold was read without it.
      await refusedWith(plan, 422, "FIELD_HELD", () => bench.send(plan.id, mine, as(MAKER, plan)));
      // Saying that nothing was withheld makes nobody a reader of it.
      await refusedWith(plan, 422, "FIELD_HELD", () => bench.send(plan.id, composeSave({ ...copy, withheld: [] }, { ...copy.document, brief }), as(LINK, plan)));
    }
  }));

  it("a copy that was read without the plan's notes alone says what the event is, and the notes stay as they are", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("event-details"), OWNER);
    const { brief } = copy.document;
    const bare = bareOf(copy.document);
    if (brief === null) throw new Error("no brief");
    expect(bare).not.toEqual(copy.document);
    const older: DeviceCopy = { ...copy, withheld: ["notes"], digest: planDocumentDigest(bare), document: bare };
    const mine = { ...brief, title: "The name they gave it" };
    const answer = saved(await bench.send(plan.id, composeSave(older, { ...bare, brief: mine }), headers));
    expect([answer.revision, answer.digest]).toEqual([2, planDocumentDigest({ ...bare, brief: mine })]);
    expect((await bench.open(plan.id, headers)).document).toEqual({ ...copy.document, brief: mine });
  }));

  it("nobody who is not shown what the plan is for can try it, against the base, the save's id or the conflict", async () => bench.whileOpen(async () => {
    const { plan, copy: whole } = await opened(storedPlan("event-details"), MAKER, { preview: true });
    const link = as(LINK, plan);
    const { brief } = whole.document;
    if (brief === null) throw new Error("no brief");
    const noteless = (document: PlanSentDocumentV1): PlanSentDocumentV1 => ({ ...bareOf(document), brief: null });
    const guessing = (title: string): DeviceCopy => {
      const document = { ...whole.document, brief: { ...brief, title } };
      return { ...whole, document, digest: planDocumentDigest(document) };
    };
    const bothTold = async (send: (copy: DeviceCopy) => Promise<Answered>) => {
      const [right, wrong] = [refusal(await send(guessing(STORED_EVENT))), refusal(await send(guessing("a wrong guess at the event")))];
      expect(right).toEqual(wrong);
      return right;
    };
    expect(await bothTold((copy) => bench.send(plan.id, composeSave(copy, noteless(nudged(copy.document))), link))).toMatchObject({ code: "REVISION_CONFLICT" });
    saved(await bench.send(plan.id, composeSave(whole, nudged(whole.document)), as(MAKER, plan)));
    expect(await bothTold((copy) => bench.send(plan.id, composeSave(copy, noteless(copy.document), { previousSaveIds: [composeSave(copy, nudged(copy.document)).saveId] }), link)))
      .toMatchObject({ code: "REVISION_CONFLICT", details: { previousSaveLanded: { state: "cannot-say" } } });
    // Sent again as it was, by the link: a right guess is told what a wrong one is told.
    const again = await bothTold((copy) => bench.send(plan.id, composeSave(copy, nudged(copy.document)), link));
    expect(JSON.stringify(again)).not.toContain("replayed");
    expect(saved(await bench.send(plan.id, composeSave(whole, nudged(whole.document)), as(MAKER, plan)))).toMatchObject({ revision: 2, replayed: true });
  }));

  it("a plan with no note tells no link reader by its save's id what it is for", async () => bench.whileOpen(async () => {
    const { brief } = storedPlan("event-details").answered;
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), MAKER, { preview: true });
    const first = composeSave(copy, { ...copy.document, brief });
    saved(await bench.send(plan.id, first, headers));
    const told = async (previousSaveIds: readonly string[]) => {
      const now = copyOf(await bench.open(plan.id, as(LINK, plan)));
      return RevisionConflictDetailsSchema.parse((await refusedWith(plan, 409, "REVISION_CONFLICT", () => bench.send(
        plan.id, composeSave({ ...now, revision: 1 }, nudged(now.document), { previousSaveIds }), as(LINK, plan)))).details).previousSaveLanded;
    };
    expect(await told([first.saveId])).toEqual(await told([composeSave(copy, { ...copy.document, brief: brief === null ? null : { ...brief, title: "a wrong guess" } }).saveId]));
    expect(await told([first.saveId])).toEqual({ state: "cannot-say" });
  }));

  it("a copy read before words were removed is told that, and not that a colleague changed the plan", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("stack-of-ten"));
    await asRowsWriter("UPDATE placed_objects SET metadata = metadata - 'notes' WHERE configuration_id = $1 AND metadata ? 'notes'", [plan.id]);
    await bench.pool.query("UPDATE configurations SET removals = 2, notes_removed_at = 2 WHERE id = $1", [plan.id]);
    for (const removals of [1, 0, 3]) {
      const { details } = await refusedWith(plan, 409, "WORDS_REMOVED", () => bench.send(plan.id, composeSave(copy, nudged(copy.document), { removals }), headers));
      expect(WordsRemovedDetailsSchema.parse(details)).toEqual({ removals: 2, notesRemovedAt: 2 });
    }
  }));

  // --- What stands beside the document --------------------------------------

  it("what the server alone keeps for a piece follows it into a stack and out again, and goes with it", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("carried-keys"));
    const [alone, base] = copy.document.room.pieces;
    const member = base?.stacked?.[0];
    if (alone === undefined || base === undefined || member === undefined) throw new Error("A plan with a stack is needed");
    const carriedBy = async (): Promise<Record<string, unknown>> => Object.fromEntries(
      ((await held(plan.id)).document?.document.room.pieces ?? []).flatMap((piece) => [piece, ...(piece.stacked ?? [])])
        .flatMap((piece) => { const { carried } = piece as { carried?: unknown }; return carried === undefined ? [] : [[piece.id, carried] as const]; }),
    );
    const before = await carriedBy();
    expect(Object.keys(before).sort()).toEqual([alone.id, member.id].sort());

    // The one that stood alone is put on the stack, and the one on the stack is taken off it.
    const { stacked: _stacked, ...bareBase } = base;
    const swapped = withPieces(copy.document, () => [{ ...bareBase, stacked: [{ ...alone, groupId: null }] }, { ...member, positionX: 2 }]);
    const { digest } = saved(await bench.send(plan.id, composeSave(copy, swapped), headers));
    expect(await carriedBy()).toEqual(before);
    expect(JSON.stringify((await held(plan.id)).rows)).toContain(STORED_CARRIED);
    expect(await verifyPlanProjections(bench.db as never)).toEqual({ checked: 1, mismatched: 0, unread: 0 });

    saved(await bench.send(plan.id, composeSave({ ...copy, revision: 2, digest }, withPieces(swapped, (pieces) => pieces.slice(1))), headers));
    expect(await carriedBy()).toEqual({ [member.id]: before[member.id] });
  }));

  it("the guest count takes the planned guests and stays when there are none; a move ends the gangway review and the style, a new cloth neither", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"));
    const review = { items: [{ id: "gangway:xMin:wall", status: "approved" }] };
    const facts = async () => {
      const { plan: row, history } = await held(plan.id);
      const { gangwayReview, ...rest } = row["metadata"] as Record<string, unknown>;
      return { guests: row["guest_count"], style: row["layout_style"], gangwayReview, rest, earlier: history?.at(-1)?.payload["earlier"] };
    };
    const reviewed = () => bench.pool.query(
      "UPDATE configurations SET layout_style = 'dinner-rounds', guest_count = 48, metadata = $2::jsonb WHERE id = $1",
      [plan.id, JSON.stringify({ gangwayReview: review, instructions: { accessNotes: "one step" } })],
    );
    const dressed = withPieces(copy.document, (pieces) => pieces.map((piece, n) => (n === 0 ? { ...piece, clothStyle: "black" as const, label: "Head table" } : piece)));
    await reviewed();
    let now = copy;
    const next = async (document: PlanSentDocumentV1) => {
      const { revision, digest } = saved(await bench.send(plan.id, composeSave(now, document), headers));
      now = { ...now, revision, digest, document };
      return facts();
    };
    const kept = { style: "dinner-rounds", gangwayReview: review, rest: { instructions: { accessNotes: "one step" } }, earlier: undefined };
    expect(await next({ ...dressed, counts: { plannedGuests: 62 } })).toEqual({ ...kept, guests: 62 });
    expect(await next({ ...dressed, counts: { plannedGuests: null } })).toEqual({ ...kept, guests: 62 });

    const gone = { style: "custom", gangwayReview: undefined, rest: { instructions: { accessNotes: "one step" } }, earlier: { layoutStyle: "dinner-rounds", gangwayReview: review } };
    const moves: readonly ((document: PlanSentDocumentV1) => PlanSentDocumentV1)[] = [
      (document) => nudged(document),
      (document) => withPieces(document, (pieces) => pieces.map((piece, n) => (n === 0 ? { ...piece, scale: 1.25 } : piece))),
      (document) => adding(document, newPiece(7, 1)),
      (document) => withPieces(document, (pieces) => pieces.slice(0, -1)),
    ];
    for (const move of moves) {
      await reviewed();
      expect(await next(move(now.document))).toEqual({ ...gone, guests: 48 });
    }
    // The style was custom and there was no review: nothing earlier is left to keep.
    expect((await next(nudged(now.document))).earlier).toBeUndefined();
  }));

  // --- What cannot be stored ------------------------------------------------

  it("a new kind that is not in the catalogue, and a new or moved piece off the floor, are refused by name", async () => bench.whileOpen(async () => {
    const description = storedPlan("stack-of-ten");
    const { plan, headers, copy } = await opened(description);
    const unknown = randomUUID();
    const send = (document: PlanSentDocumentV1) => () => bench.send(plan.id, composeSave(copy, document), headers);
    const { details } = await refusedWith(plan, 422, "ASSET_NOT_FOUND", send(adding(copy.document, newPiece(1, 1, unknown), newPiece(30, 1))));
    expect(details).toEqual({ assetDefinitionIds: [unknown] });
    const outside = await refusedWith(plan, 422, "PLACEMENT_OUT_OF_BOUNDS", send(adding(copy.document, newPiece(30, 1), newPiece(2, 1), newPiece(1, -9))));
    expect(outside.details).toEqual({ invalid: [{ index: 2, positionX: 30, positionZ: 1 }, { index: 4, positionX: 1, positionZ: -9 }] });

    // A piece that stood outside before its room was measured again goes on being saved where it stands, and a stack's
    // members, whose own places may be out of date, are not looked at.
    await asRowsWriter("UPDATE placed_objects SET position_x = 30, coordinate_write_token = gen_random_uuid() WHERE id = $1", [copy.document.room.pieces[1]?.id]);
    await bench.pool.query("UPDATE plan_documents SET document = jsonb_set(document, '{room,pieces,1,positionX}', '30') WHERE configuration_id = $1", [plan.id]);
    const strayed = copyOf(await bench.open(plan.id, headers));
    const far = withPieces(strayed.document, (pieces) => pieces.map((piece) => (piece.stacked === undefined ? piece : { ...piece, stacked: piece.stacked.map((one) => ({ ...one, positionX: 90 })) })));
    saved(await bench.send(plan.id, composeSave(strayed, far), headers));
  }));

  it("a piece that is another plan's row refuses the save whole, and names only what was sent", async () => bench.whileOpen(async () => {
    const other = await opened(storedPlan("rigid-groups"));
    const taken = other.copy.document.room.pieces[0];
    if (taken === undefined) throw new Error("A piece is needed");
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), LINK, { preview: true });
    const before = await all(other.plan.id);
    const { details } = await refusedWith(plan, 409, "PIECE_IDENTITY_TAKEN", () => bench.send(plan.id, composeSave(copy, adding(nudged(copy.document), newPiece(2, 2), { ...taken, positionX: 3 })), headers));
    expect(IdentityTakenDetailsSchema.parse(details)).toEqual({ identities: [taken.id] });
    expect(await all(other.plan.id)).toBe(before);
  }));

  it("a group under an opaque id is stored in no document, on a piece or in a table set", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"));
    const groupId = planOpaqueGroupId(plan.id, "CANARY top table");
    const sent = withPieces(copy.document, (pieces) => pieces.map((piece, n) => (n === 1 ? { ...piece, groupId } : piece)));
    const { details } = await refusedWith(plan, 422, "PLAN_DOCUMENT_INVALID", () => bench.send(plan.id, composeSave(copy, {
      ...sent, room: { ...sent.room, tableSets: [{ groupId, ids: [randomUUID(), randomUUID()] }] },
    }), headers));
    expect(DocumentInvalidDetailsSchema.parse(details).issues).toEqual([
      { path: ["document", "room", "pieces", 1, "groupId"], rule: "opaque_group" },
      { path: ["document", "room", "tableSets", 0, "groupId"], rule: "opaque_group" },
    ]);
  }));

  it("a plan whose own stored document cannot be read is refused, not failed, and its words are in no answer and no log line", async () => bench.whileOpen(async () => {
    for (const damage of [
      "UPDATE plan_documents SET document = document || '{\"schema\": \"plan-document.v9\", \"words\": \"CANARYDAMAGED Isla\"}'::jsonb WHERE configuration_id = $1",
      "DELETE FROM plan_documents WHERE configuration_id = $1",
    ]) {
      const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), MAKER, { preview: true });
      await bench.pool.query(damage, [plan.id]);
      const from = bench.lines.length;
      const answer = await refusedWith(plan, 409, "SAVING_NOT_OPEN", () => bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers));
      expect(answer).not.toHaveProperty("details");
      const said = bench.lines.slice(from).join("\n");
      expect(said).toContain("plan.document_unreadable");
      for (const hidden of ["CANARYDAMAGED", plan.id, plan.secret]) expect(said + JSON.stringify(answer)).not.toContain(hidden);
    }
  }));

  it("a plan whose room is another venue's is saved by nobody", async () => bench.whileOpen(async () => {
    const elsewhere = randomUUID();
    await bench.pool.query(
      `INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline)
       SELECT $1, $2, 'TEST ONLY other hall', 'grand-hall', width_m, length_m, height_m, floor_plan_outline FROM spaces WHERE id = $3`,
      [elsewhere, bench.them.otherVenueId, bench.them.hallId],
    );
    const description = storedPlan("rigid-groups");
    const plan = await bench.plant(description, { ownerId: bench.them.readers.owner.id, spaceId: elsewhere });
    const before = await all(plan.id);
    const copy: DeviceCopy = { planId: plan.id, revision: 1, removals: 1, withheld: [], digest: planDocumentDigest(description.answered), document: asSent(description.answered) };
    for (const asker of [OWNER, STAFF, PLAN_ASKERS["a platform administrator"]]) {
      expect((await bench.send(plan.id, composeSave(copy, nudged(copy.document)), as(asker, plan))).statusCode).toBe(500);
    }
    expect(await all(plan.id)).toBe(before);
  }));

  it("a review holds a client's save and never the venue's own admin; a room nobody furnishes and a plan kept as rows are saved by no one", async () => bench.whileOpen(async () => {
    for (const review of ["submitted", "under_review", "approved", "archived"]) {
      const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), OWNER, { ownerId: bench.them.readers.owner.id, review });
      const { details } = await refusedWith(plan, 409, "CONFIG_LOCKED", () => bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers));
      expect(details).toEqual({ reviewStatus: review });
      expect(saved(await bench.send(plan.id, composeSave(copy, nudged(copy.document)), as(PLAN_ASKERS["the venue's admin"], plan))).revision).toBe(2);
    }
    // What stops a save whoever sends it is named before the revision, so that no choice is offered that cannot work.
    const saloon = (await bench.pool.query<{ id: string }>("SELECT id FROM spaces WHERE venue_id = $1 AND slug = 'saloon'", [bench.them.venueId])).rows[0]?.id;
    const other = await opened(storedPlan("rigid-groups"), STAFF, { ...(saloon === undefined ? {} : { spaceId: saloon }) });
    await refusedWith(other.plan, 409, "ROOM_NOT_FURNISHED", () => bench.send(other.plan.id, composeSave({ ...other.copy, revision: 4 }, nudged(other.copy.document)), other.headers));

    // Nothing in this version turns a row plan into a document plan, whatever the switch in the database holds.
    await bench.pool.query("UPDATE plan_save_switches SET adoption = 'open'");
    const rowPlan = bench.them.plan("a claimed plan");
    const envelope = await bench.open(rowPlan.id, as(STAFF, rowPlan));
    expect(envelope.access).toMatchObject({ mode: "view", viewReason: "saving-not-open" });
    await refusedWith(rowPlan, 409, "SAVING_NOT_OPEN", () => bench.send(rowPlan.id, composeSave(copyOf(envelope)), as(STAFF, rowPlan)));
    await bench.pool.query("UPDATE plan_save_switches SET adoption = 'closed'");
  }));

  it("a request with two faults is told the earlier one", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), OWNER, { ownerId: bench.them.readers.owner.id, removals: 2 });
    const send = (document: PlanSentDocumentV1, from: DeviceCopy = copy, changes: Partial<PlanSaveRequest> = {}) => () => bench.send(plan.id, composeSave(from, document, changes), headers);
    const stale: DeviceCopy = { ...copy, revision: 9, removals: 1 };
    const badKind = adding(copy.document, newPiece(40, 0, randomUUID()));
    const offFloor = adding(copy.document, newPiece(40, 0));
    await refusedWith(plan, 409, "REVISION_CONFLICT", send(badKind, stale));
    await refusedWith(plan, 422, "ASSET_NOT_FOUND", send(badKind, { ...copy, removals: 1 }));
    await refusedWith(plan, 422, "PLACEMENT_OUT_OF_BOUNDS", send(offFloor, { ...copy, removals: 1 }));
    await refusedWith(plan, 409, "WORDS_REMOVED", send(nudged(copy.document), { ...copy, removals: 1, digest: "b".repeat(64) }));
    await refusedWith(plan, 409, "REVISION_CONFLICT", send(nudged(copy.document), { ...copy, digest: "b".repeat(64) }));
    await bench.pool.query("UPDATE configurations SET review_status = 'approved' WHERE id = $1", [plan.id]);
    await refusedWith(plan, 409, "CONFIG_LOCKED", send(badKind, stale));
  }));

  // --- The allowance, the announcement and the log ----------------------------

  it("a save by a public preview's maker or by its link draws on their address once it is about to be stored, and nobody else's does", async () => bench.whileOpen(async () => {
    for (const asker of [MAKER, LINK, PLAN_ASKERS["its maker, signed in"], PLAN_ASKERS["somebody signed in"]]) {
      const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), asker, { preview: true });
      const save = composeSave(copy, nudged(copy.document));
      await refusedWith(plan, 409, "REVISION_CONFLICT", () => bench.send(plan.id, composeSave({ ...copy, revision: 3 }, copy.document), headers));
      await refusedWith(plan, 422, "PLACEMENT_OUT_OF_BOUNDS", () => bench.send(plan.id, composeSave(copy, adding(copy.document, newPiece(40, 0))), headers));
      expect(charged).not.toHaveBeenCalled();
      saved(await bench.send(plan.id, save, headers));
      expect(charged.mock.calls.map(([address, bytes]) => [address, bytes])).toEqual([["127.0.0.1", Buffer.byteLength(JSON.stringify(save.body))]]);
      // A replay costs nothing.
      saved(await bench.send(plan.id, save, headers));
      expect(charged).toHaveBeenCalledTimes(1);
      charged.mockClear();
    }
    const { plan, headers, copy } = await opened(storedPlan("rigid-groups"), MAKER, { preview: true, removals: 2 });
    // One that is refused only once the plan is held has been charged.
    await refusedWith(plan, 409, "WORDS_REMOVED", () => bench.send(plan.id, composeSave(copy, nudged(copy.document), { removals: 1 }), headers));
    expect(charged).toHaveBeenCalledTimes(1);
    // An address that has nothing left waits, and is told how long.
    charged.mockReturnValueOnce({ ok: false, retryAfterSeconds: 37 });
    const waiting = await bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers);
    expect(refusal(waiting)).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(RateLimitedDetailsSchema.parse(refusal(waiting).details)).toEqual({ retryAfterSeconds: 37 });
    expect(waiting.headers["retry-after"]).toBe("37");
    charged.mockClear();
    const staff = as(STAFF, plan);
    const theirs = copyOf(await bench.open(plan.id, staff));
    expect(saved(await bench.send(plan.id, composeSave(theirs, nudged(theirs.document)), staff)).revision).toBe(2);
    expect(charged).not.toHaveBeenCalled();
  }));

  it("the plan's row is held before anything of it is read to be written, and a save is announced once, after it stands", async () => bench.whileOpen(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    const watched = await watchedPlanRoutes(target, `plan_save_watched_${randomUUID()}`, (db) => documentSaving(db));
    const heard: { readonly payload: unknown; readonly after: string | undefined }[] = [];
    const unsubscribe = subscribe("layout.changed", { name: "saving tests", handle: (payload) => {
      heard.push({ payload, after: watched.statements.at(-1) });
      throw new Error("a listener that fails");
    } });
    try {
      const { plan, headers, copy } = await opened(storedPlan("rigid-groups"));
      const save = composeSave(copy, nudged(copy.document));
      watched.statements.length = 0;
      const answer = saved(await bench.send(plan.id, save, headers, watched.alone));
      expect(answer).toMatchObject({ revision: 2, replayed: false });
      expect(heard).toEqual([{
        payload: { configId: plan.id, revision: 2, actorUserId: bench.them.readers.staff.id, source: "authenticated_batch", at: answer.savedAt },
        after: "commit",
      }]);

      const statements = watched.statements.map((text) => text.toLowerCase());
      const begun = statements.lastIndexOf("begin");
      const writing = statements.slice(begun + 1);
      expect(writing[0]).toContain('from "configurations"');
      expect(writing[0]).toContain('for update of "configurations"');
      expect(writing.filter((text) => text.includes("for update"))).toHaveLength(1);
      expect(writing.at(-1)).toBe("commit");
      // Before that transaction nothing is held and nothing is written.
      expect(statements.slice(0, begun).filter((text) => /\b(insert|update|delete|for share|for key share)\b/u.test(text))).toEqual([]);

      // A replay and a refusal announce nothing.
      saved(await bench.send(plan.id, save, headers, watched.alone));
      await refusedWith(plan, 409, "REVISION_CONFLICT", () => bench.send(plan.id, composeSave(copy, nudged(copy.document, 0.5)), headers, watched.alone));
      expect(heard).toHaveLength(1);
      const link = await opened(storedPlan("rigid-groups"), LINK, { preview: true });
      saved(await bench.send(link.plan.id, composeSave(link.copy, nudged(link.copy.document)), link.headers, watched.alone));
      expect(heard[1]?.payload).toMatchObject({ configId: link.plan.id, actorUserId: null, source: "public_batch" });
    } finally {
      unsubscribe();
      await watched.close();
    }
  }));

  it("the log of a save and of a refusal holds no word of the document and names no public preview", async () => bench.whileOpen(async () => {
    const preview = await opened(storedPlan("stack-of-ten"), LINK, { preview: true });
    const owned = await opened(storedPlan("carried-keys"));
    const forAnEvent = await opened(storedPlan("event-details"));
    const from = bench.lines.length;
    for (const { plan, headers, copy } of [preview, owned, forAnEvent]) {
      saved(await bench.send(plan.id, composeSave(copy, adding(nudged(copy.document), { ...newPiece(1, 1), label: "CANARYNEWLABEL" })), headers));
      for (const document of [copy.document, adding(copy.document, newPiece(40, 1)), withPieces(copy.document, () => [])]) {
        expect((await bench.send(plan.id, composeSave(copy, document), headers)).statusCode).toBe(409);
      }
    }
    const said = bench.lines.slice(from).join("\n");
    expect(said).toContain("plan.saved");
    expect(said).toContain(owned.plan.id);
    expect(said).not.toContain("CANARY");
    expect(said).not.toContain(preview.plan.id);
  }));

  it("a plan of the most pieces there may be is saved", async () => bench.whileOpen(async () => {
    const { plan, headers, copy } = await opened(storedPlan("empty-document"));
    const pieces = Array.from({ length: PLAN_DOCUMENT_LIMITS.pieces }, (_, n) => newPiece((n % 40) / 2 - 9.75, Math.floor(n / 40) / 3 - 4, n % 9 === 0 ? PLAN_TABLE : PLAN_CHAIR));
    const sent = adding(copy.document, ...pieces);
    const { digest } = saved(await bench.send(plan.id, composeSave(copy, sent), headers));
    expect((await bench.open(plan.id, headers)).digest).toBe(digest);
    expect(await verifyPlanProjections(bench.db as never)).toEqual({ checked: 1, mismatched: 0, unread: 0 });
  }));
});
