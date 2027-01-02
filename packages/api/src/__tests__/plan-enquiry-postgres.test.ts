import { randomUUID } from "node:crypto";
import { planDocumentDigest } from "@omnitwin/types";
import { EnquiryPlanSchema, type EnquiryPlan } from "@omnitwin/types/enquiry-plan";
import { HallkeeperSheetV2Schema } from "@omnitwin/types/hallkeeper-v2";
import { digestOfEnquiryKey } from "@omnitwin/types/plan-enquiry-key";
import { PLAN_SEND_KEY_HEADER, PlanEnquiryAnswerSchema, type PlanEnquiryAnswer } from "@omnitwin/types/plan-send";
import { PlanSnapshotV1Schema } from "@omnitwin/types/plan-snapshot";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { cleanupPreviewConfigurations } from "../services/cleanup.js";
import { removeVersionsOfGoneEnquiries, type EnquiryVersionsPass } from "../services/enquiry-versions.js";
import type * as EnquirySendKey from "../services/enquiry-send-key.js";
import { keptEnquiry } from "../services/enquiry-send-key.js";
import type * as PlanSent from "../services/plan-sent.js";
import { plansSentWith } from "../services/plan-sent.js";
import type * as SheetSnapshot from "../services/sheet-snapshot.js";
import { createSnapshot } from "../services/sheet-snapshot.js";
import { PLAN_ASKERS, disposablePlatformDatabase, type PlanAsker, type PlantedPlan } from "./helpers/plan-readers.js";
import { composeSave, copyOf, nudged, savingBench, type Answered, type DeviceCopy, type PlantOptions, type SavingBench } from "./helpers/plan-saving.js";
import { composeSend, everythingHeldOf, movesOf, sendPlan, sendsOf, sentAnswer, setSending, versionsOf, whileSending, type ComposedSend } from "./helpers/plan-sending.js";
import { STORED_EVENT, STORED_NOTE, storedPlan, type StoredPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// A visitor with no account sends the plan on their screen with their enquiry,
// through the whole app on the migrated database: POST /public/enquiries with
// `plan` (docs/engineering/studio-bridge.md, 6.1 and 6.2).
//
// Two things are kept by one press, and what is held here is that they are
// never apart: the venue has the enquiry and the very version its sender saw,
// or it has neither and the sender is told why. One press is one enquiry and
// one version, however often it arrives. The plan stays its maker's to change,
// its review is not touched, and what the venue was given does not change with
// it. And it is a part of the enquiry: once that is gone, it is gone too.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan enquiry tests");

// Written as ever, unless a case has the database fail between the enquiry and its version.
vi.mock("../services/sheet-snapshot.js", async (importOriginal) => {
  const real = await importOriginal<typeof SheetSnapshot>();
  return { ...real, createSnapshot: vi.fn<typeof real.createSnapshot>(real.createSnapshot) };
});
// Read as ever, unless a case has something happen between the asking and the writing, or the reading fail.
vi.mock("../services/enquiry-send-key.js", async (importOriginal) => {
  const real = await importOriginal<typeof EnquirySendKey>();
  return { ...real, keptEnquiry: vi.fn<typeof real.keptEnquiry>(real.keptEnquiry) };
});
vi.mock("../services/plan-sent.js", async (importOriginal) => {
  const real = await importOriginal<typeof PlanSent>();
  return { ...real, plansSentWith: vi.fn<typeof real.plansSentWith>(real.plansSentWith) };
});
// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const { "its maker": MAKER, "a link": BY_LINK, "the maker of another plan": ANOTHER_MAKER, "the owner": OWNER, "the venue's admin": ADMIN } = PLAN_ASKERS;

// Each refusal, written out here and not read from the code under test.
const KEY_REUSED = { error: "This key was already used for another send.", code: "IDEMPOTENCY_KEY_REUSED" };
const NOT_OPEN = { error: "This plan is saved. Sending it to the venue from here is not open yet.", code: "SENDING_NOT_OPEN" };
const FORBIDDEN = { error: "Insufficient permissions", code: "FORBIDDEN" };
const RETRY = expect.objectContaining({ code: "RETRY" }) as unknown;
const moved = (expectedRevision: number, currentRevision: number) =>
  ({ error: "The plan changed after you opened it, so it was not sent.", code: "PLAN_MOVED", details: { expectedRevision, currentRevision } });
const KEPT = "Your enquiry has been sent to the events team";
/** What one guest may send in an hour. */
const AN_HOUR = 10;
/** As a plan is called that nobody has named. */
const UNNAMED = "Untitled Layout";

describe.skipIf(target === undefined)("an enquiry that brings the plan on the visitor's screen, on the migrated database", { timeout: 60_000 }, () => {
  let bench: SavingBench;
  const run = randomUUID().slice(0, 8);
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_enquiry");
  }, 180_000);
  beforeEach(() => { bench.nextHour(); });
  afterAll(async () => { if (bench !== undefined) await bench.close(); });
  /** Every enquiry of this venue and whoever asked. Children first; a guest's lead names no venue, so it goes by the enquiry that made it. */
  const forgetsWhoAsked = async (): Promise<void> => {
    for (const statement of [
      "DELETE FROM guest_leads WHERE first_enquiry_id IN (SELECT id FROM enquiries WHERE venue_id = $1)",
      "DELETE FROM event_plan_notifications WHERE venue_id = $1",
      "DELETE FROM enquiries WHERE venue_id = $1",
      "UPDATE contacts SET merged_into_id = NULL, client_account_id = NULL WHERE venue_id = $1",
      "UPDATE client_accounts SET merged_into_id = NULL, primary_contact_id = NULL WHERE venue_id = $1",
      "DELETE FROM contacts WHERE venue_id = $1",
      "DELETE FROM client_accounts WHERE venue_id = $1",
    ]) await bench.pool.query(statement, [bench.them.venueId]);
  };
  /** A case's plans go when it is over, and one that an enquiry names would not. */
  const whileItGoes = (work: () => Promise<void>): Promise<void> => whileSending(bench, async () => {
    try {
      await work();
    } finally {
      await forgetsWhoAsked();
    }
  });

  const as = (asker: PlanAsker, plan: PlantedPlan): Record<string, string> => bench.them.headersFor(asker, plan);
  const named = (plan: PlantedPlan, name: string): Promise<unknown> => bench.db.update(schema.configurations).set({ name }).where(eq(schema.configurations.id, plan.id));
  /** A visitor's plan, which nobody has given a name. */
  const drawn = async (description: StoredPlan = storedPlan("rigid-groups"), options: PlantOptions = {}): Promise<PlantedPlan> => {
    const plan = await bench.plant(description, { preview: true, ...options });
    await named(plan, UNNAMED);
    return plan;
  };
  const seenBy = async (plan: PlantedPlan, asker: PlanAsker = MAKER): Promise<DeviceCopy> => copyOf(await bench.open(plan.id, as(asker, plan)));
  const asked = (name: string): Record<string, unknown> => ({
    name: `TEST ONLY ${name}`, email: `test-only-${name.toLowerCase().replaceAll(" ", "-")}-${run}@example.test`, phone: "0141 000 0000",
    eventDate: "2027-06-12", guestCount: 80, message: `TEST ONLY ${name}: a Saturday in June`,
  });
  /** One press of Send with these words, by whoever this is. */
  const press = (plan: PlantedPlan, { key, body }: ComposedSend, words: Record<string, unknown>, asker: PlanAsker = MAKER, more: Record<string, unknown> = {}): Promise<Answered> =>
    bench.server.inject({
      method: "POST", url: "/public/enquiries", headers: { ...as(asker, plan), [PLAN_SEND_KEY_HEADER]: key }, payload: { configurationId: plan.id, ...words, plan: body, ...more },
    });
  const went = (answer: Answered): PlanEnquiryAnswer["data"] => {
    expect(answer.statusCode, answer.body.slice(0, 500)).toBe(201);
    const { data } = PlanEnquiryAnswerSchema.parse(answer.json());
    expect(data.message).toBe(KEPT);
    return data;
  };
  const saved = async (plan: PlantedPlan, copy: DeviceCopy): Promise<Answered> => bench.send(plan.id, composeSave(copy, nudged(copy.document)), as(MAKER, plan));
  const ofThisPlan = async (plan: PlantedPlan) =>
    (await bench.pool.query<{ id: string; key: string | null; guest_name: string; space_id: string; contact_id: string | null; state: string; source: string }>(
      "SELECT id, idempotency_key AS key, guest_name, space_id, contact_id, state, source FROM enquiries WHERE configuration_id = $1 ORDER BY created_at, id", [plan.id])).rows;
  /** Everything an enquiry can leave behind at this venue. */
  const atTheVenue = async (): Promise<unknown> => (await bench.pool.query(
    `SELECT (SELECT count(*)::int FROM enquiries WHERE venue_id = $1) AS enquiries, (SELECT count(*)::int FROM contacts WHERE venue_id = $1) AS people,
      (SELECT count(*)::int FROM enquiry_status_history h JOIN enquiries e ON e.id = h.enquiry_id WHERE e.venue_id = $1) AS moves,
      (SELECT count(*)::int FROM guest_leads WHERE email LIKE '%-' || $2 || '@example.test') AS leads`, [bench.them.venueId, run])).rows[0];
  /** Holds what a press was answered to one refusal, after which nothing at all was written. */
  const refusedWith = async (plan: PlantedPlan, sends: () => Promise<Answered>, status: number, body: unknown): Promise<void> => {
    const before = [await everythingHeldOf(bench.pool, plan.id), await atTheVenue()];
    const answer = await sends();
    expect({ status: answer.statusCode, body: answer.json<unknown>() }).toEqual({ status, body });
    expect([await everythingHeldOf(bench.pool, plan.id), await atTheVenue()]).toEqual(before);
  };

  // --- What goes -------------------------------------------------------------

  it.each(["rigid-groups", "carried-keys", "event-details", "empty-document"] as const)("the venue has the enquiry and the version on screen, and the plan stays its maker's to change: %s", async (name) => whileItGoes(async () => {
    const plan = await drawn(storedPlan(name));
    const envelope = await bench.open(plan.id, as(MAKER, plan));
    expect([envelope.access.can.send, envelope.enquiry]).toEqual(["enquiry", null]);
    const copy = copyOf(envelope);
    const send = composeSend(copy, { name: "Autumn supper" });
    const answer = await press(plan, send, asked("Una Kilbride"));
    const data = went(answer);
    const now = new Date().toISOString();
    expect(answer.headers["idempotency-replay"]).toBe("false");
    expect(data.plan).toEqual({
      snapshot: { version: 1, revision: copy.revision, contentDigest: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown, frozenAt: now, created: true },
      sentAt: now, name: "Autumn supper", reviewStatus: "draft", replayed: false,
    });

    expect(await ofThisPlan(plan)).toMatchObject([{ id: data.enquiryId, key: send.key, guest_name: "TEST ONLY Una Kilbride", space_id: bench.them.hallId, state: "submitted", source: "planner" }]);
    const [version, ...others] = await versionsOf(bench.pool, plan.id);
    expect(others).toEqual([]);
    expect(version).toMatchObject({ version: 1, created_by: null });
    expect(version?.payload.config.name).toBe("Autumn supper");
    // The way from the sheet back to the plan, which is kept with it for good.
    expect(version?.payload["webViewUrl"]).toBe(`${process.env["FRONTEND_URL"] ?? "http://localhost"}/hallkeeper/${plan.id}`);
    const frozen = PlanSnapshotV1Schema.parse(version?.payload["plan"]);
    expect(frozen).toMatchObject({ cause: "enquiry", frozenBy: { userId: null, role: "visitor" }, contentDigest: data.plan.snapshot.contentDigest });
    // The document as they were given it, but for the notes: those stand in the sheet beside it, as after a send for review, and go on the day that notes go.
    const { plan: _frozen, ...sheet }: Readonly<Record<string, unknown>> = version?.payload ?? {};
    expect(JSON.stringify(frozen)).not.toContain(STORED_NOTE);
    expect(JSON.stringify(sheet).includes(STORED_NOTE)).toBe(JSON.stringify(copy.document).includes(STORED_NOTE));
    expect(frozen.document.room.pieces.map(({ id, positionX, positionY }) => [id, positionX, positionY])).toEqual(copy.document.room.pieces.map(({ id, positionX, positionY }) => [id, positionX, positionY]));
    expect(frozen.document.brief).toEqual(copy.document.brief);
    if (name === "event-details") expect(JSON.stringify(frozen)).toContain(STORED_EVENT);
    expect(await sendsOf(bench.pool, plan.id)).toMatchObject([{ send_key: send.key, kind: "enquiry", revision: copy.revision, snapshot_id: version?.id, version_created: true, sent_by: null }]);

    // Nobody was asked to decide anything, and the plan is open as before.
    expect(await movesOf(bench.pool, plan.id)).toEqual([]);
    const after = await bench.open(plan.id, as(MAKER, plan));
    expect(after).toMatchObject({ access: { mode: "edit", can: { send: "enquiry", withdraw: false } }, review: { status: "draft", sentAt: null, sentVersion: null }, enquiry: { sentAt: now, version: 1, savedSince: false, keyDigest: digestOfEnquiryKey(send.key) } });
    expect(after.digest).toBe(copy.digest);
    if (name === "empty-document") return;
    expect((await saved(plan, copyOf(after))).statusCode).toBe(200);
    expect((await bench.open(plan.id, as(MAKER, plan))).enquiry).toEqual({ sentAt: now, version: 1, savedSince: true, keyDigest: digestOfEnquiryKey(send.key) });
    // What they drew since is not in what the venue has, and a link says nothing of an enquiry.
    expect((await versionsOf(bench.pool, plan.id)).map(({ payload }) => payload["plan"])).toEqual([version?.payload["plan"]]);
    expect((await bench.open(plan.id, as(BY_LINK, plan)))).toMatchObject({ enquiry: null, access: { can: { send: null } } });
  }));

  it("the venue finds with it where the layout narrows a gangway, as with a plan that is sent for review", async () => whileItGoes(async () => {
    const plan = storedPlan("rigid-groups");
    // The table's edge 0.8 m from the wall with the doors.
    const pieces = plan.stored.room.pieces.map((piece) => ({ ...piece, positionZ: 5.295 - 0.915 - 0.8 }));
    const narrow = await drawn({ ...plan, stored: { ...plan.stored, room: { ...plan.stored.room, pieces } } });
    const savedAt = async (): Promise<unknown> => (await bench.pool.query("SELECT updated_at FROM configurations WHERE id = $1", [narrow.id])).rows;
    const before = await savedAt();
    went(await press(narrow, composeSend(await seenBy(narrow)), asked("Shona Ardlui")));
    // Nobody has changed the plan: it is kept no longer for it.
    expect(await savedAt()).toEqual(before);
    const [version] = await versionsOf(bench.pool, narrow.id);
    expect(version?.payload["gangwayReview"]).toEqual({ items: [expect.objectContaining({ gangway: "the door wall", sides: ["the door wall", "Top Table"], status: "open" })] });
    // The load that the planner reads says nothing of it: it is for the venue to say whether that will do.
    expect(JSON.stringify(await bench.open(narrow.id, as(MAKER, narrow)))).not.toContain("gangway");
  }));

  it("a second enquiry is a second one: with a plan nothing was changed in, of the version there is, and else of the next", async () => whileItGoes(async () => {
    const plan = await drawn();
    /** By which press the plan tells its maker that the last one went. */
    const last = async (): Promise<string | undefined> => (await bench.open(plan.id, as(MAKER, plan))).enquiry?.keyDigest;
    const [one, two] = [composeSend(await seenBy(plan)), composeSend(await seenBy(plan))];
    const first = went(await press(plan, one, asked("Bram Lochty")));
    expect(await last()).toBe(digestOfEnquiryKey(one.key));
    bench.nextMinute();
    const same = went(await press(plan, two, asked("Bram Lochty")));
    expect(await last()).toBe(digestOfEnquiryKey(two.key));
    // The first press asked for again moves nothing.
    bench.nextMinute();
    went(await press(plan, one, asked("Bram Lochty")));
    expect(await last()).toBe(digestOfEnquiryKey(two.key));
    expect(same.enquiryId).not.toBe(first.enquiryId);
    expect(same.plan.snapshot).toEqual({ ...first.plan.snapshot, created: false });
    expect((await saved(plan, await seenBy(plan))).statusCode).toBe(200);
    const next = went(await press(plan, composeSend(await seenBy(plan)), asked("Bram Lochty")));
    expect(next.plan.snapshot).toMatchObject({ version: 2, revision: 2, created: true });
    // The plan tells its maker of the last of them.
    expect((await bench.open(plan.id, as(MAKER, plan))).enquiry).toMatchObject({ version: 2, savedSince: false });
    expect((await versionsOf(bench.pool, plan.id)).map(({ version }) => version)).toEqual([1, 2]);
    expect((await ofThisPlan(plan)).map(({ id }) => id).sort()).toEqual([first, same, next].map(({ enquiryId }) => enquiryId).sort());
  }));

  it("a plan that nobody has named goes by its event, also when that has another name by the next one", async () => whileItGoes(async () => {
    const plan = await drawn(storedPlan("event-details"));
    const sends = async (name?: string): Promise<string> => {
      bench.nextMinute();
      const { plan: answered } = went(await press(plan, composeSend(await seenBy(plan), name === undefined ? {} : { name }), asked("Named After It")));
      const versions = await versionsOf(bench.pool, plan.id);
      expect(versions.at(-1)?.payload.config.name).toBe(answered.name);
      return answered.name;
    };
    const calls = async (title: string): Promise<void> => {
      const copy = await seenBy(plan), { brief } = copy.document;
      if (brief === null) throw new Error("This plan has an event");
      expect((await bench.send(plan.id, composeSave(copy, { ...copy.document, brief: { ...brief, title } }), as(MAKER, plan))).statusCode).toBe(200);
    };
    expect(await sends()).toBe(UNNAMED);
    expect(await sends(STORED_EVENT)).toBe(STORED_EVENT);
    await calls("Spring dinner");
    expect(await sends("Spring dinner")).toBe("Spring dinner");
    // One name of its event that went two versions ago is still no name that somebody chose.
    await named(plan, STORED_EVENT);
    expect(await sends("Spring dinner")).toBe("Spring dinner");
  }));

  it("a name that somebody gave the plan stays, whatever its event is called", async () => whileItGoes(async () => {
    const other = await drawn(storedPlan("event-details"));
    went(await press(other, composeSend(await seenBy(other), { name: STORED_EVENT }), asked("Another Plan")));
    // The second is what the event of that other plan is called, which says nothing of this one.
    for (const name of ["The one by the window", STORED_EVENT]) {
      const plan = await drawn(storedPlan("event-details"));
      await named(plan, name);
      const { plan: answered } = went(await press(plan, composeSend(await seenBy(plan), { name: "Spring dinner" }), asked("Own Name")));
      expect(answered.name).toBe(name);
      expect((await versionsOf(bench.pool, plan.id)).map(({ payload }) => payload.config.name)).toEqual([name]);
    }
  }));

  it("an enquiry that brings no version is kept as ever, and says nothing of one", async () => whileItGoes(async () => {
    const plan = await drawn();
    const answer = await bench.server.inject({ method: "POST", url: "/public/enquiries", headers: { ...as(MAKER, plan), [PLAN_SEND_KEY_HEADER]: randomUUID() }, payload: { configurationId: plan.id, ...asked("Plain Words") } });
    expect(answer.statusCode, answer.body).toBe(201);
    expect(answer.json<{ data: object }>().data).toEqual({ enquiryId: expect.any(String) as unknown, message: KEPT });
    expect([await versionsOf(bench.pool, plan.id), await sendsOf(bench.pool, plan.id)]).toEqual([[], []]);
    expect((await bench.open(plan.id, as(MAKER, plan))).enquiry).toBeNull();
  }));

  it("once the plan has an account it is sent for review as any other, and the venue still has what came with the enquiry", async () => whileItGoes(async () => {
    const plan = await drawn(), send = composeSend(await seenBy(plan)), words = asked("Orla Fenwick");
    went(await press(plan, send, words));
    await bench.db.update(schema.configurations).set({ userId: bench.them.readers.owner.id, isPublicPreview: false }).where(eq(schema.configurations.id, plan.id));
    expect(await bench.open(plan.id, as(OWNER, plan))).toMatchObject({ access: { can: { send: "review" } }, enquiry: { version: 1, savedSince: false }, review: { sentVersion: null } });
    // Whoever never heard that it went and presses again is told that there is no such plan: that is no word on what they sent.
    expect((await press(plan, send, words)).statusCode).toBe(404);
    expect(await ofThisPlan(plan)).toHaveLength(1);
    bench.nextMinute();
    const review = sentAnswer(await sendPlan(bench.server, plan.id, composeSend(await seenBy(plan, OWNER)), as(OWNER, plan)));
    expect(review).toMatchObject({ snapshot: { version: 1, created: false }, reviewStatus: "submitted" });
    expect((await sendsOf(bench.pool, plan.id)).map(({ kind }) => kind)).toEqual(["enquiry", "review"]);
    expect(await bench.open(plan.id, as(OWNER, plan))).toMatchObject({ enquiry: { version: 1 }, review: { status: "submitted", sentVersion: 1 } });
  }));

  it("a plan that was sent for review alone says nothing of an enquiry", async () => whileItGoes(async () => {
    const plan = await bench.plant(storedPlan("rigid-groups"), { ownerId: bench.them.readers.owner.id });
    sentAnswer(await sendPlan(bench.server, plan.id, composeSend(await seenBy(plan, OWNER)), as(OWNER, plan)));
    for (const asker of [OWNER, ADMIN]) expect(await bench.open(plan.id, as(asker, plan))).toMatchObject({ enquiry: null, review: { status: "submitted", sentVersion: 1 } });
  }));

  // --- The same press, again -------------------------------------------------

  it("a press whose answer was lost is answered with what it made, whatever has happened since", async () => whileItGoes(async () => {
    const plan = await drawn(storedPlan("rigid-groups"), { spaceId: bench.them.hallId });
    const send = composeSend(await seenBy(plan), { name: "Autumn supper" });
    const words = asked("Isla Corran");
    const first = went(await press(plan, send, words));
    expect((await saved(plan, await seenBy(plan))).statusCode).toBe(200);
    // Its ten for this hour are taken by others of its own, and the room is taken out of use.
    for (let n = 1; n < AN_HOUR; n += 1) {
      bench.nextMinute();
      went(await press(plan, composeSend(await seenBy(plan)), words));
    }
    bench.nextMinute();
    expect((await press(plan, composeSend(await seenBy(plan)), words)).statusCode).toBe(429);
    await bench.db.update(schema.spaces).set({ deletedAt: new Date() }).where(eq(schema.spaces.id, bench.them.hallId));
    try {
      const before = [await everythingHeldOf(bench.pool, plan.id), await atTheVenue()];
      const again = await press(plan, send, words);
      expect(again.headers["idempotency-replay"]).toBe("true");
      expect(went(again)).toEqual({ ...first, plan: { ...first.plan, replayed: true } });
      expect([await everythingHeldOf(bench.pool, plan.id), await atTheVenue()]).toEqual(before);
    } finally {
      await bench.db.update(schema.spaces).set({ deletedAt: null }).where(eq(schema.spaces.id, bench.them.hallId));
    }
  }));

  it("two of one press at the same moment are one enquiry and one version, and both are told so", async () => whileItGoes(async () => {
    for (let turn = 0; turn < 4; turn += 1) {
      const plan = await drawn();
      const send = composeSend(await seenBy(plan)), words = asked(`Twice ${String(turn)}`);
      const both = (await Promise.all([press(plan, send, words), press(plan, send, words)])).map(went);
      expect(both.map(({ plan: { replayed } }) => replayed).sort()).toEqual([false, true]);
      expect(new Set(both.map(({ enquiryId }) => enquiryId)).size).toBe(1);
      expect([(await ofThisPlan(plan)).length, (await versionsOf(bench.pool, plan.id)).length, (await sendsOf(bench.pool, plan.id)).length]).toEqual([1, 1, 1]);
      // Whoever answers enquiries is told once.
      const { rows: told } = await bench.pool.query<{ times: number }>(
        "SELECT count(*)::int AS times FROM event_plan_notifications WHERE venue_id = $1 AND body LIKE $2 GROUP BY recipient_user_id, audience_role", [bench.them.venueId, `%${String(words["name"])} %`]);
      expect(told.length).toBeGreaterThan(0);
      expect(told.every(({ times }) => times === 1)).toBe(true);
    }
  }));

  it("beside a save, what goes is one version whole: the one they saw, or none and no enquiry", async () => whileItGoes(async () => {
    for (let turn = 0; turn < 4; turn += 1) {
      const plan = await drawn();
      const copy = await seenBy(plan), send = composeSend(copy);
      const [sent, save] = await Promise.all([press(plan, send, asked(`Beside ${String(turn)}`)), saved(plan, copy)]);
      expect(save.statusCode).toBe(200);
      const versions = await versionsOf(bench.pool, plan.id);
      if (sent.statusCode === 201) {
        const frozen = PlanSnapshotV1Schema.parse(versions[0]?.payload["plan"]);
        expect(frozen.document.room.pieces.map(({ positionX }) => positionX)).toEqual(copy.document.room.pieces.map(({ positionX }) => positionX));
        expect([versions.length, (await ofThisPlan(plan)).length]).toEqual([1, 1]);
      } else {
        expect([sent.statusCode, sent.json()]).toEqual([409, moved(1, 2)]);
        expect([versions, await ofThisPlan(plan)]).toEqual([[], []]);
      }
    }
  }));

  // --- What does not go -----------------------------------------------------

  it("a key is one press: with other words, of another version, of another plan or of an enquiry without one, it sends nothing", async () => whileItGoes(async () => {
    const plan = await drawn(), other = await drawn(), plain = await drawn();
    const send = composeSend(await seenBy(plan)), words = asked("Ewan Strone");
    went(await press(plan, send, words));
    await refusedWith(plan, () => press(plan, send, { ...words, message: "TEST ONLY for 120 people" }), 409, KEY_REUSED);
    expect((await saved(plan, await seenBy(plan))).statusCode).toBe(200);
    const next = composeSend(await seenBy(plan));
    await refusedWith(plan, () => press(plan, { ...next, key: send.key }, words), 409, KEY_REUSED);
    await refusedWith(other, async () => press(other, { ...composeSend(await seenBy(other)), key: send.key }, words), 409, KEY_REUSED);
    const key = randomUUID();
    const kept = await bench.server.inject({ method: "POST", url: "/public/enquiries", headers: { ...as(MAKER, plain), [PLAN_SEND_KEY_HEADER]: key }, payload: { configurationId: plain.id, ...words } });
    expect(kept.statusCode, kept.body).toBe(201);
    await refusedWith(plain, async () => press(plain, { ...composeSend(await seenBy(plain)), key }, words), 409, KEY_REUSED);
    // Nor is what somebody sent for review answered as an enquiry's, not even where an enquiry went without the plan under the same key.
    const reviewed = randomUUID(), [version] = await versionsOf(bench.pool, plan.id), again = composeSend(await seenBy(plan));
    await bench.pool.query(
      "INSERT INTO plan_sends (configuration_id, send_key, kind, revision, snapshot_id, version_created, sent_by, sent_at) VALUES ($1, $2, 'review', $3, $4, false, $5, now())",
      [plan.id, reviewed, again.body.revision, version?.id, bench.them.readers.owner.id]);
    await refusedWith(plan, () => press(plan, { ...again, key: reviewed }, words), 409, KEY_REUSED);
    const alone = await bench.server.inject({ method: "POST", url: "/public/enquiries", headers: { ...as(MAKER, plan), [PLAN_SEND_KEY_HEADER]: reviewed }, payload: { configurationId: plan.id, ...words } });
    expect(alone.statusCode, alone.body).toBe(201);
    await refusedWith(plan, () => press(plan, { ...again, key: reviewed }, words), 409, KEY_REUSED);
  }));

  it("without a key, or without the plan, a version is not taken for one that went", async () => whileItGoes(async () => {
    const plan = await drawn();
    const { body } = composeSend(await seenBy(plan));
    const without = (headers: Record<string, string>, payload: object): Promise<Answered> => bench.server.inject({ method: "POST", url: "/public/enquiries", headers: { ...as(MAKER, plan), ...headers }, payload });
    const keys: readonly Record<string, string>[] = [{}, { [PLAN_SEND_KEY_HEADER]: "the first one" }];
    for (const headers of keys) {
      await refusedWith(plan, () => without(headers, { configurationId: plan.id, ...asked("No Key"), plan: body }), 400,
        { error: "Validation failed", code: "VALIDATION_ERROR", details: [{ path: ["idempotency-key"], message: "Idempotency-Key must be a uuid" }] });
    }
    await refusedWith(plan, () => without({ [PLAN_SEND_KEY_HEADER]: randomUUID() }, { venueSlug: "trades-hall-glasgow", ...asked("No Plan"), plan: body }), 400,
      expect.objectContaining({ code: "VALIDATION_ERROR" }));
  }));

  it("only the browser that drew the plan sends it, and a plan that is somebody's takes no enquiry", async () => whileItGoes(async () => {
    const plan = await drawn();
    const send = composeSend(await seenBy(plan));
    for (const asker of [BY_LINK, ANOTHER_MAKER, OWNER, ADMIN]) await refusedWith(plan, () => press(plan, send, asked("Not Theirs"), asker), 403, FORBIDDEN);
    const owned = await bench.plant(storedPlan("rigid-groups"), { ownerId: bench.them.readers.owner.id });
    await refusedWith(owned, async () => press(owned, composeSend(await seenBy(owned, OWNER)), asked("Not Theirs"), OWNER), 404, { error: "Configuration not found", code: "NOT_FOUND" });
  }));

  it("a plan that is no longer what they saw does not go, and neither does the enquiry; none of it counts against them", async () => whileItGoes(async () => {
    const plan = await drawn(storedPlan("carried-keys"));
    const copy = await seenBy(plan), send = composeSend(copy), words = asked("Rhona Skelbo");
    await refusedWith(plan, () => press(plan, composeSend(copy, { digest: "0".repeat(64) }), words), 409, moved(1, 1));
    // The plan as a link shows it, without its notes, is not the one its maker has on screen.
    await refusedWith(plan, async () => press(plan, composeSend(await seenBy(plan, BY_LINK)), words), 409, moved(1, 1));
    await refusedWith(plan, () => press(plan, composeSend(copy, { removals: 0 }), words), 409,
      { error: "Words were removed from this plan for privacy, so it was not sent.", code: "WORDS_REMOVED", details: { removals: 1, notesRemovedAt: expect.any(Number) as unknown } });
    expect((await saved(plan, copy)).statusCode).toBe(200);
    for (let n = 0; n < AN_HOUR; n += 1) {
      bench.nextMinute();
      await refusedWith(plan, () => press(plan, send, words), 409, moved(1, 2));
    }
    went(await press(plan, composeSend(await seenBy(plan)), words));
  }));

  it("while sending is shut nothing goes and the plan says so, and a press that went before is still answered", async () => whileItGoes(async () => {
    const plan = await drawn();
    const before = composeSend(await seenBy(plan)), words = asked("Struan Alder");
    const first = went(await press(plan, before, words));
    await setSending(bench.pool, "closed");
    try {
      expect((await bench.open(plan.id, as(MAKER, plan))).access.can.send).toBeNull();
      await refusedWith(plan, async () => press(plan, composeSend(await seenBy(plan)), words), 409, NOT_OPEN);
      expect(went(await press(plan, before, words)).plan).toEqual({ ...first.plan, replayed: true });
    } finally {
      await setSending(bench.pool, "open");
    }
  }));

  it("a venue that takes no enquiries is offered none: the plan says so, and the route the same", async () => whileItGoes(async () => {
    const plan = await drawn();
    const send = composeSend(await seenBy(plan));
    const asItWas = process.env["TWIN_PUBLIC_VENUE_SLUGS"];
    process.env["TWIN_PUBLIC_VENUE_SLUGS"] = "another-hall";
    try {
      expect((await bench.open(plan.id, as(MAKER, plan))).access.can.send).toBeNull();
      await refusedWith(plan, () => press(plan, send, asked("Closed Door")), 404, { error: "Venue not found", code: "NOT_FOUND" });
    } finally {
      if (asItWas === undefined) delete process.env["TWIN_PUBLIC_VENUE_SLUGS"];
      else process.env["TWIN_PUBLIC_VENUE_SLUGS"] = asItWas;
    }
    // On the list, and gone from the platform.
    await bench.db.update(schema.venues).set({ deletedAt: new Date() }).where(eq(schema.venues.id, bench.them.venueId));
    try {
      expect((await bench.open(plan.id, as(MAKER, plan))).access.can.send).toBeNull();
      await refusedWith(plan, () => press(plan, send, asked("Closed Door")), 404, { error: "Configuration not found", code: "NOT_FOUND" });
    } finally {
      await bench.db.update(schema.venues).set({ deletedAt: null }).where(eq(schema.venues.id, bench.them.venueId));
    }
    went(await press(plan, send, asked("Closed Door")));
  }));

  it("the key taken by another enquiry between the asking and the writing: no version is kept, and the other stands alone", async () => whileItGoes(async () => {
    const plan = await drawn(), other = await drawn();
    const send = composeSend(await seenBy(plan)), words = asked("Same Moment");
    const { keptEnquiry: reads } = await vi.importActual<typeof EnquirySendKey>("../services/enquiry-send-key.js");
    // Asked twice in one press: before the plan is held, and once it is. The other arrives just after the second.
    vi.mocked(keptEnquiry).mockImplementationOnce(reads).mockImplementationOnce(async (...asks) => {
      const none = await reads(...asks);
      const plain = await bench.server.inject({ method: "POST", url: "/public/enquiries", headers: { ...as(MAKER, other), [PLAN_SEND_KEY_HEADER]: send.key }, payload: { configurationId: other.id, ...words } });
      expect(plain.statusCode, plain.body.slice(0, 300)).toBe(201);
      return none;
    });
    const answer = await press(plan, send, words);
    expect({ status: answer.statusCode, body: answer.json<unknown>() }).toEqual({ status: 409, body: KEY_REUSED });
    expect([await ofThisPlan(plan), await versionsOf(bench.pool, plan.id), await sendsOf(bench.pool, plan.id)]).toEqual([[], [], []]);
    expect(await ofThisPlan(other)).toMatchObject([{ key: send.key }]);
  }));

  it("the venue's desk is told of each enquiry which version came with it and whether the layout was changed since, and the guest's own reading is not", async () => whileItGoes(async () => {
    const plan = await drawn(), plain = await drawn();
    const first = went(await press(plan, composeSend(await seenBy(plan)), asked("Desk Guest")));
    expect((await saved(plan, await seenBy(plan))).statusCode).toBe(200);
    bench.nextMinute();
    const second = went(await press(plan, composeSend(await seenBy(plan)), asked("Desk Guest")));
    const kept = await bench.server.inject({ method: "POST", url: "/public/enquiries", headers: { ...as(MAKER, plain), [PLAN_SEND_KEY_HEADER]: randomUUID() }, payload: { configurationId: plain.id, ...asked("Desk Guest") } });
    const third = kept.json<{ data: { enquiryId: string } }>().data.enquiryId;
    const read = async (id: string, headers: Record<string, string>): Promise<unknown> => {
      const answer = await bench.server.inject({ method: "GET", url: `/enquiries/${id}`, headers });
      expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200);
      return answer.json<{ data: { planSent?: unknown } }>().data.planSent;
    };
    const desk = as(ADMIN, plan);
    expect(await read(first.enquiryId, desk)).toEqual({ version: 1, sentAt: first.plan.sentAt, savedSince: true });
    expect(await read(second.enquiryId, desk)).toEqual({ version: 2, sentAt: second.plan.sentAt, savedSince: false });
    expect(await read(third, desk)).toBeUndefined();
    const list = await bench.server.inject({ method: "GET", url: "/enquiries?order=created_desc&limit=100", headers: desk });
    const rows = list.json<{ data: { id: string; planSent?: { version: number }; idempotencyKey?: unknown }[] }>().data;
    expect([first.enquiryId, second.enquiryId, third].map((id) => rows.find((row) => row.id === id)?.planSent?.version)).toEqual([1, 2, undefined]);
    expect(rows.some((row) => "idempotencyKey" in row)).toBe(false);
    // Where it cannot be read, the desk has its enquiries all the same.
    const asRead = async (): Promise<unknown> => {
      const answer = await bench.server.inject({ method: "GET", url: "/enquiries?order=created_desc&limit=100", headers: desk });
      return [answer.statusCode, answer.json<{ data: { id: string; planSent?: unknown }[] }>().data.map((row) => [row.id, row.planSent])];
    };
    vi.mocked(plansSentWith).mockRejectedValueOnce(new Error("TEST ONLY the disk is full"));
    expect(await asRead()).toEqual([200, rows.map(({ id }) => [id, undefined])]);
    expect(bench.lines.some((line) => line.includes("enquiry.plans_unread"))).toBe(true);
    // Of a layout that was removed nobody says that it is as it was.
    await bench.db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, plan.id));
    expect(await read(second.enquiryId, desk)).toBeUndefined();
    await bench.db.update(schema.configurations).set({ deletedAt: null }).where(eq(schema.configurations.id, plan.id));
    // Somebody whose own enquiry it is by now reads it as before.
    await bench.pool.query("UPDATE enquiries SET user_id = $2 WHERE id = $1", [first.enquiryId, bench.them.readers.owner.id]);
    expect(await read(first.enquiryId, as(OWNER, plan))).toBeUndefined();
  }));

  /** What the venue's desk is given to draw. */
  const drawnFor = async (id: string, headers: Record<string, string>): Promise<{ readonly status: number; readonly body: { readonly data?: EnquiryPlan; readonly code?: string }; readonly text: string }> => {
    const answer = await bench.server.inject({ method: "GET", url: `/enquiries/${id}/plan`, headers });
    return { status: answer.statusCode, body: answer.json(), text: answer.body };
  };
  const standsAt = (plan: EnquiryPlan | undefined): readonly unknown[] => (EnquiryPlanSchema.parse(plan).drawing?.floorPlan?.objects ?? []).map(({ objectId, x, z }) => [objectId, x, z]);

  it("the desk draws for each enquiry the version that came with it, whatever was drawn, sent or approved since", async () => whileItGoes(async () => {
    const plan = await drawn(storedPlan("rigid-groups")), desk = as(ADMIN, plan);
    const before = await seenBy(plan);
    const first = went(await press(plan, composeSend(before), asked("Drawn Guest")));
    expect((await saved(plan, before)).statusCode).toBe(200);
    bench.nextMinute();
    const second = went(await press(plan, composeSend(await seenBy(plan)), asked("Drawn Guest")));
    expect((await saved(plan, await seenBy(plan))).statusCode).toBe(200);
    const [one, two] = [await drawnFor(first.enquiryId, desk), await drawnFor(second.enquiryId, desk)];
    expect([one.status, two.status]).toEqual([200, 200]);
    expect([one.body.data, two.body.data].map((sent) => [sent?.version, sent?.sentAt])).toEqual([[1, first.plan.sentAt], [2, second.plan.sentAt]]);
    // Every piece of the version that came, where it stood then, and the second is not the first.
    const versions = (await versionsOf(bench.pool, plan.id)).map(({ payload }) => HallkeeperSheetV2Schema.parse(payload));
    expect(versions[0]?.floorPlan?.objects).toHaveLength(before.document.room.pieces.length);
    expect([standsAt(one.body.data), standsAt(two.body.data)]).toEqual(versions.map((sheet) => (sheet.floorPlan?.objects ?? []).map(({ objectId, x, z }) => [objectId, x, z])));
    expect(standsAt(one.body.data)).not.toEqual(standsAt(two.body.data));
    expect(one.body.data?.drawing).toMatchObject({ room: versions[0]?.space.name, items: versions[0]?.totals.entries.map(({ name, category, qty }) => ({ name, category, qty })) });
    // The venue sends the plan on for review itself: that is a version of its own, and each enquiry brought what it brought.
    expect(sentAnswer(await sendPlan(bench.server, plan.id, composeSend(await seenBy(plan, ADMIN)), desk)).snapshot.version).toBe(3);
    expect((await drawnFor(second.enquiryId, desk)).text).toBe(two.text);
    expect((await drawnFor(first.enquiryId, desk)).text).toBe(one.text);
  }));

  it("what anybody wrote stays out of the drawing: no note, no table's name, and nothing of the event", async () => whileItGoes(async () => {
    for (const [name, words] of [["carried-keys", STORED_NOTE], ["event-details", STORED_EVENT], ["stack-of-ten", "CANARYLABEL"]] as const) {
      const plan = await drawn(storedPlan(name));
      const { enquiryId } = went(await press(plan, composeSend(await seenBy(plan), { name: "The Kilbride supper" }), asked("Quiet Guest")));
      const sheet = JSON.stringify((await versionsOf(bench.pool, plan.id))[0]?.payload);
      const told = await drawnFor(enquiryId, as(ADMIN, plan));
      expect(told.status).toBe(200);
      expect(standsAt(told.body.data).length).toBeGreaterThan(0);
      // The version itself holds these, or this would show nothing.
      expect(sheet).toContain(words);
      for (const word of [STORED_NOTE, STORED_EVENT, "CANARY", "The Kilbride supper", "Quiet Guest", "\"note\"", "\"label\"", "\"brief\""]) expect(told.text, `${name}: ${word}`).not.toContain(word);
    }
  }));

  it("it is for the venue that answers the enquiry, and for nobody else", async () => whileItGoes(async () => {
    const plan = await drawn();
    const { enquiryId } = went(await press(plan, composeSend(await seenBy(plan)), asked("Private Guest")));
    await bench.pool.query("UPDATE enquiries SET user_id = $2 WHERE id = $1", [enquiryId, bench.them.readers.owner.id]);
    const asks = async (asker: PlanAsker): Promise<unknown> => {
      const { status, body } = await drawnFor(enquiryId, as(asker, plan));
      return status === 200 ? 200 : [status, body.code];
    };
    const { "its maker": maker, "a link": link, "somebody signed in": stranger, "the owner": customer, "another venue's staff": otherStaff, "another venue's admin": otherAdmin, ...others } = PLAN_ASKERS;
    for (const asker of [maker, link]) expect(await asks(asker)).toEqual([401, expect.any(String)]);
    // Whoever sent it has the plan itself: what the venue keeps of it is the venue's to read.
    for (const asker of [stranger, customer, otherStaff, otherAdmin]) expect(await asks(asker)).toEqual([403, "FORBIDDEN"]);
    for (const name of ["the venue's admin", "the venue's manager", "the venue's staff", "the venue's hallkeeper", "the venue's sales", "a platform administrator"] as const) expect(await asks(others[name]), name).toBe(200);
    expect(await drawnFor("not-an-id", as(ADMIN, plan))).toMatchObject({ status: 400, body: { code: "VALIDATION_ERROR" } });
    expect(await drawnFor(randomUUID(), as(ADMIN, plan))).toMatchObject({ status: 404, body: { code: "NOT_FOUND" } });
  }));

  it("where no version came, or the plan was removed, there is nothing to draw; and one that can't be read is known to have come", async () => whileItGoes(async () => {
    const plan = await drawn(), plain = await drawn(), desk = as(ADMIN, plan);
    const { enquiryId, plan: sent } = went(await press(plan, composeSend(await seenBy(plan)), asked("Gone Guest")));
    const kept = await bench.server.inject({ method: "POST", url: "/public/enquiries", headers: { ...as(MAKER, plain), [PLAN_SEND_KEY_HEADER]: randomUUID() }, payload: { configurationId: plain.id, ...asked("Gone Guest") } });
    const nothing = { status: 404, body: { error: "No layout came with this enquiry, or it was removed since", code: "NO_LAYOUT_SENT" } };
    expect(await drawnFor(kept.json<{ data: { enquiryId: string } }>().data.enquiryId, desk)).toMatchObject(nothing);
    await bench.db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, plan.id));
    expect(await drawnFor(enquiryId, desk)).toMatchObject(nothing);
    await bench.db.update(schema.configurations).set({ deletedAt: null }).where(eq(schema.configurations.id, plan.id));
    await bench.pool.query("UPDATE configuration_sheet_snapshots SET payload = '{}'::jsonb WHERE configuration_id = $1", [plan.id]);
    expect((await drawnFor(enquiryId, desk)).body).toEqual({ data: { version: 1, sentAt: sent.sentAt, drawing: null } });
  }));

  it.each(["submitted", "under_review", "approved", "archived"])("a plan that the venue has for review takes no other version: %s", async (review) => whileItGoes(async () => {
    const plan = await drawn(storedPlan("rigid-groups"), { review });
    const at = "2026-12-20T10:00:00.000Z";
    await bench.pool.query("UPDATE configurations SET submitted_at = $2 WHERE id = $1", [plan.id, at]);
    const envelope = await bench.open(plan.id, as(MAKER, plan));
    expect(envelope.access.can.send).toBeNull();
    await refusedWith(plan, () => press(plan, composeSend(copyOf(envelope)), asked("With Them")), 409,
      { error: `Cannot submit from state '${review}'`, code: "INVALID_TRANSITION", currentStatus: review, details: { sentAt: at } });
  }));

  it("where the version cannot be written the enquiry is not kept either, and the same press goes once it can", async () => whileItGoes(async () => {
    const plan = await drawn();
    const send = composeSend(await seenBy(plan), { name: "Autumn supper" }), words = asked("Half Way");
    for (const [error, status, body] of [
      [new Error("TEST ONLY the disk is full"), 500, expect.anything() as unknown],
      [Object.assign(new Error("TEST ONLY deadlock detected"), { code: "40P01" }), 409, RETRY],
    ] as const) {
      for (let n = 0; n < AN_HOUR; n += 1) {
        bench.nextMinute();
        vi.mocked(createSnapshot).mockRejectedValueOnce(error);
        await refusedWith(plan, () => press(plan, send, words), status, body);
      }
    }
    expect(went(await press(plan, send, words)).plan).toMatchObject({ name: "Autumn supper", replayed: false });
    // What was wrong is in the log, and whose plan it was is not.
    const lines = bench.lines.filter((line) => line.includes("enquiry.plan_retry"));
    expect(lines).toHaveLength(AN_HOUR);
    for (const line of lines) for (const word of [plan.id, "Half Way", String(words["email"])]) expect(line).not.toContain(word);
  }));

  // --- What is kept of people -----------------------------------------------

  it("whoever sent it and is erased is taken out of the version too, wherever they are named in it", async () => whileItGoes(async () => {
    const name = "Catriona Balgray";
    const table = storedPlan("event-details");
    const pieces = table.stored.room.pieces.map((piece, n) => (n === 0 ? { ...piece, label: `Table for ${name}` } : piece));
    const brief = table.stored.brief === null ? null : { ...table.stored.brief, title: `${name} at forty` };
    const plan = await drawn({ ...table, stored: { ...table.stored, brief, room: { ...table.stored.room, pieces } } });
    went(await press(plan, composeSend(await seenBy(plan), { name: `Dinner for ${name}` }), { ...asked("x"), name, email: `test-only-balgray-${run}@example.test` }));
    expect(JSON.stringify((await versionsOf(bench.pool, plan.id))[0]?.payload["plan"])).toContain("Balgray");
    const [enquiry] = await ofThisPlan(plan);
    const erased = await bench.server.inject({ method: "POST", url: `/people/${enquiry?.contact_id ?? ""}/erase`, headers: as(ADMIN, plan), payload: {} });
    expect(erased.statusCode, erased.body.slice(0, 500)).toBe(200);
    expect(await everythingHeldOf(bench.pool, plan.id)).not.toContain("Balgray");
    // The version is still that version, and the screen that holds the name can send nothing back.
    const frozen = PlanSnapshotV1Schema.parse((await versionsOf(bench.pool, plan.id))[0]?.payload["plan"]);
    expect(frozen.document.brief?.title).toBe("Erased at forty");
    expect((await bench.open(plan.id, as(MAKER, plan))).plan.removals).toBe(2);
  }));

  // --- Once the enquiry is gone ----------------------------------------------

  /** These enquiries are removed, as an erasure or their 24 months remove them. */
  const goes = async (...enquiryIds: readonly string[]): Promise<void> => {
    await bench.pool.query("DELETE FROM guest_leads WHERE first_enquiry_id = ANY($1)", [enquiryIds]);
    await bench.pool.query("DELETE FROM enquiries WHERE id = ANY($1)", [enquiryIds]);
  };
  const night = (options: { readonly lockTimeoutMs?: number } = {}): Promise<EnquiryVersionsPass> => removeVersionsOfGoneEnquiries(bench.db as never, options);
  const NOTHING: EnquiryVersionsPass = { versions: 0, failed: 0, failedStates: [] };
  const becomesTheOwners = async (plan: PlantedPlan): Promise<void> => {
    await bench.db.update(schema.configurations).set({ userId: bench.them.readers.owner.id, isPublicPreview: false }).where(eq(schema.configurations.id, plan.id));
  };

  it("a plan that is somebody's by now is left as it is without the version, the night after whoever asked was erased", async () => whileItGoes(async () => {
    const plan = await drawn(storedPlan("event-details"));
    went(await press(plan, composeSend(await seenBy(plan)), asked("Isla Renfrew")));
    await becomesTheOwners(plan);
    expect(await night()).toEqual(NOTHING);
    expect(await versionsOf(bench.pool, plan.id)).toHaveLength(1);

    const [enquiry] = await ofThisPlan(plan);
    const erased = await bench.server.inject({ method: "POST", url: `/people/${enquiry?.contact_id ?? ""}/erase`, headers: as(ADMIN, plan), payload: {} });
    expect(erased.statusCode, erased.body.slice(0, 500)).toBe(200);
    expect(await ofThisPlan(plan)).toEqual([]);
    const before = await bench.open(plan.id, as(OWNER, plan));
    expect(before.enquiry).toMatchObject({ version: 1 });
    expect(await night()).toEqual({ ...NOTHING, versions: 1 });
    expect([await versionsOf(bench.pool, plan.id), await sendsOf(bench.pool, plan.id)]).toEqual([[], []]);
    expect(await bench.open(plan.id, as(OWNER, plan))).toEqual({ ...before, enquiry: null });
    expect(await night()).toEqual(NOTHING);
    // It is sent for review as any other, and what goes is its first version.
    bench.nextMinute();
    expect(sentAnswer(await sendPlan(bench.server, plan.id, composeSend(await seenBy(plan, OWNER)), as(OWNER, plan)))).toMatchObject({ snapshot: { version: 1, created: true } });
    expect(await night()).toEqual(NOTHING);
  }));

  it("of two enquiries about one plan, each version goes with its own, and one that both brought with the last", async () => whileItGoes(async () => {
    const plan = await drawn();
    const first = went(await press(plan, composeSend(await seenBy(plan)), asked("Bram Lochty")));
    const same = went(await press(plan, composeSend(await seenBy(plan)), asked("Bram Lochty")));
    expect((await saved(plan, await seenBy(plan))).statusCode).toBe(200);
    const next = went(await press(plan, composeSend(await seenBy(plan)), asked("Bram Lochty")));
    const left = async (): Promise<readonly unknown[]> => {
      const pass = await night();
      return [pass.versions, (await versionsOf(bench.pool, plan.id)).map(({ version }) => version), (await sendsOf(bench.pool, plan.id)).length];
    };
    await goes(first.enquiryId);
    expect(await left()).toEqual([0, [1, 2], 2]);
    await goes(same.enquiryId);
    expect(await left()).toEqual([1, [2], 1]);
    await goes(next.enquiryId);
    expect(await left()).toEqual([1, [], 0]);
  }));

  it("a version that has another use by now stays: it is the venue's own record", async () => whileItGoes(async () => {
    type Version = Awaited<ReturnType<typeof versionsOf>>[number];
    const packOf = async (planId: string, version: Pick<Version, "id" | "source_hash">): Promise<string> => {
      const [pack] = await bench.db.insert(schema.handoffPacks).values({ configId: planId, snapshotId: version.id, snapshotHash: version.source_hash,
        sourceLabel: "TEST ONLY pack", summary: "TEST ONLY pack" }).returning({ id: schema.handoffPacks.id });
      if (pack === undefined) throw new Error("The pack was not made");
      return pack.id;
    };
    const uses: Readonly<Record<string, (planId: string, version: Version) => Promise<unknown>>> = {
      "none": () => Promise.resolve(),
      "approved": (_planId, version) => bench.pool.query("UPDATE configuration_sheet_snapshots SET approved_at = now(), approved_by = $2 WHERE id = $1", [version.id, bench.them.readers.owner.id]),
      "also for review": (planId, version) => bench.pool.query(
        "INSERT INTO plan_sends (configuration_id, send_key, kind, revision, snapshot_id, version_created, sent_by, sent_at) VALUES ($1, $2, 'review', 1, $3, false, $4, now())",
        [planId, randomUUID(), version.id, bench.them.readers.owner.id]),
      "a handoff pack": packOf,
      "an evidence pack": (planId, version) => bench.db.insert(schema.evidencePacks).values({ configId: planId, snapshotId: version.id, snapshotHash: version.source_hash, payloadHash: "e".repeat(64), payload: {} }),
      "a comparison": async (planId, version) => {
        const [later] = await bench.db.insert(schema.configurationSheetSnapshots).values({ configurationId: planId, version: 2, payload: { fixture: "TEST ONLY" }, sourceHash: "c".repeat(64), createdBy: null })
          .returning({ id: schema.configurationSheetSnapshots.id });
        if (later === undefined) throw new Error("The later version was not made");
        const pack = await packOf(planId, { id: later.id, source_hash: "c".repeat(64) });
        await bench.db.insert(schema.snapshotDiffs).values({ handoffPackId: pack, previousSnapshotHash: version.source_hash, currentSnapshotHash: "c".repeat(64), summary: "TEST ONLY comparison", payload: {} });
      },
    };
    const made: { readonly use: string; readonly plan: PlantedPlan; readonly version: Version }[] = [];
    for (const [use, takes] of Object.entries(uses)) {
      const plan = await drawn();
      const { enquiryId } = went(await press(plan, composeSend(await seenBy(plan)), asked("Of Use Later")));
      await becomesTheOwners(plan);
      const [version] = await versionsOf(bench.pool, plan.id);
      if (version === undefined) throw new Error("No version went");
      await takes(plan.id, version);
      await goes(enquiryId);
      made.push({ use, plan, version });
    }
    expect(await night()).toEqual({ ...NOTHING, versions: 1 });
    const kept: string[] = [];
    for (const { use, plan, version } of made) {
      if ((await versionsOf(bench.pool, plan.id)).some(({ id }) => id === version.id)) kept.push(use);
      // What says that it came with an enquiry goes with the enquiry, whatever becomes of the version.
      expect((await sendsOf(bench.pool, plan.id)).map(({ kind }) => kind), use).toEqual(use === "also for review" ? ["review"] : []);
    }
    expect(kept).toEqual(Object.keys(uses).filter((use) => use !== "none"));
    expect(await night()).toEqual(NOTHING);
  }));

  it("a plan that somebody holds is left for the next night, and the others are not", async () => whileItGoes(async () => {
    const held = await drawn(), free = await drawn();
    for (const plan of [held, free]) await goes(went(await press(plan, composeSend(await seenBy(plan)), asked("Held Tonight"))).enquiryId);
    const left = async (): Promise<readonly number[]> => [(await versionsOf(bench.pool, held.id)).length, (await versionsOf(bench.pool, free.id)).length];
    const somebody = await bench.pool.connect();
    try {
      await somebody.query("BEGIN");
      await somebody.query("SELECT 1 FROM configurations WHERE id = $1 FOR UPDATE", [held.id]);
      expect(await night({ lockTimeoutMs: 100 })).toEqual({ versions: 1, failed: 1, failedStates: ["55P03"] });
    } finally {
      await somebody.query("ROLLBACK");
      somebody.release();
    }
    expect(await left()).toEqual([1, 0]);
    expect(await night()).toEqual({ ...NOTHING, versions: 1 });
    expect(await left()).toEqual([0, 0]);
  }));

  it("asks again once it has the plan: a version whose enquiry is there by then is not touched", async () => whileItGoes(async () => {
    const plan = await drawn();
    const { enquiryId } = went(await press(plan, composeSend(await seenBy(plan)), asked("Under Way")));
    const somebody = await bench.pool.connect();
    try {
      // As a press that is under way holds it: the plan's row first, and the enquiry not yet to be seen by anybody else.
      await somebody.query("BEGIN");
      await somebody.query("SELECT 1 FROM configurations WHERE id = $1 FOR UPDATE", [plan.id]);
      await somebody.query("CREATE TEMP TABLE under_way ON COMMIT DROP AS SELECT * FROM enquiries");
      await somebody.query("DELETE FROM under_way WHERE id <> $1", [enquiryId]);
      await goes(enquiryId);
      const [holder] = (await somebody.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows;
      const pass = night();
      await vi.waitFor(async () => {
        expect((await bench.pool.query("SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))", [holder?.pid])).rowCount).toBe(1);
      }, { timeout: 4000, interval: 20 });
      await somebody.query("INSERT INTO enquiries SELECT * FROM under_way");
      await somebody.query("COMMIT");
      expect(await pass).toEqual(NOTHING);
    } finally {
      await somebody.query("ROLLBACK");
      somebody.release();
    }
    expect([(await versionsOf(bench.pool, plan.id)).length, (await sendsOf(bench.pool, plan.id)).length, (await ofThisPlan(plan)).length]).toEqual([1, 1, 1]);
  }));

  it("the version keeps nothing once the enquiry is gone: a plan that is nobody's goes the next night, and not before", async () => whileItGoes(async () => {
    const plan = await drawn(), alsoSent = await drawn(), untouched = await drawn();
    for (const each of [plan, alsoSent]) went(await press(each, composeSend(await seenBy(each)), asked("Gone Later")));
    // A version that the venue was also asked to decide on is the venue's own record.
    const [version] = await versionsOf(bench.pool, alsoSent.id);
    await bench.pool.query(
      "INSERT INTO plan_sends (configuration_id, send_key, kind, revision, snapshot_id, version_created, sent_by, sent_at) VALUES ($1, $2, 'review', 1, $3, false, $4, now())",
      [alsoSent.id, randomUUID(), version?.id, bench.them.readers.owner.id]);
    const left = async (): Promise<readonly boolean[]> => {
      await night();
      await cleanupPreviewConfigurations(bench.db as never, new Date(Date.now() + 73 * 3_600_000));
      const { rows } = await bench.pool.query<{ id: string }>("SELECT id FROM configurations WHERE id = ANY($1)", [[plan.id, alsoSent.id, untouched.id]]);
      return [plan, alsoSent, untouched].map(({ id }) => rows.some((row) => row.id === id));
    };
    expect(await left()).toEqual([true, true, false]);
    await goes(...[...await ofThisPlan(plan), ...await ofThisPlan(alsoSent)].map(({ id }) => id));
    expect(await left()).toEqual([false, true, false]);
    expect([await versionsOf(bench.pool, plan.id), await sendsOf(bench.pool, plan.id)]).toEqual([[], []]);
  }));

  it("the digest it is judged by is the plan's as its maker was given it", async () => whileItGoes(async () => {
    const plan = await drawn(storedPlan("carried-keys"));
    const copy = await seenBy(plan);
    expect(planDocumentDigest(copy.document)).toBe(copy.digest);
    expect(JSON.stringify(copy.document)).toContain(STORED_NOTE);
    went(await press(plan, composeSend(copy), asked("With Notes")));
  }));
});
