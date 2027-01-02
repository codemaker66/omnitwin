import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import {
  PLAN_GUEST_LIMITS, PLAN_GUEST_NOTICE_VERSION, PlanGuestsSaveAnswerSchema, type PlanGuestSet, type PlanGuestsLoad, type PlanGuestsSaveAnswer, type PlanGuestsSaveRequest,
} from "@omnitwin/types/plan-guests";
import { PlanStateAnswerSchema } from "@omnitwin/types/plan-save";
import { eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import type { JwtUser } from "../middleware/auth.js";
import { claimConfigRoutes } from "../routes/claim-config.js";
import { removePlanGuests } from "../services/plan-guest-erasure.js";
import { savePlanGuests } from "../services/plan-guests.js";
import { generatePlanViewToken } from "../services/plan-view-links.js";
import { readPlanSwitches } from "../services/plan-switches.js";
import { NOBODY, allergicTo, guestSave, guestsKept, needing, plantGuests, putGuests, seated, setKeeping, tablesThatSay, waitingFor, whileKeeping } from "./helpers/plan-guest-cards.js";
import { race, watchedDatabase, type WatchedDatabase } from "./helpers/plan-race.js";
import {
  PLAN_ASKERS, PLAN_ASKER_NAMES, PLAN_KINDS, PLAN_KIND_NAMES, disposablePlatformDatabase, type PlanAskerName, type PlantedPlan,
} from "./helpers/plan-readers.js";
import { composeSave, copyOf, nudged, savingBench, type Answered, type SavingBench } from "./helpers/plan-saving.js";
import { composeSend, sendPlan, withSendingOpen } from "./helpers/plan-sending.js";
import { storedPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// Guests' names and needs kept with a plan (docs/engineering/studio-bridge.md,
// section 7), on the migrated database and through the whole app: who is shown
// a name, what a save is asked and in which order, the day after which nobody
// is kept, and a save beside everybody else who writes the same plan.
//
// How they go again is plan-guest-removal-postgres.test.ts.
//
// The clock is pinned at a summer's noon, and a case that is about a day sets
// its own. Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("Guests kept with a plan");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const NOON = Date.UTC(2027, 5, 14, 12);
const DAY_MS = 86_400_000;
/** Written down by hand: whoever is shown the names of an owned plan, or of the venue's own, and may change them. */
const NAMES: readonly PlanAskerName[] = ["the owner", "the venue's admin", "the venue's manager", "the venue's staff"];
/** And whoever is shown which seats are taken, and nothing else. */
const SEATS: readonly PlanAskerName[] = ["the venue's hallkeeper", "a platform administrator"];

const CANARIES = { name: "CANARYGUEST Morven Baird", foods: "CANARYFOODS sesame", party: "CANARYPARTY the Bairds", waits: "CANARYWAITS Iain Reid" } as const;
const guests = (): PlanGuestSet => {
  const card = seated(CANARIES.name, allergicTo(CANARIES.foods));
  return { cards: [card], waiting: [waitingFor(CANARIES.waits, { guestParty: CANARIES.party, was: { tableId: card.tableId, seatId: card.seatId } })] };
};
/** A set whose guests are told apart by their names alone. */
const of = (...names: readonly string[]): PlanGuestSet => ({ cards: names.map((name) => seated(name)), waiting: [] });

const codeOf = (answer: Answered): string => answer.json<{ code?: string }>().code ?? String(answer.statusCode);
const savedAs = (answer: Answered): PlanGuestsSaveAnswer["data"] => {
  expect(answer.statusCode, answer.body).toBe(200);
  return PlanGuestsSaveAnswerSchema.strict().parse(answer.json()).data;
};

describe.skipIf(target === undefined)("guests kept with a plan, on the migrated database", { timeout: 120_000 }, () => {
  let bench: SavingBench;
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    bench = await savingBench(target, "plan_guests");
  }, 180_000);
  beforeEach(() => { bench.nextHour(); });
  afterAll(async () => {
    // A plan kept as rows stays when its case is over, and no name should.
    await bench?.pool.query("DELETE FROM plan_guests WHERE configuration_id IN (SELECT id FROM configurations WHERE venue_id = $1)", [bench.them.venueId]);
    await bench?.close();
  });

  type Headers = Record<string, string>;
  const as = (asker: PlanAskerName, plan?: PlantedPlan): Headers => bench.them.headersFor(PLAN_ASKERS[asker], plan);
  const ask = (url: string, headers: Headers): Promise<Answered> => bench.server.inject({ method: "GET", url, headers });
  const put = (plan: PlantedPlan, request: unknown, asker: PlanAskerName = "the owner"): Promise<Answered> => putGuests(bench.server, plan.id, request, as(asker, plan));
  const owned = (): Promise<PlantedPlan> => bench.them.insertPlan({ ownerId: bench.them.readers.owner.id });
  const shown = async (plan: PlantedPlan, asker: PlanAskerName = "the owner"): Promise<PlanGuestsLoad | null> => (await bench.open(plan.id, as(asker, plan))).guestCards;
  const markOf = async (plan: PlantedPlan, asker: PlanAskerName = "the owner") => PlanStateAnswerSchema.parse((await ask(`/plans/${plan.id}/state`, as(asker, plan))).json()).data.guestCards;
  /** An event in the venue's diary that the plan is laid out for. */
  async function eventFor(plan: PlantedPlan, startsAt: Date, endsAt: Date): Promise<string> {
    const id = randomUUID();
    await bench.db.insert(schema.events).values({ id, venueId: bench.them.venueId, name: "TEST ONLY dinner", eventType: "wedding", status: "in_planning", startsAt, endsAt });
    await bench.db.insert(schema.eventConfigurationLinks).values({ eventId: id, configurationId: plan.id, linkType: "source_configuration" });
    return id;
  }

  it.each(PLAN_KIND_NAMES)("%s: every reader is shown the names, the seats that are taken, or nothing, and may change them only where they are shown them", async (name) => whileKeeping(bench, async () => {
    const plan = bench.them.plan(name);
    const set = guests();
    // Also where no save would put them, so that it is the reading that is seen to keep quiet.
    await plantGuests(bench.pool, plan.id, set, { revision: 4, removals: 2 });
    const nobodys = "preview" in PLAN_KINDS[name];
    try {
      for (const asker of PLAN_ASKER_NAMES) {
        bench.nextMinute();
        const where = `${asker} at ${name}`;
        const load = await ask(`/plans/${plan.id}`, as(asker, plan));
        const state = await ask(`/plans/${plan.id}/state`, as(asker, plan));
        const saved = await put(plan, guestSave(set, { expectedRevision: 4, removals: 2 }), asker);
        expect(saved.headers["cache-control"], where).toBe("private, no-store");
        if (load.statusCode !== 200) {
          // Whoever may not open the plan is told what the plan's own routes tell them, and no more.
          expect([state.statusCode, state.body], where).toEqual([load.statusCode, load.body]);
          expect([saved.statusCode, saved.body], where).toEqual([load.statusCode, load.body]);
          continue;
        }
        const sees = nobodys ? "nothing" : NAMES.includes(asker) ? "names" : SEATS.includes(asker) ? "seats" : "nothing";
        const mark = { revision: 4, removals: 2 };
        const envelope = await bench.open(plan.id, as(asker, plan));
        expect(envelope.guests, where).toBeNull();
        expect(envelope.guestCards, where).toEqual(
          sees === "names" ? { as: "names", ...mark, event: expect.toBeOneOf([null, expect.objectContaining({ inDiary: false })]) as unknown, removeOn: expect.any(String) as unknown, hasCome: false, noticeVersion: PLAN_GUEST_NOTICE_VERSION, saves: [], ...set }
          : sees === "seats" ? { as: "seats", ...mark, taken: set.cards.map(({ tableId, seatId }) => ({ tableId, seatId })) }
          : null,
        );
        expect(PlanStateAnswerSchema.parse(state.json()).data.guestCards, where).toEqual(sees === "names" ? mark : null);
        for (const word of Object.values(CANARIES)) expect(load.body.includes(word), `${where}: ${word}`).toBe(sees === "names");
        // Nor that somebody waits: one seat is taken, and the other guest is nowhere.
        if (sees !== "names") expect(load.body, where).not.toContain(set.waiting[0]?.id);
        expect(state.body, where).not.toContain("CANARYGUEST");
        // Who would keep guests with this plan, if it were anybody's: its maker, and the people of its venue.
        const mine = (NAMES.includes(asker) && asker !== "the owner") || asker.startsWith("its maker");
        expect([saved.statusCode, saved.statusCode === 200 ? "saved" : codeOf(saved)], where)
          .toEqual(sees === "names" ? [200, "saved"] : nobodys && mine ? [409, "GUESTS_NEED_AN_ACCOUNT"] : [403, "GUESTS_NOT_YOURS"]);
        expect(saved.body, where).not.toContain("CANARY");
      }
      // Nobody changed anything, and the answers say nothing of what is there.
      expect(await guestsKept(bench.pool, plan.id)).toMatchObject({ record: { revision: 4, removals: 2 }, names: [CANARIES.name, CANARIES.waits] });
    } finally {
      await bench.pool.query("DELETE FROM plan_guests WHERE configuration_id = $1", [plan.id]);
    }
  }));

  it("while keeping them is closed nobody is shown any, none is stored, and whoever may not see them is told nothing of the switch", async () => bench.whileOpen(async () => {
    const plan = await owned();
    await plantGuests(bench.pool, plan.id, guests());
    for (const asker of [...NAMES, ...SEATS]) expect([await shown(plan, asker), await markOf(plan, asker)], asker).toEqual([null, null]);
    const before = JSON.stringify(await guestsKept(bench.pool, plan.id));
    for (const asker of NAMES) expect(codeOf(await put(plan, guestSave(of("CANARYNEW"), { expectedRevision: 1 }), asker)), asker).toBe("GUESTS_NOT_OPEN");
    for (const asker of SEATS) expect(codeOf(await put(plan, guestSave(of("CANARYNEW"), { expectedRevision: 1 }), asker)), asker).toBe("GUESTS_NOT_YOURS");
    expect(JSON.stringify(await guestsKept(bench.pool, plan.id))).toBe(before);
  }));

  it("are saved whole, come back as they were, and move nothing of the plan itself", async () => whileKeeping(bench, async () => {
    const plan = await bench.plant(storedPlan("event-details"), { ownerId: bench.them.readers.owner.id, savedAt: new Date(NOON - DAY_MS) });
    const planItself = async (): Promise<string> => {
      const { rows } = await bench.pool.query<{ held: string }>(`SELECT (SELECT to_jsonb(c)::text FROM configurations c WHERE c.id = $1)
        || (SELECT to_jsonb(d)::text FROM plan_documents d WHERE d.configuration_id = $1)
        || (SELECT count(*)::text FROM configuration_layout_revisions h WHERE h.configuration_id = $1)
        || (SELECT count(*)::text FROM plan_document_saves s WHERE s.configuration_id = $1) AS held`, [plan.id]);
      return rows[0]?.held ?? "";
    };
    const before = await planItself();
    expect(await shown(plan)).toEqual({ as: "names", revision: 0, removals: 0, event: { day: "2027-01-23", inDiary: false }, removeOn: "2027-02-22", hasCome: true, noticeVersion: null, saves: [], cards: [], waiting: [] });
    // Its own date is long past by this clock, so the clock goes back to before it.
    vi.setSystemTime(Date.UTC(2027, 0, 4, 12));
    const set: PlanGuestSet = {
      cards: [seated("Zoë O'Hara", needing({ wheelchair: true, chairAway: true, diet: "vegan", halal: true, allergy: true, guestAllergens: "nuts, \"mild\"" })), seated("", needing({ child: true })), seated("山田 花子")],
      waiting: [waitingFor("Calum", { guestParty: "the Reids", was: { tableId: randomUUID(), seatId: randomUUID() } }), waitingFor("", { guestNeeds: needing({ diet: "vegetarian" }) })],
    };
    const sent = guestSave(set), first = savedAs(await put(plan, sent));
    expect(first).toEqual({ revision: 1, removals: 0, removeOn: "2027-02-22", savedAt: new Date(Date.UTC(2027, 0, 4, 12)).toISOString() });
    expect(await shown(plan)).toEqual({ as: "names", revision: 1, removals: 0, event: { day: "2027-01-23", inDiary: false }, removeOn: "2027-02-22", hasCome: false, noticeVersion: PLAN_GUEST_NOTICE_VERSION, saves: [sent.saveId], ...set });
    expect(await markOf(plan)).toEqual({ revision: 1, removals: 0 });
    expect(await planItself()).toBe(before);
    // And no save of the furniture comes near them: a card whose chair is not there is kept.
    const copy = copyOf(await bench.open(plan.id, as("the owner", plan)));
    expect((await bench.send(plan.id, composeSave(copy, nudged(copy.document)), as("the owner", plan))).statusCode).toBe(200);
    expect(await shown(plan)).toMatchObject({ revision: 1, ...set });
  }));

  it("only what differs is written, and a save that changes nothing advances nothing", async () => whileKeeping(bench, async () => {
    const plan = await owned();
    const [morven, iain, una] = [seated("Morven"), seated("Iain"), seated("Una")];
    const calum = waitingFor("Calum");
    const stamps = async (): Promise<Record<string, string>> => {
      const { rows } = await bench.pool.query<{ guest_name: string; stamp: string }>("SELECT guest_name, xmin::text AS stamp FROM plan_guest_cards WHERE configuration_id = $1", [plan.id]);
      return Object.fromEntries(rows.map((row) => [row.guest_name, row.stamp]));
    };
    const first = savedAs(await put(plan, guestSave({ cards: [morven, iain, una], waiting: [calum] })));
    const written = await stamps();
    bench.nextMinute();
    // In another order, which says nothing.
    expect(savedAs(await put(plan, guestSave({ cards: [una, morven, iain], waiting: [calum] }, { expectedRevision: 1 })))).toEqual(first);
    expect([await stamps(), (await guestsKept(bench.pool, plan.id)).record]).toMatchObject([written, { revision: 1 }]);
    bench.nextMinute();
    // One is called something else, one has gone to wait, and one is new.
    const second = savedAs(await put(plan, guestSave({ cards: [morven, { ...iain, guestName: "Iain Reid" }, seated("Ross")], waiting: [calum, waitingFor("Una", { was: { tableId: una.tableId, seatId: una.seatId } })] }, { expectedRevision: 1 })));
    expect(second.revision).toBe(2);
    expect(Date.parse(second.savedAt ?? "")).toBeGreaterThan(Date.parse(first.savedAt ?? ""));
    const now = await stamps();
    expect([now["Morven"], now["Calum"]]).toEqual([written["Morven"], written["Calum"]]);
    // Who was there keeps their place; who came stands after them.
    expect((await guestsKept(bench.pool, plan.id)).names).toEqual(["Morven", "Iain Reid", "Calum", "Ross", "Una"]);
  }));

  it("a load names the saves that made the last revisions, and no other: by them a page whose save had no answer knows whether it was made", async () => whileKeeping(bench, async () => {
    const plan = await owned(), [morven, iain] = [seated("Morven"), seated("Iain")];
    const saves = async (asker?: PlanAskerName): Promise<readonly string[] | null> => {
      const load = await shown(plan, asker);
      return load?.as === "names" ? load.saves : null;
    };
    const first = guestSave({ cards: [morven] }), second = guestSave({ cards: [morven, iain] }, { expectedRevision: 1 });
    savedAs(await put(plan, first));
    savedAs(await put(plan, second, "the venue's staff"));
    expect(await saves()).toEqual([second.saveId, first.saveId]);
    // Once more, as from a page that heard nothing: a clash. One that changes nothing made no revision, and stands nowhere.
    expect(codeOf(await put(plan, second))).toBe("GUESTS_CONFLICT");
    expect(savedAs(await put(plan, guestSave({ cards: [iain, morven] }, { expectedRevision: 2 }))).revision).toBe(2);
    expect([await saves(), await saves("the venue's hallkeeper")]).toEqual([[second.saveId, first.saveId], null]);
    // As many as are kept, and the oldest goes first.
    const more = Array.from({ length: PLAN_GUEST_LIMITS.saves }, () => randomUUID());
    await bench.pool.query("UPDATE plan_guests SET save_ids = $2::uuid[], revision = 40 WHERE configuration_id = $1", [plan.id, more]);
    const last = guestSave({ cards: [iain] }, { expectedRevision: 40 });
    expect(savedAs(await put(plan, last)).revision).toBe(41);
    expect(await saves()).toEqual([last.saveId, ...more.slice(0, -1)]);
  }));

  it("the questions are asked in their order, and each refusal stores nothing", async () => whileKeeping(bench, async () => {
    const plan = await owned();
    await eventFor(plan, new Date(NOON - 60 * DAY_MS), new Date(NOON - 60 * DAY_MS));
    await plantGuests(bench.pool, plan.id, of("Morven"), { revision: 3, removals: 2, noted: "2027-05-15" });
    const before = JSON.stringify(await guestsKept(bench.pool, plan.id));
    const wrong = { expectedRevision: 9, removals: 9, noticeVersion: "2026-01-01" };
    const asked = async (request: PlanGuestsSaveRequest, asker: PlanAskerName = "the owner") => {
      const answer = await put(plan, request, asker);
      return [answer.statusCode, codeOf(answer), answer.json<{ details?: unknown }>().details];
    };
    const set = of("CANARYNEW");
    expect(await asked(guestSave(set, wrong), "the venue's hallkeeper")).toEqual([403, "GUESTS_NOT_YOURS", undefined]);
    await setKeeping(bench.pool, "closed");
    expect(await asked(guestSave(set, wrong))).toEqual([409, "GUESTS_NOT_OPEN", undefined]);
    await setKeeping(bench.pool, "open");
    expect(await asked(guestSave(set, wrong))).toEqual([409, "NOTICE_NEEDED", { noticeVersion: PLAN_GUEST_NOTICE_VERSION }]);
    // Names that were taken away come before a clash, whatever revision is named, the right one too.
    expect(await asked(guestSave(set, { ...wrong, noticeVersion: PLAN_GUEST_NOTICE_VERSION }))).toEqual([409, "GUESTS_REMOVED", { removals: 2 }]);
    expect(await asked(guestSave(set, { expectedRevision: 3, removals: 1 }))).toEqual([409, "GUESTS_REMOVED", { removals: 2 }]);
    expect(await asked(guestSave(set, { expectedRevision: 2, removals: 2 }))).toEqual([409, "GUESTS_CONFLICT", { currentRevision: 3 }]);
    expect(await asked(guestSave(set, { expectedRevision: 3, removals: 2 }))).toEqual([409, "GUESTS_DAY_PASSED", { eventDay: "2027-04-15", removeOn: "2027-05-15" }]);
    expect(JSON.stringify(await guestsKept(bench.pool, plan.id))).toBe(before);
    // Nobody has to read anything to take everybody away, and no day is too late for it.
    expect(savedAs(await put(plan, guestSave(NOBODY, { expectedRevision: 3, removals: 2, noticeVersion: "2026-01-01" }))).revision).toBe(4);
    expect(await guestsKept(bench.pool, plan.id)).toMatchObject({ record: { revision: 4, removals: 2, noticeVersion: PLAN_GUEST_NOTICE_VERSION }, names: [] });
    // Nor does a review hold them: who comes is settled late.
    const sent = await bench.them.insertPlan({ ownerId: bench.them.readers.owner.id, review: "approved" });
    expect(savedAs(await put(sent, guestSave(of("Una")))).revision).toBe(1);
  }));

  it("whoever asks for all of them to go takes them away for good: it is counted and told, and no other copy puts one back", async () => whileKeeping(bench, async () => {
    const plan = await owned();
    savedAs(await put(plan, guestSave(of("Morven"))));
    expect(savedAs(await put(plan, guestSave(NOBODY, { expectedRevision: 1, removal: true, noticeVersion: "" })))).toMatchObject({ revision: 2, removals: 1, removeOn: null });
    // A plan that has lost everybody, with no date for its event, has no day on which anybody goes.
    expect(await shown(plan)).toMatchObject({ as: "names", revision: 2, removeOn: null, hasCome: false, cards: [], waiting: [] });
    const late = await put(plan, guestSave(of("Morven", "Iain"), { expectedRevision: 1 }), "the venue's staff");
    expect([late.statusCode, late.json()]).toMatchObject([409, { code: "GUESTS_REMOVED", details: { removals: 1 } }]);
    // Asked once more with nobody there, and a list that is emptied by hand: neither is a removal.
    expect(savedAs(await put(plan, guestSave(NOBODY, { expectedRevision: 2, removals: 1, removal: true })))).toMatchObject({ revision: 2, removals: 1 });
    expect(savedAs(await put(plan, guestSave(of("Una"), { expectedRevision: 2, removals: 1 })))).toMatchObject({ revision: 3, removals: 1 });
    expect(savedAs(await put(plan, guestSave(NOBODY, { expectedRevision: 3, removals: 1 })))).toMatchObject({ revision: 4, removals: 1 });
  }));

  it("the record says who pressed the notice, when, and for which words, and keeps the press by which the plan began to keep guests", async () => whileKeeping(bench, async () => {
    const plan = await owned();
    const at = Date.now();
    savedAs(await put(plan, guestSave(of("Morven"))));
    bench.nextMinute();
    savedAs(await put(plan, guestSave(of("Morven", "Iain"), { expectedRevision: 1 }), "the venue's staff"));
    const pressed = { noticeVersion: PLAN_GUEST_NOTICE_VERSION, noticeBy: bench.them.readers.owner.id, noticeAt: new Date(at) };
    expect((await guestsKept(bench.pool, plan.id)).record).toMatchObject({ revision: 2, ...pressed });
    // Agreed to under other words, it is asked again, and the new press is the one that stands.
    await bench.pool.query("UPDATE plan_guests SET notice_version = '2026-06-01' WHERE configuration_id = $1", [plan.id]);
    expect(await shown(plan)).toMatchObject({ noticeVersion: "2026-06-01" });
    bench.nextMinute();
    savedAs(await put(plan, guestSave(of("Una"), { expectedRevision: 2 }), "the venue's staff"));
    expect((await guestsKept(bench.pool, plan.id)).record).toMatchObject({ noticeVersion: PLAN_GUEST_NOTICE_VERSION, noticeBy: bench.them.readers.staff.id });
    // With nobody left nothing is kept by it, and whoever writes somebody down after that has pressed anew.
    savedAs(await put(plan, guestSave(NOBODY, { expectedRevision: 3 })));
    savedAs(await put(plan, guestSave(of("Ross"), { expectedRevision: 4 })));
    expect((await guestsKept(bench.pool, plan.id)).record).toMatchObject({ revision: 5, noticeBy: bench.them.readers.owner.id });
  }));

  it("a full house is saved, and what is no set of guests is refused in words that quote none", async () => whileKeeping(bench, async () => {
    const plan = await owned();
    const full: PlanGuestSet = {
      cards: Array.from({ length: PLAN_GUEST_LIMITS.cards }, (_, n) => seated(`Guest ${String(n)} ${"x".repeat(60)}`, allergicTo("sesame and every kind of nut"))),
      waiting: Array.from({ length: PLAN_GUEST_LIMITS.waiting }, (_, n) => waitingFor(`Waiting ${String(n)}`, { guestParty: "the Bairds of Skye" })),
    };
    expect(savedAs(await put(plan, guestSave(full))).revision).toBe(1);
    expect((await guestsKept(bench.pool, plan.id)).names).toHaveLength(PLAN_GUEST_LIMITS.cards + PLAN_GUEST_LIMITS.waiting);
    const taken = await shown(plan, "the venue's hallkeeper");
    expect(taken?.as === "seats" && taken.taken.length).toBe(PLAN_GUEST_LIMITS.cards);

    const card = seated("CANARYBAD");
    const sent = (set: unknown): Promise<Answered> => put(plan, { ...guestSave(NOBODY, { expectedRevision: 1 }), ...(set as object) });
    const refusedSets: readonly (readonly [string, unknown])[] = [
      ["one card too many", { cards: [...full.cards, card], waiting: [] }],
      ["one waiting too many", { cards: [], waiting: [...full.waiting, waitingFor("CANARYBAD")] }],
      ["two cards on one seat", { cards: [card, { ...card, guestName: "CANARYBAD again" }], waiting: [] }],
      ["nobody, with no need", { cards: [{ ...card, guestName: "" }], waiting: [] }],
      ["a name of two lines", { cards: [{ ...card, guestName: "CANARYBAD\nsecond" }], waiting: [] }],
      ["a name too long", { cards: [{ ...card, guestName: `CANARYBAD${"x".repeat(80)}` }], waiting: [] }],
      ["only one half", { cards: [card], waiting: undefined }],
      ["guests to be kept apart", { cards: [card], waiting: [], apart: [["CANARYBAD", "Iain"]] }],
      ["a need it does not know", { cards: [{ ...card, guestNeeds: { ...card.guestNeeds, mobility: true } }], waiting: [] }],
    ];
    for (const [what, set] of refusedSets) {
      const answer = await sent(set);
      expect([answer.statusCode, codeOf(answer)], what).toEqual([422, "GUESTS_INVALID"]);
      expect(answer.body, what).not.toContain("CANARYBAD");
    }
    bench.nextMinute();
    const heavy = await put(plan, JSON.stringify(guestSave(NOBODY)).padEnd(PLAN_GUEST_LIMITS.bodyBytes + 1));
    expect(heavy.statusCode).toBe(413);
    expect((await guestsKept(bench.pool, plan.id)).record).toMatchObject({ revision: 1 });
    expect(bench.lines.filter((line) => line.includes("CANARYBAD"))).toEqual([]);
  }));

  it("a guest who cannot be read shuts nobody out of the plan: none is shown, it is said, and a save writes them again", async () => whileKeeping(bench, async () => {
    const plan = await owned();
    const set = of("CANARYODD");
    await plantGuests(bench.pool, plan.id, set);
    await bench.pool.query("UPDATE plan_guest_cards SET guest_needs = '{\"vegetarian\": true}'::jsonb WHERE configuration_id = $1", [plan.id]);
    bench.lines.length = 0;
    expect(await shown(plan)).toBeNull();
    const said = bench.lines.filter((line) => line.includes("plan.guests_unreadable"));
    expect([said.length, said.join("").includes(plan.id), said.join("").includes("CANARYODD")]).toEqual([1, true, false]);
    // Which seats are taken can still be told.
    expect(await shown(plan, "the venue's hallkeeper")).toMatchObject({ as: "seats", taken: [{}] });
    expect(savedAs(await put(plan, guestSave(set, { expectedRevision: 1 }))).revision).toBe(2);
    expect(await shown(plan)).toMatchObject({ as: "names", ...set });
  }));

  describe("the day by which they go", () => {
    const at = async <T>(moment: number, work: () => Promise<T>): Promise<T> => {
      vi.setSystemTime(moment);
      try {
        return await work();
      } finally {
        bench.nextMinute();
      }
    };
    const removeOn = async (plan: PlantedPlan): Promise<string | null> => {
      const load = await shown(plan);
      if (load?.as !== "names") throw new Error("The names are not shown");
      return load.removeOn;
    };

    it.each([
      // It ends half an hour past midnight by the hall's clock, and by the server's that day has not begun.
      ["in summer time", Date.UTC(2027, 6, 2, 17), Date.UTC(2027, 6, 2, 23, 30), "2027-07-03", "2027-08-02", Date.UTC(2027, 7, 1, 23)],
      ["in winter", Date.UTC(2027, 0, 15, 18), Date.UTC(2027, 0, 16, 0, 30), "2027-01-16", "2027-02-15", Date.UTC(2027, 1, 15)],
      // The clocks go back between the event and the day.
      ["over the end of summer time", Date.UTC(2027, 9, 15, 18), Date.UTC(2027, 9, 15, 22), "2027-10-15", "2027-11-14", Date.UTC(2027, 10, 14)],
    ])("is thirty days after the event in the diary, by the hall's own midnight: %s", async (_when, startsAt, endsAt, eventDay, day, midnight) => whileKeeping(bench, async () => {
      const plan = await owned();
      await eventFor(plan, new Date(startsAt), new Date(endsAt));
      // The last second of the evening before: still kept, and told the day.
      expect(await at(midnight - 1_000, async () => savedAs(await put(plan, guestSave(of("Morven"))))), "the last evening").toMatchObject({ revision: 1, removeOn: day });
      const refusedThen = await at(midnight, () => put(plan, guestSave(of("Iain"), { expectedRevision: 1 })));
      expect([refusedThen.statusCode, refusedThen.json()]).toMatchObject([409, { code: "GUESTS_DAY_PASSED", details: { eventDay, removeOn: day } }]);
      expect((await guestsKept(bench.pool, plan.id)).names).toEqual(["Morven"]);
      // They are in the database until the night has gone over them, and nobody is told of them any more.
      const [owner, hallkeeper] = await at(midnight, async () => [await shown(plan), await shown(plan, "the venue's hallkeeper")]);
      expect([owner, hallkeeper]).toMatchObject([{ as: "names", revision: 1, removeOn: day, hasCome: true, cards: [], waiting: [] }, { as: "seats", revision: 1, taken: [] }]);
    }));

    it("follows the event when it is moved, and goes by the latest of several", async () => whileKeeping(bench, async () => {
      const plan = await owned();
      const first = await eventFor(plan, new Date(NOON + 10 * DAY_MS), new Date(NOON + 10 * DAY_MS));
      expect(await removeOn(plan)).toBe("2027-07-24");
      await eventFor(plan, new Date(NOON + 20 * DAY_MS), new Date(NOON + 20 * DAY_MS));
      expect(await removeOn(plan)).toBe("2027-08-03");
      const later = new Date(NOON + 30 * DAY_MS);
      await bench.db.update(schema.events).set({ startsAt: later, endsAt: later }).where(eq(schema.events.id, first));
      expect(await removeOn(plan)).toBe("2027-08-13");
      await bench.db.update(schema.events).set({ deletedAt: new Date(NOON) }).where(eq(schema.events.id, first));
      expect(await removeOn(plan)).toBe("2027-08-03");
    }));

    it("with nothing in the diary is counted from the plan's own date or the enquiry's, the later of the two, and with neither from their last change", async () => whileKeeping(bench, () => at(NOON, async () => {
      const plan = await owned();
      savedAs(await put(plan, guestSave(of("Morven"))));
      // Ninety days on from the fourteenth of June.
      expect(await removeOn(plan)).toBe("2027-09-12");
      const enquiry = randomUUID();
      await bench.db.insert(schema.enquiries).values({
        id: enquiry, venueId: bench.them.venueId, spaceId: bench.them.hallId, configurationId: plan.id, name: "TEST ONLY asker", email: "asker@example.com", preferredDate: "2027-08-20", state: "submitted",
      });
      expect(await removeOn(plan)).toBe("2027-09-19");
      // One that was never sent, was turned down or taken back says nothing of a day on which anybody comes.
      for (const state of ["draft", "rejected", "withdrawn"]) {
        await bench.db.update(schema.enquiries).set({ state }).where(eq(schema.enquiries.id, enquiry));
        expect(await removeOn(plan), state).toBe("2027-09-12");
      }
      await bench.db.update(schema.enquiries).set({ preferredDate: null }).where(eq(schema.enquiries.id, enquiry));
      expect(await removeOn(plan)).toBe("2027-09-12");
      // The plan's own date, which its document holds.
      const dated = await bench.plant(storedPlan("event-details"), { ownerId: bench.them.readers.owner.id });
      expect(await removeOn(dated)).toBe("2027-02-22");
      await bench.db.insert(schema.enquiries).values({
        venueId: bench.them.venueId, spaceId: bench.them.hallId, configurationId: dated.id, name: "TEST ONLY asker", email: "asker@example.com", preferredDate: "2027-07-01", state: "submitted",
      });
      expect(await removeOn(dated)).toBe("2027-07-31");
      // And once the diary has the event it alone is asked, though it is the earlier.
      await eventFor(dated, new Date(NOON + DAY_MS), new Date(NOON + DAY_MS));
      expect(await removeOn(dated)).toBe("2027-07-15");
    })));

    it("once it is another day they have a week, in which it can be put right and somebody can be written down", async () => whileKeeping(bench, () => at(NOON, async () => {
      const plan = await owned();
      const event = await eventFor(plan, new Date(NOON + 10 * DAY_MS), new Date(NOON + 10 * DAY_MS));
      const moveTo = (moment: number) => bench.db.update(schema.events).set({ startsAt: new Date(moment), endsAt: new Date(moment) }).where(eq(schema.events.id, event));
      const morven = seated("Morven"), iain = seated("Iain");
      expect(savedAs(await put(plan, guestSave({ cards: [morven] }))).removeOn).toBe("2027-07-24");
      // Typed a year too early.
      await moveTo(NOON - 355 * DAY_MS);
      expect(await removeOn(plan)).toBe("2027-06-21");
      expect(savedAs(await put(plan, guestSave({ cards: [morven, iain] }, { expectedRevision: 1 })))).toMatchObject({ revision: 2, removeOn: "2027-06-21" });
      // Three days later it is the same day, and no other week.
      expect(await at(NOON + 3 * DAY_MS, () => removeOn(plan))).toBe("2027-06-21");
      await at(NOON, async () => {
        await moveTo(NOON + 10 * DAY_MS);
        expect(await removeOn(plan)).toBe("2027-07-24");
        // A plan that keeps nobody has nobody to give a week: a day gone by is refused there as ever.
        await moveTo(NOON - 355 * DAY_MS);
        savedAs(await put(plan, guestSave(NOBODY, { expectedRevision: 2 })));
        expect(codeOf(await put(plan, guestSave(of("Una"), { expectedRevision: 3 })))).toBe("GUESTS_DAY_PASSED");
      });
    })));

    it("can be said for them alone, by whoever may change them and also while the venue has the plan, until the plan or the diary has another", async () => whileKeeping(bench, () => at(NOON, async () => {
      const plan = await bench.them.insertPlan({ ownerId: bench.them.readers.owner.id, review: "approved" });
      const say = (eventDay: unknown, asker: PlanAskerName = "the owner"): Promise<Answered> => bench.server.inject({
        method: "PUT", url: `/plans/${plan.id}/guests/day`, headers: { "content-type": "application/json", ...as(asker, plan) }, payload: JSON.stringify({ eventDay }),
      });
      expect(codeOf(await say("2027-08-20")), "with nobody written down").toBe("GUESTS_CONFLICT");
      savedAs(await put(plan, guestSave(of("Morven"))));
      for (const asker of PLAN_ASKER_NAMES.filter((name) => !NAMES.includes(name))) {
        bench.nextMinute();
        const refusedThem = await say("2027-08-20", asker);
        expect([401, 403, 404], asker).toContain(refusedThem.statusCode);
      }
      await at(NOON, async () => {
        expect((await say("2027-08-20")).json()).toEqual({ data: { event: { day: "2027-08-20", inDiary: false }, removeOn: "2027-09-19" } });
        expect(await shown(plan)).toMatchObject({ revision: 1, removals: 0, event: { day: "2027-08-20" }, removeOn: "2027-09-19", cards: [{ guestName: "Morven" }] });
        expect((await say("2027-08-27", "the venue's staff")).json()).toMatchObject({ data: { removeOn: "2027-09-26" } });
        for (const wrong of ["2027-02-30", "", 12]) expect((await say(wrong)).statusCode, String(wrong)).toBe(422);
        const gone = await say("2027-01-05");
        expect([gone.statusCode, gone.json()]).toMatchObject([409, { code: "GUESTS_DAY_PASSED", details: { eventDay: "2027-01-05", removeOn: "2027-02-04" } }]);
        expect(await removeOn(plan)).toBe("2027-09-26");
        // The plan has a date of its own since: what was said was said instead of none.
        await bench.db.insert(schema.enquiries).values({
          venueId: bench.them.venueId, spaceId: bench.them.hallId, configurationId: plan.id, name: "TEST ONLY asker", email: "asker@example.com", preferredDate: "2027-07-01", state: "submitted",
        });
        expect(await removeOn(plan)).toBe("2027-07-31");
        await eventFor(plan, new Date(NOON + 40 * DAY_MS), new Date(NOON + 40 * DAY_MS));
        expect([codeOf(await say("2027-08-20")), await removeOn(plan)]).toEqual(["GUESTS_DAY_IN_DIARY", "2027-08-23"]);
      });
      expect(bench.lines.some((line) => line.includes("plan.guests_day_said") && line.includes(plan.id))).toBe(true);
    })));
  });

  it("no name or need stands anywhere but in the guests' own table, whatever is done with the plan", async () => whileKeeping(bench, () => withSendingOpen(bench.pool, async () => {
    const plan = await bench.plant(storedPlan("rigid-groups"), { ownerId: bench.them.readers.owner.id });
    const headers = as("the owner", plan);
    bench.lines.length = 0;
    savedAs(await put(plan, guestSave(guests())));
    const copy = copyOf(await bench.open(plan.id, headers));
    expect((await bench.send(plan.id, composeSave(copy, nudged(copy.document)), headers)).statusCode).toBe(200);
    const sent = await sendPlan(bench.server, plan.id, composeSend(copyOf(await bench.open(plan.id, headers))), headers);
    expect(sent.statusCode, sent.body).toBe(200);
    const token = generatePlanViewToken();
    const link = await bench.server.inject({ method: "POST", url: `/plans/${plan.id}/links`, headers, payload: { id: randomUUID(), token } });
    expect(link.statusCode, link.body).toBe(201);
    bench.nextMinute();
    // Whatever shows something of the plan, to whoever may open it, and to whoever has the link.
    const urls = ["state", "history", "history/2", "around", "links", "paper"].map((part) => `/plans/${plan.id}/${part}`);
    urls.push(`/configurations/${plan.id}`, `/hallkeeper/${plan.id}/v2`, `/hallkeeper/${plan.id}/summary`, `/configurations/${plan.id}/objects`);
    const opened: string[] = [];
    for (const asker of ["the owner", "the venue's staff", "the venue's hallkeeper", "a platform administrator"] as const) {
      bench.nextMinute();
      for (const url of urls) {
        const answer = await ask(url, as(asker, plan));
        if (answer.statusCode === 200) opened.push(url);
        expect(answer.body, `${asker}: ${url}`).not.toContain("CANARYGUEST");
        for (const word of Object.values(CANARIES)) expect(answer.body, `${asker}: ${url}`).not.toContain(word);
      }
    }
    expect(opened).toEqual(expect.arrayContaining(urls.slice(0, 6)) as unknown);
    const byLink = await ask(`/public/plan-views/${token}`, {});
    expect(byLink.statusCode, byLink.body).toBe(200);
    for (const word of Object.values(CANARIES)) {
      expect(byLink.body).not.toContain(word);
      expect(await tablesThatSay(bench.pool, word), word).toEqual(["plan_guest_cards"]);
      expect(bench.lines.filter((line) => line.includes(word)), word).toEqual([]);
    }
    // And the one line that is written of a save counts them.
    expect(bench.lines.filter((line) => line.includes("plan.guests_saved")).map((line) => JSON.parse(line) as unknown))
      .toEqual([expect.objectContaining({ configId: plan.id, venueId: bench.them.venueId, revision: 1, seated: 1, unseated: 1, changed: 2 })]);
  })));

  it("where the database refuses a guest, neither the answer nor the log quotes them", async () => whileKeeping(bench, async () => {
    const plan = await owned();
    await bench.pool.query("ALTER TABLE plan_guest_cards ADD CONSTRAINT test_only_refuses CHECK (guest_name <> 'CANARYREFUSED')");
    bench.lines.length = 0;
    try {
      const answer = await put(plan, guestSave(of("CANARYREFUSED")));
      expect(answer.statusCode).toBeGreaterThanOrEqual(400);
      expect([answer.body, ...bench.lines].filter((text) => text.includes("CANARYREFUSED"))).toEqual([]);
    } finally {
      await bench.pool.query("ALTER TABLE plan_guest_cards DROP CONSTRAINT test_only_refuses");
    }
    expect(await guestsKept(bench.pool, plan.id)).toMatchObject({ record: null, names: [] });
  }));

  describe("at the same moment as somebody else who writes the plan", () => {
    let mine: WatchedDatabase;
    let theirs: WatchedDatabase;
    /** The route by which a plan becomes its person's, on the other writer's own connections. */
    let claiming: FastifyInstance;
    beforeAll(async () => {
      if (target === undefined) return;
      mine = watchedDatabase(target, `guests_mine_${randomUUID()}`);
      theirs = watchedDatabase(target, `guests_theirs_${randomUUID()}`);
      claiming = Fastify();
      await claiming.register(claimConfigRoutes, { db: theirs.db, prefix: "/configurations" });
    });
    afterAll(async () => {
      await claiming?.close();
      await mine?.close();
      await theirs?.close();
    });

    const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined } as never;
    const userOf = (asker: "owner" | "staff" | "admin"): JwtUser => bench.them.readers[asker];
    /** A save as the route makes it, in a word. */
    const save = async (db: WatchedDatabase, plan: PlantedPlan, request: PlanGuestsSaveRequest, user: JwtUser): Promise<string> => {
      const outcome = await savePlanGuests(db.db, { planId: plan.id, request, caller: { user, claimSecret: null } }, { switches: readPlanSwitches, log: quiet });
      return outcome.kind === "saved" ? "saved" : outcome.body.code;
    };

    it("nor does the error that is handed on: what the whole app does to an error afterwards is a second guard, and not this one", async () => whileKeeping(bench, async () => {
      const plan = await owned();
      await bench.pool.query("ALTER TABLE plan_guest_cards ADD CONSTRAINT test_only_refuses CHECK (guest_name <> 'CANARYREFUSED')");
      try {
        const error: unknown = await save(mine, plan, guestSave(of("CANARYREFUSED")), userOf("owner")).then(() => "saved", (why: unknown) => why);
        expect(error).toMatchObject({ name: "GuestsNotWritten", code: "23514" });
        expect(inspect(error, { depth: 12, showHidden: true })).not.toContain("CANARYREFUSED");
      } finally {
        await bench.pool.query("ALTER TABLE plan_guest_cards DROP CONSTRAINT test_only_refuses");
      }
    }));

    /** Holds back the first before each of its statements in turn, as far as its last, and looks at what the two left each time. */
    async function everyWay(round: (nth: number) => Promise<{ readonly reached: boolean }>): Promise<number> {
      let nth = 1;
      while ((await round(nth)).reached) nth += 1;
      return nth - 1;
    }

    it("two saves, the first that this plan has: one is stored whole and the other is told of it", async () => whileKeeping(bench, async () => {
      let waited = false;
      const places = await everyWay(async (nth) => {
        const plan = await owned();
        const ours = of("Morven", "Una");
        const other = of("Iain");
        const met = await race(bench.pool, mine, theirs, nth,
          () => save(mine, plan, guestSave(ours), userOf("owner")), () => save(theirs, plan, guestSave(other), userOf("staff")));
        waited ||= met.waited;
        const { record, names } = await guestsKept(bench.pool, plan.id);
        if (!met.reached) return met;
        expect([met.first, met.second].sort(), `statement ${String(nth)}`).toEqual(["GUESTS_CONFLICT", "saved"]);
        expect([record?.revision, names], `statement ${String(nth)}`).toEqual([1, met.first === "saved" ? ["Morven", "Una"] : ["Iain"]]);
        return met;
      });
      expect(places).toBeGreaterThan(10);
      expect(waited).toBe(true);
    }));

    it("a save and a name that the venue takes away: whichever comes first, the name is gone and nothing puts it back", async () => whileKeeping(bench, async () => {
      for (const first of ["the save", "the removal"] as const) {
        const places = await everyWay(async (nth) => {
          const plan = await owned();
          const [asked, other] = [seated("Morven"), seated("Una")];
          await plantGuests(bench.pool, plan.id, { cards: [asked, other], waiting: [] });
          const saving = (db: WatchedDatabase) => save(db, plan, guestSave({ cards: [asked, other, seated("Iain")], waiting: [] }, { expectedRevision: 1 }), userOf("owner"));
          const removing = async (db: WatchedDatabase): Promise<string> => JSON.stringify(
            await removePlanGuests(db.db, bench.them.venueId, bench.them.readers.admin.id, { guests: [{ planId: plan.id, seated: true, key: asked.seatId, guestName: asked.guestName, guestParty: "", take: "guest" }] }));
          const met = first === "the save" ? await race(bench.pool, mine, theirs, nth, () => saving(mine), () => removing(theirs))
            : await race(bench.pool, mine, theirs, nth, () => removing(mine), () => saving(theirs));
          if (!met.reached) return met;
          const where = `${first} held at statement ${String(nth)}`;
          const [saved, removed] = first === "the save" ? [met.first, met.second] : [met.second, met.first];
          expect(removed, where).toBe('{"kind":"removed","guests":1,"parties":0}');
          const { record, names } = await guestsKept(bench.pool, plan.id);
          expect([saved, record?.revision, record?.removals, names], where)
            .toEqual(saved === "saved" ? ["saved", 2, 1, ["Una", "Iain"]] : ["GUESTS_REMOVED", 1, 1, ["Una"]]);
          return met;
        });
        expect(places, first).toBeGreaterThan(5);
      }
    }));

    it.each([
      ["is deleted", { deletedAt: new Date(NOON) }, "PLAN_NOT_FOUND"],
      ["becomes the venue's own", { userId: null }, "PLAN_NOT_YOURS"],
    ])("a save and a plan that %s: the save came first, or its person is told that it is not there or not theirs", async (_what, change, told) => whileKeeping(bench, async () => {
      const met = new Set<string>();
      await everyWay(async (nth) => {
        const plan = await owned();
        const both = await race(bench.pool, mine, theirs, nth,
          () => save(mine, plan, guestSave(of("Morven")), userOf("owner")), () => theirs.db.update(schema.configurations).set(change).where(eq(schema.configurations.id, plan.id)).then(() => "changed"));
        if (!both.reached) return both;
        met.add(both.first);
        expect(["saved", told], `statement ${String(nth)}`).toContain(both.first);
        expect((await guestsKept(bench.pool, plan.id)).names, `statement ${String(nth)}`).toEqual(both.first === "saved" ? ["Morven"] : []);
        return both;
      });
      expect([...met].sort()).toEqual([told, "saved"]);
    }));

    it("a save and the claim that makes the plan its person's: refused until the plan is theirs, and never kept with a plan that is nobody's", async () => whileKeeping(bench, async () => {
      const person = bench.them.readers.stranger;
      const met = new Set<string>();
      await everyWay(async (nth) => {
        bench.nextMinute();
        const plan = await bench.them.insertPlan({ preview: true });
        const caller = { user: person, claimSecret: plan.secret };
        const both = await race(bench.pool, mine, theirs, nth,
          async () => {
            const outcome = await savePlanGuests(mine.db, { planId: plan.id, request: guestSave(of("Morven")), caller }, { switches: readPlanSwitches, log: quiet });
            return outcome.kind === "saved" ? "saved" : outcome.body.code;
          },
          async () => (await claiming.inject({
            method: "POST", url: `/configurations/${plan.id}/claim`, headers: { ...bench.them.headersFor({ user: "stranger", secret: "its own" }, plan), "content-type": "application/json" },
            payload: JSON.stringify({ claimSecret: plan.secret }),
          })).statusCode);
        if (!both.reached) return both;
        met.add(both.first);
        expect(both.second, `statement ${String(nth)}`).toBe(200);
        expect(["saved", "GUESTS_NEED_AN_ACCOUNT"], `statement ${String(nth)}`).toContain(both.first);
        expect((await guestsKept(bench.pool, plan.id)).names, `statement ${String(nth)}`).toEqual(both.first === "saved" ? ["Morven"] : []);
        return both;
      });
      expect([...met].sort()).toEqual(["GUESTS_NEED_AN_ACCOUNT", "saved"]);
    }));
  });
});
