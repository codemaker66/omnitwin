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
import { databasePersistence } from "../routes/webhooks.js";
import { cleanupPreviewConfigurations } from "../services/cleanup.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import { documentSaving } from "../services/plan-document-write.js";
import { setPlanSwitches } from "../services/plan-switches.js";
import { verifyPlanProjections } from "../services/plan-verify.js";
import { removeVenueTeamMember } from "../services/venue-team-removal.js";
import { sqlStateOf } from "../utils/sql-state.js";
import { PLAN_ASKERS, disposablePlatformDatabase, type PlanAsker, type PlantedPlan } from "./helpers/plan-readers.js";
import { race, watchedDatabase, type StatementRef, type WatchedDatabase } from "./helpers/plan-race.js";
import { WHOLE_RUN, composeSave, copyOf, everythingStoredOf, nudged, savingBench, withPieces, type Answered, type ComposedSave, type PlantOptions, type SavingBench } from "./helpers/plan-saving.js";
import { STORED_NOTE, storedPlan, type StoredPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// A save of a plan kept as one document, and everything else that writes such
// a plan, at the same moment, on the migrated database (T-926).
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
  /** What must be true once both have ended. */
  readonly after?: (scene: Scene) => Promise<void>;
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
    for (const table of ["proposals", "enquiries", "contacts"]) await bench.pool.query(`DELETE FROM ${table} WHERE venue_id = $1`, [bench.them.venueId]);
    await bench.close();
  });

  const owned = (): PlantOptions => ({ ownerId: bench.them.readers.owner.id });
  const send = (method: "POST" | "PATCH" | "DELETE", asker: PlanAsker, scene: Pick<Scene, "plan">, path: string, payload?: object): Promise<Answered> =>
    others.inject({ method, url: path, headers: bench.them.headersFor(asker, scene.plan), ...(payload === undefined ? {} : { payload }) });
  const onPlan = (method: "POST" | "PATCH" | "DELETE", asker: PlanAsker, path: string, payload?: object) => async ({ plan }: Pick<Scene, "plan">): Promise<string> =>
    word(await send(method, asker, { plan }, `/configurations/${plan.id}${path}`, payload));
  /** A plan that is with the venue, and with `started` one whose review has begun: only that one can be approved. */
  const withTheVenue = (started: boolean) => async (plan: PlantedPlan): Promise<void> => {
    expect(await onPlan("POST", OWNER, "/review/submit", {})({ plan })).toBe("done");
    if (started) expect(await onPlan("POST", MANAGER, "/review/start-review", {})({ plan })).toBe("done");
  };
  /** Work that is no request: a pass, or an account deleted. */
  const pass = async (work: () => Promise<string>): Promise<string> => work().catch((error: unknown) => {
    const state = sqlStateOf(error);
    if (state === null) throw error;
    return state;
  });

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
      saver: MAKER_SIGNED_IN, options: () => ({ preview: true }),
      run: async ({ plan }) => word(await send("POST", MAKER_SIGNED_IN, { plan }, `/configurations/${plan.id}/claim`, { claimSecret: plan.secret })),
      ends: ["done done", "RETRY done"], judgedAgain: "RETRY",
    },
    "a claim that closes the plan to its link": {
      saver: LINK, options: () => ({ preview: true }),
      run: async ({ plan }) => word(await send("POST", MAKER_SIGNED_IN, { plan }, `/configurations/${plan.id}/claim`, { claimSecret: plan.secret })),
      ends: ["done done", "PLAN_NOT_FOUND done"], judgedAgain: "PLAN_NOT_FOUND",
    },
    "a submit": {
      saver: OWNER, run: onPlan("POST", OWNER, "/review/submit", {}), ends: ["done done", "CONFIG_LOCKED done"], judgedAgain: "CONFIG_LOCKED",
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
      saver: STAFF,
      run: onPlan("PATCH", OWNER, "", { metadata: { instructions: { ...emptyEventInstructions(), accessNotes: "TEST ONLY by the lift" } }, instructionsBase: emptyEventInstructions() }),
      ends: ["done done"], judgedAgain: "done",
      after: async ({ plan }) => { expect(await everythingStoredOf(bench.pool, plan.id)).toContain("TEST ONLY by the lift"); },
    },
    "a save by the older planner": {
      saver: STAFF, run: onPlan("POST", OWNER, "/objects/batch", { expectedRevision: 1, objects: [] }), ends: ["done PLAN_FORMAT_NEWER"], judgedAgain: "done",
    },
    "a freeze of the layout for its event": {
      saver: STAFF,
      run: async ({ plan }) => word(await send("POST", ADMIN, { plan }, `/events/${phase.eventId}/phases/${phase.phaseId}/layout-snapshots`, { configurationId: plan.id })),
      ends: ["done done", "done CONFIGURATION_CHANGED_DURING_FREEZE"], judgedAgain: "done",
      // What was frozen can be neither changed nor removed, so the plan could not be removed after its case.
      tidy: async ({ plan }) => {
        const client = await bench.pool.connect();
        try {
          await client.query("BEGIN");
          await client.query("ALTER TABLE phase_layout_snapshots DISABLE TRIGGER phase_layout_snapshots_frozen_immutable");
          await client.query("DELETE FROM phase_layout_snapshots WHERE configuration_id = $1", [plan.id]);
          await client.query("ALTER TABLE phase_layout_snapshots ENABLE TRIGGER phase_layout_snapshots_frozen_immutable");
          await client.query("COMMIT");
        } finally {
          client.release();
        }
      },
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

  /** Plants the plan, races the two at one place, and holds what must be true however they fell together. */
  async function raceAt(writer: OtherWriter, at: StatementRef, stopTheSave: boolean, saver?: () => Promise<{ readonly ownerId: string; readonly headers: Record<string, string> }>): Promise<{ readonly reached: boolean; readonly saved: string; readonly ended: string; readonly waited: boolean }> {
    bench.nextMinute();
    const account = await saver?.();
    const plan = await bench.plant(writer.description?.() ?? storedPlan("rigid-groups"), account === undefined ? writer.options?.() ?? owned() : { ownerId: account.ownerId });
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

    const now = JSON.parse(await everythingStoredOf(bench.pool, plan.id)) as {
      readonly plan: { readonly revision: number } | null; readonly saves: readonly { readonly save_id: string; readonly revision: number }[] | null;
      readonly history: readonly { readonly revision: number; readonly source: string }[] | null; readonly document: unknown;
    };
    if (now.plan === null) expect(saved, place).not.toBe("done");
    else {
      const stored = (saved === "done" ? 1 : 0) + (writer.saves?.(did) ?? 0);
      expect({
        revision: now.plan.revision, saves: now.saves?.length ?? 0, mine: (now.saves ?? []).some(({ save_id: id }) => id === save.saveId),
        history: (now.history ?? []).filter(({ source }) => source === "plan_document").length,
      }, place).toEqual({ revision: 1 + stored, saves: stored, mine: saved === "done", history: stored });
    }
    await writer.after?.(scene);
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
    const ends = new Set([between.ended]);
    for (const stopTheSave of [true, false]) {
      let waited = false;
      let places = 0;
      for (let at = stopTheSave ? 1 + (nth += 1) % step : 1; ; at += !stopTheSave && at < 6 ? 1 : step) {
        const one = await raceAt(writer, at, stopTheSave, saver);
        if (!one.reached) break;
        places += 1;
        ends.add(one.ended);
        waited ||= one.waited;
      }
      // Each has statements to be stopped at, and at some of them the other has to wait, unless it never does.
      expect(places).toBeGreaterThan(stopTheSave ? 15 / step : 1);
      const kept = stopTheSave ? "other" : "save";
      expect(waited, `whether the ${kept} was kept waiting`).toBe(writer.never?.includes(kept) !== true);
    }
    expect([...ends].filter((one) => !writer.ends.includes(one))).toEqual([]);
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

  it.each(Object.keys(OTHERS).filter((name) => !LEAVING.includes(name) && name !== "a save by the older planner"))("%s", async (name) => bench.whileOpen(async () => {
    const writer = OTHERS[name];
    if (writer === undefined) throw new Error(`No writer: ${name}`);
    await everyPlace(writer);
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

  it("an erasure of somebody the plan names: their name is in no copy, whichever came first", async () => bench.whileOpen(async () => {
    const { venueId, hallId } = bench.them;
    // Somebody else in each race: an erasure takes one person's name out, wherever theirs is written.
    let name = "";
    let person = "";
    await everyPlace({
      saver: STAFF,
      description: () => {
        name = `Ailsa R${randomUUID().slice(0, 8).replace(/\d/gu, (digit) => "ghijklmnop".charAt(Number(digit)))}`;
        const table = storedPlan("rigid-groups");
        const pieces = table.stored.room.pieces.map((piece, n) => (n === 0 ? { ...piece, label: `Table for ${name}` } : piece));
        return { ...table, stored: { ...table.stored, room: { ...table.stored.room, pieces } } };
      },
      prepare: async (plan) => {
        const email = `${randomUUID()}@example.test`;
        const only = (rows: readonly { readonly id: string }[]): string => {
          const [row] = rows;
          if (row === undefined) throw new Error("Nothing was planted");
          return row.id;
        };
        person = only(await bench.db.insert(schema.contacts).values({ venueId, name, email }).returning({ id: schema.contacts.id }));
        await bench.pool.query(
          "INSERT INTO contact_points (venue_id, contact_id, kind, value, display_value, is_primary) VALUES ($1, $2, 'email', people_normalise_email($3), $3, true)", [venueId, person, email]);
        const enquiryId = only(await bench.db.insert(schema.enquiries)
          .values({ venueId, spaceId: hallId, name, guestName: name, email, guestEmail: email, contactId: person }).returning({ id: schema.enquiries.id }));
        await bench.db.insert(schema.proposals).values({ venueId, enquiryId, title: "TEST ONLY proposal", configurationId: plan.id });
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
