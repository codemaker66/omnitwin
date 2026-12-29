import { randomUUID } from "node:crypto";
import websocket from "@fastify/websocket";
import { HallkeeperSheetV2Schema, careTables } from "@omnitwin/types";
import { PlanSaveAnswerSchema, type PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { removeLapsedDietaryNotes } from "../services/dietary-retention.js";
import { eraseLapsedPeople } from "../services/people-retention.js";
import { verifyPlanProjections } from "../services/plan-verify.js";
import { registerLayoutSocket } from "../ws/layout-socket.js";
import { askedAbout, forgetWhoAsked } from "./helpers/plan-people.js";
import { putBackByHand } from "./helpers/plan-put-back.js";
import { PLAN_ASKERS, PLAN_CHAIR, PLAN_TABLE, PLAN_WORDS, disposablePlatformDatabase, type PlanAsker, type PlantedPlan } from "./helpers/plan-readers.js";
import {
  composeSave, copyOf, everythingStoredOf, nudged, rowLeft, savingBench, withPieces, withoutFrozenLayouts,
  type Answered, type DeviceCopy, type PlantOptions, type RowsAsLeft, type SavingBench,
} from "./helpers/plan-saving.js";
import { composeSend, sendPlan, sentAnswer, versionsOf, withSendingOpen } from "./helpers/plan-sending.js";

// ---------------------------------------------------------------------------
// What stands around a plan of the older planner when its first save in
// Studio takes it over (T-926): the colleagues who have it open together, the
// evidence made of it before, and the words of people in it. Through the whole
// app on the migrated database, with saving and adoption open.
//
// The save itself, and the plan after it, are in
// plan-adoption-postgres.test.ts.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("What stands around an adopted plan");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

// Nobody is written to when a plan is sent to its venue.
vi.mock("../services/email.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sendEmailAsync: () => undefined,
}));

const {
  "the venue's staff": STAFF, "the venue's admin": ADMIN, "the venue's manager": MANAGER, "the venue's hallkeeper": HALLKEEPER,
  "the owner": OWNER,
} = PLAN_ASKERS;

/** What the older planner is answered from the moment the new one keeps the plan, to the letter: its page says this sentence. */
const NEWER = { error: "This plan was last saved in the new planner. Open it there to change it.", code: "PLAN_FORMAT_NEWER" };
const TWO_YEARS_AGO = (): Date => new Date(Date.now() - 2 * 366 * 86_400_000);
/** What an answer says of when, and of which version it was made: the save moves each. */
const OF_THE_MOMENT = new Set(["revision", "updatedAt", "generatedAt", "coordinateWriteToken"]);

/** An answer without what is of the moment, and with every list in one order: some are read in none. */
function settled(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item: unknown) => settled(item)).map((item) => ({ item, text: JSON.stringify(item) }))
      .sort((one, other) => (one.text < other.text ? -1 : one.text > other.text ? 1 : 0)).map(({ item }) => item);
  }
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !OF_THE_MOMENT.has(key)).map(([key, item]: [string, unknown]) => [key, settled(item)]));
}

interface Frame { readonly type: string; readonly revision?: number; readonly actorUserId?: string | null }
/** An older planner that has the plan open with others: what it is told, in order. */
interface InTheRoom { readonly next: (type: string) => Promise<Frame>; readonly leave: () => void }

describe.skipIf(target === undefined)("around a plan taken over by its first save, on the migrated database", { timeout: 60_000 }, () => {
  let bench: SavingBench;
  /** Where layouts are open together. The app keeps its sockets in a scope of their own, which no test can reach. */
  let live: FastifyInstance;
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_adoption_around");
    live = Fastify();
    await live.register(websocket);
    await registerLayoutSocket(live, bench.db as never);
    await live.ready();
  }, 180_000);
  beforeEach(() => { bench.nextMinute(); });
  afterAll(async () => {
    await live?.close();
    if (bench === undefined) return;
    await forgetWhoAsked(bench);
    await bench.close();
  });

  const all = (planId: string): Promise<string> => everythingStoredOf(bench.pool, planId);
  const as = (asker: PlanAsker, plan: PlantedPlan): Record<string, string> => bench.them.headersFor(asker, plan);
  const owned = (): PlantOptions => ({ ownerId: bench.them.readers.owner.id });
  const call = (method: "GET" | "POST", asker: PlanAsker, plan: PlantedPlan, url: string, payload?: object): Promise<Answered> =>
    bench.server.inject({ method, url, headers: as(asker, plan), ...(payload === undefined ? {} : { payload }) });
  /** The body of an answer that must be well. */
  async function well<Body>(answer: Promise<Answered>): Promise<Body> {
    const { statusCode, body } = await answer;
    expect(statusCode, body).toBeGreaterThanOrEqual(200);
    expect(statusCode, body).toBeLessThan(300);
    return (JSON.parse(body) as { readonly data: Body }).data;
  }
  const saved = (answer: Answered) => {
    expect(answer.statusCode, answer.body).toBe(200);
    return PlanSaveAnswerSchema.parse(answer.json()).data;
  };
  const code = (answer: Answered): readonly [number, string | undefined] => [answer.statusCode, answer.json<{ code?: string }>().code];
  /** Opens the plan in Studio and saves it there for the first time, `change` made to it. */
  async function takenOver(plan: PlantedPlan, asker: PlanAsker, change: (document: PlanSentDocumentV1) => PlanSentDocumentV1 = nudged): Promise<DeviceCopy> {
    const copy = copyOf(await bench.open(plan.id, as(asker, plan)));
    expect(saved(await bench.send(plan.id, composeSave(copy, change(copy.document)), as(asker, plan))).revision).toBe(copy.revision + 1);
    return copy;
  }
  const rowsOf = async (planId: string) => (await bench.pool.query<{
    readonly id: string; readonly assetDefinitionId: string; readonly positionX: string; readonly positionY: string; readonly positionZ: string;
    readonly rotationX: string; readonly rotationY: string; readonly rotationZ: string; readonly scale: string; readonly sortOrder: number; readonly metadata: Record<string, unknown> | null;
  }>(
    `SELECT id, asset_definition_id AS "assetDefinitionId", position_x AS "positionX", position_y AS "positionY", position_z AS "positionZ",
       rotation_x AS "rotationX", rotation_y AS "rotationY", rotation_z AS "rotationZ", scale, sort_order AS "sortOrder", metadata
     FROM placed_objects WHERE configuration_id = $1 ORDER BY sort_order, id`, [planId])).rows;
  /** The older planner's save of a whole plan, each row as it has it. */
  const asOlderPieces = async (planId: string): Promise<object[]> => (await rowsOf(planId)).map(({ id, assetDefinitionId, sortOrder, metadata, ...numbers }) =>
    ({ id, assetDefinitionId, sortOrder, metadata, ...Object.fromEntries(Object.entries(numbers).map(([name, value]) => [name, Number(value)])) }));
  const guestsAndStyle = async (planId: string): Promise<unknown> =>
    (await bench.pool.query("SELECT plan_format, removals, guest_count, layout_style, metadata -> 'gangwayReview' AS review FROM configurations WHERE id = $1", [planId])).rows[0];
  const sound = async (): Promise<void> => { expect(await verifyPlanProjections(bench.db as never)).toMatchObject({ mismatched: 0, unread: 0 }); };

  // --- Colleagues who have the plan open together in the older planner ----------

  async function inTheRoom(plan: PlantedPlan, asker: "admin" | "manager"): Promise<InTheRoom> {
    const socket = await live.injectWS(`/ws/configurations/${plan.id}`);
    const frames: Frame[] = [];
    const waiting: { readonly type: string; readonly take: (frame: Frame) => void }[] = [];
    socket.on("message", (raw: Buffer) => {
      const frame = JSON.parse(raw.toString("utf8")) as Frame;
      const at = waiting.findIndex(({ type }) => type === frame.type);
      if (at === -1) frames.push(frame);
      else waiting.splice(at, 1)[0]?.take(frame);
    });
    const next = (type: string): Promise<Frame> => {
      const at = frames.findIndex((frame) => frame.type === type);
      const [held] = at === -1 ? [] : frames.splice(at, 1);
      if (held !== undefined) return Promise.resolve(held);
      return new Promise((resolve, reject) => {
        const late = setTimeout(() => { reject(new Error(`No ${type}; told ${JSON.stringify(frames)}`)); }, 10_000);
        waiting.push({ type, take: (frame) => {
          clearTimeout(late);
          resolve(frame);
        } });
      });
    };
    socket.send(JSON.stringify({ type: "auth", token: JSON.stringify(bench.them.readers[asker]) }));
    await next("authenticated");
    await next("live.hello");
    return { next, leave: () => { socket.terminate(); } };
  }

  it("whoever at the venue has it open together in the older planner is told of the new version at once; they, and the customer who planned it, read the plan as it is now and are refused in words that say where it is", async () => bench.whileAdopting(async () => {
    const plan = await bench.plantRows(owned());
    const room = await Promise.all([inTheRoom(plan, "admin"), inTheRoom(plan, "manager")]);
    const mine = await asOlderPieces(plan.id);
    try {
      await takenOver(plan, STAFF, (document) => withPieces(nudged(document), (pieces) => pieces.slice(0, 1)));
      for (const one of room) expect(await one.next("layout.changed")).toMatchObject({ revision: 8, actorUserId: bench.them.readers.staff.id });
      // A customer is in no such room (canJoinLayoutLive), and meets the new version when they next save or open the plan.
      for (const asker of [ADMIN, MANAGER, OWNER]) {
        // Told once it stands: what they read then is the plan as Studio saved it.
        const now = await well<{ readonly revision: number; readonly objects: readonly { readonly positionX: string }[] }>(call("GET", asker, plan, `/configurations/${plan.id}`));
        expect([now.revision, now.objects.map(({ positionX }) => Number(positionX))]).toEqual([8, [-3.75]]);
        // What each of them had not saved yet, sent from the version they had and from the one they have just read.
        const stands = await all(plan.id);
        for (const expectedRevision of [7, 8]) {
          const refused = await call("POST", asker, plan, `/configurations/${plan.id}/objects/batch`, { expectedRevision, notesIncluded: true, objects: mine });
          expect([refused.statusCode, refused.json<unknown>()]).toEqual([409, NEWER]);
        }
        expect(await all(plan.id)).toBe(stands);
      }
    } finally {
      for (const one of room) one.leave();
    }
  }));

  // --- The evidence made of the plan while it was kept as rows -------------------

  const PHASE = { startsAt: new Date("2027-03-06T18:00:00.000Z"), durationMinutes: 240 };
  async function anEvent(): Promise<{ readonly eventId: string; readonly phaseId: string }> {
    const [eventId, phaseId] = [randomUUID(), randomUUID()];
    await bench.db.insert(schema.events).values({ id: eventId, venueId: bench.them.venueId, name: "TEST ONLY winter dinner", startsAt: PHASE.startsAt });
    await bench.db.insert(schema.eventPhases).values({ id: phaseId, eventId, spaceId: bench.them.hallId, templateKey: "dinner", name: "Dinner", sortOrder: 0, ...PHASE });
    return { eventId, phaseId };
  }
  /** Every version of the plan's sheet, everything frozen of it and what that rests on, as the database holds them. */
  const evidenceOf = async (planId: string): Promise<string> => JSON.stringify((await bench.pool.query(
    `SELECT (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.version) FROM configuration_sheet_snapshots s WHERE s.configuration_id = $1) AS sheets,
       (SELECT jsonb_agg(to_jsonb(f) ORDER BY f.frozen_at) FROM phase_layout_snapshots f WHERE f.configuration_id = $1) AS frozen,
       (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.created_at) FROM canonical_layout_snapshots c WHERE c.configuration_id = $1) AS canonical,
       (SELECT jsonb_agg(to_jsonb(h) ORDER BY h.created_at, h.id) FROM configuration_review_history h WHERE h.configuration_id = $1) AS moves`, [planId])).rows);
  /** The answers of these reads, each named by its path. */
  const answers = async (plan: PlantedPlan, reads: readonly (readonly [PlanAsker, string])[]): Promise<Record<string, unknown>> => {
    const read: Record<string, unknown> = {};
    for (const [asker, path] of reads) read[path] = settled(await well(call("GET", asker, plan, path)));
    return read;
  };

  interface FrozenAnswer { readonly outcome: string; readonly snapshotId: string; readonly supersedesSnapshotId: string | null; readonly objectCount: number; readonly guestCount: number }

  it("the venue's sheet, its version, the history and what was frozen for an event read as before, and the next of each follows on from the last", async () => bench.whileAdopting(() => withSendingOpen(bench.pool, async () => {
    const plan = await bench.plantRows(owned());
    const { eventId, phaseId } = await anEvent();
    const submit = () => call("POST", OWNER, plan, `/configurations/${plan.id}/review/submit`, {});
    const freeze = () => well<FrozenAnswer>(call("POST", ADMIN, plan, `/events/${eventId}/phases/${phaseId}/layout-snapshots`, { configurationId: plan.id }));
    try {
      expect(await well(submit())).toMatchObject({ created: true, reviewStatus: "submitted", snapshot: { version: 1 } });
      await well(call("POST", OWNER, plan, `/configurations/${plan.id}/review/withdraw`, {}));
      const frozen = await freeze();
      expect(frozen).toMatchObject({ outcome: "created", objectCount: 2, guestCount: 48, supersedesSnapshotId: null });

      const day = `/calendar/layout-timeline?venueId=${bench.them.venueId}&spaceId=${bench.them.hallId}&scope=day&anchorDate=2027-03-06`;
      const reads: readonly (readonly [PlanAsker, string])[] = [
        [HALLKEEPER, `/hallkeeper/${plan.id}/v2`], [HALLKEEPER, `/hallkeeper/${plan.id}/summary`], [MANAGER, `/configurations/${plan.id}/snapshot/latest`],
        [OWNER, `/configurations/${plan.id}/review/history`], [OWNER, `/configurations/${plan.id}`], [OWNER, `/configurations/${plan.id}/objects`],
        [ADMIN, `/events/${eventId}/phase-graph`], [ADMIN, day],
      ];
      const [before, evidence] = [await answers(plan, reads), await evidenceOf(plan.id)];
      expect(before[day]).toMatchObject({ frames: [{ keyframe: { state: "available" } }] });

      bench.nextMinute();
      await takenOver(plan, STAFF, (document) => document);
      expect(await guestsAndStyle(plan.id)).toMatchObject({ plan_format: 2 });
      // One thing is new: the plan's own address in the older planner leads on to the new one.
      const itself = `/configurations/${plan.id}`;
      expect(await answers(plan, reads)).toEqual({ ...before, [itself]: { ...(before[itself] as object), openIn: "studio" } });
      expect(await evidenceOf(plan.id)).toBe(evidence);

      // Frozen again, it says what it said, and names the one it follows. That one is still there to be read.
      const again = await freeze();
      expect(again).toMatchObject({ outcome: "created", objectCount: 2, guestCount: 48, supersedesSnapshotId: frozen.snapshotId });
      expect(await well(call("GET", ADMIN, plan, day))).toMatchObject({ frames: [{ keyframe: { state: "available", snapshotId: again.snapshotId } }] });
      // To its venue it goes by the new sending from now on, and as a version of its own: the one the venue has already seen
      // holds no document. The older planner's button is told so, and sends nothing.
      const refused = await submit();
      expect([refused.statusCode, refused.json()]).toEqual([409, NEWER]);
      const copy = copyOf(await bench.open(plan.id, bench.them.headersFor(OWNER, plan)));
      expect(sentAnswer(await sendPlan(bench.server, plan.id, composeSend(copy), bench.them.headersFor(OWNER, plan)))).toMatchObject({ reviewStatus: "submitted", snapshot: { version: 2, created: true } });
      expect((await versionsOf(bench.pool, plan.id)).map(({ version }) => version)).toEqual([1, 2]);
    } finally {
      await withoutFrozenLayouts(bench.pool, plan.id);
    }
  })));

  it("tables that nobody named are named by nobody else: the sheet names none of them and rings none, and once their planner has numbered them the plan is taken over and the allergy ring stays where it was put", async () => bench.whileAdopting(async () => {
    // Two round tables as the older planner's 3D room leaves them: of one sort order, with no name. Its own list calls the
    // front one "Table 1", and that is the one the words mean; Studio would give that number to the one with the lower id.
    const [front, back] = [`f${randomUUID().slice(1)}`, `1${randomUUID().slice(1)}`];
    const left: RowsAsLeft = { guestCount: 20, rows: [
      rowLeft(0, { clothed: true }, { id: front, assetDefinitionId: PLAN_TABLE, positionZ: "-3" }),
      rowLeft(0, { clothed: true }, { id: back, assetDefinitionId: PLAN_TABLE, positionZ: "3" }),
    ] };
    const plan = await bench.plantRows(owned(), left);
    await bench.pool.query("UPDATE configurations SET metadata = jsonb_set(metadata, '{instructions,dietary}', $2::jsonb) WHERE id = $1", [plan.id, JSON.stringify({ otherAllergies: "Table 1, seat 4: severe peanut allergy" })]);
    /** What the venue's sheet calls the two, and which of them it draws the ring round. */
    const onTheSheet = async (): Promise<unknown> => {
      const sheet = HallkeeperSheetV2Schema.parse(await well(call("GET", HALLKEEPER, plan, `/hallkeeper/${plan.id}/v2`)));
      const ringed = careTables(sheet);
      const labelOf = (id: string): string | undefined => sheet.floorPlan?.objects.find(({ objectId }) => objectId === id)?.label;
      return { front: labelOf(front), back: labelOf(back), ringed: [front, back].filter((id) => ringed.has(labelOf(id) ?? "")).map((id) => (id === front ? "front" : "back")) };
    };
    const nobodys = { front: undefined, back: undefined, ringed: [] };
    expect(await onTheSheet()).toEqual(nobodys);

    const copy = copyOf(await bench.open(plan.id, as(STAFF, plan)));
    const answer = await bench.send(plan.id, composeSave(copy), as(STAFF, plan));
    expect({ answer: code(answer), sheet: await onTheSheet() }).toEqual({ answer: [409, "SAVING_NOT_OPEN"], sheet: nobodys });

    // Named by their planner, in the older planner: the front one is Table 1 there, on the sheet, and in Studio.
    const objects = left.rows.map(({ id, assetDefinitionId, sortOrder, ...numbers }) => ({
      id, assetDefinitionId, sortOrder, metadata: { clothed: true, displayLabel: id === front ? "Table 1" : "Table 2" },
      ...Object.fromEntries(Object.entries(numbers).filter(([name]) => name !== "metadata").map(([name, value]) => [name, Number(value)])),
    }));
    await well(call("POST", OWNER, plan, `/configurations/${plan.id}/objects/batch`, { expectedRevision: 7, notesIncluded: true, objects }));
    const named = { front: "Table 1", back: "Table 2", ringed: ["front"] };
    expect(await onTheSheet()).toEqual(named);
    await takenOver(plan, STAFF, (document) => document);
    expect(await guestsAndStyle(plan.id)).toMatchObject({ plan_format: 2 });
    expect(await onTheSheet()).toEqual(named);
    await sound();
  }));

  it("what the venue approved stays what it approved, whatever is changed in the plan afterwards", async () => bench.whileAdopting(async () => {
    const plan = await bench.plantRows(owned());
    await well(call("POST", OWNER, plan, `/configurations/${plan.id}/review/submit`, {}));
    await well(call("POST", MANAGER, plan, `/configurations/${plan.id}/review/start-review`, {}));
    await well(call("POST", MANAGER, plan, `/configurations/${plan.id}/review/approve`, {}));
    const reads: readonly (readonly [PlanAsker, string])[] = [
      [HALLKEEPER, `/hallkeeper/${plan.id}/v2`], [HALLKEEPER, `/hallkeeper/${plan.id}/summary`], [OWNER, `/configurations/${plan.id}/snapshot/latest`],
      [OWNER, `/configurations/${plan.id}/review/history`],
    ];
    const [before, evidence] = [await answers(plan, reads), await evidenceOf(plan.id)];
    // Only the venue's own admin may change an approved plan. Its table is taken out, and a chair stands where there was none.
    await takenOver(plan, ADMIN, (document) => withPieces(document, (pieces) => [...pieces.slice(1), {
      id: randomUUID(), assetDefinitionId: PLAN_CHAIR, positionX: 4, positionY: 0, positionZ: 2, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1,
    }]));
    expect((await rowsOf(plan.id)).map(({ assetDefinitionId }) => assetDefinitionId)).toEqual([PLAN_CHAIR, PLAN_CHAIR]);
    expect(await answers(plan, reads)).toEqual(before);
    expect(await evidenceOf(plan.id)).toBe(evidence);
    await sound();
  }));

  // --- The words of people, in the version that took the plan over ----------------

  it("a note that stands only in the version that took the plan over is removed on its keeping date with the guests' allergy note, and is not there to be put back", async () => bench.whileAdopting(async () => {
    const plan = await bench.plantRows(owned());
    // The allergy note of Event details stands on the plan's own row, before its first save and after it.
    const allergy = "CANARYALLERGY one guest cannot have sesame";
    await bench.pool.query("UPDATE configurations SET metadata = jsonb_set(metadata, '{instructions,dietary}', $2::jsonb) WHERE id = $1", [plan.id, JSON.stringify({ otherAllergies: allergy })]);
    await takenOver(plan, STAFF, (document) => withPieces(document, (pieces) => pieces.map(({ notes: _notes, ...piece }) => piece)));
    expect(JSON.stringify(await rowsOf(plan.id))).not.toContain(PLAN_WORDS.note);
    const copy = copyOf(await bench.open(plan.id, as(STAFF, plan)));
    await bench.pool.query("UPDATE configurations SET updated_at = $2 WHERE id = $1", [plan.id, TWO_YEARS_AGO()]);
    const stands = await all(plan.id);
    expect(stands).toContain(PLAN_WORDS.note);
    expect(stands.split(allergy)).toHaveLength(2);

    const rehearsed = await removeLapsedDietaryNotes(bench.db as never, { dryRun: true });
    expect(rehearsed.pieceNotes.revisions).toBeGreaterThanOrEqual(1);
    expect(await all(plan.id)).toBe(stands);
    await removeLapsedDietaryNotes(bench.db as never);
    const left = await all(plan.id);
    expect([left.includes(PLAN_WORDS.note), left.includes(allergy)]).toEqual([false, false]);
    expect(await guestsAndStyle(plan.id)).toMatchObject({ plan_format: 2, removals: 2 });
    await sound();
    // A copy made before is told that words have gone since, and one made now is saved.
    expect(code(await bench.send(plan.id, composeSave(copy, nudged(copy.document)), as(STAFF, plan)))).toEqual([409, "WORDS_REMOVED"]);
    const now = copyOf(await bench.open(plan.id, as(STAFF, plan)));
    expect(saved(await bench.send(plan.id, composeSave(now, nudged(now.document)), as(STAFF, plan))).revision).toBe(9);

    expect(await putBackByHand(bench.pool, plan.id)).toBe(1);
    expect((await rowsOf(plan.id)).map(({ metadata }) => metadata?.["displayLabel"])).toEqual(["Table 1", undefined]);
    expect(await all(plan.id)).not.toContain(PLAN_WORDS.note);
  }));

  /** The longest note there may be, starting with the name. */
  const longNote = (name: string): string => `${name} ${"x".repeat(499 - name.length)}`;
  const LONG_AGO = new Date("1997-05-01T12:00:00.000Z");
  const FORGETTING: readonly (readonly [string, Date, (plan: PlantedPlan, personId: string) => Promise<void>])[] = [
    ["an erasure", new Date(), async (plan, personId) => { await well(call("POST", ADMIN, plan, `/people/${personId}/erase`, {})); }],
    ["the pass that erases whoever nobody was in touch with for two years", LONG_AGO, async (plan) => {
      // The one of the longest ago comes first, and only one is looked at: theirs.
      const pass = { startsOn: new Date("2024-01-01T00:00:00.000Z"), limits: { people: 1, enquiries: 1, examined: 1 } };
      const stands = await all(plan.id);
      expect(await eraseLapsedPeople(bench.db as never, { ...pass, dryRun: true })).toMatchObject({ people: 1, failed: 0 });
      expect(await all(plan.id)).toBe(stands);
      expect(await eraseLapsedPeople(bench.db as never, pass)).toMatchObject({ people: 1, failed: 0 });
    }],
  ];
  it.each(FORGETTING)("%s takes somebody out of the version that took the plan over too, and the plan is still one that can be put back and taken over again", async (_what, lastHeard, forget) => bench.whileAdopting(async () => {
    // Shorter than the word that takes its place, so that a text at its longest would come out too long for its piece.
    const name = `Jo ${randomUUID().replace(/[^a-f]/gu, "").slice(0, 1).toUpperCase() || "K"}q`;
    const left: RowsAsLeft = { guestCount: 48, rows: [
      rowLeft(-3, { clothed: true, displayLabel: "Table 1", notes: longNote(name) }, { assetDefinitionId: PLAN_TABLE }),
      rowLeft(1, { displayLabel: `Place for ${name}` }, { sortOrder: 1 }),
      rowLeft(2, { displayLabel: `${name}'s own chair`, notes: `${name} sits here`, chosenBy: name }, { sortOrder: 2 }),
    ] };
    const plan = await bench.plantRows(owned(), left);
    const review = { items: [{ id: "gangway:xMin:wall", status: "approved", by: name }] };
    await bench.pool.query("UPDATE configurations SET metadata = metadata || $2::jsonb WHERE id = $1", [plan.id, JSON.stringify({ gangwayReview: review })]);
    // Their own chair is gone from the plan with its first save there: from then on only that version has its words.
    const copy = await takenOver(plan, STAFF, (document) => withPieces(nudged(document), (pieces) => pieces.slice(0, 2)));
    expect(await all(plan.id)).toContain(`${name}'s own chair`);

    const { personId } = await askedAbout(bench, plan.id, name, { lastHeard });
    await forget(plan, personId ?? "");
    expect(await all(plan.id)).not.toContain(name);
    expect(await guestsAndStyle(plan.id)).toMatchObject({ plan_format: 2, removals: 2 });
    await sound();
    expect(code(await bench.send(plan.id, composeSave({ ...copy, revision: 8 }), as(STAFF, plan)))).toEqual([409, "WORDS_REMOVED"]);

    // Put back, every row is what an erasure would have made of it there, so the plan is as good as it was.
    expect(await putBackByHand(bench.pool, plan.id)).toBe(1);
    const back = await rowsOf(plan.id);
    expect(back.map(({ metadata }) => metadata)).toEqual([
      { clothed: true, displayLabel: "Table 1", notes: longNote(name).replace(name, "Erased").slice(0, 500) }, { displayLabel: "Place for Erased" },
      { displayLabel: "Erased's own chair", notes: "Erased sits here", chosenBy: "Erased" },
    ]);
    expect(await guestsAndStyle(plan.id)).toMatchObject({ plan_format: 1, guest_count: 48, review: { items: [{ id: "gangway:xMin:wall", status: "approved", by: "Erased" }] } });
    await well(call("POST", OWNER, plan, `/configurations/${plan.id}/objects/batch`, { expectedRevision: 9, notesIncluded: true, objects: await asOlderPieces(plan.id) }));
    const { access } = await bench.open(plan.id, as(STAFF, plan));
    expect(access).toMatchObject({ mode: "edit", viewReason: null });
    await takenOver(plan, STAFF);
    expect(await all(plan.id)).not.toContain(name);
    await sound();
  }));
});
