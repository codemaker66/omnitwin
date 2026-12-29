import { randomUUID } from "node:crypto";
import { CONFIGURATION_REVIEW_STATUSES, PlanEnvelopeV1Schema, type ConfigurationReviewStatus, type PlanEnvelopeV1 } from "@omnitwin/types";
import { PlanStateAnswerSchema, type PlanStateAnswer } from "@omnitwin/types/plan-save";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { planRoutes } from "../routes/plans.js";
import { documentSaving } from "../services/plan-document-write.js";
import { setPlanSwitches } from "../services/plan-switches.js";
import { createSnapshot } from "../services/sheet-snapshot.js";
import { watchedDatabase, type WatchedDatabase } from "./helpers/plan-race.js";
import { askedAbout, forgetWhoAsked } from "./helpers/plan-people.js";
import {
  PLAN_ASKERS, PLAN_ASKER_NAMES, PLAN_KINDS, PLAN_KIND_NAMES, PLAN_SENT_AT, disposablePlatformDatabase, type PlanAsker, type PlanAskerName, type PlantedPlan,
} from "./helpers/plan-readers.js";
import { composeSave, copyOf, nudged, savingBench, type Answered, type SavingBench } from "./helpers/plan-saving.js";
import { composeSend, sendPlan, sentAnswer, versionsOf, whileSending } from "./helpers/plan-sending.js";
import { storedPlan, type StoredPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// What a planner is told of sending, on the migrated database (T-1052):
// `can.send` and `review` of the load, and the same of the state read
// (docs/engineering/studio-bridge.md, sections 3.4, 3.10 and 6).
//
// A button is shown by `can.send`, so it is held to the one thing that makes
// it true: the route is asked each time, and does what the load said it would.
// The rest is what an organiser reads while the venue has their plan: when it
// went, which version went, and whether the venue has changed the plan since.
//
// Sending itself is in plan-send-postgres.test.ts. Opt-in, disposable
// PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan sent reads");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));
// The venue's emails follow an answer in their own time, and are plan-send-postgres.test.ts's.
vi.mock("../services/email.js", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), sendEmailAsync: () => undefined }));

const { "the owner": OWNER, "the venue's staff": STAFF, "the venue's manager": MANAGER, "the venue's admin": ADMIN, "a platform administrator": PLATFORM } = PLAN_ASKERS;

/** Written out here: from these a plan can go to the venue. */
const SENDABLE: readonly ConfigurationReviewStatus[] = ["draft", "changes_requested", "rejected", "withdrawn"];

/** Whoever may open a public preview and is told when it went and what of it the venue has: the browser that made it, its venue's floor, the platform. */
const TOLD: readonly PlanAskerName[] = ["its maker", "its maker, signed in", "the venue's admin", "the venue's manager", "the venue's staff", "the venue's hallkeeper", "a platform administrator"];

type Review = PlanEnvelopeV1["review"];
type State = PlanStateAnswer["data"];
const NOTHING = { sentAt: null, savedSinceSent: null };
const NO_VERSION = { sentVersion: null, approvedVersion: null };

describe.skipIf(target === undefined)("what a planner is told of sending, on the migrated database", { timeout: 90_000 }, () => {
  let bench: SavingBench;
  /** The plan routes alone, on a connection whose statements a case can stand between. */
  let watched: WatchedDatabase;
  let reading: FastifyInstance;
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_sent_reads");
    watched = watchedDatabase(target, `sent_reads_${randomUUID()}`);
    reading = Fastify();
    await reading.register(planRoutes, { db: watched.db, codeLimit: () => Promise.resolve(), saving: documentSaving(watched.db, { charge: () => ({ ok: true }) as const }), prefix: "/plans" });
  }, 180_000);
  beforeEach(() => { bench.nextMinute(); });
  afterAll(async () => {
    await reading?.close();
    await watched?.close();
    if (bench === undefined) return;
    await forgetWhoAsked(bench);
    await bench.close();
  });

  const as = (asker: PlanAsker, plan?: PlantedPlan): Record<string, string> => bench.them.headersFor(asker, plan);
  const ofTheOwner = (description: StoredPlan = storedPlan("rigid-groups")): Promise<PlantedPlan> => bench.plant(description, { ownerId: bench.them.readers.owner.id });
  const well = (answer: Answered): Answered => {
    expect(answer.statusCode, answer.body.slice(0, 500)).toBe(200);
    return answer;
  };
  const get = (url: string, headers: Record<string, string>, on = bench.server): Promise<Answered> => on.inject({ method: "GET", url, headers });
  const loaded = async (plan: PlantedPlan, asker: PlanAsker = OWNER, on = bench.server): Promise<PlanEnvelopeV1> =>
    PlanEnvelopeV1Schema.parse(well(await get(`/plans/${plan.id}`, as(asker, plan), on)).json<{ data: unknown }>().data);
  const stateOf = async (plan: PlantedPlan, asker: PlanAsker = OWNER, on = bench.server): Promise<State> =>
    PlanStateAnswerSchema.parse(well(await get(`/plans/${plan.id}/state`, as(asker, plan), on)).json()).data;
  /** What the load says of the plan's sending, once the state read has been seen to say the same of all it says. */
  const told = async (plan: PlantedPlan, asker: PlanAsker = OWNER): Promise<Omit<Review, "note" | "answeredAt">> => {
    const { review: { note: _note, answeredAt, ...review } } = await loaded(plan, asker);
    const state = await stateOf(plan, asker);
    expect({ reviewStatus: state.reviewStatus, answeredAt: state.answeredAt, sentAt: state.sentAt, savedSinceSent: state.savedSinceSent })
      .toEqual({ reviewStatus: review.status, answeredAt, sentAt: review.sentAt, savedSinceSent: review.savedSinceSent });
    return review;
  };
  const post = async (asker: PlanAsker, url: string, payload: object = {}): Promise<Answered> => well(await bench.server.inject({ method: "POST", url, headers: as(asker), payload }));
  /** A move of the review by today's own routes, a minute on. */
  const move = async (plan: PlantedPlan, asker: PlanAsker, to: string, note?: string): Promise<void> => {
    bench.nextMinute();
    await post(asker, `/configurations/${plan.id}/review/${to}`, note === undefined ? {} : { note });
  };
  /** The plan as this person has it on screen, sent. When it went. */
  const sentBy = async (plan: PlantedPlan, asker: PlanAsker = OWNER): Promise<string> =>
    sentAnswer(await sendPlan(bench.server, plan.id, composeSend(copyOf(await loaded(plan, asker))), as(asker, plan))).sentAt;
  const savedBy = async (plan: PlantedPlan, asker: PlanAsker): Promise<void> => {
    const copy = copyOf(await loaded(plan, asker));
    well(await bench.send(plan.id, composeSave(copy, nudged(copy.document)), as(asker, plan)));
  };
  /** The plan as it stands in this state of its review, whatever led there. */
  const stand = (plan: PlantedPlan, status: ConfigurationReviewStatus): Promise<unknown> =>
    bench.pool.query("UPDATE configurations SET review_status = $2, submitted_at = $3 WHERE id = $1", [plan.id, status, PLAN_SENT_AT]);

  // --- Whether it may be sent -------------------------------------------------

  /** Why the route refused somebody the load had shown no button. A plan that had moved, or a lock, would prove nothing. */
  const NO_BUTTON = ["UNAUTHORIZED", "FORBIDDEN", "SENDING_NOT_OPEN", "INVALID_TRANSITION"];

  /**
   * Asks the load of everybody whether they may send the plan, and then the route, each with the whole plan as the
   * platform is shown it: more than some of them have. How many times it went; it is put back after each.
   */
  async function askedOfTheRoute(plan: PlantedPlan, where: string, putBack: () => Promise<unknown>, forTheMaker: "enquiry" | null = null): Promise<number> {
    bench.nextMinute();
    const copy = copyOf(await loaded(plan, PLATFORM));
    const offered = await Promise.all(PLAN_ASKER_NAMES.map(async (name) => {
      const answer = await get(`/plans/${plan.id}`, as(PLAN_ASKERS[name], plan));
      return answer.statusCode === 200 ? PlanEnvelopeV1Schema.parse(answer.json<{ data: unknown }>().data).access.can.send : null;
    }));
    let went = 0;
    for (const [n, name] of PLAN_ASKER_NAMES.entries()) {
      const answer = await sendPlan(bench.server, plan.id, composeSend(copy), as(PLAN_ASKERS[name], plan));
      const does = answer.statusCode === 200 ? "review" : null;
      // Whoever drew it with no account is not asked to have it reviewed: theirs goes with an enquiry (plan-enquiry-postgres.test.ts).
      const other = name === "its maker" || name === "its maker, signed in" ? forTheMaker : null;
      expect({ where, name, offered: offered[n] }, answer.body.slice(0, 300)).toEqual({ where, name, offered: does ?? other });
      if (does === null) expect(NO_BUTTON, `${where}, ${name}`).toContain(answer.json<{ code: string }>().code);
      else {
        went += 1;
        await putBack();
      }
    }
    return went;
  }

  it("can.send says what the route then does: every reader of every kind of plan, in every state of its review, with sending open and closed", async () => whileSending(bench, async () => {
    const owned = await ofTheOwner();
    const preview = await bench.plant(storedPlan("carried-keys"), { preview: true });
    const everyState = async (switches: string): Promise<number> => {
      let went = 0;
      for (const [what, plan] of [["an owned plan", owned], ["a public preview", preview]] as const) {
        for (const status of CONFIGURATION_REVIEW_STATUSES) {
          await stand(plan, status);
          const withAnEnquiry = plan === preview && switches === "sending open" && SENDABLE.includes(status);
          const now = await askedOfTheRoute(plan, `${what}, ${status}, ${switches}`, () => stand(plan, status), withAnEnquiry ? "enquiry" : null);
          if (!SENDABLE.includes(status)) expect(now, `${what}, ${status}`).toBe(0);
          went += now;
        }
      }
      return went;
    };
    // The owner, the venue's admin, manager and staff, and the platform: five may send an owned plan, and four a public preview, which nobody owns yet.
    expect(await everyState("sending open")).toBe((5 + 4) * SENDABLE.length);
    await setPlanSwitches(bench.db as never, { sendRoute: "closed" }, "TEST ONLY sent reads");
    expect(await everyState("sending closed")).toBe(0);
  }));

  it("can.send goes by the switch of sending and not by that of saving", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const putBack = () => stand(plan, "draft");
    await setPlanSwitches(bench.db as never, { saveRoute: "closed" }, "TEST ONLY sent reads");
    const { access } = await loaded(plan);
    expect([access.mode, access.viewReason, access.can.send]).toEqual(["view", "saving-not-open", "review"]);
    expect(await askedOfTheRoute(plan, "saving closed, sending open", putBack)).toBe(5);
    await setPlanSwitches(bench.db as never, { sendRoute: "closed" }, "TEST ONLY sent reads");
    expect(await askedOfTheRoute(plan, "both closed", putBack)).toBe(0);
  }));

  it("nobody may send a plan kept as rows this way, whatever its review: can.send is null, and the route says so too", async () => whileSending(bench, async () => {
    let asked = 0;
    for (const name of PLAN_KIND_NAMES.filter((one) => !("deleted" in PLAN_KINDS[one]))) {
      expect(await askedOfTheRoute(bench.them.plan(name), name, () => Promise.resolve())).toBe(0);
      asked += 1;
    }
    expect(asked).toBe(14);
  }));

  // --- What the venue has -----------------------------------------------------

  it("an administrator's save after the send is said, and a new name, a move of the review or words taken out for privacy are not", async () => whileSending(bench, async () => {
    const name = "Ailsa Rannochmoor";
    const { stored, ...description } = storedPlan("rigid-groups");
    const pieces = stored.room.pieces.map((piece, n) => (n === 0 ? { ...piece, label: `Table for ${name}` } : piece));
    const plan = await ofTheOwner({ ...description, stored: { ...stored, room: { ...stored.room, pieces } } });
    // Saved twice before it goes, so that its revision is no version's number.
    await savedBy(plan, OWNER);
    await savedBy(plan, OWNER);
    expect(await told(plan)).toEqual({ status: "draft", ...NOTHING, ...NO_VERSION });

    const sentAt = await sentBy(plan);
    const went = { status: "submitted", sentAt, savedSinceSent: false, sentVersion: 1, approvedVersion: null };
    for (const asker of [OWNER, STAFF, ADMIN, PLATFORM]) expect(await told(plan, asker)).toEqual(went);

    bench.nextMinute();
    well(await bench.server.inject({ method: "PATCH", url: `/configurations/${plan.id}`, headers: as(ADMIN), payload: { name: "TEST ONLY another name" } }));
    expect((await loaded(plan)).plan.name).toBe("TEST ONLY another name");
    expect(await told(plan)).toEqual(went);
    await move(plan, MANAGER, "start-review");
    expect(await told(plan)).toEqual({ ...went, status: "under_review" });
    const { personId } = await askedAbout(bench, plan.id, name);
    const { removals } = (await loaded(plan)).plan;
    bench.nextMinute();
    await post(ADMIN, `/people/${personId ?? ""}/erase`);
    const { plan: after, document } = await loaded(plan);
    expect([after.removals > removals, JSON.stringify(document).includes(name)]).toEqual([true, false]);
    expect(await told(plan)).toEqual({ ...went, status: "under_review" });

    bench.nextMinute();
    await savedBy(plan, ADMIN);
    for (const asker of [OWNER, STAFF, ADMIN, PLATFORM]) expect(await told(plan, asker)).toEqual({ ...went, status: "under_review", savedSinceSent: true });
  }));

  it("the version is the one that went last, while the venue has the plan, and the approved one is said apart", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    await sentBy(plan);
    await move(plan, OWNER, "withdraw");
    // With nobody: neither when it went nor what went is said, though both are still written down.
    expect(await told(plan)).toEqual({ status: "withdrawn", ...NOTHING, ...NO_VERSION });

    // Sent again as it was, it is the same version; changed, it is the next.
    bench.nextMinute();
    expect(await sentBy(plan)).toBe((await told(plan)).sentAt);
    expect(await told(plan)).toMatchObject({ savedSinceSent: false, sentVersion: 1 });
    await move(plan, MANAGER, "start-review");
    await move(plan, MANAGER, "request-changes", "TEST ONLY nearer the door");
    expect(await told(plan)).toEqual({ status: "changes_requested", ...NOTHING, ...NO_VERSION });
    await savedBy(plan, OWNER);
    bench.nextMinute();
    const sentAt = await sentBy(plan);
    expect(await told(plan)).toEqual({ status: "submitted", sentAt, savedSinceSent: false, sentVersion: 2, approvedVersion: null });
    await move(plan, MANAGER, "start-review");
    await move(plan, MANAGER, "approve");
    expect(await told(plan)).toEqual({ status: "approved", sentAt, savedSinceSent: false, sentVersion: 2, approvedVersion: 2 });
    // Changed by the venue since, it is still the second that was approved.
    await savedBy(plan, ADMIN);
    await move(plan, ADMIN, "archive");
    expect(await told(plan)).toEqual({ status: "archived", sentAt, savedSinceSent: true, sentVersion: 2, approvedVersion: 2 });
  }));

  it("the send that stands is the one the plan was sent by last, though the server that took an earlier one had a clock that ran ahead", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const early = await sentBy(plan);
    await move(plan, OWNER, "withdraw");
    await savedBy(plan, OWNER);
    // The first was taken by a server whose clock was an hour ahead of the one that takes the second.
    await bench.pool.query("UPDATE plan_sends SET sent_at = sent_at + interval '1 hour' WHERE configuration_id = $1", [plan.id]);
    bench.nextMinute();
    const sentAt = await sentBy(plan);
    expect(sentAt > early).toBe(true);
    expect(await told(plan)).toEqual({ status: "submitted", sentAt, savedSinceSent: false, sentVersion: 2, approvedVersion: null });
  }));

  it("a plan that went before anybody recorded its sends says when, and not what", async () => whileSending(bench, async () => {
    // As a plan would stand that was submitted as rows and is kept as a document since.
    const plan = await ofTheOwner();
    await stand(plan, "submitted");
    expect(await told(plan)).toEqual({ status: "submitted", sentAt: PLAN_SENT_AT, savedSinceSent: null, ...NO_VERSION });
  }));

  it("a plan kept as rows says when it went and which version was approved, and never which went", async () => whileSending(bench, async () => {
    const plan = await bench.them.insertPlan({ ownerId: bench.them.readers.owner.id });
    await move(plan, OWNER, "submit");
    const { sentAt } = await told(plan);
    expect(sentAt).toBe(new Date().toISOString());
    await move(plan, MANAGER, "start-review");
    expect(await told(plan)).toEqual({ status: "under_review", sentAt, savedSinceSent: null, ...NO_VERSION });
    await move(plan, MANAGER, "approve");
    expect(await told(plan)).toEqual({ status: "approved", sentAt, savedSinceSent: null, sentVersion: null, approvedVersion: 1 });
  }));

  it("the approved version is the highest that was approved, and not the highest there is", async () => whileSending(bench, async () => {
    const plan = await bench.them.insertPlan({ ownerId: bench.them.readers.owner.id });
    for (const name of ["one", "two", "three"]) {
      await bench.pool.query("UPDATE configurations SET name = $2 WHERE id = $1", [plan.id, `TEST ONLY ${name}`]);
      await createSnapshot(bench.db as never, { configId: plan.id, createdBy: null, baseUrl: "http://localhost" });
    }
    const [first, second] = await versionsOf(bench.pool, plan.id);
    await bench.pool.query("UPDATE configuration_sheet_snapshots SET approved_at = now(), approved_by = $2 WHERE id = ANY($1::uuid[])", [[first?.id, second?.id], bench.them.readers.manager.id]);
    expect((await versionsOf(bench.pool, plan.id)).map(({ version }) => version)).toEqual([1, 2, 3]);
    expect((await told(plan)).approvedVersion).toBe(2);
  }));

  it("a reader by link is given no version, and not that there is one", async () => whileSending(bench, async () => {
    const plan = await bench.plant(storedPlan("rigid-groups"), { preview: true });
    const sentAt = await sentBy(plan, STAFF);
    await move(plan, MANAGER, "start-review");
    await move(plan, MANAGER, "approve");
    await savedBy(plan, ADMIN);
    const byLink: PlanAskerName[] = [];
    for (const name of PLAN_ASKER_NAMES) {
      const review = await told(plan, PLAN_ASKERS[name]);
      if (TOLD.includes(name)) expect(review, name).toEqual({ status: "approved", sentAt, savedSinceSent: true, sentVersion: 1, approvedVersion: 1 });
      else {
        expect(review, name).toEqual({ status: "approved", ...NOTHING, ...NO_VERSION });
        byLink.push(name);
      }
    }
    expect(byLink).toHaveLength(PLAN_ASKER_NAMES.length - TOLD.length);
  }));

  // --- What the venue answered ------------------------------------------------

  it("the venue's answer has its own time in each round, though the words are the same, and none once the plan is sent again", async () => whileSending(bench, async () => {
    const plan = await ofTheOwner();
    const answerOf = async (asker: PlanAsker = OWNER): Promise<Pick<Review, "note" | "answeredAt">> => {
      await told(plan, asker);
      const { review: { note, answeredAt } } = await loaded(plan, asker);
      return { note, answeredAt };
    };
    const recorded = async (): Promise<string[]> => (await bench.pool.query<{ created_at: Date }>(
      "SELECT created_at FROM configuration_review_history WHERE configuration_id = $1 AND to_status IN ('changes_requested', 'rejected') ORDER BY created_at", [plan.id],
    )).rows.map(({ created_at }) => created_at.toISOString());
    const NONE = { note: null, answeredAt: null };
    const note = "TEST ONLY nearer the door";
    expect(await answerOf()).toEqual(NONE);
    const times = new Set<string | null>();
    for (const [round, to] of (["request-changes", "request-changes", "reject", "request-changes"] as const).entries()) {
      bench.nextMinute();
      await sentBy(plan);
      expect(await answerOf(), `sent, round ${String(round + 1)}`).toEqual(NONE);
      await move(plan, MANAGER, "start-review");
      expect(await answerOf(), `under review, round ${String(round + 1)}`).toEqual(NONE);
      await move(plan, MANAGER, to, note);
      const answer = { note, answeredAt: (await recorded())[round] };
      for (const asker of ["the owner", "the venue's staff", "the venue's admin", "a platform administrator"] as const) expect(await answerOf(PLAN_ASKERS[asker]), `${asker}, round ${String(round + 1)}`).toEqual(answer);
      times.add((await answerOf()).answeredAt);
      // A change of the planner's own is no answer of the venue's.
      await savedBy(plan, OWNER);
      expect(await answerOf()).toEqual(answer);
    }
    expect(times.size).toBe(4);
    // Taken back after it went again, it is with nobody, and no answer stands.
    bench.nextMinute();
    await sentBy(plan);
    await move(plan, OWNER, "withdraw", "TEST ONLY my own words");
    expect(await answerOf()).toEqual(NONE);
  }));

  it("only the move into the state that the plan is in is its answer: no other plan's, and no other move of its own", async () => whileSending(bench, async () => {
    const [plan, other] = [await ofTheOwner(), await ofTheOwner()];
    const answers = async (one: PlantedPlan, to: "request-changes" | "reject"): Promise<void> => {
      await sentBy(one);
      await move(one, MANAGER, "start-review");
      await move(one, MANAGER, to, "TEST ONLY nearer the door");
    };
    await answers(plan, "request-changes");
    const { review: { answeredAt } } = await loaded(plan);
    bench.nextMinute();
    await answers(other, "request-changes");
    expect((await loaded(other)).review.answeredAt).not.toBe(answeredAt);
    expect((await loaded(plan)).review.answeredAt).toBe(answeredAt);
    // A state that was set with nobody recording it: the moves before it say nothing of when.
    await bench.pool.query("UPDATE configurations SET review_status = 'rejected' WHERE id = $1", [plan.id]);
    expect((await loaded(plan)).review).toMatchObject({ status: "rejected", answeredAt: null });
    expect((await stateOf(plan)).answeredAt).toBeNull();
  }));

  it("a reader by link is told neither what the venue answered nor when", async () => whileSending(bench, async () => {
    const plan = await bench.plant(storedPlan("rigid-groups"), { preview: true });
    await sentBy(plan, STAFF);
    await move(plan, MANAGER, "start-review");
    await move(plan, MANAGER, "request-changes", "TEST ONLY nearer the door");
    for (const name of PLAN_ASKER_NAMES) {
      const { review } = await loaded(plan, PLAN_ASKERS[name]);
      const state = await stateOf(plan, PLAN_ASKERS[name]);
      expect([review.status, state.reviewStatus, state.answeredAt], name).toEqual(["changes_requested", "changes_requested", review.answeredAt]);
      expect([review.note === null, review.answeredAt === null], name).toEqual(TOLD.includes(name) ? [false, false] : [true, true]);
    }
  }));

  // --- In the middle of a read ------------------------------------------------

  /** What each read says that a send, an approval or a save changes. */
  const SAID = {
    "a load": async (plan: PlantedPlan, on: FastifyInstance): Promise<unknown> => {
      const { plan: { revision }, access: { can }, review: { note: _note, ...review } } = await loaded(plan, OWNER, on);
      return { revision, send: can.send, withdraw: can.withdraw, ...review };
    },
    "a state read": async (plan: PlantedPlan, on: FastifyInstance): Promise<unknown> => {
      const { revision, reviewStatus, answeredAt, sentAt, savedSinceSent } = await stateOf(plan, OWNER, on);
      return { revision, reviewStatus, answeredAt, sentAt, savedSinceSent };
    },
  } as const;

  /** What may land there: what stands before it, and the thing itself. */
  const LANDS = {
    "a send": { first: () => Promise.resolve(), lands: (plan: PlantedPlan): Promise<unknown> => sentBy(plan) },
    "an administrator's save after the send": { first: (plan: PlantedPlan): Promise<unknown> => sentBy(plan), lands: (plan: PlantedPlan): Promise<unknown> => savedBy(plan, ADMIN) },
    "an approval": {
      first: async (plan: PlantedPlan): Promise<unknown> => { await sentBy(plan); return move(plan, MANAGER, "start-review"); },
      lands: (plan: PlantedPlan): Promise<unknown> => move(plan, MANAGER, "approve"),
    },
    // Answered once before in the same words: only the time tells the two answers apart.
    "a second answer": {
      first: async (plan: PlantedPlan): Promise<unknown> => {
        await sentBy(plan);
        await move(plan, MANAGER, "start-review");
        return move(plan, MANAGER, "request-changes", "TEST ONLY nearer the door");
      },
      lands: async (plan: PlantedPlan): Promise<unknown> => {
        await sentBy(plan);
        await move(plan, MANAGER, "start-review");
        return move(plan, MANAGER, "request-changes", "TEST ONLY nearer the door");
      },
    },
  } as const;

  it.each([
    ["a send", "a load"], ["a send", "a state read"], ["an administrator's save after the send", "a load"], ["an administrator's save after the send", "a state read"], ["an approval", "a load"],
    ["a second answer", "a load"], ["a second answer", "a state read"],
  ] as const)("%s landing in the middle of %s is wholly in or wholly out", async (what, read) => whileSending(bench, async () => {
    const said = SAID[read];
    const { first, lands } = LANDS[what];
    const found = { before: 0, after: 0 };
    let begun = false;
    for (let at = 1; ; at += 1) {
      bench.nextMinute();
      const plan = await ofTheOwner();
      await first(plan);
      const before = await said(plan, bench.server);
      const landedBefore: string[] = [];
      watched.follow({ at, before: async (statement) => {
        landedBefore.push(statement);
        await lands(plan);
      } });
      const during = await said(plan, reading);
      watched.follow(null);
      const [statement] = landedBefore;
      if (statement === undefined) break;
      const after = await said(plan, bench.server);
      expect(after).not.toEqual(before);
      // The whole answer is of the moment the plan itself was asked for.
      const which = begun ? "before" : "after";
      expect(during, `before statement ${String(at)}, ${statement.slice(0, 60)}`).toEqual(begun ? before : after);
      found[which] += 1;
      begun ||= statement.includes('from "configurations"');
    }
    // Until then the transaction's start and the plan; from then on the switches at the least, and the transaction's end.
    expect(found.after).toBeGreaterThanOrEqual(2);
    expect(found.before).toBeGreaterThanOrEqual(2);
  }));
});
