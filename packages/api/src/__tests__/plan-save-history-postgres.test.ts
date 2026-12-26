import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { cleanupPreviewConfigurations } from "../services/cleanup.js";
import { removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import { verifyPlanProjections } from "../services/plan-verify.js";
import { untrueIn, type PlanHistory } from "./helpers/plan-history-check.js";
import { chanceFrom, commitLog, runHistory, tellHistory, type HistoryAct, type HistoryDevice } from "./helpers/plan-history.js";
import { PLAN_ASKERS, disposablePlatformDatabase, type PlanAsker, type PlantedPlan } from "./helpers/plan-readers.js";
import { WHOLE_RUN, everythingStoredOf, savingBench, type SavingBench } from "./helpers/plan-saving.js";
import { STORED_NOTE, storedPlan, type StoredPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// Many devices saving the same plans at once through the whole API, while
// their notes reach their keeping date, a person is erased, a visitor's plan
// is taken over by their account, plans go to the venue and come back, the
// nightly sweep passes, answers are lost and the API's connections to the
// database are ended under it (T-1105).
//
// plan-save-races-postgres.test.ts tries every way in which two writers can
// fall together. This tries what only many of them do, and names no order it
// expects: the database writes down each state a transaction leaves a plan in,
// every device what it sent and was answered, and helpers/plan-history-check.ts
// says whether both can be true. plan-history-check.test.ts shows that it says
// so of a history in which something was lost.
//
// The gate plays one seed. VENVIEWER_PLAN_SAVE_RUN=whole plays twelve longer
// ones, and VENVIEWER_PLAN_HISTORY_SEED=<number> that one alone.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Plan save history");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));
// A submit writes its emails down after it has answered, which is no part of this history.
vi.mock("../services/email.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sendEmailAsync: () => undefined,
}));

const { "its maker": MAKER, "its maker, signed in": MAKER_SIGNED_IN, "a link": LINK, "the owner": OWNER,
  "the venue's staff": STAFF, "the venue's manager": MANAGER, "the venue's admin": ADMIN } = PLAN_ASKERS;

const asked = Number(process.env["VENVIEWER_PLAN_HISTORY_SEED"] ?? "");
const SEEDS: readonly number[] = Number.isSafeInteger(asked) && asked > 0 ? [asked] : WHOLE_RUN ? Array.from({ length: 12 }, (_, n) => 1_101 + n) : [1_105];
const TURNS = WHOLE_RUN ? 16 : 6;
/** How long a run may go on beginning new work. It needs a small part of it; one that does not is told as that, and not as a lost save. */
const LIMIT_MS = 90_000;

describe.skipIf(target === undefined)("many devices saving the same plans, on the migrated database", { timeout: 240_000 }, () => {
  let bench: SavingBench;
  const api = `the_api_${randomUUID()}`;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    // The driver's own setting: what connects without a name of its own, which is the API, is called this in the database.
    process.env["PGAPPNAME"] = api;
    try {
      bench = await savingBench(target, "plan_save_history");
      // It takes the name as it connects, which it does at its first request.
      await bench.server.inject({ method: "GET", url: "/health/ready" });
    } finally {
      delete process.env["PGAPPNAME"];
    }
  }, 180_000);
  afterAll(async () => {
    if (bench === undefined) return;
    for (const table of ["proposals", "enquiries", "contacts"]) await bench.pool.query(`DELETE FROM ${table} WHERE venue_id = $1`, [bench.them.venueId]);
    await bench.close();
  });

  /** An act that is a request: what it was answered, or null when whoever sent it would send it again. */
  const request = (asker: PlanAsker, plan: PlantedPlan, url: string, payload: object = {}) => async (): Promise<string | null> => {
    const answer = await bench.server.inject({ method: "POST", url, headers: bench.them.headersFor(asker, plan), payload });
    if (answer.statusCode < 300) return "done";
    const { code = "" } = answer.json<{ code?: string }>();
    return answer.statusCode >= 500 || code === "RETRY" ? null : `${String(answer.statusCode)} ${code}`;
  };
  const review = (asker: PlanAsker, plan: PlantedPlan, step: string, payload: object = {}) => request(asker, plan, `/configurations/${plan.id}/review/${step}`, payload);
  const notesPass = (plan: PlantedPlan) => async (): Promise<string | null> => {
    const { failed } = await removeLapsedPieceNotes(bench.db as never, [plan.id], false);
    return failed === 0 ? "done" : null;
  };

  /** A person of the venue's People Book whose name stands in the plan, and the plan in a proposal to them. */
  async function plannedFor(name: string, plan: PlantedPlan): Promise<string> {
    const { venueId, hallId } = bench.them;
    const email = `${randomUUID()}@example.test`;
    const only = (rows: readonly { readonly id: string }[]): string => {
      const [row] = rows;
      if (row === undefined) throw new Error("Nothing was planted");
      return row.id;
    };
    const person = only(await bench.db.insert(schema.contacts).values({ venueId, name, email }).returning({ id: schema.contacts.id }));
    await bench.pool.query(
      "INSERT INTO contact_points (venue_id, contact_id, kind, value, display_value, is_primary) VALUES ($1, $2, 'email', people_normalise_email($3), $3, true)", [venueId, person, email]);
    const enquiryId = only(await bench.db.insert(schema.enquiries)
      .values({ venueId, spaceId: hallId, name, guestName: name, email, guestEmail: email, contactId: person }).returning({ id: schema.enquiries.id }));
    await bench.db.insert(schema.proposals).values({ venueId, enquiryId, title: "TEST ONLY proposal", configurationId: plan.id });
    return person;
  }

  /** A plan with a note, with what the server alone keeps for a piece, and with somebody's name on its first piece. */
  function planNaming(name: string): StoredPlan {
    const table = storedPlan("carried-keys");
    const pieces = table.stored.room.pieces.map((piece, n) => (n === 0 ? { ...piece, label: `Table for ${name}` } : piece));
    return { ...table, stored: { ...table.stored, room: { ...table.stored.room, pieces } } };
  }
  const somebody = (): string => `Ailsa R${randomUUID().slice(0, 8).replace(/\d/gu, (digit) => "ghijklmnop".charAt(Number(digit)))}`;

  it.each(SEEDS)("no save is lost, none is stored twice, and nobody is told what is not so (seed %i)", async (seed) => bench.whileOpen(async () => {
    bench.nextHour();
    const chance = chanceFrom(seed);
    const [first, second] = [somebody(), somebody()];
    const visitors = await bench.plant(planNaming(first), { preview: true });
    const owned = await bench.plant(planNaming(second), { ownerId: bench.them.readers.owner.id });
    const old = await bench.plant(storedPlan("rigid-groups"), { preview: true, savedAt: new Date(Date.now() - 73 * 3_600_000) });
    const secondPerson = await plannedFor(second, owned);
    // A plan in a proposal is the venue's work, and nobody can take it over: this one is proposed once somebody has.
    let firstPerson = "";

    const device = (name: string, plan: PlantedPlan, asker: PlanAsker): HistoryDevice => ({ name, plan, asker });
    const devices = [
      device("the visitor", visitors, MAKER), device("the visitor's phone, signed in", visitors, MAKER_SIGNED_IN),
      device("a guest with the link", visitors, LINK), device("another guest with the link", visitors, LINK),
      device("staff", visitors, STAFF), device("staff at a second desk", visitors, STAFF), device("the manager", visitors, MANAGER), device("the admin", visitors, ADMIN),
      device("the owner", owned, OWNER), device("the owner's phone", owned, OWNER), device("staff with the owner's plan", owned, STAFF), device("the manager with the owner's plan", owned, MANAGER),
      device("the admin with the owner's plan", owned, ADMIN),
      device("somebody back after three days", old, MAKER), device("a guest with the old link", old, LINK),
    ];
    /** After this part of about the answers its devices will get, give or take. */
    const at = (plan: PlantedPlan, part: number): number => Math.round(devices.filter((one) => one.plan === plan).length * TURNS * 2 * (part + (chance() - 0.5) * 0.08));
    const act = (name: string, plan: PlantedPlan, part: number, run: HistoryAct["run"]): HistoryAct => ({ name, plan, afterAnswers: at(plan, part), run });
    const throughTheVenue = (whose: string, plan: PlantedPlan, planner: PlanAsker, part: number): HistoryAct[] => [
      act(`${whose} plan sent`, plan, part, review(planner, plan, "submit")),
      act(`${whose} plan's review begun`, plan, part + 0.02, review(MANAGER, plan, "start-review")),
      act(`${whose} plan sent back`, plan, part + 0.1, review(MANAGER, plan, "request-changes", { note: "TEST ONLY nearer the door" })),
    ];
    const acts = [
      act("the visitor's notes at their date", visitors, 0.12, notesPass(visitors)),
      act("the visitor's plan taken over", visitors, 0.35, request(MAKER_SIGNED_IN, visitors, `/configurations/${visitors.id}/claim`, { claimSecret: visitors.secret })),
      act("the visitor's plan in a proposal", visitors, 0.42, async () => {
        firstPerson = await plannedFor(first, visitors);
        return "done";
      }),
      act("the visitor's guest of honour erased", visitors, 0.5, () => request(ADMIN, visitors, `/people/${firstPerson}/erase`)()),
      ...throughTheVenue("the visitor's", visitors, MAKER_SIGNED_IN, 0.65),
      act("the owner's guest of honour erased", owned, 0.2, request(ADMIN, owned, `/people/${secondPerson}/erase`)),
      ...throughTheVenue("the owner's", owned, OWNER, 0.4),
      act("the owner's notes at their date", owned, 0.75, notesPass(owned)),
      { name: "the nightly sweep", plan: old, afterAnswers: Math.floor(chance() * 7), run: async () => `swept ${String(await cleanupPreviewConfigurations(bench.db as never, new Date()))}` },
    ];

    const log = await commitLog(bench.pool);
    let history: PlanHistory;
    let ran: Awaited<ReturnType<typeof runHistory>>;
    try {
      for (const { id } of [visitors, owned, old]) await log.begin(id);
      ran = await runHistory(bench, { seed, devices, acts, turns: TURNS, ends: WHOLE_RUN ? 40 : 10, api, limitMs: LIMIT_MS });
      history = { states: await log.states(), asked: ran.asked, ended: ran.ended };
    } finally {
      await log.close();
    }

    const again = `Seed ${String(seed)}. The same work again: VENVIEWER_PLAN_HISTORY_SEED=${String(seed)}${WHOLE_RUN ? " VENVIEWER_PLAN_SAVE_RUN=whole" : ""}, this file. The order in which the server meets it differs each time.`;
    const untrue = untrueIn(history);
    const told = untrue.slice(0, 12).map(({ rule, planId, says }) => `[${rule}] plan ${planId.slice(0, 8)}: ${says}`);
    expect(told, [again, ...told, ...[...new Set(untrue.map(({ planId }) => planId))].filter((id) => id !== "").slice(0, 2).map((id) => tellHistory(history, id))].join("\n")).toEqual([]);
    expect(ran.unfinished, `${again}\nNothing was found wrong with what there was time for.`).toEqual([]);

    // The history was one worth reading: what it is for did happen in it.
    const saves = history.asked.filter((one) => one.kind === "save");
    const count = (which: (save: (typeof saves)[number]) => boolean): number => saves.filter(which).length;
    const met = {
      stored: count(({ saved }) => saved?.replayed === false), again: count(({ saved }) => saved?.replayed === true), failed: count(({ status }) => status >= 500), ended: ran.ended,
      refused: Object.fromEntries([...new Set(saves.flatMap(({ code }) => (code === null ? [] : [code])))].sort().map((code) => [code, count((save) => save.code === code)])),
      acts: ran.acts,
    };
    console.info(`HISTORY seed ${String(seed)}: ${JSON.stringify(met)}`);
    expect(met.stored, again).toBeGreaterThan(devices.length);
    expect(met.again, again).toBeGreaterThan(0);
    expect(met.refused["REVISION_CONFLICT"] ?? 0, again).toBeGreaterThan(0);
    expect(Object.keys(ran.acts).sort(), again).toEqual(acts.map(({ name }) => name).sort());

    // And what the other work was for has been done, whatever was saved around it.
    for (const [plan, name] of [[visitors, first], [owned, second]] as const) {
      const states = history.states.filter(({ planId }) => planId === plan.id);
      expect(states.map((state) => state.plan?.review_status), again).toEqual(expect.arrayContaining(["submitted", "under_review", "changes_requested"]));
      const stored = await everythingStoredOf(bench.pool, plan.id);
      expect(stored, again).not.toContain(name);
      expect(stored, again).not.toContain(STORED_NOTE);
    }
    expect(history.states.filter(({ planId }) => planId === visitors.id).at(-1)?.plan, again).toMatchObject({ is_public_preview: false, user_id: bench.them.readers.stranger.id });
    expect(await verifyPlanProjections(bench.db as never), again).toMatchObject({ mismatched: 0, unread: 0 });
  }));
});
