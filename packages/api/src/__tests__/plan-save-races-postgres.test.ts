import { randomUUID } from "node:crypto";
import { emptyEventInstructions, type PlanEnvelopeV1 } from "@omnitwin/types";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { claimConfigRoutes } from "../routes/claim-config.js";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";
import { configurationRoutes } from "../routes/configurations.js";
import { peopleRoutes } from "../routes/people.js";
import { phaseLayoutSnapshotRoutes } from "../routes/phase-layout-snapshots.js";
import { placedObjectRoutes } from "../routes/placed-objects.js";
import { planRoutes } from "../routes/plans.js";
import { publicConfigRoutes } from "../routes/public-configs.js";
import { databasePersistence } from "../routes/webhooks.js";
import { cleanupPreviewConfigurations } from "../services/cleanup.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import { documentSaving } from "../services/plan-document-write.js";
import { setPlanSwitches } from "../services/plan-switches.js";
import { verifyPlanProjections } from "../services/plan-verify.js";
import { removeVenueTeamMember } from "../services/venue-team-removal.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { askedAbout, forgetWhoAsked } from "./helpers/plan-people.js";
import { PLAN_ASKERS, PLAN_CHAIR, PLAN_WORDS, disposablePlatformDatabase, type PlanAsker, type PlantedPlan } from "./helpers/plan-readers.js";
import { race, watchedDatabase, type StatementRef, type WatchedDatabase } from "./helpers/plan-race.js";
import { composeSend, sendPlan, whileSending } from "./helpers/plan-sending.js";
import {
  WHOLE_RUN, composeSave, copyOf, everythingStoredOf, nudged, rowLeft, savingBench, withPieces, withoutFrozenLayouts,
  type Answered, type ComposedSave, type PlantOptions, type RowsAsLeft, type SavingBench,
} from "./helpers/plan-saving.js";
import { STORED_NOTE, storedPlan, type StoredPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// A save of a plan kept as one document, or of one kept as rows that it takes
// over, and everything else that writes such a plan, at the same moment, on
// the migrated database (T-926).
//
// Each pair is tried at every place there is: the save is stopped before each
// of its statements in turn while the other writer runs to its end or into a
// wait, and then the other way round (helpers/plan-race.ts). The platform gate
// tries a third of the places a save has, others for each writer, and of the
// other writer's the first six and a third of the rest. In every run each other
// writer also goes all the way once between the save's two judgements, and what
// the save is then answered is named.
//
// Whatever way they fall together, neither may fail, wait for ever or be ended
// for a deadlock, but for the two cycles that services/plan-document-write.ts
// names; a save that is answered 200 is there whole, one that is refused left
// nothing; and the plan's rows are what its document says.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan save races");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

// A submit writes its emails down after it has answered. Those statements would be counted, and stopped, as the next
// writer's own, which then runs on unheld.
vi.mock("../services/email.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sendEmailAsync: () => undefined,
}));

const { "the venue's staff": STAFF, "the venue's admin": ADMIN, "the venue's manager": MANAGER, "the owner": OWNER, "a link": LINK } = PLAN_ASKERS;
/** The maker's own account: the one that takes the plan over. */
const MAKER_SIGNED_IN = PLAN_ASKERS["its maker, signed in"];

/** An answer in a word: its status when it is well, and otherwise its code. */
const word = (answer: Answered): string => (answer.statusCode < 300 ? "done" : answer.json<{ code?: string }>().code ?? String(answer.statusCode));

/** The statement that takes the plan's row for a save: it has been judged once, and holds nothing yet. */
const takesThePlan = (text: string): boolean => / for update\b/u.test(text);

/** A plan to race over, and what the case knows of it. */
interface Scene { readonly plan: PlantedPlan; readonly envelope: PlanEnvelopeV1 }

interface OtherWriter {
  /** Who sends the save. */
  readonly saver: PlanAsker;
  /** The plan as it is planted, made anew for each race: its pieces' ids are its own. */
  readonly description?: () => StoredPlan;
  readonly options?: () => PlantOptions;
  /** The plan is one of the older planner's, kept as rows until this save takes it over. */
  readonly keptAsRows?: true;
  /** What the older planner left of it, made anew for each race. Its two pieces unless said. */
  readonly left?: () => RowsAsLeft;
  /** Before the plan is opened. */
  readonly prepare?: (plan: PlantedPlan) => Promise<unknown>;
  readonly sent?: (scene: Scene) => PlanSentDocumentV1;
  readonly run: (scene: Scene, save: ComposedSave) => Promise<string>;
  /** Every way the two may end, the save first. */
  readonly ends: readonly string[];
  /** What the save is answered when the other came and went after it was judged and before it held the plan. */
  readonly judgedAgain: string;
  /** Which of the two is never kept waiting by the other, and why, where one is not: both are otherwise seen to wait. */
  readonly never?: readonly ("save" | "other")[];
  /** Saves of this plan the other writer makes itself, when it ends so. */
  readonly saves?: (ended: string) => number;
  /** Versions it makes in the older planner, which are no saves of a document. */
  readonly versions?: (ended: string) => number;
  /** What must be true once both have ended, the other one so. */
  readonly after?: (scene: Scene, ended: string) => Promise<void>;
  /** Undoes what the plan's removal, or the next race, could not be done with. */
  readonly tidy?: (scene: Scene) => Promise<unknown>;
}

describe.skipIf(target === undefined)("a save and another writer of the same plan, on the migrated database", { timeout: 240_000 }, () => {
  let bench: SavingBench;
  let mine: WatchedDatabase;
  let theirs: WatchedDatabase;
  /** The plan routes with saving, each on its own watched connections; and every other route that writes a plan. */
  let saving: FastifyInstance;
  let savingToo: FastifyInstance;
  let others: FastifyInstance;
  let phase: { readonly eventId: string; readonly phaseId: string };

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    bench = await savingBench(target, "plan_save_races");
    mine = watchedDatabase(target, `the_save_${randomUUID()}`);
    theirs = watchedDatabase(target, `the_other_${randomUUID()}`);
    const plans = async (on: WatchedDatabase): Promise<FastifyInstance> => {
      const server = Fastify();
      const budget = { charge: () => ({ ok: true }) as const };
      await server.register(planRoutes, { db: on.db, codeLimit: () => Promise.resolve(), saving: documentSaving(on.db, budget), prefix: "/plans" });
      return server;
    };
    saving = await plans(mine);
    savingToo = await plans(theirs);
    others = Fastify();
    const { db } = theirs;
    await others.register(configurationRoutes, { db, prefix: "/configurations" });
    await others.register(placedObjectRoutes, { db, prefix: "/configurations/:configId/objects" });
    await others.register(publicConfigRoutes, { db, prefix: "/public" });
    await others.register(claimConfigRoutes, { db, prefix: "/configurations" });
    await others.register(configurationReviewRoutes, { db, prefix: "/configurations" });
    await others.register(phaseLayoutSnapshotRoutes, { db, prefix: "/events" });
    await others.register(peopleRoutes, { db, prefix: "/people" });
    // What earlier suites left behind is swept before the sweep is raced.
    await cleanupPreviewConfigurations(bench.db as never, new Date());

    phase = { eventId: randomUUID(), phaseId: randomUUID() };
    await bench.db.insert(schema.events).values({ id: phase.eventId, venueId: bench.them.venueId, name: "TEST ONLY raced event" });
    await bench.db.insert(schema.eventPhases).values({ id: phase.phaseId, eventId: phase.eventId, spaceId: bench.them.hallId, templateKey: "dinner", name: "Dinner", sortOrder: 0 });
  }, 180_000);
  beforeEach(() => { bench.nextMinute(); });
  afterAll(async () => {
    await Promise.all([saving?.close(), savingToo?.close(), others?.close()]);
    await mine?.close();
    await theirs?.close();
    if (bench === undefined) return;
    await forgetWhoAsked(bench);
    await bench.close();
  });

  const owned = (): PlantOptions => ({ ownerId: bench.them.readers.owner.id });
  const send = (method: "POST" | "PATCH" | "DELETE", asker: PlanAsker, scene: Pick<Scene, "plan">, path: string, payload?: object): Promise<Answered> =>
    others.inject({ method, url: path, headers: bench.them.headersFor(asker, scene.plan), ...(payload === undefined ? {} : { payload }) });
  const onPlan = (method: "POST" | "PATCH" | "DELETE", asker: PlanAsker, path: string, payload?: object) => async ({ plan }: Pick<Scene, "plan">): Promise<string> =>
    word(await send(method, asker, { plan }, `/configurations/${plan.id}${path}`, payload));
  /** The owner sends the plan to the venue, as they have it on screen. */
  const sentByTheOwner = async ({ plan, envelope }: Scene): Promise<string> =>
    word(await sendPlan(others, plan.id, composeSend(copyOf(envelope)), bench.them.headersFor(OWNER, plan)));
  /** A plan that is with the venue, and with `started` one whose review has begun: only that one can be approved. */
  const withTheVenue = (started: boolean) => async (plan: PlantedPlan): Promise<void> => {
    const envelope = await bench.open(plan.id, bench.them.headersFor(OWNER, plan));
    // One kept as rows went there from the older planner, by that planner's own button.
    expect(await (envelope.plan.format === 1 ? onPlan("POST", OWNER, "/review/submit", {})({ plan }) : sentByTheOwner({ plan, envelope }))).toBe("done");
    if (started) expect(await onPlan("POST", MANAGER, "/review/start-review", {})({ plan })).toBe("done");
  };
  /** Work that is no request: a pass, or an account deleted. */
  const pass = async (work: () => Promise<string>): Promise<string> => work().catch((error: unknown) => {
    const state = sqlStateOf(error);
    if (state === null) throw error;
    return state;
  });

  /** The account of the browser that made the plan takes it over from there. */
  const claim: OtherWriter["run"] = async ({ plan }) => word(await send("POST", MAKER_SIGNED_IN, { plan }, `/configurations/${plan.id}/claim`, { claimSecret: plan.secret }));

  /** Event details saved from a sheet that opened with these. */
  const eventDetails = (opened: ReturnType<typeof emptyEventInstructions>): OtherWriter["run"] =>
    onPlan("PATCH", OWNER, "", { metadata: { instructions: { ...opened, accessNotes: "TEST ONLY by the lift" } }, instructionsBase: opened });

  const OTHERS: Record<string, OtherWriter> = {
    "a colleague's save from the same version": {
      saver: STAFF,
      run: async ({ plan, envelope }) => {
        const copy = copyOf(envelope);
        return word(await bench.send(plan.id, composeSave(copy, nudged(copy.document, 0.5)), bench.them.headersFor(MANAGER, plan), savingToo));
      },
      ends: ["done REVISION_CONFLICT", "REVISION_CONFLICT done"], judgedAgain: "REVISION_CONFLICT", saves: (ended) => (ended === "done" ? 1 : 0),
    },
    "a colleague's save of the plan just as it stands": {
      saver: STAFF,
      // The document and its digest stay as they were: only the version says that somebody saved.
      run: async ({ plan, envelope }) => word(await bench.send(plan.id, composeSave(copyOf(envelope)), bench.them.headersFor(MANAGER, plan), savingToo)),
      ends: ["done REVISION_CONFLICT", "REVISION_CONFLICT done"], judgedAgain: "REVISION_CONFLICT", saves: (ended) => (ended === "done" ? 1 : 0),
    },
    "the same save, sent again": {
      saver: STAFF,
      run: async ({ plan }, save) => word(await bench.send(plan.id, save, bench.them.headersFor(STAFF, plan), savingToo)),
      ends: ["done done"], judgedAgain: "done",
    },
    "its maker's account taking the plan over": {
      saver: MAKER_SIGNED_IN, options: () => ({ preview: true }), run: claim, ends: ["done done", "RETRY done"], judgedAgain: "RETRY",
    },
    "a claim that closes the plan to its link": {
      saver: LINK, options: () => ({ preview: true }), run: claim, ends: ["done done", "PLAN_NOT_FOUND done"], judgedAgain: "PLAN_NOT_FOUND",
    },
    "a submit": {
      // A send names the version it was made from, so of the two only one is done: the other finds the plan changed, or sent.
      saver: OWNER, run: sentByTheOwner, ends: ["done PLAN_MOVED", "CONFIG_LOCKED done"], judgedAgain: "CONFIG_LOCKED",
    },
    "an approval, while the venue's admin saves": {
      saver: ADMIN, prepare: withTheVenue(true), run: onPlan("POST", MANAGER, "/review/approve", {}), ends: ["done done"], judgedAgain: "done",
    },
    "a withdrawal, while the venue's admin saves": {
      saver: ADMIN, prepare: withTheVenue(false), run: onPlan("POST", OWNER, "/review/withdraw", {}), ends: ["done done"], judgedAgain: "done",
    },
    "a deletion": {
      // It holds the plan from its first look to its end (services/layout-removal.ts), so a save that comes between waits,
      // and is then told that there is no such plan: it is never stored in a plan that has been taken out.
      saver: STAFF, run: onPlan("DELETE", OWNER, ""), ends: ["done done", "PLAN_NOT_FOUND done"], judgedAgain: "PLAN_NOT_FOUND",
    },
    "a new name": {
      saver: STAFF, run: onPlan("PATCH", OWNER, "", { name: "TEST ONLY renamed" }), ends: ["done done"], judgedAgain: "done", never: ["save"],
      after: async ({ plan }) => { expect(await everythingStoredOf(bench.pool, plan.id)).toContain("TEST ONLY renamed"); },
    },
    "Event details": {
      saver: STAFF, run: eventDetails(emptyEventInstructions()), ends: ["done done"], judgedAgain: "done",
      after: async ({ plan }) => { expect(await everythingStoredOf(bench.pool, plan.id)).toContain("TEST ONLY by the lift"); },
    },
    "a save by the older planner": {
      saver: STAFF, run: onPlan("POST", OWNER, "/objects/batch", { expectedRevision: 1, objects: [] }), ends: ["done PLAN_FORMAT_NEWER"], judgedAgain: "done",
    },
    "a freeze of the layout for its event": {
      saver: STAFF,
      run: async ({ plan }) => word(await send("POST", ADMIN, { plan }, `/events/${phase.eventId}/phases/${phase.phaseId}/layout-snapshots`, { configurationId: plan.id })),
      ends: ["done done", "done CONFIGURATION_CHANGED_DURING_FREEZE"], judgedAgain: "done",
      tidy: ({ plan }) => withoutFrozenLayouts(bench.pool, plan.id),
    },
    "the sweep of plans nobody has touched for three days": {
      saver: LINK, options: () => ({ preview: true, savedAt: new Date(Date.now() - 73 * 3_600_000) }),
      run: () => pass(async () => `swept ${String(await cleanupPreviewConfigurations(theirs.db, new Date()))}`),
      ends: ["done swept 0", "PLAN_NOT_FOUND swept 1"], judgedAgain: "PLAN_NOT_FOUND",
      // It passes over a plan that is held.
      never: ["other"],
    },
    "the save route closed": {
      saver: STAFF,
      run: () => pass(async () => (await setPlanSwitches(theirs.db, { saveRoute: "closed" }, "TEST ONLY race")).saveRoute),
      ends: ["done closed", "SAVING_NOT_OPEN closed"], judgedAgain: "SAVING_NOT_OPEN",
      // A save reads the switches as they stand and holds nothing of theirs.
      never: ["save", "other"],
      tidy: () => setPlanSwitches(bench.db as never, { saveRoute: "open" }, "TEST ONLY race"),
    },
    "the notes' keeping date": {
      saver: STAFF, description: () => storedPlan("carried-keys"),
      run: ({ plan }) => pass(async () => `failed ${String((await removeLapsedPieceNotes(theirs.db, [plan.id], false)).failed)}`),
      ends: ["done failed 0", "WORDS_REMOVED failed 0"], judgedAgain: "WORDS_REMOVED",
      after: async ({ plan }) => { expect(await everythingStoredOf(bench.pool, plan.id)).not.toContain(STORED_NOTE); },
    },
    "an account deleted that owns the plan": {
      // The one cycle over one plan: the deletion holds the account and wants its plans, the save holds the plan and names its saver.
      saver: OWNER,
      run: ({ plan }) => pass(async () => {
        const { rows } = await bench.pool.query<{ clerk: string }>("SELECT u.clerk_id AS clerk FROM users u JOIN configurations c ON c.user_id = u.id WHERE c.id = $1", [plan.id]);
        await databasePersistence(theirs.db).unlinkUser(rows[0]?.clerk ?? "", new Date());
        return "gone";
      }),
      // Who may save goes by the request's own sign-in, and a colleague's plan is still theirs to save.
      ends: ["done gone", "RETRY gone", "done 40P01"], judgedAgain: "done",
    },
    "its owner taken off the venue's team": {
      // The removal holds the account and wants its plans, as the deletion does, and is no cycle: it changes no key of
      // the account, so its hold lets the save name its saver (services/venue-team-removal.ts, FOR NO KEY UPDATE).
      saver: OWNER,
      run: ({ plan }) => pass(async () => {
        const { rows } = await bench.pool.query<{ id: string }>("SELECT user_id AS id FROM configurations WHERE id = $1", [plan.id]);
        return (await removeVenueTeamMember(theirs.db, { venueId: bench.them.venueId, userId: rows[0]?.id ?? "", actorUserId: bench.them.readers.admin.id })).kind;
      }),
      ends: ["done removed"], judgedAgain: "done",
      after: async ({ plan }) => {
        const { rows } = await bench.pool.query<{ user_id: string | null }>("SELECT user_id FROM configurations WHERE id = $1", [plan.id]);
        expect(rows).toEqual([{ user_id: null }]);
      },
    },
  };

  /** The same meeting over a plan kept as rows. */
  const overRows = (name: string, change: Partial<OtherWriter> = {}): OtherWriter => {
    const writer = OTHERS[name];
    if (writer === undefined) throw new Error(`No writer: ${name}`);
    return { ...writer, keptAsRows: true, ...change };
  };
  /** What an adoption meets: the older planner itself, whose save is on its way, and what every save meets. */
  const OVER_ROWS: Record<string, OtherWriter> = {
    "a save of the whole plan by the older planner": {
      saver: STAFF, keptAsRows: true, run: onPlan("POST", OWNER, "/objects/batch", { expectedRevision: 7, objects: [] }),
      ends: ["done PLAN_FORMAT_NEWER", "REVISION_CONFLICT done"], judgedAgain: "REVISION_CONFLICT", versions: (ended) => (ended === "done" ? 1 : 0),
    },
    "one piece moved by the older planner": {
      // It makes no version of the plan: only what the plan holds says that somebody was there.
      saver: STAFF, keptAsRows: true,
      run: ({ plan, envelope }) => onPlan("PATCH", OWNER, `/objects/${String(envelope.document.room.pieces[0]?.id)}`, { positionX: 1.125 })({ plan }),
      ends: ["done PLAN_FORMAT_NEWER", "REVISION_CONFLICT done"], judgedAgain: "REVISION_CONFLICT",
    },
    "a guest count changed in the older planner": {
      // It makes no version of the plan either, and it is no part of what a copy was made from: before the save it stands.
      saver: STAFF, keptAsRows: true, run: onPlan("PATCH", OWNER, "", { guestCount: 12 }), ends: ["done done", "done PLAN_FORMAT_NEWER"], judgedAgain: "done", never: ["save"],
      after: async ({ plan }, ended) => {
        const { rows } = await bench.pool.query<{ guests: number; entry: number }>(
          `SELECT c.guest_count AS guests, (h.payload #>> '{earlier,guestCount}')::int AS entry
           FROM configurations c JOIN configuration_layout_revisions h ON h.configuration_id = c.id AND h.source = 'plan_document' WHERE c.id = $1`, [plan.id]);
        const guests = ended === "done" ? 12 : 48;
        expect(rows).toEqual([{ guests, entry: guests }]);
      },
    },
    "adoption closed": {
      saver: STAFF, keptAsRows: true,
      run: () => pass(async () => (await setPlanSwitches(theirs.db, { adoption: "closed" }, "TEST ONLY race")).adoption),
      ends: ["done closed", "SAVING_NOT_OPEN closed"], judgedAgain: "SAVING_NOT_OPEN", never: ["save", "other"],
      tidy: () => bench.adoption("open"),
    },
    "a colleague who takes it over from the same version": overRows("a colleague's save from the same version"),
    "the same save, sent again": overRows("the same save, sent again"),
    "a submit from the older planner": {
      // Whoever presses it once the plan is taken over is told that, and never that somebody else is sending the plan.
      saver: OWNER, keptAsRows: true, run: onPlan("POST", OWNER, "/review/submit", {}), ends: ["done PLAN_FORMAT_NEWER", "CONFIG_LOCKED done"], judgedAgain: "CONFIG_LOCKED",
    },
    "the notes' keeping date": overRows("the notes' keeping date", {
      after: async ({ plan }) => { expect(await everythingStoredOf(bench.pool, plan.id)).not.toContain(PLAN_WORDS.note); },
    }),
    // These read nothing of how a plan is kept, or are refused as the piece moved above is: the longer run meets them.
    ...(WHOLE_RUN ? {
      "one piece added by the older planner": {
        saver: STAFF, keptAsRows: true, run: onPlan("POST", OWNER, "/objects", { assetDefinitionId: PLAN_CHAIR, positionX: 3, positionY: 0, positionZ: 3 }),
        ends: ["done PLAN_FORMAT_NEWER", "REVISION_CONFLICT done"], judgedAgain: "REVISION_CONFLICT",
      } satisfies OtherWriter,
      "one piece taken out by the older planner": {
        saver: STAFF, keptAsRows: true,
        run: ({ plan, envelope }: Scene) => onPlan("DELETE", OWNER, `/objects/${String(envelope.document.room.pieces[0]?.id)}?notesIncluded=true`)({ plan }),
        ends: ["done PLAN_FORMAT_NEWER", "REVISION_CONFLICT done"], judgedAgain: "REVISION_CONFLICT",
      } satisfies OtherWriter,
      "an approval, while the venue's admin saves": overRows("an approval, while the venue's admin saves"),
      "a withdrawal, while the venue's admin saves": overRows("a withdrawal, while the venue's admin saves"),
      "a deletion": overRows("a deletion"),
      "a new name": overRows("a new name"),
      // An older plan is planted with some, which its sheet opened with.
      "Event details": overRows("Event details", { run: eventDetails({ ...emptyEventInstructions(), accessNotes: PLAN_WORDS.instructions }) }),
      "a freeze of the layout for its event": overRows("a freeze of the layout for its event"),
    } : {}),
  };

  /**
   * What meets a save of a visitor's plan kept as rows. While it belongs to nobody no save takes it over: the save is
   * refused at its first judgement, holds nothing, and neither of the two waits. One of the others makes the plan
   * somebody's meanwhile. `ends` are all of the ways the two do end.
   */
  const visitors = { keptAsRows: true, options: () => ({ preview: true }), judgedAgain: "SAVING_NOT_OPEN", never: ["save", "other"] } as const;
  const OVER_A_VISITORS_PLAN: Record<string, OtherWriter> = {
    "the sweep of plans nobody has touched for three days": overRows("the sweep of plans nobody has touched for three days", {
      ends: ["SAVING_NOT_OPEN swept 1", "PLAN_NOT_FOUND swept 1"],
      // One that no sweep came to would be counted by the next.
      tidy: ({ plan }) => bench.pool.query("DELETE FROM configurations WHERE id = $1", [plan.id]),
    }),
    "a claim, while the venue's staff save": { ...visitors, saver: STAFF, run: claim, ends: ["done done", "SAVING_NOT_OPEN done"] },
    "a claim, while its maker saves": { ...visitors, saver: MAKER_SIGNED_IN, run: claim, ends: ["done done", "RETRY done", "SAVING_NOT_OPEN done"] },
    "a claim that closes the plan to its link": { ...visitors, saver: LINK, run: claim, ends: ["PLAN_NOT_FOUND done", "SAVING_NOT_OPEN done"] },
    "a save by the browser that made it, in the older planner": {
      ...visitors, saver: LINK,
      run: async ({ plan }) => word(await others.inject({
        method: "POST", url: `/public/configurations/${plan.id}/objects/batch`, headers: bench.them.headersFor(PLAN_ASKERS["its maker"], plan),
        payload: { expectedRevision: 7, notesIncluded: true, objects: [] },
      })),
      ends: ["SAVING_NOT_OPEN done"], versions: () => 1,
    },
  };

  /** Plants the plan, races the two at one place, and holds what must be true however they fell together. */
  async function raceAt(writer: OtherWriter, at: StatementRef, stopTheSave: boolean, saver?: () => Promise<{ readonly ownerId: string; readonly headers: Record<string, string> }>): Promise<{ readonly reached: boolean; readonly saved: string; readonly ended: string; readonly waited: boolean }> {
    bench.nextMinute();
    const account = await saver?.();
    const options = account === undefined ? writer.options?.() ?? owned() : { ownerId: account.ownerId };
    const plan = writer.keptAsRows === true ? await bench.plantRows(options, writer.left?.()) : await bench.plant(writer.description?.() ?? storedPlan("rigid-groups"), options);
    await writer.prepare?.(plan);
    const headers = account?.headers ?? bench.them.headersFor(writer.saver, plan);
    const scene: Scene = { plan, envelope: await bench.open(plan.id, headers) };
    const copy = copyOf(scene.envelope);
    const save = composeSave(copy, writer.sent?.(scene) ?? nudged(copy.document));
    const saves = async (): Promise<string> => word(await bench.send(plan.id, save, headers, saving));
    const other = (): Promise<string> => writer.run(scene, save);

    const fell = stopTheSave ? await race(bench.pool, mine, theirs, at, saves, other) : await race(bench.pool, theirs, mine, at, other, saves);
    if (!fell.reached || fell.second === null) {
      await writer.tidy?.(scene);
      return { reached: false, saved: "", ended: "", waited: false };
    }
    const [saved, did] = stopTheSave ? [fell.first, fell.second] : [fell.second, fell.first];
    const place = `${stopTheSave ? "the save" : "the other"} stopped at ${typeof at === "number" ? String(at) : "the plan's row"}: ${saved} ${did}`;
    expect(writer.ends, place).toContain(`${saved} ${did}`);

    const now = JSON.parse(await everythingStoredOf(bench.pool, plan.id)) as {
      readonly plan: { readonly revision: number; readonly plan_format: number } | null; readonly saves: readonly { readonly save_id: string; readonly revision: number }[] | null;
      readonly history: readonly { readonly revision: number; readonly source: string }[] | null; readonly document: unknown;
    };
    if (now.plan === null) expect(saved, place).not.toBe("done");
    else {
      const stored = (saved === "done" ? 1 : 0) + (writer.saves?.(did) ?? 0);
      expect({
        revision: now.plan.revision, saves: now.saves?.length ?? 0, mine: (now.saves ?? []).some(({ save_id: id }) => id === save.saveId),
        history: (now.history ?? []).filter(({ source }) => source === "plan_document").length,
        // An older plan is its document's in every table once a save of it stands, and in none before.
        format: now.plan.plan_format, document: now.document !== null,
      }, place).toEqual({
        revision: copy.revision + stored + (writer.versions?.(did) ?? 0), saves: stored, mine: saved === "done", history: stored,
        ...(writer.keptAsRows === true && stored === 0 ? { format: 1, document: false } : { format: 2, document: true }),
      });
    }
    await writer.after?.(scene, did);
    await writer.tidy?.(scene);
    return { reached: true, saved, ended: `${saved} ${did}`, waited: fell.waited };
  }

  /** The gate's own places in a save: every third, from the first, the second or the third. */
  let nth = 0;
  const step = WHOLE_RUN ? 1 : 3;

  async function everyPlace(writer: OtherWriter, saver?: Parameters<typeof raceAt>[3]): Promise<void> {
    const between = await raceAt(writer, takesThePlan, true, saver);
    expect({ reached: between.reached, waited: between.waited, saved: between.saved }, "with the other between the save's two judgements")
      .toEqual({ reached: true, waited: false, saved: writer.judgedAgain });
    for (const stopTheSave of [true, false]) {
      let waited = false;
      let places = 0;
      for (let at = stopTheSave ? 1 + (nth += 1) % step : 1; ; at += !stopTheSave && at < 6 ? 1 : step) {
        const one = await raceAt(writer, at, stopTheSave, saver);
        if (!one.reached) break;
        places += 1;
        waited ||= one.waited;
      }
      // Each has statements to be stopped at, and at some of them the other has to wait, unless it never does.
      expect(places).toBeGreaterThan(stopTheSave ? 15 / step : 1);
      const kept = stopTheSave ? "other" : "save";
      expect(waited, `whether the ${kept} was kept waiting`).toBe(writer.never?.includes(kept) !== true);
    }
    expect(await verifyPlanProjections(bench.db as never)).toMatchObject({ mismatched: 0, unread: 0 });
  }

  /** Somebody new on the venue's team, who owns the plan of one race: what the other writer does to them is done once. */
  const newOnTheTeam = async (): Promise<{ readonly ownerId: string; readonly headers: Record<string, string> }> => {
    const id = randomUUID();
    const account = { id, email: `${id}@example.test`, name: "TEST ONLY leaving", role: "staff", platformRole: "none" as const, venueId: bench.them.venueId };
    await bench.db.insert(schema.users).values({ ...account, clerkId: `user_${id.replaceAll("-", "")}` });
    return { ownerId: id, headers: { authorization: `Bearer ${JSON.stringify(account)}` } };
  };
  const LEAVING = ["an account deleted that owns the plan", "its owner taken off the venue's team"];

  it.each(Object.keys(OTHERS).filter((name) => !LEAVING.includes(name) && name !== "a save by the older planner"))("%s", async (name) => whileSending(bench, async () => {
    const writer = OTHERS[name];
    if (writer === undefined) throw new Error(`No writer: ${name}`);
    await everyPlace(writer);
  }));

  it.each(Object.keys(OVER_ROWS))("while the save takes over an older plan: %s", async (name) => bench.whileAdopting(async () => {
    const writer = OVER_ROWS[name];
    if (writer === undefined) throw new Error(`No writer: ${name}`);
    await everyPlace(writer);
  }));

  it.each(Object.keys(OVER_A_VISITORS_PLAN))("no save takes over a visitor's plan while it is nobody's: %s", async (name) => bench.whileAdopting(async () => {
    const writer = OVER_A_VISITORS_PLAN[name];
    if (writer === undefined) throw new Error(`No writer: ${name}`);
    const ends = new Set<string>();
    for (const stopTheSave of [true, false]) {
      let places = 0;
      for (let at = 1; ; at += 1) {
        const one = await raceAt(writer, at, stopTheSave);
        if (!one.reached) break;
        places += 1;
        ends.add(one.ended);
        expect(one.waited, `${one.ended}, stopped at ${String(at)}`).toBe(false);
      }
      expect(places).toBeGreaterThan(stopTheSave ? 3 : 1);
    }
    expect([...ends].sort()).toEqual([...writer.ends].sort());
    expect(await verifyPlanProjections(bench.db as never)).toMatchObject({ mismatched: 0, unread: 0 });
  }));

  it("an account deleted that owns the plan: PostgreSQL ends one of the two whole, and sent again the save is stored", async () => bench.whileOpen(async () => {
    const writer = OTHERS["an account deleted that owns the plan"];
    if (writer === undefined) throw new Error("No such writer");
    await everyPlace(writer, newOnTheTeam);
  }));

  it("its owner taken off the venue's team: both are done, whichever came first", async () => bench.whileOpen(async () => {
    const writer = OTHERS["its owner taken off the venue's team"];
    if (writer === undefined) throw new Error("No such writer");
    await everyPlace(writer, newOnTheTeam);
  }));

  it("the older planner's save never touches the plan, whenever it comes", async () => bench.whileOpen(async () => {
    const writer = OTHERS["a save by the older planner"];
    if (writer === undefined) throw new Error("No such writer");
    const between = await raceAt(writer, takesThePlan, true);
    expect({ reached: between.reached, saved: between.saved }).toEqual({ reached: true, saved: writer.judgedAgain });
    for (let at = 1; ; at += step) {
      const one = await raceAt(writer, at, true);
      if (!one.reached) break;
      expect(one.ended).toBe("done PLAN_FORMAT_NEWER");
    }
    expect(await verifyPlanProjections(bench.db as never)).toMatchObject({ mismatched: 0, unread: 0 });
  }));

  it.each([["its document", false], ["rows, which the save takes over", true]] as const)("an erasure of somebody named in a plan kept as %s: their name is in no copy, whichever came first", async (_kept, keptAsRows) => bench.whileAdopting(async () => {
    // Somebody else in each race: an erasure takes one person's name out, wherever theirs is written.
    let name = "";
    let person = "";
    const somebodyElse = (): void => { name = `Ailsa R${randomUUID().slice(0, 8).replace(/\d/gu, (digit) => "ghijklmnop".charAt(Number(digit)))}`; };
    await everyPlace({
      saver: STAFF,
      ...(keptAsRows ? { keptAsRows, left: () => {
        somebodyElse();
        return { guestCount: 48, rows: [rowLeft(1, { displayLabel: `Place for ${name}`, notes: `${name} speaks at nine` }), rowLeft(2, null, { sortOrder: 1 })] };
      } } : {}),
      description: () => {
        somebodyElse();
        const table = storedPlan("rigid-groups");
        const pieces = table.stored.room.pieces.map((piece, n) => (n === 0 ? { ...piece, label: `Table for ${name}` } : piece));
        return { ...table, stored: { ...table.stored, room: { ...table.stored.room, pieces } } };
      },
      prepare: async (plan) => {
        person = (await askedAbout(bench, plan.id, name)).personId ?? "";
      },
      run: async ({ plan }) => word(await send("POST", ADMIN, { plan }, `/people/${person}/erase`, {})),
      ends: ["done done", "WORDS_REMOVED done"], judgedAgain: "WORDS_REMOVED",
      after: async ({ plan }) => { expect(await everythingStoredOf(bench.pool, plan.id)).not.toContain(name); },
    });
  }));

  it("a plan that takes over a piece this save leaves out has it only once this save stands", async () => bench.whileOpen(async () => {
    let other: Scene | undefined;
    await everyPlace({
      saver: STAFF,
      sent: ({ envelope }) => withPieces(copyOf(envelope).document, (pieces) => pieces.slice(1)),
      prepare: async () => {
        const plan = await bench.plant(storedPlan("empty-document"), owned());
        other = { plan, envelope: await bench.open(plan.id, bench.them.headersFor(STAFF, plan)) };
      },
      run: async ({ envelope }) => {
        const [piece] = copyOf(envelope).document.room.pieces;
        if (other === undefined || piece === undefined) throw new Error("No second plan");
        const copy = copyOf(other.envelope);
        return word(await bench.send(other.plan.id, composeSave(copy, withPieces(copy.document, () => [piece])), bench.them.headersFor(STAFF, other.plan), savingToo));
      },
      ends: ["done done", "done PIECE_IDENTITY_TAKEN"], judgedAgain: "done",
      never: ["save"],
    });
  }));

  it("two plans that each take over a piece the other leaves out: neither is stored in part, and neither is left waiting", async () => bench.whileOpen(async () => {
    for (let at = 1; ; at += step) {
      bench.nextMinute();
      const [one, two] = [await bench.plant(storedPlan("rigid-groups"), owned()), await bench.plant(storedPlan("rigid-groups"), owned())];
      const headers = bench.them.headersFor(STAFF);
      const [mineNow, theirsNow] = [copyOf(await bench.open(one.id, headers)), copyOf(await bench.open(two.id, headers))];
      const [first] = mineNow.document.room.pieces;
      const [second] = theirsNow.document.room.pieces;
      if (first === undefined || second === undefined) throw new Error("Two pieces are needed");
      const before = await Promise.all([one, two].map(({ id }) => everythingStoredOf(bench.pool, id)));
      const swap = (copy: typeof mineNow, piece: typeof first) => composeSave(copy, withPieces(copy.document, (pieces) => [...pieces.slice(1), { ...piece, positionX: 0.5, positionZ: 0.5 }]));
      const fell = await race(bench.pool, mine, theirs, at,
        async () => word(await bench.send(one.id, swap(mineNow, second), headers, saving)),
        async () => word(await bench.send(two.id, swap(theirsNow, first), headers, savingToo)));
      if (!fell.reached) break;
      for (const ended of [fell.first, fell.second]) expect(["PIECE_IDENTITY_TAKEN", "RETRY"], `stopped at ${String(at)}`).toContain(ended);
      expect(await Promise.all([one, two].map(({ id }) => everythingStoredOf(bench.pool, id)))).toEqual(before);
    }
  }));
});
