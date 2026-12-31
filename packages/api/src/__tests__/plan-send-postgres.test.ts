import { randomUUID } from "node:crypto";
import { PLAN_DOCUMENT_LIMITS, emptyEventInstructions, getCanonicalAssetById, planDocumentDigest, type PlanEnvelopeV1 } from "@omnitwin/types";
import { StoredPlanDocumentV1Schema } from "@omnitwin/types/plan-document";
import { planStoredContentDigest, travelFromStored } from "@omnitwin/types/plan-held";
import type { PlanSendAnswer } from "@omnitwin/types/plan-send";
import { PlanSnapshotV1Schema, type PlanSnapshotV1 } from "@omnitwin/types/plan-snapshot";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { subscribe } from "../observability/event-bus.js";
import { databasePersistence } from "../routes/webhooks.js";
import { eraseLapsedPeople } from "../services/people-retention.js";
import type * as EmailTemplates from "../services/email-templates.js";
import { configSubmitted } from "../services/email-templates.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import { setPlanSwitches } from "../services/plan-switches.js";
import { createSnapshot } from "../services/sheet-snapshot.js";
import { askedAbout, forgetWhoAsked } from "./helpers/plan-people.js";
import { PLAN_ASKERS, PLAN_ASKER_NAMES, PLAN_CHAIR, PLAN_TABLE, PLAN_WORDS, disposablePlatformDatabase, type PlanAsker, type PlanAskerName, type PlantedPlan } from "./helpers/plan-readers.js";
import { asSent, composeSave, copyOf, nudged, savingBench, withPieces, type Answered, type DeviceCopy, type PlantOptions, type SavingBench } from "./helpers/plan-saving.js";
import {
  composeSend, emailsOnceThereAre, everythingHeldOf, movesOf, sendPlan, sendsOf, sentAnswer, setSending, submissionEmailsOf, submitTo,
  versionsOf, whileSending, type ComposedSend, type StoredVersion,
} from "./helpers/plan-sending.js";
import { STORED_EVENT, STORED_NOTE, STORED_PLAN_NAMES, STORED_USE, storedPlan, type StoredPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// Sending a plan kept as one document to its venue, through the whole app on
// the migrated database (T-1052): POST /configurations/:id/review/submit with
// a revision (docs/engineering/studio-bridge.md, section 6).
//
// Whoever presses Send has one version on screen, on a connection that drops.
// So what is held here is this. What the venue gets is that version or
// nothing. One press is one version, one move and one email to each person,
// however often it arrives and whenever its answer is lost. And a send that
// did not go says why, and leaves the plan exactly as it was.
//
// What two people do at the same moment, and what a connection cut halfway
// leaves, is in plan-send-races-postgres.test.ts.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan send tests");

// The venue's mail is written as ever, and a case may look at what it was given.
vi.mock("../services/email-templates.js", async (importOriginal) => {
  const real = await importOriginal<typeof EmailTemplates>();
  return { ...real, configSubmitted: vi.fn<typeof real.configSubmitted>(real.configSubmitted) };
});

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const {
  "the owner": OWNER, "the venue's staff": STAFF, "the venue's manager": MANAGER, "the venue's admin": ADMIN, "the venue's hallkeeper": HALLKEEPER,
} = PLAN_ASKERS;

// Each refusal, written out here and not read from the code under test.
const PLAN_FORMAT_NEWER = { error: "This plan was last saved in the new planner. Open it there to change it.", code: "PLAN_FORMAT_NEWER" };
const NOT_OPEN = { error: "This plan is saved. Sending it to the venue from here is not open yet.", code: "SENDING_NOT_OPEN" };
const UNREADABLE = { error: "This plan cannot be sent at the moment. It stays as it is saved.", code: "SENDING_NOT_OPEN" };
const KEY_REUSED = { error: "This key was already used for another send.", code: "IDEMPOTENCY_KEY_REUSED" };
const notFrom = (currentStatus: string, sentAt: string | null) =>
  ({ error: `Cannot submit from state '${currentStatus}'`, code: "INVALID_TRANSITION", currentStatus, details: { sentAt } });
const moved = (expectedRevision: number, currentRevision: number) =>
  ({ error: "The plan changed after you opened it, so it was not sent.", code: "PLAN_MOVED", details: { expectedRevision, currentRevision } });
const wordsRemoved = (removals: number) =>
  ({ error: "Words were removed from this plan for privacy, so it was not sent.", code: "WORDS_REMOVED", details: { removals, notesRemovedAt: expect.any(Number) as unknown } });

/** The people at the venue who decide a review, all told of a plan that its own planner sends. */
const TOLD = 4;

describe.skipIf(target === undefined)("sending a plan kept as one document, on the migrated database", { timeout: 60_000 }, () => {
  let bench: SavingBench;
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_send");
  }, 180_000);
  beforeEach(() => { bench.nextMinute(); });
  afterAll(async () => {
    if (bench === undefined) return;
    await forgetWhoAsked(bench);
    await bench.close();
  });

  const as = (asker: PlanAsker, plan?: PlantedPlan): Record<string, string> => bench.them.headersFor(asker, plan);
  const ofTheOwner = (description: StoredPlan = storedPlan("rigid-groups"), options: PlantOptions = {}): Promise<PlantedPlan> =>
    bench.plant(description, { ownerId: bench.them.readers.owner.id, ...options });
  const seenBy = async (plan: PlantedPlan, asker: PlanAsker = OWNER): Promise<DeviceCopy> => copyOf(await bench.open(plan.id, as(asker, plan)));
  const press = (plan: PlantedPlan, send: ComposedSend, asker: PlanAsker = OWNER): Promise<Answered> => sendPlan(bench.server, plan.id, send, as(asker, plan));
  /** The plan as this person has it on screen now, sent. */
  const sentNow = async (plan: PlantedPlan, asker: PlanAsker = OWNER, changes: Parameters<typeof composeSend>[1] = {}): Promise<{ readonly send: ComposedSend; readonly data: PlanSendAnswer["data"] }> => {
    const send = composeSend(await seenBy(plan, asker), changes);
    return { send, data: sentAnswer(await press(plan, send, asker)) };
  };
  const ask = (method: "GET" | "POST" | "PATCH", url: string, asker: PlanAsker, payload?: object): Promise<Answered> =>
    bench.server.inject({ method, url, headers: as(asker), ...(payload === undefined ? {} : { payload }) });
  const well = (answer: Answered, status = 200): Answered => {
    expect(answer.statusCode, answer.body.slice(0, 500)).toBe(status);
    return answer;
  };
  /** A move of the plan's review by today's own routes, a minute on. */
  const review = async (plan: PlantedPlan, asker: PlanAsker, to: string, note?: string): Promise<Answered> => {
    bench.nextMinute();
    return well(await ask("POST", `/configurations/${plan.id}/review/${to}`, asker, note === undefined ? {} : { note }));
  };
  const saved = async (plan: PlantedPlan, asker: PlanAsker, change: (document: DeviceCopy["document"]) => DeviceCopy["document"] = nudged): Promise<void> => {
    const copy = await seenBy(plan, asker);
    well(await bench.send(plan.id, composeSave(copy, change(copy.document)), as(asker, plan)));
  };
  /** Holds what a send was answered to one refusal, after which the plan is exactly as it was. */
  const refusedWith = async (plan: PlantedPlan, sends: () => Promise<Answered>, status: number, body: unknown): Promise<void> => {
    const before = await everythingHeldOf(bench.pool, plan.id);
    const answer = await sends();
    expect({ status: answer.statusCode, body: answer.json<unknown>() }).toEqual({ status, body });
    expect(await everythingHeldOf(bench.pool, plan.id)).toBe(before);
  };
  const onlyVersion = async (plan: PlantedPlan): Promise<StoredVersion> => {
    const versions = await versionsOf(bench.pool, plan.id);
    const [version] = versions;
    if (version === undefined || versions.length !== 1) throw new Error(`One version was expected, and there are ${String(versions.length)}`);
    return version;
  };
  const frozenIn = (version: StoredVersion | undefined): PlanSnapshotV1 => PlanSnapshotV1Schema.parse(version?.payload["plan"]);
  const row = async (plan: PlantedPlan) => (await bench.pool.query<{ name: string; review_status: string; submitted_at: Date | null; revision: number; removals: number; document: unknown; content_digest: string }>(
    "SELECT c.name, c.review_status, c.submitted_at, c.revision, c.removals, d.document, d.content_digest FROM configurations c JOIN plan_documents d ON d.configuration_id = c.id WHERE c.id = $1", [plan.id])).rows[0];
  const keysAndTimes = async (plan: PlantedPlan): Promise<readonly string[]> => (await submissionEmailsOf(bench.pool, plan.id)).map(({ idempotency_key: key }) => key);
  /** As when the server was stopped after a send was stored and before any of its emails was. */
  const asIfNoneWasSent = (plan: PlantedPlan) => bench.pool.query(
    "DELETE FROM email_sends WHERE split_part(idempotency_key, ':', 2) IN (SELECT id::text FROM configuration_sheet_snapshots WHERE configuration_id = $1)", [plan.id]);
  /** Another plan is sent and its emails are awaited, so that any that were asked for before have had their time. */
  const longEnoughForAnEmail = async (): Promise<void> => {
    const other = await ofTheOwner(storedPlan("empty-document"));
    await sentNow(other);
    await emailsOnceThereAre(bench.pool, other.id, TOLD);
  };

  // --- What is sent ----------------------------------------------------------

  it.each(STORED_PLAN_NAMES)("what is frozen is the document at the revision sent, equal to the stored one, with no note and no carried key: %s", async (name) => whileSending(bench, async () => {
    const description = storedPlan(name);
    const plan = await ofTheOwner(description);
    const envelope: PlanEnvelopeV1 = await bench.open(plan.id, as(OWNER));
    const from = bench.lines.length;
    const { send, data } = await sentNow(plan);

    const now = new Date().toISOString();
    const stored = await row(plan);
    const digest = planStoredContentDigest(description.stored);
    expect(stored?.content_digest).toBe(digest);
    expect(data).toEqual({
      snapshot: { version: 1, revision: 1, contentDigest: digest, frozenAt: now, created: true },
      sentAt: now, name: "TEST ONLY document plan", reviewStatus: "submitted", replayed: false,
    });

    const version = await onlyVersion(plan);
    const frozen = frozenIn(version);
    // As a reader by link is given it, with no mark of a note either, and what the plan is for beside it, which the venue
    // is asked about: written with the plan, not made by the code under test.
    expect(frozen.document).toEqual({ ...asSent(description.answeredByLink), brief: description.answered.brief });
    expect(frozen.document).toEqual(travelFromStored(StoredPlanDocumentV1Schema.parse(stored?.document), () => undefined));
    expect(StoredPlanDocumentV1Schema.parse(frozen.document)).toEqual(frozen.document);
    const kinds = [...new Set(description.stored.room.pieces.map((piece) => piece.assetDefinitionId))];
    const { rows } = await bench.pool.query<{ id: string; name: string; category: string; width: number; depth: number; height: number; seats: number | null }>(
      "SELECT id, name, category, width_m::float8 AS width, depth_m::float8 AS depth, height_m::float8 AS height, seat_count AS seats FROM asset_definitions WHERE id = ANY($1::uuid[])", [kinds]);
    expect(frozen).toEqual({
      schema: "plan-snapshot.v1", configurationId: plan.id, version: 1, revision: 1, contentDigest: digest, cause: "review-submit", frozenAt: now,
      frozenBy: { userId: bench.them.readers.owner.id, role: "client" }, venue: envelope.venue, space: envelope.space,
      catalogue: Object.fromEntries(rows.map((kind) => [kind.id, {
        slug: getCanonicalAssetById(kind.id)?.slug, name: kind.name, category: kind.category, widthM: kind.width, depthM: kind.depth, heightM: kind.height,
        seatCount: kind.seats, tableShape: kind.category === "table" ? "round" : null,
      }])),
      document: frozen.document, facts: null,
    });
    expect(Object.keys(frozen.catalogue).sort()).toEqual(kinds.sort());
    const words = JSON.stringify(version.payload["plan"]);
    for (const word of ["CANARYNOTE", "CANARYCARRIED", "noteHeld", "carried"]) expect(words).not.toContain(word);

    expect(stored).toMatchObject({ review_status: "submitted", submitted_at: new Date(now), revision: 1, removals: 1 });
    expect(await movesOf(bench.pool, plan.id)).toEqual([{ from_status: "draft", to_status: "submitted", changed_by: bench.them.readers.owner.id, note: null }]);
    const sends = await sendsOf(bench.pool, plan.id);
    expect(sends.map(({ sent_at: at, ...one }) => ({ ...one, sent_at: new Date(at).toISOString() }))).toEqual([
      { send_key: send.key, kind: "review", revision: 1, snapshot_id: version.id, version_created: true, sent_by: bench.them.readers.owner.id, sent_at: now },
    ]);
    expect(bench.lines.slice(from).join("\n")).not.toContain("CANARY");
  }));

  it("the version sent is the one saved last, by whoever saved it", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(storedPlan("stack-of-ten"));
    await saved(plan, STAFF);
    const { data } = await sentNow(plan, STAFF);
    const stored = await row(plan);
    const frozen = frozenIn(await onlyVersion(plan));
    expect(data.snapshot).toMatchObject({ version: 1, revision: 2, contentDigest: stored?.content_digest });
    expect(frozen).toMatchObject({ revision: 2, contentDigest: stored?.content_digest, frozenBy: { userId: bench.them.readers.staff.id, role: "staff" } });
    expect(frozen.document).toEqual(travelFromStored(StoredPlanDocumentV1Schema.parse(stored?.document), () => undefined));
    // Whoever sent it is not told of it: it is one email fewer.
    const told = await emailsOnceThereAre(bench.pool, plan.id, TOLD - 1);
    expect(told.map(({ recipient }) => recipient)).not.toContain(bench.them.readers.staff.email);
  }));

  it("a plan of the most pieces there may be is sent whole, and does not hold its row for long", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(storedPlan("empty-document"));
    await saved(plan, OWNER, (document) => withPieces(document, () => Array.from({ length: PLAN_DOCUMENT_LIMITS.pieces }, (_, n) => ({
      id: randomUUID(), assetDefinitionId: n % 9 === 0 ? PLAN_TABLE : PLAN_CHAIR,
      positionX: (n % 40) / 2 - 9.75, positionY: 0, positionZ: Math.floor(n / 40) / 3 - 4, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1,
    }))));
    const send = composeSend(await seenBy(plan));
    const from = performance.now();
    const answer = await press(plan, send);
    const took = performance.now() - from;
    const frozen = frozenIn(await onlyVersion(plan));
    expect(sentAnswer(answer).snapshot).toMatchObject({ version: 1, revision: 2, contentDigest: (await row(plan))?.content_digest });
    expect(frozen.document.room.pieces).toHaveLength(PLAN_DOCUMENT_LIMITS.pieces);
    // Whoever saves or withdraws it meanwhile waits for all of this. The limit leaves room for a slow machine.
    expect(took, "milliseconds from the press to its answer").toBeLessThan(10_000);
  }));

  it("a changed cloth alone makes a new version", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    await sentNow(plan);
    await review(plan, OWNER, "withdraw");
    await saved(plan, OWNER, (document) => withPieces(document, (pieces) => pieces.map((piece) => (piece.clothed === true ? { ...piece, clothStyle: "black" } : piece))));
    expect((await sentNow(plan)).data.snapshot).toMatchObject({ version: 2, revision: 2, created: true });
    const [first, second] = await versionsOf(bench.pool, plan.id);
    // The sheet does not say which cloth, so by its own hash the two are the same sheet.
    expect(second?.source_hash).toBe(first?.source_hash);
    expect(frozenIn(second).document.room.pieces.map((piece) => piece.clothStyle)).toEqual(["black", undefined, undefined]);
    expect(frozenIn(first).document.room.pieces.map((piece) => piece.clothStyle)).toEqual([undefined, undefined, undefined]);
  }));

  it("a changed hour of the event alone makes a new version, and each keeps the hour it was sent with", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(storedPlan("event-details"));
    await sentNow(plan);
    await review(plan, OWNER, "withdraw");
    await saved(plan, OWNER, (document) => ({
      ...document, brief: document.brief === null ? null : { ...document.brief, flow: undefined, schedule: document.brief.schedule.map((activity) => ({ ...activity, time: "19:30" })) },
    }));
    expect((await sentNow(plan)).data.snapshot).toMatchObject({ version: 2, revision: 2, created: true });
    expect((await versionsOf(bench.pool, plan.id)).map((version) => frozenIn(version).document.brief?.schedule.map(({ time }) => time))).toEqual([["18:00", "19:00"], ["19:30", "19:30"]]);
  }));

  it("the reviews desk is told what the version sent says of its event, and nothing that changed since it came back", async () => whileSending(bench, async () => {
    const rowOf = async (plan: PlantedPlan): Promise<{ readonly planned: unknown; readonly eventStartsAt: unknown; readonly guestCount: unknown } | undefined> => {
      const { data } = well(await ask("GET", "/configurations/reviews/pending", STAFF)).json<{ data: { entries: readonly { id: string; planned: unknown; eventStartsAt: unknown; guestCount: unknown }[] } }>();
      return data.entries.find(({ id }) => id === plan.id);
    };
    const told = async (plan: PlantedPlan): Promise<unknown> => {
      const entry = await rowOf(plan);
      // The day that the plan gives is no booking.
      expect(entry?.eventStartsAt).toBeNull();
      return entry?.planned;
    };
    vi.mocked(configSubmitted).mockClear();
    const plan = await ofTheOwner(storedPlan("event-details"));
    const silent = await ofTheOwner(storedPlan("rigid-groups"));
    // As the save of that document keeps it.
    await bench.pool.query("UPDATE configurations SET guest_count = 96 WHERE id = $1", [plan.id]);
    await sentNow(plan);
    await sentNow(silent);
    const nothing = { startsAt: null, endsAt: null, setUpFrom: null, layout: null, guests: null, covers: null, coversToConfirm: false };
    const planned = {
      title: STORED_EVENT, date: "2027-01-23", guests: 96, exclusive: true,
      activities: [
        { ...nothing, room: "Entrance foyer", use: "Arrivals", startsAt: "18:00", guests: 96 },
        { ...nothing, room: "Grand Hall", use: STORED_USE, startsAt: "19:00", endsAt: "23:30", setUpFrom: "16:30", layout: "dinner", covers: 96, coversToConfirm: true },
      ],
    };
    expect(await told(plan)).toEqual(planned);
    expect(await told(silent)).toBeNull();

    await review(plan, MANAGER, "start-review");
    await review(plan, MANAGER, "request-changes", "TEST ONLY another day, please");
    await saved(plan, OWNER, (document) => ({ ...document, brief: document.brief === null ? null : { ...document.brief, date: "2027-01-30", exclusive: false, guests: "120" } }));
    expect(await told(plan)).toEqual(planned);
    // The number in the row's heading is of that version too, and not the one they have now.
    expect((await rowOf(plan))?.guestCount).toBe(96);
    bench.nextMinute();
    await sentNow(plan);
    expect(await told(plan)).toEqual({ ...planned, date: "2027-01-30", exclusive: false, guests: 120 });
    expect((await rowOf(plan))?.guestCount).toBe(120);

    // The mail names the day of the version it is about, and no day where the plan gives none.
    await emailsOnceThereAre(bench.pool, plan.id, 2 * TOLD);
    await emailsOnceThereAre(bench.pool, silent.id, TOLD);
    const days = new Set(vi.mocked(configSubmitted).mock.calls.map(([mail]) => `${String(mail.snapshotVersion)} of ${mail.reviewUrl.includes(plan.id) ? "one" : "the other"}: ${String(mail.plannedDay)}`));
    expect(days).toEqual(new Set(["1 of one: Saturday 23 January 2027", "1 of the other: null", "2 of one: Saturday 30 January 2027"]));

    // An event that cannot be read is one that nobody is told of. The queue is read all the same.
    await bench.pool.query("UPDATE configuration_sheet_snapshots SET payload = jsonb_set(payload, '{plan,document,brief,date}', '\"some day\"') WHERE configuration_id = $1", [plan.id]);
    expect(await told(plan)).toBeNull();
  }));

  it("nothing changed since it was sent back: the same version, sent", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(storedPlan("carried-keys"));
    const first = await sentNow(plan);
    await emailsOnceThereAre(bench.pool, plan.id, TOLD);
    await review(plan, MANAGER, "start-review");
    await review(plan, MANAGER, "request-changes", "TEST ONLY nothing after all");
    bench.nextMinute();
    const { data } = await sentNow(plan);
    expect(data).toEqual({ ...first.data, sentAt: new Date().toISOString(), snapshot: { ...first.data.snapshot, created: false } });
    const { id } = await onlyVersion(plan);
    expect((await sendsOf(bench.pool, plan.id)).map((send) => [send.snapshot_id, send.version_created])).toEqual([[id, true], [id, false]]);
    expect((await movesOf(bench.pool, plan.id)).map((move) => move.to_status)).toEqual(["submitted", "under_review", "changes_requested", "submitted"]);
    // It went to the venue again, so everybody is told again.
    await emailsOnceThereAre(bench.pool, plan.id, 2 * TOLD);
  }));

  it("a draft with an old version is sent: its planner pressed Send", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    await sentNow(plan);
    const backToDraft = () => bench.pool.query("UPDATE configurations SET review_status = 'draft' WHERE id = $1", [plan.id]);
    await backToDraft();
    bench.nextMinute();
    expect((await sentNow(plan)).data).toMatchObject({ reviewStatus: "submitted", replayed: false, snapshot: { version: 1, created: false } });
    expect((await row(plan))?.review_status).toBe("submitted");
    expect(await movesOf(bench.pool, plan.id)).toHaveLength(2);

    // One made before plans were frozen holds no plan, so it is not the version that goes.
    const older = await ofTheOwner();
    await createSnapshot(bench.db as never, { configId: older.id, createdBy: null, baseUrl: "http://localhost" });
    expect((await sentNow(older)).data).toMatchObject({ reviewStatus: "submitted", snapshot: { version: 2, created: true } });
    expect((await versionsOf(bench.pool, older.id)).map((version) => Object.hasOwn(version.payload, "plan"))).toEqual([false, true]);
  }));

  // --- The same press again --------------------------------------------------

  it("the same key again: one version, one move, one row, one email a person, and the first answer with today's state", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const { send, data } = await sentNow(plan);
    const emails = await emailsOnceThereAre(bench.pool, plan.id, TOLD);
    const { departed, admin, manager, staff } = bench.them.readers;
    expect(emails.map(({ recipient }) => recipient).sort()).toEqual([departed, admin, manager, staff].map(({ email }) => email).sort());
    const { id } = await onlyVersion(plan);
    expect(emails.map(({ idempotency_key: key }) => key).sort())
      .toEqual([departed, admin, manager, staff].map((person) => `config-submitted:${id}:${String(Date.parse(data.sentAt))}:${person.id}`).sort());

    const before = await everythingHeldOf(bench.pool, plan.id);
    bench.nextMinute();
    // A key is the same however its letters are written.
    for (const key of [send.key, send.key.toUpperCase()]) expect(sentAnswer(await press(plan, { ...send, key }))).toEqual({ ...data, replayed: true });
    expect(await everythingHeldOf(bench.pool, plan.id)).toBe(before);

    // Days later the answer is still of that send, and says how the plan stands by then.
    await review(plan, MANAGER, "start-review");
    await review(plan, MANAGER, "approve");
    await bench.pool.query("UPDATE configurations SET name = 'TEST ONLY renamed since' WHERE id = $1", [plan.id]);
    expect(sentAnswer(await press(plan, send))).toEqual({ ...data, name: "TEST ONLY renamed since", reviewStatus: "approved", replayed: true });
    expect([(await versionsOf(bench.pool, plan.id)).length, (await sendsOf(bench.pool, plan.id)).length]).toEqual([1, 1]);
    await longEnoughForAnEmail();
    expect(await submissionEmailsOf(bench.pool, plan.id)).toEqual(emails);
  }));

  it("the emails that a stopped server had not begun go with the replay", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const { send } = await sentNow(plan);
    const keys = (await emailsOnceThereAre(bench.pool, plan.id, TOLD)).map(({ idempotency_key: key }) => key);
    await asIfNoneWasSent(plan);
    bench.nextMinute();
    expect(sentAnswer(await press(plan, send)).replayed).toBe(true);
    expect((await emailsOnceThereAre(bench.pool, plan.id, TOLD)).map(({ idempotency_key: key }) => key)).toEqual(keys);
  }));

  it("an email that a server was sending when it stopped is not sent again by a replay, and the others go", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const { send } = await sentNow(plan);
    const [cutOff, ...others] = await emailsOnceThereAre(bench.pool, plan.id, TOLD);
    if (cutOff === undefined) throw new Error("No email was stored");
    await bench.pool.query("DELETE FROM email_sends WHERE id = ANY($1::uuid[])", [others.map(({ id }) => id)]);
    await bench.pool.query("UPDATE email_sends SET status = 'pending', sent_at = NULL WHERE id = $1", [cutOff.id]);
    bench.nextMinute();
    expect(sentAnswer(await press(plan, send)).replayed).toBe(true);
    await longEnoughForAnEmail();
    const emails = await submissionEmailsOf(bench.pool, plan.id);
    expect(emails.map(({ idempotency_key: key }) => key)).toEqual([cutOff, ...others].map(({ idempotency_key: key }) => key));
    // Its own row still, as it was left: nobody can tell whether that one went, and Stuck work counts it after a day.
    expect(emails.find(({ id }) => id === cutOff.id)?.status).toBe("pending");
  }));

  it("a replay of a send since taken back sends no email", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const { send, data } = await sentNow(plan);
    await emailsOnceThereAre(bench.pool, plan.id, TOLD);
    await asIfNoneWasSent(plan);
    await review(plan, OWNER, "withdraw");
    expect(sentAnswer(await press(plan, send))).toEqual({ ...data, reviewStatus: "withdrawn", replayed: true });
    await longEnoughForAnEmail();
    expect(await submissionEmailsOf(bench.pool, plan.id)).toEqual([]);

    // Sent again since, by another press: the venue is told of that one, and not of the first any more.
    bench.nextMinute();
    const { data: second } = await sentNow(plan);
    await emailsOnceThereAre(bench.pool, plan.id, TOLD);
    expect(sentAnswer(await press(plan, send))).toEqual({ ...data, reviewStatus: "submitted", replayed: true });
    await longEnoughForAnEmail();
    const keys = await keysAndTimes(plan);
    expect(keys).toHaveLength(TOLD);
    for (const key of keys) expect(key).toContain(`:${String(Date.parse(second.sentAt))}:`);
  }));

  it("another version's key is refused, and so is a colleague's; for another plan it is a send of its own", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const { send } = await sentNow(plan);
    await refusedWith(plan, () => press(plan, { ...send, body: { ...send.body, revision: 2 } }), 409, KEY_REUSED);
    await refusedWith(plan, () => press(plan, send, STAFF), 409, KEY_REUSED);
    await review(plan, OWNER, "withdraw");
    await saved(plan, OWNER);
    // It names the plan as it stands, and is still not what this key was made for.
    const again = composeSend(await seenBy(plan));
    await refusedWith(plan, () => press(plan, { ...again, key: send.key }), 409, KEY_REUSED);

    const other = await ofTheOwner();
    expect(sentAnswer(await press(other, { ...composeSend(await seenBy(other)), key: send.key }))).toMatchObject({ replayed: false, snapshot: { version: 1 } });
  }));

  // --- What stops a send -----------------------------------------------------

  it("a colleague's save in between is refused, and no email goes; what is then on screen is sent", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(storedPlan("carried-keys"));
    const send = composeSend(await seenBy(plan));
    await saved(plan, STAFF);
    await refusedWith(plan, () => press(plan, send), 409, moved(1, 2));
    expect(await versionsOf(bench.pool, plan.id)).toEqual([]);
    // The press that was refused was not used up: nothing went under its key.
    expect(sentAnswer(await press(plan, { ...composeSend(await seenBy(plan)), key: send.key }))).toMatchObject({ replayed: false, snapshot: { revision: 2 } });
  }));

  it("a plan that was changed and put back is refused all the same: it is not the version on screen", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const copy = await seenBy(plan);
    await saved(plan, STAFF);
    await saved(plan, STAFF, () => copy.document);
    expect((await seenBy(plan)).digest).toBe(copy.digest);
    await refusedWith(plan, () => press(plan, composeSend(copy)), 409, moved(1, 3));
  }));

  it("another digest at the same revision is another plan than the one on screen", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(storedPlan("carried-keys"));
    const copy = await seenBy(plan);
    await refusedWith(plan, () => press(plan, composeSend(copy, { digest: "0".repeat(64) })), 409, moved(1, 1));
    // Nor is the plan without its notes what somebody who is shown them has: a note may be the very thing that differs.
    const digest = planDocumentDigest(asSent(storedPlan("carried-keys").answeredByLink));
    await refusedWith(plan, () => press(plan, composeSend(copy, { digest })), 409, moved(1, 1));
    const { rows } = await bench.pool.query<{ content_digest: string }>("SELECT content_digest FROM plan_documents WHERE configuration_id = $1", [plan.id]);
    await refusedWith(plan, () => press(plan, composeSend(copy, { digest: rows[0]?.content_digest ?? "" })), 409, moved(1, 1));
    expect(sentAnswer(await press(plan, composeSend(copy))).snapshot.version).toBe(1);
  }));

  it("a note taken out in between is refused as words removed, and what is sent then holds it nowhere", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(storedPlan("carried-keys"));
    const send = composeSend(await seenBy(plan));
    expect(await removeLapsedPieceNotes(bench.db as never, [plan.id], false)).toMatchObject({ layouts: 1, failed: 0 });
    await refusedWith(plan, () => press(plan, send), 409, wordsRemoved(2));
    await sentNow(plan);
    expect(await everythingHeldOf(bench.pool, plan.id)).not.toContain(STORED_NOTE);
  }));

  it("an erasure that touched only the plan's name stops the send, and a name typed before it is not put back", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const name = "Ailsa Quennell";
    await bench.pool.query("UPDATE configurations SET name = $2 WHERE id = $1", [plan.id, `Dinner for ${name}`]);
    const { personId } = await askedAbout(bench, plan.id, name);
    const copy = await seenBy(plan);
    const send = composeSend(copy, { name: `Dinner for ${name}, 80 people` });
    well(await ask("POST", `/people/${personId ?? ""}/erase`, ADMIN, {}));
    const now = await seenBy(plan);
    // Nothing on screen but the name was changed, so neither the revision nor the digest says that anything was.
    expect([now.revision, now.digest, now.removals]).toEqual([copy.revision, copy.digest, copy.removals + 1]);
    await refusedWith(plan, () => press(plan, send), 409, wordsRemoved(2));
    expect((await row(plan))?.name).toBe("Dinner for Erased");
    expect(sentAnswer(await press(plan, composeSend(now))).name).toBe("Dinner for Erased");
    expect(await everythingHeldOf(bench.pool, plan.id)).not.toContain("Quennell");
  }));

  it("with no name typed, a colleague's new name stands, and the answer says it", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const send = composeSend(await seenBy(plan));
    well(await ask("PATCH", `/configurations/${plan.id}`, STAFF, { name: "TEST ONLY a colleague's name" }));
    expect(sentAnswer(await press(plan, send)).name).toBe("TEST ONLY a colleague's name");
    expect((await onlyVersion(plan)).payload.config.name).toBe("TEST ONLY a colleague's name");

    await review(plan, OWNER, "withdraw");
    const { data } = await sentNow(plan, OWNER, { name: "  TEST ONLY the spring dinner " });
    // The heading is on the venue's sheet, so the same plan under another name is another version.
    expect(data).toMatchObject({ name: "TEST ONLY the spring dinner", snapshot: { version: 2, revision: 1, created: true } });
    expect((await row(plan))?.name).toBe("TEST ONLY the spring dinner");
    expect((await versionsOf(bench.pool, plan.id)).map((version) => version.payload.config.name)).toEqual(["TEST ONLY a colleague's name", "TEST ONLY the spring dinner"]);
  }));

  it("a name typed with a send that is refused is not kept", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const copy = await seenBy(plan);
    await refusedWith(plan, () => press(plan, composeSend(copy, { name: "TEST ONLY typed", digest: "0".repeat(64) })), 409, moved(1, 1));
    await setSending(bench.pool, "closed");
    await refusedWith(plan, () => press(plan, composeSend(copy, { name: "TEST ONLY typed" })), 409, NOT_OPEN);
  }));

  it("a plan that is with the venue already is not sent twice, and its sender is told since when", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const { data } = await sentNow(plan);
    const send = composeSend(await seenBy(plan));
    for (const [to, status] of [[null, "submitted"], ["start-review", "under_review"], ["approve", "approved"], ["archive", "archived"]] as const) {
      if (to !== null) await review(plan, ADMIN, to);
      await refusedWith(plan, () => press(plan, send), 409, notFrom(status, data.sentAt));
    }
  }));

  it("a plan whose document cannot be read is not sent, and the log says so without a word of it", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(storedPlan("carried-keys"));
    const send = composeSend(await seenBy(plan));
    await bench.pool.query(`UPDATE plan_documents SET document = jsonb_set(document, '{schema}', '"plan-document.v9"') WHERE configuration_id = $1`, [plan.id]);
    const from = bench.lines.length;
    await refusedWith(plan, () => press(plan, send), 409, UNREADABLE);
    const said = bench.lines.slice(from).join("\n");
    expect(said).toContain("plan.document_unreadable");
    expect(said).not.toContain("CANARY");
  }));

  it("the switch closed: refused, and a key already answered is still answered", async () => whileSending(bench, async () => {
    const [sent, unsent] = [await ofTheOwner(), await ofTheOwner()];
    const { send, data } = await sentNow(sent);
    const late = composeSend(await seenBy(unsent));
    await setSending(bench.pool, "closed");
    await refusedWith(unsent, () => press(unsent, late), 409, NOT_OPEN);
    expect(sentAnswer(await press(sent, send))).toEqual({ ...data, replayed: true });
    // With sending closed nobody is told anything of the plan's review first.
    await refusedWith(sent, () => press(sent, { ...send, key: randomUUID() }), 409, NOT_OPEN);
    await setSending(bench.pool, "open");
    // Saving closed does not close it: a plan that can no longer be changed still goes as it stands.
    await setPlanSwitches(bench.db as never, { saveRoute: "closed" }, "TEST ONLY sending suite");
    expect(sentAnswer(await press(unsent, late)).replayed).toBe(false);
  }));

  it("the switches cannot be read: refused as not open, which the log says once, and a key already answered is still answered", async () => whileSending(bench, async () => {
    const [sent, unsent] = [await ofTheOwner(), await ofTheOwner()];
    const { send, data } = await sentNow(sent);
    const late = composeSend(await seenBy(unsent));
    const unreadable = (from: number): number => bench.lines.slice(from).filter((line) => line.includes("plan.switches_unreadable")).length;
    await bench.pool.query("ALTER TABLE plan_save_switches RENAME COLUMN send_route TO test_only_away");
    try {
      const from = bench.lines.length;
      // A failure would be taken for a lost answer, and the same press asked for again until its time was up.
      await refusedWith(unsent, () => press(unsent, late), 409, NOT_OPEN);
      expect(unreadable(from)).toBe(1);
      expect(sentAnswer(await press(sent, send))).toEqual({ ...data, replayed: true });
      expect(unreadable(from)).toBe(1);
    } finally {
      await bench.pool.query("ALTER TABLE plan_save_switches RENAME COLUMN test_only_away TO send_route");
    }
    expect(sentAnswer(await press(unsent, late)).replayed).toBe(false);
  }));

  it.each([
    ["no key", (send: ComposedSend) => ({ ...send, key: null })],
    ["a key that is none", (send: ComposedSend) => ({ ...send, key: "tuesday" })],
    ["a field nobody named", (send: ComposedSend) => ({ ...send, body: { ...send.body, message: "TEST ONLY" } })],
    ["revision 0", (send: ComposedSend) => ({ ...send, body: { ...send.body, revision: 0 } })],
    ["a revision in words", (send: ComposedSend) => ({ ...send, body: { ...send.body, revision: "1" } })],
    ["no digest", ({ key, body: { digest: _digest, ...body } }: ComposedSend) => ({ key, body })],
    ["a digest that is none", (send: ComposedSend) => ({ ...send, body: { ...send.body, digest: "Z".repeat(64) } })],
    ["no count of removals", ({ key, body: { removals: _removals, ...body } }: ComposedSend) => ({ key, body })],
    ["an empty name", (send: ComposedSend) => ({ ...send, body: { ...send.body, name: "   " } })],
    ["a name past its length", (send: ComposedSend) => ({ ...send, body: { ...send.body, name: "n".repeat(201) } })],
    ["a name the database cannot keep", (send: ComposedSend) => ({ ...send, body: { ...send.body, name: "TEST\u0000ONLY" } })],
  ] as const)("%s is not a send", async (_what, change) => whileSending(bench, async () => {
    const plan = await ofTheOwner(storedPlan("empty-document"));
    const { key, body } = change(composeSend(await seenBy(plan)));
    const before = await everythingHeldOf(bench.pool, plan.id);
    const answer = await submitTo(bench.server, plan.id, body, as(OWNER), key);
    expect([answer.statusCode, answer.json<{ code: string }>().code]).toEqual([400, "VALIDATION_ERROR"]);
    expect(await everythingHeldOf(bench.pool, plan.id)).toBe(before);
  }));

  // --- Who may send ----------------------------------------------------------

  const REFUSED = { unknown: [401, "UNAUTHORIZED"], other: [403, "FORBIDDEN"], hallkeeper: [409, "INVALID_TRANSITION"] } as const;
  const VENUE = { "the venue's admin": "sent", "the venue's manager": "sent", "the venue's staff": "sent", "a platform administrator": "sent", "the venue's hallkeeper": REFUSED.hallkeeper } as const;
  const NOBODY = { "its maker": REFUSED.unknown, "a link": REFUSED.unknown, "a link, with a made-up secret": REFUSED.unknown, "the maker of another plan": REFUSED.unknown } as const;
  /** What each is answered who is neither of the venue nor nobody. */
  const whoSends = (owner: "sent" | typeof REFUSED.other): Readonly<Record<PlanAskerName, "sent" | readonly [number, string]>> => ({
    ...VENUE, ...NOBODY, "the owner": owner, "its maker, signed in": REFUSED.other, "somebody signed in": REFUSED.other, "the venue's sales": REFUSED.other,
    "another venue's staff": REFUSED.other, "another venue's admin": REFUSED.other,
  });

  it.each([
    ["an organiser's own plan", { ownerId: "owner" }, whoSends("sent")],
    ["a plan of the venue's own", {}, whoSends(REFUSED.other)],
    // Its maker holds it by a secret and not by an account, and never sends it from here, signed in elsewhere or not.
    ["a public preview", { preview: true }, whoSends(REFUSED.other)],
  ] as const)("%s is sent by whoever may act for it, and by nobody else", async (_what, options, expected) => whileSending(bench, async () => {
    const plantOne = () => bench.plant(storedPlan("rigid-groups"), { ownerId: "ownerId" in options ? bench.them.readers.owner.id : null, preview: "preview" in options });
    let plan = await plantOne();
    for (const name of PLAN_ASKER_NAMES) {
      bench.nextMinute();
      // It names the plan as it stands, so that whoever is refused is refused for who they are.
      const send = composeSend(await seenBy(plan, STAFF));
      const answer = expected[name];
      if (answer === "sent") {
        expect(sentAnswer(await press(plan, send, PLAN_ASKERS[name])).reviewStatus, name).toBe("submitted");
        plan = await plantOne();
        continue;
      }
      const before = await everythingHeldOf(bench.pool, plan.id);
      const refused = await press(plan, send, PLAN_ASKERS[name]);
      expect([refused.statusCode, refused.json<{ code: string }>().code], name).toEqual(answer);
      expect(await everythingHeldOf(bench.pool, plan.id), name).toBe(before);
    }
  }));

  it("a plan that is not there, or has been taken out, is not found", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const send = composeSend(await seenBy(plan));
    const NOT_FOUND = { error: "Configuration not found", code: "NOT_FOUND" };
    const nowhere = await press({ ...plan, id: randomUUID() }, send);
    expect([nowhere.statusCode, nowhere.json<unknown>()]).toEqual([404, NOT_FOUND]);
    await bench.pool.query("UPDATE configurations SET deleted_at = now() WHERE id = $1", [plan.id]);
    await refusedWith(plan, () => press(plan, send), 404, NOT_FOUND);
  }));

  // --- The older planner, and plans kept as rows ------------------------------

  it("a send with no revision is refused, and nothing is stored: the older planner cannot send a document", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    for (const sendRoute of ["open", "closed"] as const) {
      await setSending(bench.pool, sendRoute);
      for (const [body, key] of [[{}, null], [{ note: "TEST ONLY please" }, null], [{ notifyTeam: false }, null], [{}, randomUUID()]] as const) {
        await refusedWith(plan, () => submitTo(bench.server, plan.id, body, as(OWNER), key), 409, PLAN_FORMAT_NEWER);
      }
    }
  }));

  it("the older planner's submit of a document plan is refused with the older planner's sentence, and once it has gone, with where it is", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const older = (asker: PlanAsker = OWNER) => () => submitTo(bench.server, plan.id, {}, as(asker));
    await refusedWith(plan, older(), 409, PLAN_FORMAT_NEWER);
    const { data } = await sentNow(plan);
    // A tab left open from before: the plan has gone, and it must not say that it has not.
    await refusedWith(plan, older(), 409, notFrom("submitted", data.sentAt));
    await refusedWith(plan, older(STAFF), 409, notFrom("submitted", data.sentAt));
    await review(plan, MANAGER, "start-review");
    await refusedWith(plan, older(), 409, notFrom("under_review", data.sentAt));
    // The closed switch changes nothing of where the plan is.
    await setSending(bench.pool, "closed");
    await refusedWith(plan, older(), 409, notFrom("under_review", data.sentAt));
    await review(plan, MANAGER, "request-changes", "TEST ONLY move the bar");
    await refusedWith(plan, older(), 409, PLAN_FORMAT_NEWER);
  }));

  it("a row plan's submit is as it was: its body, its answer, its history and its emails", async () => whileSending(bench, async () => {
    const plan = await bench.them.insertPlan({ ownerId: bench.them.readers.owner.id });
    const { owner } = bench.them.readers;
    const now = new Date().toISOString();
    const answer = well(await submitTo(bench.server, plan.id, { note: "TEST ONLY by Friday please" }, as(OWNER)));
    const { id, source_hash: sourceHash, payload: sheet } = await onlyVersion(plan);
    const { data, ...beside } = answer.json<{ data: { snapshot: { payload: { config: unknown } } } }>();
    const { payload, ...version } = data.snapshot;
    expect(Object.keys(beside)).toEqual([]);
    expect({ ...data, snapshot: version }).toEqual({
      created: true, reviewStatus: "submitted", notificationPolicy: "team_requested",
      snapshot: {
        id, configurationId: plan.id, version: 1, diagramUrl: sheet["diagramUrl"], pdfUrl: null, sourceHash, createdAt: expect.any(String) as unknown, createdBy: owner.id, approvedAt: null, approvedBy: null,
      },
    });
    expect(payload.config).toEqual(sheet.config);
    expect(Object.hasOwn(sheet, "plan")).toBe(false);
    expect(answer.headers).not.toHaveProperty("idempotency-replay");
    expect(await movesOf(bench.pool, plan.id)).toEqual([{ from_status: "draft", to_status: "submitted", changed_by: owner.id, note: "TEST ONLY by Friday please" }]);
    const emails = await emailsOnceThereAre(bench.pool, plan.id, TOLD);
    for (const { idempotency_key: key, subject } of emails) {
      expect(key).toContain(`config-submitted:${id}:${String(Date.parse(now))}:`);
      expect(subject).toContain(PLAN_WORDS.name);
    }
    expect(await sendsOf(bench.pool, plan.id)).toEqual([]);

    // A key says nothing to it: pressed twice, the second finds the plan sent, in the words it always had.
    await refusedWith(plan, () => submitTo(bench.server, plan.id, {}, as(OWNER), randomUUID()), 409, { error: "Cannot submit from state 'submitted'", code: "INVALID_TRANSITION", currentStatus: "submitted" });
  }));

  it("a row plan is not sent by a revision, in any state: whoever names one means a version of a document", async () => whileSending(bench, async () => {
    const plan = await bench.them.insertPlan({ ownerId: bench.them.readers.owner.id });
    const send = composeSend({ revision: 7, digest: "0".repeat(64), removals: 1 });
    await refusedWith(plan, () => press(plan, send), 409, NOT_OPEN);
    well(await submitTo(bench.server, plan.id, {}, as(OWNER)));
    await refusedWith(plan, () => press(plan, send), 409, NOT_OPEN);
  }));

  // --- Who is given what was frozen -------------------------------------------

  it("no reader is given the frozen document: submit, approve, latest, the sheet, the pack, the event", async () => whileSending(bench, async () => {
    // The groups that another layout of the room held together stand in the document and nowhere else.
    const description = storedPlan("rigid-groups");
    const [canary = ""] = description.stored.rigidGroups?.prior.flat() ?? [];
    const plan = await ofTheOwner(description);
    const eventId = randomUUID();
    await bench.db.insert(schema.events).values({ id: eventId, venueId: bench.them.venueId, name: "TEST ONLY dinner", createdBy: bench.them.readers.admin.id, startsAt: new Date(Date.now() + 86_400_000) });
    await bench.db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: plan.id, linkType: "source_configuration" });
    const heard: unknown[] = [];
    const unsubscribe = subscribe("approval.recorded", { name: "plan send tests", handle: (payload) => { heard.push(payload); } });
    try {
      const given = new Map<string, string>();
      const closed: string[] = [];
      const read = (asker: PlanAsker, who: string) => async (url: string): Promise<void> => {
        const answer = await ask("GET", url, asker);
        given.set(`${who}: GET ${url}`, answer.body);
        if (answer.statusCode !== 200) closed.push(`${who}: ${String(answer.statusCode)} ${url}`);
      };
      const byWhomever = async (when: string): Promise<void> => {
        for (const [who, asker] of [["the owner", OWNER], ["the venue's admin", ADMIN], ["the hallkeeper", HALLKEEPER]] as const) {
          for (const path of [`/configurations/${plan.id}`, `/configurations/${plan.id}/snapshot/latest`, `/configurations/${plan.id}/review/history`, `/plans/${plan.id}/state`, `/hallkeeper/${plan.id}/v2`, `/hallkeeper/${plan.id}/summary`]) {
            await read(asker, `${when}, ${who}`)(path);
          }
        }
        for (const path of ["/configurations?limit=100", `/configurations/summaries?ids=${plan.id}`, `/events/${eventId}`]) await read(ADMIN, `${when}, the venue's admin`)(path);
      };
      const { send, data } = await sentNow(plan);
      given.set("the send", JSON.stringify(data));
      given.set("the send again", (await press(plan, send)).body);
      await byWhomever("sent");
      await read(ADMIN, "the queue")("/configurations/reviews/pending");
      given.set("the start of its review", (await review(plan, ADMIN, "start-review")).body);
      given.set("its approval", (await review(plan, ADMIN, "approve")).body);
      await byWhomever("approved");
      const pack = well(await ask("POST", `/ops/handoff-packs/from-configuration/${plan.id}`, ADMIN, { eventId }), 201);
      given.set("the pack", pack.body);
      given.set("the event on the bus", JSON.stringify(heard));

      // Everything was answered, but for the version itself, which is for whoever reviews it until it is approved.
      expect(closed).toEqual(["the owner", "the hallkeeper"].map((who) => `sent, ${who}: 404 /configurations/${plan.id}/snapshot/latest`));
      expect(heard).toHaveLength(1);
      for (const [where, body] of given) for (const word of [canary, "plan-snapshot.v1", "frozenBy"]) expect(body.includes(word), `${word} in ${where}`).toBe(false);
      // It is there to be read.
      expect(JSON.stringify((await onlyVersion(plan)).payload)).toContain(canary);
    } finally {
      unsubscribe();
      await bench.pool.query("DELETE FROM events WHERE id = $1", [eventId]);
    }
  }));

  // --- What is kept of people --------------------------------------------------

  /** A plan that names somebody on its first piece and in its own name, and in its Event details, sent through the route. */
  async function sentWith(name: string, asked: { readonly inTheBook?: boolean } = {}) {
    const table = storedPlan("rigid-groups");
    const pieces = table.stored.room.pieces.map((piece, n) => (n === 0 ? { ...piece, label: `Table for ${name}`, centerpiece: `${name}'s candles`, carried: { host: name } } : piece));
    const plan = await ofTheOwner({ ...table, stored: { ...table.stored, room: { ...table.stored.room, pieces } } });
    await bench.pool.query("UPDATE configurations SET name = $2, metadata = $3::jsonb WHERE id = $1",
      [plan.id, `Dinner for ${name}`, JSON.stringify({ instructions: { ...emptyEventInstructions(), specialInstructions: `${name} arrives first` } })]);
    const about = await askedAbout(bench, plan.id, name, asked);
    const { send, data } = await sentNow(plan);
    const before = await onlyVersion(plan);
    expect(JSON.stringify(before.payload["plan"])).toContain(name);
    return { plan, about, send, data, before };
  }
  /** The version that went, without that person: its frozen document says what the live one says, and is still named as it was. */
  async function heldWithout(name: string, { plan, send, data, before }: Awaited<ReturnType<typeof sentWith>>): Promise<void> {
    const now = await row(plan);
    const version = await onlyVersion(plan);
    const live = StoredPlanDocumentV1Schema.parse(now?.document);
    expect(live.room.pieces[0]).toMatchObject({ label: "Table for Erased", centerpiece: "Erased's candles" });
    expect(frozenIn(version)).toEqual({ ...frozenIn(before), document: travelFromStored(live, () => undefined) });
    expect(version.payload.config.name).toBe("Dinner for Erased");
    expect(await everythingHeldOf(bench.pool, plan.id)).not.toContain(name.split(" ").at(-1));
    // The version's words and the plan's are one removal, so an open screen that holds them can send neither back.
    expect(now?.removals).toBe(2);
    // The send is still that send, and says nothing of what was taken out.
    expect(sentAnswer(await press(plan, send))).toEqual({ ...data, name: "Dinner for Erased", replayed: true });
    expect(await sendsOf(bench.pool, plan.id)).toHaveLength(1);
  }

  it("an erasure takes somebody out of the plan that went to the venue, wherever it is kept", async () => whileSending(bench, async () => {
    const name = "Fionn Tarradale";
    const sent = await sentWith(name);
    well(await ask("POST", `/people/${sent.about.personId ?? ""}/erase`, ADMIN, {}));
    await heldWithout(name, sent);
  }));

  it("a version that lost words to an erasure is the plan that lost them too, and not the plan they are written into again", async () => whileSending(bench, async () => {
    const name = "Morven Achilty";
    const table = storedPlan("rigid-groups");
    // Words that the document holds and the sheet does not, so by the sheet's own hash nothing below changes.
    const dressed = <P extends object>(pieces: readonly P[]): P[] => pieces.map((piece, n) => (n === 0 ? { ...piece, centerpiece: `${name}'s candles` } : piece));
    const plan = await ofTheOwner({ ...table, stored: { ...table.stored, room: { ...table.stored.room, pieces: dressed(table.stored.room.pieces) } } });
    const { personId } = await askedAbout(bench, plan.id, name);
    await sentNow(plan);
    await review(plan, OWNER, "withdraw");
    well(await ask("POST", `/people/${personId ?? ""}/erase`, ADMIN, {}));
    expect((await seenBy(plan)).document.room.pieces[0]?.centerpiece).toBe("Erased's candles");
    // The version's digest is still of the words it had.
    expect((await sentNow(plan)).data.snapshot).toMatchObject({ version: 1, created: false });
    await review(plan, OWNER, "withdraw");
    await saved(plan, OWNER, (document) => withPieces(document, dressed));
    expect((await sentNow(plan)).data.snapshot).toMatchObject({ version: 2, created: true });
    const [first, second] = await versionsOf(bench.pool, plan.id);
    expect(second?.source_hash).toBe(first?.source_hash);
  }));

  it.each([
    ["somebody in the People Book", true, "Isla Corriemoor", { people: 1, enquiries: 1 }],
    ["somebody who only ever asked", false, "Rory Balnagask", { people: 0, enquiries: 1 }],
  ] as const)("so does the pass over people nobody has been in touch with for 24 months: %s", async (_who, inTheBook, name, counts) => whileSending(bench, async () => {
    const sent = await sentWith(name, { inTheBook });
    const { personId, enquiryId } = sent.about;
    // The oldest of all, so that the one step of each kind this night may take is theirs.
    const long = "1998-01-01T12:00:00Z";
    await bench.pool.query("UPDATE enquiries SET created_at = $2, updated_at = $2 WHERE id = $1", [enquiryId, long]);
    await bench.pool.query("UPDATE proposals SET created_at = $2, updated_at = $2 WHERE enquiry_id = $1", [enquiryId, long]);
    if (personId !== null) await bench.pool.query("UPDATE contacts SET created_at = $2, updated_at = $2, last_contact_at = $2 WHERE id = $1", [personId, long]);
    const night = { now: new Date("2024-03-01T12:00:00Z"), startsOn: new Date("2024-03-01T00:00:00Z"), limits: { people: counts.people, enquiries: 1 - counts.people, examined: 1 } };
    expect(await eraseLapsedPeople(bench.db as never, night)).toMatchObject({ off: false, failed: 0, ...counts });
    await heldWithout(name, sent);
  }));

  it("the notes' own keeping date finds nothing in the frozen plan, for it never held one, and leaves it as it was", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner(storedPlan("carried-keys"));
    const { send, data } = await sentNow(plan);
    const before = await onlyVersion(plan);
    const { plan: frozen, ...sheet } = before.payload;
    expect(JSON.stringify(sheet)).toContain(STORED_NOTE);
    expect(JSON.stringify(frozen)).not.toContain(STORED_NOTE);
    expect(await removeLapsedPieceNotes(bench.db as never, [plan.id], false)).toMatchObject({ layouts: 1, sheets: 1, failed: 0 });
    const after = await onlyVersion(plan);
    expect(after.payload["plan"]).toEqual(frozen);
    expect(await everythingHeldOf(bench.pool, plan.id)).not.toContain(STORED_NOTE);
    expect(sentAnswer(await press(plan, send))).toEqual({ ...data, replayed: true });
  }));

  it.each([
    // A customer's own plans stay theirs, and what one of the venue's team made is the venue's from then on.
    ["a customer", "client", true],
    ["one of the venue's sales", "sales", false],
  ] as const)("an account that goes leaves the send and its version, which name it by its id and by nothing else: %s", async (_who, role, keeps) => whileSending(bench, async () => {
    const id = randomUUID();
    const account = { id, email: `${id}@example.test`, name: "TEST ONLY Leaving Organiser", role, platformRole: "none" as const, venueId: role === "sales" ? bench.them.venueId : null };
    await bench.db.insert(schema.users).values({ ...account, clerkId: `user_${id.replaceAll("-", "")}` });
    const headers = { authorization: `Bearer ${JSON.stringify(account)}` };
    const plan = await bench.plant(storedPlan("rigid-groups"), { ownerId: id });
    const send = composeSend(copyOf(await bench.open(plan.id, headers)));
    expect(sentAnswer(await sendPlan(bench.server, plan.id, send, headers)).reviewStatus).toBe("submitted");
    const [versions, sends] = [await versionsOf(bench.pool, plan.id), await sendsOf(bench.pool, plan.id)];

    await databasePersistence(bench.db as never).unlinkUser(`user_${id.replaceAll("-", "")}`, new Date());
    expect((await bench.pool.query("SELECT user_id FROM configurations WHERE id = $1", [plan.id])).rows).toEqual([{ user_id: keeps ? id : null }]);
    expect([await versionsOf(bench.pool, plan.id), await sendsOf(bench.pool, plan.id)]).toEqual([versions, sends]);
    expect(sends).toEqual([expect.objectContaining({ sent_by: id })]);
    const kept = JSON.stringify([versions, sends]);
    for (const word of [account.name, account.email]) expect(kept).not.toContain(word);
    if (!keeps) {
      // Its key is nobody's to ask again.
      const again = await sendPlan(bench.server, plan.id, send, headers);
      expect([again.statusCode, again.json<{ code: string }>().code]).toEqual([403, "FORBIDDEN"]);
    }
    // The venue goes on with it either way.
    await review(plan, MANAGER, "start-review");
  }));
});
