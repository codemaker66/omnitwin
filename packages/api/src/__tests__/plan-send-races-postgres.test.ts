import { randomUUID } from "node:crypto";
import { planContentDigest, type PlanEnvelopeV1 } from "@omnitwin/types";
import { StoredPlanDocumentV1Schema } from "@omnitwin/types/plan-document";
import { travelFromStored } from "@omnitwin/types/plan-held";
import type { PlanSendAnswer } from "@omnitwin/types/plan-send";
import { PlanSnapshotV1Schema } from "@omnitwin/types/plan-snapshot";
import { sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import { apiLoggerOptions } from "../observability/health-redaction.js";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";
import { configurationRoutes } from "../routes/configurations.js";
import { peopleRoutes } from "../routes/people.js";
import { placedObjectRoutes } from "../routes/placed-objects.js";
import { planRoutes } from "../routes/plans.js";
import { publicConfigRoutes } from "../routes/public-configs.js";
import { databasePersistence } from "../routes/webhooks.js";
import { cleanupPreviewConfigurations } from "../services/cleanup.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import { documentSaving } from "../services/plan-document-write.js";
import { setPlanSwitches } from "../services/plan-switches.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { race, watchedDatabase, type AtStatement, type StatementRef, type WatchedDatabase } from "./helpers/plan-race.js";
import { PLAN_ASKERS, disposablePlatformDatabase, type PlanAsker, type PlantedPlan } from "./helpers/plan-readers.js";
import { WHOLE_RUN, composeSave, copyOf, nudged, savingBench, type Answered, type PlantOptions, type SavingBench } from "./helpers/plan-saving.js";
import {
  askedAbout, composeSend, everythingHeldOf, forgetWhoAsked, movesOf, sendPlan, sendsOf, sentAnswer, setSending, submitTo, versionsOf, whileSending, type ComposedSend,
} from "./helpers/plan-sending.js";
import { STORED_NOTE, storedPlan, type StoredPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// A plan sent to its venue, and everything else that writes such a plan, at
// the same moment; and a send whose connection is cut, on the migrated
// database (T-1052).
//
// Each pair is tried as plan-save-races-postgres.test.ts tries a save: the send
// is stopped before each of its statements in turn, up to the first after its
// commit, while the other writer runs to its end or into a wait, and then the
// other way round (helpers/plan-race.ts). The platform gate tries a fifth of
// the places. In every run each other writer also goes all the way once after
// the send was let in and before it holds the plan.
//
// However they fall together, neither fails, waits for ever or is ended for a
// deadlock, but for the one cycle named below. A send that is answered 200 is
// there whole: one version that holds the very document its sender had on
// screen, one move and one record. One that is refused left nothing.
//
// What a send is answered when nobody else is there is in
// plan-send-postgres.test.ts. Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan send races");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

// An email is stored after its answer, in its own time, so in the middle of the next race. Here its key is written down
// instead; that one key is one email is the main suite's.
const mail = vi.hoisted(() => ({ keys: new Set<string>() }));
vi.mock("../services/email.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sendEmailAsync: (_email: unknown, options: { readonly idempotencyKey: string }) => { mail.keys.add(options.idempotencyKey); },
}));

const { "the venue's staff": STAFF, "the venue's admin": ADMIN, "the venue's manager": MANAGER, "the owner": OWNER, "its maker": MAKER } = PLAN_ASKERS;

/** An answer in a word: its status when it is well, and otherwise its code. */
const word = (answer: Answered): string => (answer.statusCode < 300 ? "done" : answer.json<{ code?: string }>().code ?? String(answer.statusCode));

/** The statement that takes the plan's row for a send: its sender has been let in, and it holds nothing yet. */
const takesThePlan = (text: string): boolean => / for update\b/u.test(text);

const commits = (text: string): boolean => text.toLowerCase() === "commit";

/** The nth statement of a send, as far as the first after its commit: from there on nothing of it can be undone or refused. */
function placeInTheSend(nth: number): StatementRef {
  let seen = 0;
  let committed = false;
  let over = false;
  return (text) => {
    if (over) return false;
    seen += 1;
    over = committed;
    committed = commits(text);
    return seen === nth;
  };
}

/** A plan to race over, and what the case knows of it. */
interface Scene { readonly plan: PlantedPlan; readonly envelope: PlanEnvelopeV1 }

interface OtherWriter {
  /** Who sends. The owner unless said. */
  readonly sender?: PlanAsker;
  /** The plan as it is planted, made anew for each race: its pieces' ids are its own. */
  readonly description?: () => StoredPlan;
  readonly options?: () => PlantOptions;
  /** Before the plan is opened. */
  readonly prepare?: (plan: PlantedPlan) => Promise<unknown>;
  /** What is sent: one new press on what the sender has on screen, unless said. */
  readonly sent?: (scene: Scene) => ComposedSend;
  readonly run: (scene: Scene, send: ComposedSend) => Promise<string>;
  /** Every way the two may end, the send first. */
  readonly ends: readonly string[];
  /** What the send is answered when the other came and went after its sender was let in and before it held the plan. */
  readonly judgedAgain: string;
  /** Which of the two is never kept waiting by the other, and why, where one is not: both are otherwise seen to wait. */
  readonly never?: readonly ("send" | "other")[];
  /** Whether the send is refused, or answered from its record, as soon as it holds the plan: it then has few statements to be stopped at. */
  readonly brief?: true;
  /** How many times the plan went to the venue in all, by both and by what came before them; once for each send that is done unless said. */
  readonly went?: (sent: boolean, ended: string) => number;
  /** What must be true once both have ended. */
  readonly after?: (scene: Scene, answer: Answered, did: string) => Promise<void>;
  /** Undoes what the plan's removal, or the next race, could not be done with. */
  readonly tidy?: (scene: Scene) => Promise<unknown>;
}

describe.skipIf(target === undefined)("a send and another writer of the same plan, on the migrated database", { timeout: 240_000 }, () => {
  let bench: SavingBench;
  let mine: WatchedDatabase;
  let theirs: WatchedDatabase;
  /** The review routes on the send's own watched connections; and every route that writes a plan, on the other writer's. */
  let sending: FastifyInstance;
  let others: FastifyInstance;
  const said: string[] = [];

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_send_races");
    mine = watchedDatabase(target, `the_send_${randomUUID()}`);
    theirs = watchedDatabase(target, `the_other_${randomUUID()}`);
    // It logs and answers a failure as the API does.
    sending = Fastify({ logger: apiLoggerOptions("production", { write: (line) => { said.push(line); } }) });
    registerErrorNormalizer(sending);
    await sending.register(configurationReviewRoutes, { db: mine.db, prefix: "/configurations" });
    others = Fastify();
    const { db } = theirs;
    await others.register(planRoutes, { db, codeLimit: () => Promise.resolve(), saving: documentSaving(db, { charge: () => ({ ok: true }) as const }), prefix: "/plans" });
    await others.register(configurationRoutes, { db, prefix: "/configurations" });
    await others.register(placedObjectRoutes, { db, prefix: "/configurations/:configId/objects" });
    await others.register(configurationReviewRoutes, { db, prefix: "/configurations" });
    await others.register(publicConfigRoutes, { db, prefix: "/public" });
    await others.register(peopleRoutes, { db, prefix: "/people" });
    // What earlier suites left behind is swept before the sweep is raced.
    await cleanupPreviewConfigurations(bench.db as never, new Date());
  }, 180_000);
  beforeEach(() => { bench.nextMinute(); });
  afterAll(async () => {
    await Promise.all([sending?.close(), others?.close()]);
    await mine?.close();
    await theirs?.close();
    if (bench === undefined) return;
    await forgetWhoAsked(bench);
    await bench.close();
  });

  const as = (asker: PlanAsker, plan: PlantedPlan): Record<string, string> => bench.them.headersFor(asker, plan);
  const ask = async (method: "POST" | "PATCH" | "DELETE", asker: PlanAsker, plan: PlantedPlan, url: string, payload?: object): Promise<string> =>
    word(await others.inject({ method, url, headers: as(asker, plan), ...(payload === undefined ? {} : { payload }) }));
  const savedBy = (asker: PlanAsker) => async ({ plan, envelope }: Scene): Promise<string> => {
    const copy = copyOf(envelope);
    return word(await bench.send(plan.id, composeSave(copy, nudged(copy.document)), as(asker, plan), others));
  };
  /** Work that is no request: a pass, or an account deleted. */
  const pass = async (work: () => Promise<string>): Promise<string> => work().catch((error: unknown) => {
    const state = sqlStateOf(error);
    if (state === null) throw error;
    return state;
  });

  /** The press before, of a plan that is with the venue already when a race begins. */
  let earlier: ComposedSend | undefined;
  const sentBefore = (): ComposedSend => {
    if (earlier === undefined) throw new Error("Nothing was sent before this race");
    return earlier;
  };
  const withTheVenue = async (plan: PlantedPlan): Promise<void> => {
    earlier = composeSend(copyOf(await bench.open(plan.id, as(OWNER, plan))));
    expect(sentAnswer(await sendPlan(others, plan.id, earlier, as(OWNER, plan))).replayed).toBe(false);
    bench.nextMinute();
  };
  const withdrawn = ({ plan }: Scene): Promise<string> => ask("POST", OWNER, plan, `/configurations/${plan.id}/review/withdraw`, {});

  const OTHERS: Record<string, OtherWriter> = {
    "the sender's own save": { run: savedBy(OWNER), ends: ["done CONFIG_LOCKED", "PLAN_MOVED done"], judgedAgain: "PLAN_MOVED" },
    // The venue's admin may change a plan that is with the venue: what was sent stays what it was.
    "a colleague's save": { run: savedBy(ADMIN), ends: ["done done", "PLAN_MOVED done"], judgedAgain: "PLAN_MOVED" },
    "the same send, sent again": {
      run: async ({ plan }, send) => word(await sendPlan(others, plan.id, send, as(OWNER, plan))),
      ends: ["done done"], judgedAgain: "done", went: () => 1,
    },
    "another press of Send": {
      run: async ({ plan, envelope }) => word(await sendPlan(others, plan.id, composeSend(copyOf(envelope)), as(OWNER, plan))),
      ends: ["done INVALID_TRANSITION", "INVALID_TRANSITION done"], judgedAgain: "INVALID_TRANSITION", went: () => 1,
    },
    "a withdrawal, while its sender presses Send again": {
      prepare: withTheVenue, brief: true, run: withdrawn,
      ends: ["INVALID_TRANSITION done", "done done"], judgedAgain: "done", went: (sent) => (sent ? 2 : 1),
      after: async ({ plan }, answer) => {
        const { rows } = await bench.pool.query<{ review_status: string }>("SELECT review_status FROM configurations WHERE id = $1", [plan.id]);
        expect(rows).toEqual([{ review_status: answer.statusCode === 200 ? "submitted" : "withdrawn" }]);
      },
    },
    "a withdrawal, while the first press is asked for again": {
      prepare: withTheVenue, brief: true, sent: sentBefore, run: withdrawn,
      ends: ["done done"], judgedAgain: "done", went: () => 1,
      after: async ({ plan }, answer) => {
        const data = sentAnswer(answer);
        expect(data.replayed).toBe(true);
        expect(["submitted", "withdrawn"]).toContain(data.reviewStatus);
        const { rows } = await bench.pool.query<{ review_status: string }>("SELECT review_status FROM configurations WHERE id = $1", [plan.id]);
        expect(rows).toEqual([{ review_status: "withdrawn" }]);
      },
    },
    "a colleague's new name": {
      run: ({ plan }) => ask("PATCH", STAFF, plan, `/configurations/${plan.id}`, { name: "TEST ONLY renamed" }),
      // Once the plan is with the venue, its name is held as the rest of it is.
      ends: ["done done", "done CONFIG_LOCKED"], judgedAgain: "done", never: ["send"],
      after: async ({ plan }, answer, did) => {
        const [version] = await versionsOf(bench.pool, plan.id);
        expect(version?.payload.config.name).toBe(sentAnswer(answer).name);
        // The sender typed no name, so theirs is not put back over it.
        const { rows } = await bench.pool.query<{ name: string }>("SELECT name FROM configurations WHERE id = $1", [plan.id]);
        expect(rows).toEqual([{ name: did === "done" ? "TEST ONLY renamed" : "TEST ONLY document plan" }]);
      },
    },
    "a deletion": {
      run: ({ plan }) => ask("DELETE", OWNER, plan, `/configurations/${plan.id}`),
      ends: ["done CONFIG_LOCKED", "NOT_FOUND done"], judgedAgain: "NOT_FOUND",
    },
    "the sweep of plans nobody has touched for three days": {
      // A visitor's plan, which the venue sends.
      sender: STAFF, options: () => ({ preview: true, savedAt: new Date(Date.now() - 73 * 3_600_000) }),
      run: () => pass(async () => `swept ${String(await cleanupPreviewConfigurations(theirs.db, new Date()))}`),
      ends: ["done swept 0", "NOT_FOUND swept 1"], judgedAgain: "NOT_FOUND",
      // It passes over a plan that is held.
      never: ["other"],
    },
    "sending closed": {
      run: () => pass(async () => (await setPlanSwitches(theirs.db, { sendRoute: "closed" }, "TEST ONLY race")).sendRoute),
      ends: ["done closed", "SENDING_NOT_OPEN closed"], judgedAgain: "SENDING_NOT_OPEN",
      // A send reads the switches as they stand and holds nothing of theirs.
      never: ["send", "other"],
      tidy: () => setSending(bench.pool, "open"),
    },
    "the notes' keeping date": {
      description: () => storedPlan("carried-keys"),
      run: ({ plan }) => pass(async () => `failed ${String((await removeLapsedPieceNotes(theirs.db, [plan.id], false)).failed)}`),
      ends: ["done failed 0", "WORDS_REMOVED failed 0"], judgedAgain: "WORDS_REMOVED",
      after: async ({ plan }) => { expect(await everythingHeldOf(bench.pool, plan.id)).not.toContain(STORED_NOTE); },
    },
    "an account deleted that sends its plan": {
      // The one cycle over one plan: the deletion holds the account and wants its plans, the send holds the plan and names its sender.
      run: ({ plan }) => pass(async () => {
        const { rows } = await bench.pool.query<{ clerk: string }>("SELECT u.clerk_id AS clerk FROM users u JOIN configurations c ON c.user_id = u.id WHERE c.id = $1", [plan.id]);
        await databasePersistence(theirs.db).unlinkUser(rows[0]?.clerk ?? "", new Date());
        return "gone";
      }),
      // Who may send goes by the request's own sign-in, and a colleague's plan is still theirs to send.
      ends: ["done gone", "RETRY gone", "done 40P01"], judgedAgain: "done",
    },
  };

  /** Plants the plan, races the two at one place, and holds what must be true however they fell together. */
  async function raceAt(
    writer: OtherWriter, at: StatementRef, stopTheSend: boolean, sender?: () => Promise<{ readonly ownerId: string; readonly headers: Record<string, string> }>,
  ): Promise<{ readonly reached: boolean; readonly sent: string; readonly ended: string; readonly waited: boolean }> {
    bench.nextMinute();
    const account = await sender?.();
    const plan = await bench.plant(writer.description?.() ?? storedPlan("rigid-groups"),
      account === undefined ? writer.options?.() ?? { ownerId: bench.them.readers.owner.id } : { ownerId: account.ownerId });
    await writer.prepare?.(plan);
    const headers = account?.headers ?? as(writer.sender ?? OWNER, plan);
    const scene: Scene = { plan, envelope: await bench.open(plan.id, headers) };
    const send = writer.sent?.(scene) ?? composeSend(copyOf(scene.envelope));
    const presses = (): Promise<Answered> => sendPlan(sending, plan.id, send, headers);
    const other = (): Promise<string> => writer.run(scene, send);

    const fell = stopTheSend ? await race(bench.pool, mine, theirs, at, presses, other) : await race(bench.pool, theirs, mine, at, other, presses);
    if (!fell.reached || fell.second === null) {
      await writer.tidy?.(scene);
      return { reached: false, sent: "", ended: "", waited: false };
    }
    const [answer, did] = (stopTheSend ? [fell.first, fell.second] : [fell.second, fell.first]) as [Answered, string];
    const sent = word(answer);
    const place = `${stopTheSend ? "the send" : "the other"} stopped at ${typeof at === "number" ? String(at) : "a statement of its own"}: ${sent} ${did}`;

    const versions = await versionsOf(bench.pool, plan.id);
    const sends = await sendsOf(bench.pool, plan.id);
    const moves = (await movesOf(bench.pool, plan.id)).filter(({ to_status: to }) => to === "submitted");
    // Nothing of these plans changes between two sends, so all of them are of one version.
    const went = writer.went?.(sent === "done", did) ?? (sent === "done" ? 1 : 0);
    expect({ versions: versions.length, sends: sends.length, moves: moves.length, mine: sends.some(({ send_key: key }) => key === send.key) }, place)
      .toEqual({ versions: Math.min(went, 1), sends: went, moves: went, mine: sent === "done" || writer.sent !== undefined });
    if (sent === "done") {
      const data = sentAnswer(answer);
      const [version] = versions;
      const frozen = PlanSnapshotV1Schema.parse(version?.payload["plan"]);
      const digest = planContentDigest(copyOf(scene.envelope).document);
      expect({ frozen: [frozen.revision, frozen.contentDigest], answered: [data.snapshot.revision, data.snapshot.contentDigest], made: sends.every((one) => one.snapshot_id === version?.id) }, place)
        .toEqual({ frozen: [send.body.revision, digest], answered: [send.body.revision, digest], made: true });
      // What was frozen is what was on screen, but for the words an erasure has since taken out of both.
      const { rows: [now] } = await bench.pool.query<{ document: unknown; revision: number }>(
        "SELECT d.document, c.revision FROM plan_documents d JOIN configurations c ON c.id = d.configuration_id WHERE c.id = $1", [plan.id]);
      if (now?.revision === frozen.revision) {
        expect(frozen.document, place).toEqual(travelFromStored(StoredPlanDocumentV1Schema.parse(now.document), () => undefined));
      } else expect(planContentDigest(frozen.document), place).toBe(digest);
    }
    // Told to try again, the same press sends it.
    if (sent === "RETRY") expect(sentAnswer(await presses()), place).toMatchObject({ replayed: false, reviewStatus: "submitted" });
    await writer.after?.(scene, answer, did);
    await writer.tidy?.(scene);
    return { reached: true, sent, ended: `${sent} ${did}`, waited: fell.waited };
  }

  /** The gate's own places in a send: every fifth, from the first to the fifth in turn. */
  let nth = 0;
  const step = WHOLE_RUN ? 1 : 5;

  async function everyPlace(writer: OtherWriter, sender?: Parameters<typeof raceAt>[3]): Promise<void> {
    const between = await raceAt(writer, takesThePlan, true, sender);
    expect({ reached: between.reached, waited: between.waited, sent: between.sent }, "with the other once the sender was let in")
      .toEqual({ reached: true, waited: false, sent: writer.judgedAgain });
    const ends = new Set([between.ended]);
    for (const stopTheSend of [true, false]) {
      let waited = false;
      let places = 0;
      // A short send is stopped at each of its statements, and the other at each of its first six.
      const each = stopTheSend && writer.brief === true;
      for (let at = stopTheSend && !each ? 1 + (nth += 1) % step : 1; ; at += each || (!stopTheSend && at < 6) ? 1 : step) {
        const one = await raceAt(writer, stopTheSend ? placeInTheSend(at) : at, stopTheSend, sender);
        if (!one.reached) break;
        places += 1;
        ends.add(one.ended);
        waited ||= one.waited;
      }
      // Each has statements to be stopped at, and at some of them the other has to wait, unless it never does.
      expect(places).toBeGreaterThan(stopTheSend && !each ? 15 / step : 1);
      const kept = stopTheSend ? "other" : "send";
      expect(waited, `whether the ${kept} was kept waiting`).toBe(writer.never?.includes(kept) !== true);
    }
    expect([...ends].filter((one) => !writer.ends.includes(one))).toEqual([]);
  }

  it.each(Object.keys(OTHERS).filter((name) => name !== "an account deleted that sends its plan"))("%s", async (name) => whileSending(bench, async () => {
    const writer = OTHERS[name];
    if (writer === undefined) throw new Error(`No writer: ${name}`);
    await everyPlace(writer);
  }));

  /** One of the venue's team for one case or one race, whose account may then be deleted: a plan they made is the venue's from then on. */
  async function newcomer(role: "staff" | "sales"): Promise<{ readonly ownerId: string; readonly clerkId: string; readonly headers: Record<string, string> }> {
    const id = randomUUID();
    const clerkId = `user_${id.replaceAll("-", "")}`;
    const account = { id, email: `${id}@example.test`, name: "TEST ONLY leaving", role, platformRole: "none" as const, venueId: bench.them.venueId };
    await bench.db.insert(schema.users).values({ ...account, clerkId });
    return { ownerId: id, clerkId, headers: { authorization: `Bearer ${JSON.stringify(account)}` } };
  }

  it("an account deleted that sends its plan: PostgreSQL ends one of the two whole, and sent again the plan goes", async () => whileSending(bench, async () => {
    const writer = OTHERS["an account deleted that sends its plan"];
    if (writer === undefined) throw new Error("No such writer");
    // Somebody new on the venue's team for each race: an account is deleted once.
    await everyPlace(writer, () => newcomer("staff"));
  }));

  it("somebody whose account goes while their send is on its way does not send the plan, which is not theirs any more: who may is asked again once it is held", async () => whileSending(bench, async () => {
    // The venue's sales are not on its floor: they send what they made themselves, and nothing else of the venue's.
    const { ownerId, clerkId, headers } = await newcomer("sales");
    const plan = await bench.plant(storedPlan("rigid-groups"), { ownerId });
    const send = composeSend(copyOf(await bench.open(plan.id, headers)));
    const fell = await race(bench.pool, mine, theirs, takesThePlan, () => sendPlan(sending, plan.id, send, headers), () => databasePersistence(theirs.db).unlinkUser(clerkId, new Date()));
    expect([fell.reached, fell.waited]).toEqual([true, false]);
    expect([fell.first.statusCode, fell.first.json<{ code: string }>().code]).toEqual([403, "FORBIDDEN"]);
    expect([await versionsOf(bench.pool, plan.id), await movesOf(bench.pool, plan.id), await sendsOf(bench.pool, plan.id)]).toEqual([[], [], []]);
  }));

  it("an erasure of somebody the plan names: their name is in no copy, the one that went to the venue among them, whichever came first", async () => whileSending(bench, async () => {
    // Somebody else in each race: an erasure takes one person's name out, wherever theirs is written.
    let name = "";
    let person = "";
    await everyPlace({
      description: () => {
        name = `Ailsa R${randomUUID().slice(0, 8).replace(/\d/gu, (digit) => "ghijklmnop".charAt(Number(digit)))}`;
        const table = storedPlan("rigid-groups");
        const pieces = table.stored.room.pieces.map((piece, n) => (n === 0 ? { ...piece, label: `Table for ${name}` } : piece));
        return { ...table, stored: { ...table.stored, room: { ...table.stored.room, pieces } } };
      },
      prepare: async (plan) => { person = (await askedAbout(bench, plan.id, name)).personId ?? ""; },
      run: ({ plan }) => ask("POST", ADMIN, plan, `/people/${person}/erase`, {}),
      ends: ["done done", "WORDS_REMOVED done"], judgedAgain: "WORDS_REMOVED",
      after: async ({ plan }) => { expect(await everythingHeldOf(bench.pool, plan.id)).not.toContain(name); },
    });
  }));

  it("the older planner never writes a document plan, whenever it comes: not its save, not its visitors' save, not its submit", async () => whileSending(bench, async () => {
    const nothing = { expectedRevision: 1, objects: [] };
    const older: readonly (readonly [string, Pick<OtherWriter, "sender" | "options" | "run">, readonly string[]])[] = [
      ["a save", { run: ({ plan }) => ask("POST", OWNER, plan, `/configurations/${plan.id}/objects/batch`, nothing) }, ["done PLAN_FORMAT_NEWER"]],
      ["a visitor's save", {
        sender: STAFF, options: () => ({ preview: true }), run: ({ plan }) => ask("POST", MAKER, plan, `/public/configurations/${plan.id}/objects/batch`, nothing),
      }, ["done PLAN_FORMAT_NEWER"]],
      // Its submit is told where the plan is once it has gone, and until then that it was last saved in the new planner.
      ["a submit", { run: async ({ plan }) => word(await submitTo(others, plan.id, {}, as(OWNER, plan))) }, ["done PLAN_FORMAT_NEWER", "done INVALID_TRANSITION"]],
    ];
    for (const [what, writer, ends] of older) {
      const met = new Set<string>();
      for (let at = 1; ; at += step) {
        const one = await raceAt({ ...writer, ends, judgedAgain: "done" }, placeInTheSend(at), true);
        if (!one.reached) break;
        met.add(one.ended);
        expect(one.waited, what).toBe(false);
      }
      expect([...met].filter((one) => !ends.includes(one)), what).toEqual([]);
      expect(met.has("done PLAN_FORMAT_NEWER"), what).toBe(true);
    }
  }));

  it("a layout kept as rows that becomes a document while its submit waits is not sent as rows", async () => whileSending(bench, async () => {
    const { owner } = bench.them.readers;
    const plan = await bench.them.insertPlan({ ownerId: owner.id });
    const fell = await race(bench.pool, mine, theirs, takesThePlan, () => submitTo(sending, plan.id, {}, as(OWNER, plan)),
      () => bench.pool.query("UPDATE configurations SET plan_format = 2 WHERE id = $1", [plan.id]));
    expect(fell.reached).toBe(true);
    expect([fell.first.statusCode, fell.first.json<{ code: string }>().code]).toEqual([409, "SNAPSHOT_CONFLICT"]);
    expect([await versionsOf(bench.pool, plan.id), await movesOf(bench.pool, plan.id), await sendsOf(bench.pool, plan.id)]).toEqual([[], [], []]);
  }));

  // --- The connection ---------------------------------------------------------

  const TYPED = "TEST ONLY typed with the send";
  /** A new plan as its owner has it on screen, with one press of Send that carries a name they typed. */
  async function pressedOnce(): Promise<{ readonly plan: PlantedPlan; readonly headers: Record<string, string>; readonly send: ComposedSend }> {
    bench.nextMinute();
    const plan = await bench.plant(storedPlan("carried-keys"), { ownerId: bench.them.readers.owner.id });
    const headers = as(OWNER, plan);
    return { plan, headers, send: composeSend(copyOf(await bench.open(plan.id, headers)), { name: TYPED }) };
  }

  /**
   * Presses Send with one thing done to one statement, at each statement as far as the first after the commit; the gate
   * takes a fifth of them, and always the last two. `check` is told what each came to.
   */
  async function atEveryStatement(what: (at: StatementRef, seen: (text: string) => void) => AtStatement, check: (text: string, stands: "as it was" | "sent") => void): Promise<void> {
    const whole = await pressedOnce();
    await mine.quiet();
    mine.follow(null);
    sentAnswer(await sendPlan(sending, whole.plan.id, whole.send, whole.headers));
    const last = mine.statements.findIndex(commits) + 2;
    expect(last).toBeGreaterThan(15);

    for (let at = 1; at <= last; at += 1) {
      if (at % step !== 0 && at < last - 1) continue;
      const { plan, headers, send } = await pressedOnce();
      const before = await everythingHeldOf(bench.pool, plan.id);
      let met = "";
      await mine.quiet();
      mine.follow(what(placeInTheSend(at), (text) => { met = text.toLowerCase(); }));
      const answer = await sendPlan(sending, plan.id, send, headers);
      mine.follow(null);
      const where = `statement ${String(at)} of ${String(last)}, ${met.slice(0, 60)}`;
      expect(met, where).not.toBe("");
      const stands = await everythingHeldOf(bench.pool, plan.id) === before ? "as it was" : "sent";
      check(met, stands);
      // Whatever it is answered, it is not told that the plan went when it did not.
      if (answer.statusCode === 200) expect(stands, where).toBe("sent");

      // The same press again settles it: the plan went once, whichever had happened, and was announced for that one time.
      mail.keys.clear();
      bench.nextMinute();
      const data: PlanSendAnswer["data"] = sentAnswer(await sendPlan(others, plan.id, send, headers));
      expect({ replayed: data.replayed, name: data.name, status: data.reviewStatus }, where)
        .toEqual({ replayed: stands === "sent", name: TYPED, status: "submitted" });
      const versions = await versionsOf(bench.pool, plan.id);
      expect([versions.length, (await sendsOf(bench.pool, plan.id)).length, (await movesOf(bench.pool, plan.id)).length], where).toEqual([1, 1, 1]);
      await announced(versions[0]?.id ?? "", data.sentAt);
    }
  }

  /** Waits until each of the venue's people has been told of this submission, and holds that nobody was told of another of this version. */
  async function announced(snapshotId: string, sentAt: string): Promise<void> {
    const { admin, manager, staff } = bench.them.readers;
    const version = `config-submitted:${snapshotId}:`;
    const key = (id: string): string => `${version}${String(Date.parse(sentAt))}:${id}`;
    const until = performance.now() + 10_000;
    while (![admin, manager, staff].every(({ id }) => mail.keys.has(key(id)))) {
      if (performance.now() > until) throw new Error(`The venue was not told of the submission: ${JSON.stringify([...mail.keys])}`);
      await new Promise((resolve) => { setTimeout(resolve, 5); });
    }
    expect([...mail.keys].filter((one) => one.startsWith(version) && !one.startsWith(key("")))).toEqual([]);
  }

  it("the connection ended before any statement leaves the plan as it was, and the same press again sends it", async () => whileSending(bench, async () => {
    let cut = 0;
    await atEveryStatement(
      (at, seen) => ({ at, before: async (text, serverProcess) => {
        seen(text);
        await bench.pool.query("SELECT pg_terminate_backend($1, 5000)", [serverProcess]);
      } }),
      (text, stands) => {
        // The one place after the commit is the first reading for the emails.
        if (stands === "sent") cut += 1;
        else expect(cut, text).toBe(0);
      },
    );
    expect(cut).toBe(1);
    expect(said.join("\n")).not.toContain("CANARY");
  }));

  it("the statements of a send are counted once nothing of the one before it runs", async () => {
    const before = (async () => {
      await mine.db.execute(sql`SELECT pg_sleep(0.1)`);
      await mine.db.execute(sql`SELECT 1`);
    })();
    await mine.quiet();
    mine.follow(null);
    await before;
    expect(mine.statements).toEqual([]);
  });

  it("an answer lost at any statement leaves the plan as it was until the commit, which sent it, and the same press again says so", async () => whileSending(bench, async () => {
    const sent: string[] = [];
    await atEveryStatement(
      (at, seen) => ({ at, before: (text) => {
        seen(text);
        return Promise.resolve();
      }, answerLost: true }),
      (text, stands) => {
        if (stands === "sent") sent.push(text);
        else expect(sent, text).toEqual([]);
      },
    );
    // The commit whose answer was lost, and the first reading for the emails.
    expect(sent).toHaveLength(2);
    expect(sent[0]).toBe("commit");
  }));

  it("a send that takes its time is of one moment: its version, its plan and its record say the same, and the venue is told", async () => whileSending(bench, async () => {
    const { plan, headers, send } = await pressedOnce();
    const at = new Date().toISOString();
    mail.keys.clear();
    // A minute goes by before the version is written, and with it all that follows.
    mine.follow({ at: (text) => text.toLowerCase().startsWith('insert into "configuration_sheet_snapshots"'), before: () => {
      bench.nextMinute();
      return Promise.resolve();
    } });
    const data = sentAnswer(await sendPlan(sending, plan.id, send, headers));
    mine.follow(null);
    expect(new Date().toISOString()).not.toBe(at);
    const { rows } = await bench.pool.query<{ submitted_at: Date }>("SELECT submitted_at FROM configurations WHERE id = $1", [plan.id]);
    const [version] = await versionsOf(bench.pool, plan.id);
    const [record] = await sendsOf(bench.pool, plan.id);
    expect({ answered: [data.snapshot.frozenAt, data.sentAt], frozen: PlanSnapshotV1Schema.parse(version?.payload["plan"]).frozenAt, plan: rows[0]?.submitted_at.toISOString(), record: new Date(record?.sent_at ?? 0).toISOString() })
      .toEqual({ answered: [at, at], frozen: at, plan: at, record: at });
    // Its emails go only while the plan is with the venue by this very send, which the two times say.
    await announced(version?.id ?? "", at);
  }));

  /** The tables a send writes, and the column of each that names the plan. */
  const TABLES = { configurations: "id", configuration_sheet_snapshots: "configuration_id", configuration_review_history: "configuration_id", plan_sends: "configuration_id" } as const;

  /** Runs a case while every write of this plan in one of those tables is ended by PostgreSQL with this state. */
  const whileWritesEnd = async (sqlState: string, table: keyof typeof TABLES, plan: PlantedPlan, work: () => Promise<void>): Promise<void> => {
    const name = `test_only_${randomUUID().replaceAll("-", "")}`;
    await bench.pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'TEST ONLY refused' USING ERRCODE = '${sqlState}'; END $$`);
    try {
      await bench.pool.query(`CREATE TRIGGER ${name} BEFORE INSERT OR UPDATE ON ${table} FOR EACH ROW WHEN (NEW.${TABLES[table]} = '${plan.id}') EXECUTE FUNCTION ${name}()`);
      await work();
    } finally {
      await bench.pool.query(`DROP FUNCTION ${name}() CASCADE`);
    }
  };

  /** How PostgreSQL can end a write, and what the send is then answered. */
  const ENDED = [
    ["refuses", "P0001", 500, "INTERNAL_ERROR"],
    // The move is a savepoint of its own: what the send wrote before it is still there to be kept or let go.
    ["ends for a deadlock", "40P01", 409, "RETRY"],
  ] as const;

  it.each((Object.keys(TABLES) as (keyof typeof TABLES)[]).flatMap((table) => ENDED.map((how) => [...how, table] as const)))("a write that PostgreSQL %s (%s) is answered %i %s and in %s leaves nothing of the send behind, the name typed with it neither", async (_how, sqlState, status, code, table) => whileSending(bench, async () => {
    const { plan, headers, send } = await pressedOnce();
    const before = await everythingHeldOf(bench.pool, plan.id);
    await whileWritesEnd(sqlState, table, plan, async () => {
      const from = said.length;
      const answer = await sendPlan(sending, plan.id, send, headers);
      expect([answer.statusCode, answer.json<{ code: string }>().code], answer.body).toEqual([status, code]);
      expect(await everythingHeldOf(bench.pool, plan.id)).toBe(before);
      expect(said.slice(from).join("\n") + answer.body).not.toContain("CANARY");
    });
    expect(sentAnswer(await sendPlan(others, plan.id, send, headers))).toMatchObject({ replayed: false, name: TYPED, snapshot: { version: 1 } });
  }));

  it.each([
    ["an organiser's own plan is named", false],
    ["a public preview is not, because its id opens it", true],
  ] as const)("the log's line on a send, or another step of the review, that met a lock conflict: %s", async (_what, preview) => whileSending(bench, async () => {
    const plan = await bench.plant(storedPlan("rigid-groups"), { ownerId: preview ? null : bench.them.readers.owner.id, preview });
    const headers = bench.them.headersFor(STAFF, plan);
    const send = composeSend(copyOf(await bench.open(plan.id, headers)));
    /** What the line of this event calls the plan. */
    const named = async (event: string, asked: () => Promise<Answered>): Promise<unknown> => {
      const from = said.length;
      const answer = await asked();
      expect([answer.statusCode, answer.json<{ code: string }>().code], answer.body).toEqual([409, "RETRY"]);
      const lines = said.slice(from).map((line) => JSON.parse(line) as Readonly<Record<string, unknown>>).filter((line) => line["event"] === event);
      expect(lines).toHaveLength(1);
      return lines[0]?.["configId"];
    };
    const expected = preview ? undefined : plan.id;
    await whileWritesEnd("40P01", "plan_sends", plan, async () => {
      expect(await named("configuration_reviews.submit.retry", () => sendPlan(sending, plan.id, send, headers))).toBe(expected);
    });
    sentAnswer(await sendPlan(others, plan.id, send, headers));
    await whileWritesEnd("40P01", "configuration_review_history", plan, async () => {
      expect(await named("configuration_reviews.move.retry", () => sending.inject({ method: "POST", url: `/configurations/${plan.id}/review/start-review`, headers: bench.them.headersFor(MANAGER, plan), payload: {} }))).toBe(expected);
    });
  }));

  it("a manager who starts the review as the send commits finds it whole, or not there yet", async () => whileSending(bench, async () => {
    const writer: OtherWriter = {
      run: ({ plan }) => ask("POST", MANAGER, plan, `/configurations/${plan.id}/review/start-review`, {}), ends: [], judgedAgain: "",
    };
    let committed = false;
    const next: StatementRef = (text) => {
      if (committed) return true;
      committed = commits(text);
      return false;
    };
    expect(await raceAt(writer, commits, true)).toMatchObject({ reached: true, waited: false, ended: "done INVALID_TRANSITION" });
    expect(await raceAt(writer, next, true)).toMatchObject({ reached: true, waited: false, ended: "done done" });
  }));
});
