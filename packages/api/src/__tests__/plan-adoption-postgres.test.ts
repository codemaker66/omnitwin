import { randomUUID } from "node:crypto";
import { PLAN_DOCUMENT_LIMITS, documentFromRows, type PlanDocumentV1, type PlanEnvelopeV1, type PlanReader } from "@omnitwin/types";
import { PlanSaveAnswerSchema, PlanStateAnswerSchema, RevisionConflictDetailsSchema, type PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyPlanProjections } from "../services/plan-verify.js";
import {
  PLAN_ASKERS, PLAN_CHAIR, PLAN_TABLE, PLAN_WORDS, disposablePlatformDatabase, type PlanAsker, type PlantedPlan,
} from "./helpers/plan-readers.js";
import { putBackByHand } from "./helpers/plan-put-back.js";
import {
  asSent, composeSave, copyOf, everythingStoredOf, nudged, rowLeft as row, rowsAsLeft, savingBench, withPieces,
  type Answered, type DeviceCopy, type PlantOptions, type RowAsLeft, type RowsAsLeft, type SavingBench,
} from "./helpers/plan-saving.js";
import { composeSend, sendPlan, sentAnswer, submitTo, versionsOf, withSendingOpen } from "./helpers/plan-sending.js";
import { STORED_NOTE, storedPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// A plan of the older planner taken over by its first save (T-926): kept as
// rows, opened in Studio, saved, and from then on kept as that document. PUT
// /plans/:id/document through the whole app on the migrated database, with
// the save route open and adoption as each case has it.
//
// Three people are held to here. The organiser who planned for weeks finds
// what they left, and it is all there after the save. Their colleague, who has
// the same plan open in the older planner, has their work saved or refused,
// never lost. And whoever has to put the plan back finds it whole in the
// history, as it stood.
//
// What is common to every save is in plan-save-postgres.test.ts. What an
// adoption meets when somebody writes the plan at the same moment is in
// plan-save-races-postgres.test.ts, which plans are adopted for whom in
// plan-save-mode-postgres.test.ts, and one cut off halfway in
// plan-save-failures-postgres.test.ts.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan adoption tests");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const {
  "the venue's staff": STAFF, "the owner": OWNER, "its maker": MAKER, "its maker, signed in": MAKER_SIGNED_IN, "a link": LINK, "a platform administrator": PLATFORM,
} = PLAN_ASKERS;
/** Everybody who may take a plan over. Its maker and its link are readers of a visitor's plan alone, which nobody may. */
const READERS: readonly (readonly [PlanReader, PlanAsker])[] = [["venue", STAFF], ["platform", PLATFORM], ["owner", OWNER]];

const newPiece = (positionX: number, positionZ: number, assetDefinitionId = PLAN_CHAIR) =>
  ({ id: randomUUID(), assetDefinitionId, positionX, positionY: 0, positionZ, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1 });
const adding = (document: PlanSentDocumentV1, ...pieces: PlanSentDocumentV1["room"]["pieces"]): PlanSentDocumentV1 => withPieces(document, (all) => [...all, ...pieces]);
/** The document with no empty note in it. One is no note: no digest counts it, and a document the server keeps does not say it. */
const withoutEmptyNotes = (document: PlanSentDocumentV1): PlanSentDocumentV1 =>
  withPieces(document, (pieces) => pieces.map(({ notes, ...piece }) => (notes === undefined || notes === "" ? piece : { ...piece, notes })));
const detailsOf = (row: RowAsLeft): Readonly<Record<string, unknown>> =>
  (typeof row.metadata === "object" && row.metadata !== null && !Array.isArray(row.metadata) ? row.metadata as Record<string, unknown> : {});
/** The catalogue's poseur-table: a table on the venue's sheet, and none that Studio numbers. */
const STANDING_TABLE = "19d030aa-bc18-5665-8561-1e26e0679fe3";
const table = (positionX: number, displayLabel: string, sortOrder: number): RowAsLeft =>
  row(positionX, { clothed: true, clothStyle: "white", tableSetting: "dinner", displayLabel }, { assetDefinitionId: PLAN_TABLE, sortOrder });

interface HistoryEntry { readonly revision: number; readonly source: string; readonly actor_user_id: string | null; readonly payload: { readonly objects?: unknown; readonly document?: PlanDocumentV1; readonly earlier?: unknown } }
interface Held {
  readonly plan: Readonly<Record<string, unknown>>;
  readonly document: { readonly document: PlanDocumentV1; readonly updated_by: string | null } | null;
  readonly saves: readonly Readonly<Record<string, unknown>>[] | null;
  readonly history: readonly HistoryEntry[] | null;
}

describe.skipIf(target === undefined)("a plan kept as rows, taken over by its first save, on the migrated database", { timeout: 30_000 }, () => {
  let bench: SavingBench;
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_adoption");
  }, 180_000);
  beforeEach(() => { bench.nextMinute(); });
  afterAll(async () => { await bench?.close(); });

  const all = (planId: string): Promise<string> => everythingStoredOf(bench.pool, planId);
  const held = async (planId: string): Promise<Held> => JSON.parse(await all(planId)) as Held;
  const as = (asker: PlanAsker, plan: PlantedPlan): Record<string, string> => bench.them.headersFor(asker, plan);
  const owned = (): PlantOptions => ({ ownerId: bench.them.readers.owner.id });
  /** The plan's rows as the database holds them, each number as its column's own text, in the order they are read. */
  const rowsOf = async (planId: string): Promise<RowAsLeft[]> => (await bench.pool.query<RowAsLeft>(
    `SELECT id, asset_definition_id AS "assetDefinitionId", position_x AS "positionX", position_y AS "positionY", position_z AS "positionZ",
       rotation_x AS "rotationX", rotation_y AS "rotationY", rotation_z AS "rotationZ", scale, sort_order AS "sortOrder", metadata
     FROM placed_objects WHERE configuration_id = $1 ORDER BY sort_order, id`, [planId])).rows;
  /** The name each row wears, by its piece: what the venue's sheet prints, and what the words of an allergy note go by. */
  const namesOf = async (planId: string): Promise<Readonly<Record<string, unknown>>> => Object.fromEntries((await rowsOf(planId)).map((one) => [one.id, detailsOf(one)["displayLabel"]]));
  const saved = (answer: Answered) => {
    expect(answer.statusCode, answer.body).toBe(200);
    return PlanSaveAnswerSchema.parse(answer.json()).data;
  };
  /** A save that must be refused with `code`, and changes nothing the plan holds. */
  async function refusedWith(plan: PlantedPlan, code: string, send: () => Promise<Answered>): Promise<unknown> {
    const before = await all(plan.id);
    const answer = await send();
    const body = answer.json<{ readonly code?: string; readonly details?: unknown }>();
    expect([answer.statusCode, body.code], answer.body).toEqual([409, code]);
    expect(await all(plan.id)).toBe(before);
    return body.details;
  }
  /** A plan of the older planner, who opens it in Studio, and what they hold of it. */
  async function opened(asker: PlanAsker = STAFF, options: PlantOptions = owned(), left?: RowsAsLeft): Promise<{
    readonly plan: PlantedPlan; readonly headers: Record<string, string>; readonly envelope: PlanEnvelopeV1; readonly copy: DeviceCopy;
  }> {
    const plan = await bench.plantRows(options, left);
    const headers = as(asker, plan);
    const envelope = await bench.open(plan.id, headers);
    return { plan, headers, envelope, copy: copyOf(envelope) };
  }
  /** Whether the plan may be changed, as the load and the state read both say it. */
  const mayChange = async (plan: PlantedPlan, headers: Record<string, string>): Promise<readonly [string, string | null]> => {
    const { mode, viewReason } = (await bench.open(plan.id, headers)).access;
    const state = await bench.server.inject({ method: "GET", url: `/plans/${plan.id}/state`, headers });
    expect(PlanStateAnswerSchema.parse(state.json()).data.access).toMatchObject({ mode, viewReason });
    return [mode, viewReason];
  };
  /** The older planner's own save of a whole plan: every row as it holds it, with `change` made to each. By its owner, or by the browser that made it. */
  const olderSave = (plan: PlantedPlan, expectedRevision: number, rows: readonly RowAsLeft[], change: Partial<Record<"positionX", number>> = {}, asker: PlanAsker = OWNER): Promise<Answered> => bench.server.inject({
    method: "POST", url: `${asker === OWNER ? "" : "/public"}/configurations/${plan.id}/objects/batch`, headers: as(asker, plan), payload: {
      expectedRevision, notesIncluded: true,
      objects: rows.map(({ id, assetDefinitionId, sortOrder, metadata, ...numbers }) => ({
        id, assetDefinitionId, sortOrder, metadata, ...Object.fromEntries(Object.entries(numbers).map(([name, value]) => [name, Number(value)])), ...change,
      })),
    },
  });
  /** The browser that made a visitor's plan takes it into the account that is signed in there. */
  const claimed = async (plan: PlantedPlan): Promise<void> => {
    const answer = await bench.server.inject({ method: "POST", url: `/configurations/${plan.id}/claim`, headers: as(MAKER_SIGNED_IN, plan), payload: { claimSecret: plan.secret } });
    expect(answer.statusCode, answer.body).toBe(200);
  };
  const sound = async (): Promise<void> => { expect(await verifyPlanProjections(bench.db as never)).toEqual({ checked: 1, mismatched: 0, unread: 0 }); };

  // --- What was left is there, before the save and after it -------------------

  it.each(READERS)("opened and saved by its %s, it keeps every piece, label, group and note, its guests and its name, and is kept as that document", async (reader, asker) => bench.whileAdopting(async () => {
    const left = rowsAsLeft("dinner");
    const { plan, headers, envelope, copy } = await opened(asker, owned(), left);
    const before = await rowsOf(plan.id);
    expect(before).toHaveLength(37);
    expect(envelope.access).toMatchObject({ as: reader, mode: "edit", viewReason: null });
    expect(envelope.plan).toMatchObject({ revision: 7, guestCount: left.guestCount, name: PLAN_WORDS.name });
    // Each piece as its row holds it, by hand and not by the function that reads it.
    const told = (document: PlanDocumentV1): unknown => Object.fromEntries(document.room.pieces.map((piece) => [piece.id, [piece.positionX, piece.positionZ, piece.label, piece.groupId ?? null, piece.notes]]));
    const kept = Object.fromEntries(before.map((one) => {
      const { displayLabel, groupId = null, notes } = detailsOf(one);
      return [one.id, [Number(one.positionX), Number(one.positionZ), displayLabel, groupId, notes]];
    }));
    expect(told(envelope.document)).toEqual(kept);

    const chair = newPiece(6, 1);
    const sent = adding(copy.document, chair);
    const from = bench.lines.length;
    const save = composeSave(copy, sent);
    const data = saved(await bench.send(plan.id, save, headers));
    expect(data).toMatchObject({ revision: 8, currentRevision: 8, replayed: false });
    expect(bench.lines.slice(from).filter((line) => line.includes("plan.saved")).map((line) => (JSON.parse(line) as { adopted?: unknown }).adopted)).toEqual([true]);

    const after = await bench.open(plan.id, headers);
    expect(asSent(after.document)).toEqual(sent);
    expect({ digest: after.digest, revision: after.plan.revision, savedAt: after.plan.savedAt, removals: after.plan.removals, name: after.plan.name, guestCount: after.plan.guestCount })
      .toEqual({ digest: data.digest, revision: 8, savedAt: data.savedAt, removals: 1, name: PLAN_WORDS.name, guestCount: left.guestCount });
    expect(told({ ...after.document, room: { ...after.document.room, pieces: after.document.room.pieces.filter(({ id }) => id !== chair.id) } })).toEqual(kept);

    if (asker.user === undefined) throw new Error("Somebody signed in is needed");
    const user = bench.them.readers[asker.user].id;
    const now = await held(plan.id);
    expect(now.plan).toMatchObject({ plan_format: 2, guest_count: left.guestCount, metadata: { instructions: { accessNotes: PLAN_WORDS.instructions } }, removals: 1 });
    expect(now.document).toMatchObject({ updated_by: user });
    expect(now.document?.document.room.pieces.map(({ id }) => id)).toEqual([...before.map(({ id }) => id), chair.id]);
    expect(now.saves).toEqual([expect.objectContaining({ save_id: save.saveId, stands_for: save.saveId, revision: 8, notes_in_id: true })]);
    expect(now.history).toEqual([expect.objectContaining({ revision: 8, source: "plan_document", actor_user_id: user })]);
    expect(now.history?.[0]?.payload.document).toEqual(now.document?.document);
    await sound();
  }));

  it.each(["dinner", "theatre", "empty"] as const)("a save that changes nothing changes nothing but how the plan is kept: %s", async (name) => bench.whileAdopting(async () => {
    const review = { items: [{ id: "gangway:xMin:wall", status: "approved" }] };
    const { plan, headers, envelope, copy } = await opened(STAFF, owned(), rowsAsLeft(name));
    await bench.pool.query("UPDATE configurations SET layout_style = 'dinner-rounds', metadata = metadata || $2::jsonb WHERE id = $1", [plan.id, JSON.stringify({ gangwayReview: review })]);
    const before = await rowsOf(plan.id);
    const data = saved(await bench.send(plan.id, composeSave(copy), headers));
    expect(data.digest).toBe(envelope.digest);
    expect((await bench.open(plan.id, headers)).document).toEqual(envelope.document);
    // Every row holds what it held, to its last detail, so whatever reads the plan by its rows reads what it read.
    expect(await rowsOf(plan.id)).toEqual(before);
    // Nothing moved, so the room is arranged as it was and the venue's review of its gangways stands.
    const now = await held(plan.id);
    expect(now.plan).toMatchObject({ plan_format: 2, layout_style: "dinner-rounds", guest_count: envelope.plan.guestCount, metadata: { gangwayReview: review } });
    expect(now.history?.[0]?.payload.earlier).toEqual({ layoutStyle: "dinner-rounds", gangwayReview: review, guestCount: envelope.plan.guestCount });
    await sound();
  }));

  it("whatever a piece's row holds that no document has a place for is taken with the piece, once, and stays with it", async () => bench.whileAdopting(async () => {
    const odd = rowsAsLeft("odd-values");
    // The rows that keep a plan from being adopted are left out: what they do is held below.
    const stops = new Set(documentFromRows(odd.rows as never, randomUUID()).decisions.filter(({ kind }) => kind !== "kept-on-server").map(({ id }) => id));
    // So would a dining table that wears no number, as all of these do. Each is given its own; and where the name itself is
    // what is odd, or the whole of the details, they are a chair's.
    let tables = 0;
    const rows = odd.rows.filter(({ id }) => !stops.has(id)).map((one) => {
      if (one.assetDefinitionId !== PLAN_TABLE) return one;
      if (typeof one.metadata !== "object" || one.metadata === null || Array.isArray(one.metadata) || "displayLabel" in one.metadata) return { ...one, assetDefinitionId: PLAN_CHAIR };
      tables += 1;
      return { ...one, metadata: { ...one.metadata, displayLabel: `Table ${String(tables)}` } };
    });
    expect([rows.length > 20, tables > 10]).toEqual([true, true]);
    const { plan, headers, envelope, copy } = await opened(STAFF, owned(), { ...odd, rows });
    const carried = async (): Promise<unknown> => Object.fromEntries(((await held(plan.id)).document?.document.room.pieces ?? []).flatMap((piece) => {
      const { carried: kept } = piece as { readonly carried?: unknown };
      return kept === undefined ? [] : [[piece.id, kept] as const];
    }));
    const expected = Object.fromEntries(Object.entries(odd.carried).filter(([id]) => !stops.has(id)));
    expect(Object.keys(expected).length).toBeGreaterThan(8);
    // Another service's words, which neither planner knows, are on the piece's row as they were.
    const [candidate] = rows.filter((one) => "eventArchitectCandidateId" in detailsOf(one));
    if (candidate === undefined) throw new Error("A row with another service's words is needed");
    const onItsRow = async (): Promise<unknown> => (await rowsOf(plan.id)).find(({ id }) => id === candidate.id)?.metadata;
    const worn = await namesOf(plan.id);

    saved(await bench.send(plan.id, composeSave(copy), headers));
    expect(await namesOf(plan.id)).toEqual(worn);
    const now = await bench.open(plan.id, headers);
    expect(asSent(now.document)).toEqual(withoutEmptyNotes(copy.document));
    expect(now.digest).toBe(envelope.digest);
    expect(await carried()).toEqual(expected);
    expect(await onItsRow()).toMatchObject(detailsOf(candidate));
    await sound();

    const second = copyOf(await bench.open(plan.id, headers));
    saved(await bench.send(plan.id, composeSave(second, adding(second.document, newPiece(4, 2))), headers));
    expect(await carried()).toEqual(expected);
    expect(await onItsRow()).toMatchObject(detailsOf(candidate));
  }));

  it("an older plan of the most pieces there may be is taken over", async () => bench.whileAdopting(async () => {
    const rows = Array.from({ length: PLAN_DOCUMENT_LIMITS.pieces }, (_, n) => row((n % 40) / 2 - 9.75, { clothed: false }, { positionZ: String(Math.floor(n / 40) / 4 - 4), sortOrder: n }));
    const { plan, headers, copy } = await opened(STAFF, owned(), { rows, guestCount: 1_000 });
    const { digest } = saved(await bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers));
    expect((await bench.open(plan.id, headers)).digest).toBe(digest);
    await sound();
  }));

  it("an older plan of one piece more than that is only looked at in Studio, whole, and is told so beforehand", async () => bench.whileAdopting(async () => {
    const rows = Array.from({ length: PLAN_DOCUMENT_LIMITS.pieces + 1 }, (_, n) => row((n % 40) / 2 - 9.75, { clothed: false }, { positionZ: String(Math.floor(n / 40) / 4 - 4), sortOrder: n }));
    const { plan, headers, envelope, copy } = await opened(STAFF, owned(), { rows, guestCount: 1_001 });
    expect(envelope.document.room.pieces).toHaveLength(PLAN_DOCUMENT_LIMITS.pieces + 1);
    expect(await mayChange(plan, headers)).toEqual(["view", "saving-not-open"]);
    // Nor by a save that leaves the piece too many out: the plan is judged and not what is sent.
    await refusedWith(plan, "SAVING_NOT_OPEN", () => bench.send(plan.id, composeSave(copy, withPieces(copy.document, (pieces) => pieces.slice(1))), headers));
  }));

  // --- Which plans, and by which word -----------------------------------------

  it("the switch: closed, open to the plans named, or open, and what the load says beforehand is what the save meets", async () => bench.whileOpen(async () => {
    const send = async ({ plan, headers, copy }: Awaited<ReturnType<typeof opened>>): Promise<string> => {
      const answer = await bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers);
      return answer.statusCode === 200 ? "stored" : answer.json<{ code: string }>().code;
    };
    const [one, other] = [await opened(), await opened()];
    const stands = await all(one.plan.id);
    const closed = async (): Promise<void> => {
      expect(await mayChange(one.plan, one.headers)).toEqual(["view", "saving-not-open"]);
      expect(await send(one)).toBe("SAVING_NOT_OPEN");
      expect(await all(one.plan.id)).toBe(stands);
    };
    await closed();
    // A list beside another word opens to nobody, and named without this plan leaves it as it is.
    await bench.adoption("closed", [one.plan.id]);
    await closed();
    await bench.adoption("named", [other.plan.id]);
    await closed();
    await bench.adoption("named", [other.plan.id, one.plan.id]);
    expect(await mayChange(one.plan, one.headers)).toEqual(["edit", null]);
    expect(await send(one)).toBe("stored");
    await bench.adoption("open");
    expect(await send(other)).toBe("stored");

    // Closed again, a plan that was taken over is still its document's, and still saved; one that was not is not.
    await bench.adoption("closed");
    for (const { plan, headers } of [one, other]) {
      const copy = copyOf(await bench.open(plan.id, headers));
      expect(copy.revision).toBe(8);
      expect(saved(await bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers)).revision).toBe(9);
    }
    const third = await opened();
    expect([await mayChange(third.plan, third.headers), await send(third)]).toEqual([["view", "saving-not-open"], "SAVING_NOT_OPEN"]);

    // The save route closed closes adoption with it, whatever its own word is.
    await bench.adoption("open");
    await bench.pool.query("UPDATE plan_save_switches SET save_route = 'closed'");
    expect([await mayChange(third.plan, third.headers), await send(third)]).toEqual([["view", "saving-not-open"], "SAVING_NOT_OPEN"]);
  }));

  const NOT_ADOPTED: readonly (readonly [string, () => RowsAsLeft])[] = [
    ["a number no document holds, which the read replaced", () => ({ guestCount: 12, rows: [row(1, null), row(2, null, { scale: "-0.5" })] })],
    ["dining tables that would be renumbered", () => ({ guestCount: 12, rows: [table(-3, "Table 2", 0), table(3, "Table 1", 1)] })],
    ["dining tables that wear no number, which Studio would number in the order of their ids", () => ({ guestCount: 12, rows: [row(-3, { clothed: true }, { assetDefinitionId: PLAN_TABLE }), row(3, { clothed: true }, { assetDefinitionId: PLAN_TABLE })] })],
    ["one dining table without a number among others that wear theirs", () => ({ guestCount: 12, rows: [table(-3, "Table 1", 0), row(3, { clothed: true }, { assetDefinitionId: PLAN_TABLE, sortOrder: 1 })] })],
    ["a standing table called by the number that Studio would give a dining table", () => ({ guestCount: 12, rows: [row(-3, { displayLabel: "Table 1" }, { assetDefinitionId: STANDING_TABLE }), row(3, { clothed: true }, { assetDefinitionId: PLAN_TABLE, sortOrder: 1 })] })],
    ["a standing table called by a number that the next dining table in Studio would take", () => ({ guestCount: 12, rows: [table(-3, "Table 1", 0), row(3, { displayLabel: "Table 2" }, { assetDefinitionId: STANDING_TABLE, sortOrder: 1 })] })],
    ["a group of text, which travels under an id made from it", () => ({ guestCount: 12, rows: [row(1, { groupId: "top table" }), row(2, { groupId: "top table" })] })],
    ["a note longer than a document holds", () => ({ guestCount: 12, rows: [row(1, { notes: "by the door ".repeat(50) })] })],
    ["a note that is no text", () => ({ guestCount: 12, rows: [row(1, { notes: { words: "by the door" } })] })],
  ];
  it.each(NOT_ADOPTED)("a plan with %s is only looked at in Studio, is told so beforehand, and stays one the older planner can change", async (_what, left) => bench.whileAdopting(async () => {
    for (const asker of [STAFF, OWNER]) {
      const { plan, headers, copy } = await opened(asker, owned(), left());
      expect(await mayChange(plan, headers)).toEqual(["view", "saving-not-open"]);
      expect(await refusedWith(plan, "SAVING_NOT_OPEN", () => bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers))).toBeUndefined();
      // Not by a save that leaves the piece out, or writes over what stops it: the plan is judged and not what is sent.
      await refusedWith(plan, "SAVING_NOT_OPEN", () => bench.send(plan.id, composeSave(copy, withPieces(copy.document, () => [newPiece(1, 1)])), headers));
    }
    const { plan } = await opened(OWNER, owned(), left());
    const rows = await rowsOf(plan.id);
    // The older planner changes what stops it, and then the plan is adopted like any other.
    const dining = rows.filter(({ assetDefinitionId }) => assetDefinitionId === PLAN_TABLE).map(({ id }) => id);
    const mended = rows.map((one) => ({ ...one, scale: "1", metadata: { clothed: false, ...(dining.includes(one.id) ? { displayLabel: `Table ${String(dining.indexOf(one.id) + 1)}` } : {}) } }));
    expect((await olderSave(plan, 7, mended)).statusCode).toBe(200);
    const worn = await namesOf(plan.id);
    const now = copyOf(await bench.open(plan.id, as(OWNER, plan)));
    expect(saved(await bench.send(plan.id, composeSave(now, nudged(now.document)), as(OWNER, plan))).revision).toBe(9);
    expect(await namesOf(plan.id)).toEqual(worn);
  }));

  it("a room nobody furnishes is never adopted, whatever the switch says", async () => bench.whileAdopting(async () => {
    const saloon = (await bench.pool.query<{ id: string }>("SELECT id FROM spaces WHERE venue_id = $1 AND slug = 'saloon'", [bench.them.venueId])).rows[0]?.id;
    if (saloon === undefined) throw new Error("The second room is needed");
    const { plan, headers, copy } = await opened(STAFF, { ...owned(), spaceId: saloon });
    for (const word of ["open", "named", "closed"] as const) {
      await bench.adoption(word, [plan.id]);
      expect(await mayChange(plan, headers)).toEqual(["view", "room-not-furnished"]);
      await refusedWith(plan, "ROOM_NOT_FURNISHED", () => bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers));
    }
  }));

  it("a visitor's plan is taken over by nobody, whatever the switch says: its own browser goes on with it in the older planner, and once it is in an account it is taken over like any other", async () => bench.whileAdopting(async () => {
    const plan = await bench.plantRows({ preview: true });
    for (const word of ["open", "named", "closed"] as const) {
      await bench.adoption(word, [plan.id]);
      for (const asker of [MAKER, LINK, STAFF, PLATFORM]) {
        const headers = as(asker, plan);
        expect(await mayChange(plan, headers)).toEqual(["view", "saving-not-open"]);
        const copy = copyOf(await bench.open(plan.id, headers));
        await refusedWith(plan, "SAVING_NOT_OPEN", () => bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers));
      }
    }
    // Nothing of it is lost to the browser that made it: its own save is taken, and so is the plan, into their account.
    const rows = await rowsOf(plan.id);
    const mine = await olderSave(plan, 7, rows, { positionX: 2.5 }, MAKER);
    expect(mine.statusCode, mine.body).toBe(200);
    await claimed(plan);
    const headers = as(MAKER_SIGNED_IN, plan);
    expect(await mayChange(plan, headers)).toEqual(["view", "saving-not-open"]);
    await bench.adoption("named", [plan.id]);
    expect(await mayChange(plan, headers)).toEqual(["edit", null]);
    const copy = copyOf(await bench.open(plan.id, headers));
    expect(copy.document.room.pieces.map(({ positionX }) => positionX)).toEqual([2.5, 2.5]);
    expect(saved(await bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers)).revision).toBe(9);
    expect((await held(plan.id)).plan).toMatchObject({ plan_format: 2, is_public_preview: false, user_id: bench.them.readers.stranger.id });
    await sound();
  }));

  // --- A colleague who has the plan open in the older planner ------------------

  it("a colleague's save in the older planner after it is refused with where the plan is now, and takes nothing from it", async () => bench.whileAdopting(async () => {
    const { plan, headers, copy } = await opened();
    const rows = await rowsOf(plan.id);
    saved(await bench.send(plan.id, composeSave(copy, adding(nudged(copy.document), newPiece(3, 3))), headers));
    const [first] = rows;
    if (first === undefined) throw new Error("A piece is needed");
    const older = (method: "POST" | "PATCH" | "DELETE", path: string, payload?: object) => bench.server.inject({ method, url: `/configurations/${plan.id}${path}`, headers: as(OWNER, plan), ...(payload === undefined ? {} : { payload }) });
    const { id: _id, metadata: _metadata, ...numbers } = first;
    const piece = Object.fromEntries(Object.entries(numbers).map(([name, value]) => [name, name === "assetDefinitionId" ? value : Number(value)]));
    for (const send of [
      () => olderSave(plan, 7, rows, { positionX: 1 }), () => olderSave(plan, 8, rows, { positionX: 1 }), () => olderSave(plan, 8, []),
      () => older("POST", "/objects", piece), () => older("PATCH", `/objects/${first.id}`, { positionX: 1 }), () => older("DELETE", `/objects/${first.id}`),
      () => older("PATCH", "", { guestCount: 12 }),
    ]) await refusedWith(plan, "PLAN_FORMAT_NEWER", send);
  }));

  it("a colleague adds a table in the older planner, which stores no name for it: the plan is not taken over, nothing of the save is stored, and once that table is named the save is the conflict it is", async () => bench.whileAdopting(async () => {
    const { plan, headers, copy } = await opened(STAFF, owned(), { guestCount: 20, rows: [table(-3, "Table 1", 1), table(3, "Table 2", 2)] });
    expect(await mayChange(plan, headers)).toEqual(["edit", null]);
    const save = composeSave(copy, nudged(copy.document));
    const older = (method: "POST" | "PATCH", path: string, payload: object) => bench.server.inject({ method, url: `/configurations/${plan.id}/objects${path}`, headers: as(OWNER, plan), payload });
    const added = await older("POST", "", { assetDefinitionId: PLAN_TABLE, positionX: 0, positionY: 0, positionZ: 2, sortOrder: 3 });
    expect(added.statusCode, added.body).toBe(201);
    // The refusal says nothing of the colleague: whether the plan may be taken over is asked before its version is.
    expect(await refusedWith(plan, "SAVING_NOT_OPEN", () => bench.send(plan.id, save, headers))).toBeUndefined();
    expect(await mayChange(plan, headers)).toEqual(["view", "saving-not-open"]);

    const named = await older("PATCH", `/${added.json<{ readonly data: { readonly id: string } }>().data.id}`, { metadata: { displayLabel: "Table 3" } });
    expect(named.statusCode, named.body).toBe(200);
    const details = RevisionConflictDetailsSchema.parse(await refusedWith(plan, "REVISION_CONFLICT", () => bench.send(plan.id, save, headers)));
    // The older planner puts a piece in without making a version of the plan, so nobody can say who it was.
    expect(details).toMatchObject({ currentRevision: 7, changedBy: null, previousSaveLanded: { state: "none" } });
    expect(await mayChange(plan, headers)).toEqual(["edit", null]);
  }));
  it("a colleague's save in the older planner before it is a conflict that says who and when, and their work stands", async () => bench.whileAdopting(async () => {
    const { plan, headers, copy } = await opened();
    const theirs = (await olderSave(plan, 7, await rowsOf(plan.id), { positionX: 2.5 })).json<{ data?: unknown }>();
    expect(theirs).toHaveProperty("data");
    const details = RevisionConflictDetailsSchema.parse(await refusedWith(plan, "REVISION_CONFLICT", () => bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers)));
    const { id: userId, name } = bench.them.readers.owner;
    expect(details).toMatchObject({ expectedRevision: 7, currentRevision: 8, changedBy: { userId, name }, previousSaveLanded: { state: "none" } });
    expect(details.changedAt).not.toBeNull();
    expect((await held(plan.id)).plan).toMatchObject({ plan_format: 1 });
    const now = await bench.open(plan.id, headers);
    expect(now.document.room.pieces.map(({ positionX }) => positionX)).toEqual([2.5, 2.5]);
  }));

  it("one piece changed, added or taken out in the older planner, which makes no new version of the plan, is a conflict too, and names nobody", async () => bench.whileAdopting(async () => {
    const changes: readonly (readonly [string, (planId: string, pieceId: string) => { readonly method: "POST" | "PATCH" | "DELETE"; readonly url: string; readonly payload?: object }])[] = [
      ["changed", (planId, id) => ({ method: "PATCH", url: `/configurations/${planId}/objects/${id}`, payload: { positionX: 1.25 } })],
      // This route takes a piece's details whole, so the table's name goes with its new note: a table that lost it would keep the plan out.
      ["reworded", (planId, id) => ({ method: "PATCH", url: `/configurations/${planId}/objects/${id}`, payload: { metadata: { displayLabel: "Table 1", notes: "CANARYNEW by the door" }, notesIncluded: true } })],
      ["added", (planId) => ({ method: "POST", url: `/configurations/${planId}/objects`, payload: { assetDefinitionId: PLAN_CHAIR, positionX: 3, positionY: 0, positionZ: 3 } })],
      ["taken out", (planId, id) => ({ method: "DELETE", url: `/configurations/${planId}/objects/${id}?notesIncluded=true` })],
    ];
    for (const [what, change] of changes) {
      const { plan, headers, copy } = await opened();
      // The version both have was made by somebody, who did not make this change.
      await bench.pool.query(
        "INSERT INTO configuration_layout_revisions (configuration_id, revision, source, actor_user_id, payload) VALUES ($1, 7, 'authenticated_batch', $2, '{\"objects\": []}'::jsonb)", [plan.id, bench.them.readers.manager.id]);
      const [piece] = copy.document.room.pieces;
      if (piece === undefined) throw new Error("A piece is needed");
      const { method, url, payload } = change(plan.id, piece.id);
      const done = await bench.server.inject({ method, url, headers: as(OWNER, plan), ...(payload === undefined ? {} : { payload }) });
      expect(done.statusCode, `${what}: ${done.body}`).toBeLessThan(300);
      const details = await refusedWith(plan, "REVISION_CONFLICT", () => bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers));
      expect(RevisionConflictDetailsSchema.parse(details), what).toMatchObject({ expectedRevision: 7, currentRevision: 7, changedAt: null, changedBy: null, previousSaveLanded: { state: "none" } });
      // Opened again, it holds the colleague's change, and the save is taken.
      const now = copyOf(await bench.open(plan.id, headers));
      expect(now.digest).not.toBe(copy.digest);
      expect(saved(await bench.send(plan.id, composeSave(now, nudged(now.document)), headers)).revision, what).toBe(8);
    }
  }));

  it("two people who both open it in Studio: the first save takes it over, and the second is a conflict that loses neither's work", async () => bench.whileAdopting(async () => {
    const { plan, headers, copy } = await opened();
    const manager = as(PLAN_ASKERS["the venue's manager"], plan);
    const theirs = copyOf(await bench.open(plan.id, manager));
    const both = await Promise.all([
      bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers), bench.send(plan.id, composeSave(theirs, adding(theirs.document, newPiece(4, 4))), manager),
    ]);
    expect(both.map(({ statusCode }) => statusCode).sort()).toEqual([200, 409]);
    const refused = both.find(({ statusCode }) => statusCode === 409)?.json<{ code: string; details: unknown }>();
    expect(refused?.code).toBe("REVISION_CONFLICT");
    expect(RevisionConflictDetailsSchema.parse(refused?.details)).toMatchObject({ expectedRevision: 7, currentRevision: 8, previousSaveLanded: { state: "none" } });
    const now = await held(plan.id);
    expect([now.plan["revision"], now.saves?.length, now.history?.length]).toEqual([8, 1, 1]);
    await sound();
  }));

  it("the same request twice at once, and again when its answer was lost, takes the plan over once", async () => bench.whileAdopting(async () => {
    const { plan, headers, copy } = await opened(OWNER);
    const save = composeSave(copy, nudged(copy.document));
    const both = (await Promise.all([bench.send(plan.id, save, headers), bench.send(plan.id, save, headers)])).map(saved);
    expect(both.map(({ replayed }) => replayed).sort()).toEqual([false, true]);
    const stands = await all(plan.id);
    expect(saved(await bench.send(plan.id, save, headers))).toMatchObject({ revision: 8, replayed: true });
    expect(await all(plan.id)).toBe(stands);
    const now = await held(plan.id);
    expect([now.plan["revision"], now.saves?.length, now.history?.length]).toEqual([8, 1, 1]);
  }));

  // --- Notes ------------------------------------------------------------------

  it("a copy opened by its link, and saved by somebody signed in since the plan went into an account, keeps the notes it was not shown, and can neither change one nor leave its piece out", async () => bench.whileAdopting(async () => {
    const { plan, copy } = await opened(LINK, { preview: true });
    // This makes no new version of the plan, so the copy is still one of the version that stands.
    await claimed(plan);
    const headers = as(STAFF, plan);
    expect(copy.withheld).toEqual(["notes", "brief"]);
    const [noted, chair] = copy.document.room.pieces;
    if (noted === undefined || chair === undefined) throw new Error("Two pieces are needed");
    expect(JSON.stringify(copy)).not.toContain(PLAN_WORDS.note);
    await refusedWith(plan, "HELD_PIECE_OMITTED", () => bench.send(plan.id, composeSave(copy, withPieces(copy.document, () => [chair])), headers));
    await refusedWith(plan, "NOTE_HELD", () => bench.send(plan.id, composeSave(copy, withPieces(copy.document, () => [{ ...noted, notes: "another" }, chair])), headers));
    saved(await bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers));
    expect((await bench.open(plan.id, headers)).document.room.pieces[0]?.notes).toBe(PLAN_WORDS.note);
    expect((await held(plan.id)).document).not.toBeNull();
    expect(JSON.stringify((await held(plan.id)).document)).not.toContain(PLAN_WORDS.note);
  }));

  // --- Putting it back ----------------------------------------------------------

  it("the version that took it over keeps the plan as it stood, whole, and by it the plan is put back for the older planner as the runbook says, and taken over again", async () => bench.whileAdopting(async () => {
    const review = { items: [{ id: "gangway:xMin:wall", status: "approved" }] };
    const { plan, headers, copy } = await opened(STAFF, owned(), rowsAsLeft("dinner"));
    // The guests were counted again since, in the older planner's own panel.
    await bench.pool.query("UPDATE configurations SET guest_count = 64, layout_style = 'dinner-rounds', metadata = metadata || $2::jsonb WHERE id = $1", [plan.id, JSON.stringify({ gangwayReview: review })]);
    const before = await rowsOf(plan.id);
    // The first save changes nothing of the plan, and the next what the older planner had it say: how many guests, how
    // the room is arranged and the review. No document of the plan says any of the three.
    saved(await bench.send(plan.id, composeSave(copy), headers));
    const own = copyOf(await bench.open(plan.id, headers));
    const cleared = withPieces(nudged(own.document), (pieces) => pieces.slice(2).map(({ notes: _notes, ...piece }) => piece));
    saved(await bench.send(plan.id, composeSave(own, { ...cleared, counts: { plannedGuests: 90 } }), headers));
    const [entry] = (await held(plan.id)).history ?? [];
    expect(entry?.payload.objects).toEqual(before);
    expect(entry?.payload.earlier).toEqual({ layoutStyle: "dinner-rounds", gangwayReview: review, guestCount: 64 });
    expect((await held(plan.id)).plan).toMatchObject({ revision: 9, guest_count: 90, layout_style: "custom", metadata: expect.not.objectContaining({ gangwayReview: expect.anything() as unknown }) as unknown });
    // No note stands in the entry but in those rows, where the passes that remove one look.
    expect(JSON.stringify(entry?.payload.document)).not.toContain("Speeches from here");

    expect(await putBackByHand(bench.pool, plan.id)).toBe(1);
    expect(await rowsOf(plan.id)).toEqual(before);
    const back = await held(plan.id);
    expect(back.plan).toMatchObject({ plan_format: 1, revision: 10, guest_count: 64, layout_style: "dinner-rounds", metadata: { gangwayReview: review, instructions: { accessNotes: PLAN_WORDS.instructions } } });
    // Nothing is lost by it, and the nightly check has nothing to say of the plan.
    expect([back.document, back.history?.length, back.saves?.length]).toEqual([null, 2, 2]);
    expect(await verifyPlanProjections(bench.db as never)).toEqual({ checked: 0, mismatched: 0, unread: 0 });
    // A second time there is nothing to put back.
    const stands = await all(plan.id);
    expect(await putBackByHand(bench.pool, plan.id)).toBe(0);
    expect(await all(plan.id)).toBe(stands);

    // The older planner has its plan again, and the new one takes it over from there.
    expect((await olderSave(plan, 10, before)).statusCode).toBe(200);
    const later = await rowsOf(plan.id);
    const again = await bench.open(plan.id, headers);
    expect(again.document.room.pieces).toHaveLength(37);
    expect(saved(await bench.send(plan.id, composeSave(copyOf(again)), headers)).revision).toBe(12);
    // Put back again, it is as the later of the two found it.
    saved(await bench.send(plan.id, composeSave({ ...copyOf(again), revision: 12 }, withPieces(asSent(again.document), () => [])), headers));
    expect(await putBackByHand(bench.pool, plan.id)).toBe(1);
    expect(await rowsOf(plan.id)).toEqual(later);
    expect((await held(plan.id)).plan).toMatchObject({ plan_format: 1, revision: 14, guest_count: 64 });
  }));

  it("a plan that its venue has from the new planner is not put back until it is taken back; then what the venue was sent stays, and the older planner sends the plan as it is there", async () =>
    bench.whileAdopting(() => withSendingOpen(bench.pool, async () => {
      const { plan, headers, copy } = await opened(OWNER);
      const before = await rowsOf(plan.id);
      saved(await bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers));
      const press = composeSend(copyOf(await bench.open(plan.id, headers)));
      expect(sentAnswer(await sendPlan(bench.server, plan.id, press, headers))).toMatchObject({ reviewStatus: "submitted", snapshot: { version: 1, created: true } });
      const sent = await versionsOf(bench.pool, plan.id);

      const stands = await all(plan.id);
      expect(await putBackByHand(bench.pool, plan.id)).toBe(0);
      expect(await all(plan.id)).toBe(stands);

      const back = await bench.server.inject({ method: "POST", url: `/configurations/${plan.id}/review/withdraw`, headers, payload: {} });
      expect(back.statusCode, back.body).toBe(200);
      expect(await putBackByHand(bench.pool, plan.id)).toBe(1);
      expect(await rowsOf(plan.id)).toEqual(before);
      expect(await versionsOf(bench.pool, plan.id)).toEqual(sent);

      // The new planner's press, arriving once more, sends nothing: the plan is not that planner's now.
      const late = await sendPlan(bench.server, plan.id, press, headers);
      expect([late.statusCode, late.json<{ readonly code: string }>().code]).toEqual([409, "SENDING_NOT_OPEN"]);
      const again = await submitTo(bench.server, plan.id, {}, headers);
      expect([again.statusCode, again.json<{ readonly data: unknown }>().data], again.body).toEqual([200, expect.objectContaining({ created: true, reviewStatus: "submitted", snapshot: expect.objectContaining({ version: 2 }) as unknown })]);
      // What the older planner sends is a sheet, with no document of the new planner's in it.
      expect((await versionsOf(bench.pool, plan.id)).map(({ version, payload }) => [version, "plan" in payload])).toEqual([[1, true], [2, false]]);
    })));

  it("a plan made in the new planner has no rows to go back to, and the runbook's steps leave it as it is", async () => bench.whileAdopting(async () => {
    const made = await bench.plant(storedPlan("carried-keys"), owned());
    const copy = copyOf(await bench.open(made.id, as(STAFF, made)));
    saved(await bench.send(made.id, composeSave(copy, { ...nudged(copy.document), counts: { plannedGuests: 12 } }), as(STAFF, made)));
    const stands = await all(made.id);
    expect(await putBackByHand(bench.pool, made.id)).toBe(0);
    expect(await all(made.id)).toBe(stands);
  }));

  it("a document left beside the rows of an older plan is no record of it: the plan opens as its rows are, and is taken over from them", async () => bench.whileAdopting(async () => {
    const { plan, headers, copy } = await opened();
    const other = await bench.plant(storedPlan("rigid-groups"), owned());
    await bench.pool.query(
      `INSERT INTO plan_documents (configuration_id, schema, document, content_digest, updated_at, updated_by)
       SELECT $1, schema, document, content_digest, updated_at, updated_by FROM plan_documents WHERE configuration_id = $2`, [plan.id, other.id]);
    expect(copyOf(await bench.open(plan.id, headers))).toEqual(copy);
    const document = nudged(copy.document);
    saved(await bench.send(plan.id, composeSave(copy, document), headers));
    expect(asSent((await bench.open(plan.id, headers)).document)).toEqual(document);
    expect(await verifyPlanProjections(bench.db as never)).toEqual({ checked: 2, mismatched: 0, unread: 0 });
  }));

  it("only the entry that took the plan over holds its rows: the next holds the notes, as a document plan's does", async () => bench.whileAdopting(async () => {
    const { plan, headers, copy } = await opened();
    const document = nudged(copy.document);
    const { digest } = saved(await bench.send(plan.id, composeSave(copy, document), headers));
    saved(await bench.send(plan.id, composeSave({ ...copy, revision: 8, digest }, nudged(document)), headers));
    const [first, second] = (await held(plan.id)).history ?? [];
    expect(first?.payload.objects).toHaveLength(2);
    expect(second?.payload.objects).toEqual([{ id: copy.document.room.pieces[0]?.id, metadata: { notes: PLAN_WORDS.note } }]);

    // And a plan that never was rows has no such entry.
    const made = await bench.plant(storedPlan("carried-keys"), owned());
    const its = copyOf(await bench.open(made.id, as(STAFF, made)));
    saved(await bench.send(made.id, composeSave(its, nudged(its.document)), as(STAFF, made)));
    const [only] = (await held(made.id)).history ?? [];
    expect(JSON.stringify(only?.payload.objects)).toContain(STORED_NOTE);
    expect(only?.payload.objects).toEqual([expect.not.objectContaining({ positionX: expect.anything() as unknown })]);
  }));
});
