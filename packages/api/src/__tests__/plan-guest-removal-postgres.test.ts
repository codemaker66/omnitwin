import { randomUUID } from "node:crypto";
import {
  GuestFindAnswerSchema, GuestRemoveAnswerSchema, PlanGuestNeedsSchema, type GuestFindRequest, type GuestRemoveRequest, type PlanGuestSet,
} from "@omnitwin/types/plan-guests";
import { and, asc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { ENQUIRY_FIELDS, findEnquiryRecords, removeEnquiryRecords } from "../services/people-erasure.js";
import { takeGuestsWithAccount } from "../services/plan-guest-erasure.js";
import { removeLapsedPlanGuests, type PlanGuestPass, type PlanGuestRetentionOptions } from "../services/plan-guest-retention.js";
import { allergicTo, guestSave, guestsKept, plantGuests, putGuests, seated, tablesThatSay, waitingFor, whileKeeping } from "./helpers/plan-guest-cards.js";
import { race, watchedDatabase, type WatchedDatabase } from "./helpers/plan-race.js";
import { PLAN_ASKERS, PLAN_ASKER_NAMES, disposablePlatformDatabase, type PlanAskerName, type PlantedPlan } from "./helpers/plan-readers.js";
import { savingBench, type Answered, type SavingBench } from "./helpers/plan-saving.js";
import { storedPlan } from "./helpers/stored-plans.js";

// ---------------------------------------------------------------------------
// How the guests kept with a plan go again (docs/engineering/studio-bridge.md,
// 7.5 and 7.6), on the migrated database: by the nightly pass on their day and
// with a plan that was deleted, with a person the venue erases, and when a
// guest asks. Each is counted, so that no device puts a name back, and none
// says a name anywhere.
//
// Who may see and save them is plan-guests-postgres.test.ts, and a save beside
// a removal at the same moment too. The pass goes over every plan of the
// database, which the platform suites share, so these cases ask about their
// own plans and never about its totals.
//
// Opt-in, disposable PostgreSQL only.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = disposablePlatformDatabase("The removal of guests kept with a plan");

// No sign-in library is asked anything: a token that is no test user is refused here.
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
}));

const NOON = Date.UTC(2027, 5, 14, 12);
const DAY_MS = 86_400_000;
const of = (...names: readonly string[]): PlanGuestSet => ({ cards: names.map((name) => seated(name)), waiting: [] });
/** One guest with a seat and one without. */
const both = (): PlanGuestSet => ({ cards: [seated("CANARYGUEST Morven")], waiting: [waitingFor("CANARYWAITS Iain")] });

describe.skipIf(target === undefined)("how the guests kept with a plan go again, on the migrated database", { timeout: 120_000 }, () => {
  let bench: SavingBench;
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    bench = await savingBench(target, "plan_guest_removal");
  }, 180_000);
  beforeEach(() => { bench.nextHour(); });
  afterAll(async () => {
    // A plan kept as rows stays when its case is over, and no name should.
    await bench?.pool.query("DELETE FROM plan_guests WHERE configuration_id IN (SELECT id FROM configurations WHERE venue_id = ANY($1::uuid[]))", [[bench.them.venueId, bench.them.otherVenueId]]);
    await bench?.close();
  });

  const as = (asker: PlanAskerName, plan?: PlantedPlan): Record<string, string> => bench.them.headersFor(PLAN_ASKERS[asker], plan);
  const owned = (ownerId: string = bench.them.readers.owner.id): Promise<PlantedPlan> => bench.them.insertPlan({ ownerId });
  const kept = (plan: PlantedPlan) => guestsKept(bench.pool, plan.id);
  const auditOf = (plan: PlantedPlan) => bench.db.select({ action: schema.generalAuditLog.action, actor: schema.generalAuditLog.actorUserId, metadata: schema.generalAuditLog.metadata })
    .from(schema.generalAuditLog).where(and(eq(schema.generalAuditLog.targetType, "configuration"), eq(schema.generalAuditLog.targetId, plan.id))).orderBy(asc(schema.generalAuditLog.createdAt));
  const pass = (now: number, options: PlanGuestRetentionOptions = {}): Promise<PlanGuestPass> => removeLapsedPlanGuests(bench.db as never, { now: new Date(now), ...options });
  /** An event in the venue's diary that the plan is laid out for. */
  async function eventFor(plan: PlantedPlan, at: Date): Promise<string> {
    const id = randomUUID();
    await bench.db.insert(schema.events).values({ id, venueId: bench.them.venueId, name: "TEST ONLY dinner", eventType: "wedding", status: "in_planning", startsAt: at, endsAt: at });
    await bench.db.insert(schema.eventConfigurationLinks).values({ eventId: id, configurationId: plan.id, linkType: "source_configuration" });
    return id;
  }

  describe("the nightly pass", () => {
    it("takes them all on their day and not the evening before, leaves the record, counts one removal, and says how many and never who", async () => {
      const plan = await owned();
      // Half past midnight on the third of July, by the hall's clock: the second of August is their day.
      await eventFor(plan, new Date(Date.UTC(2027, 6, 2, 23, 30)));
      const noticeAt = new Date(NOON), lastSave = randomUUID();
      await plantGuests(bench.pool, plan.id, both(), { revision: 6, removals: 2, saveIds: [lastSave], changedAt: noticeAt });
      // A night long before it has noted the day.
      await pass(NOON);
      expect((await kept(plan)).record).toMatchObject({ removalDay: "2027-08-02", removalFrom: "2027-08-02", removals: 2 });
      const midnight = Date.UTC(2027, 7, 1, 23);

      await pass(midnight - 1_000);
      expect(await kept(plan)).toMatchObject({ record: { revision: 6, removals: 2 }, names: ["CANARYGUEST Morven", "CANARYWAITS Iain"] });
      expect(await auditOf(plan)).toEqual([]);

      // Counted first, and nothing taken.
      const counted = await pass(midnight, { dryRun: true });
      expect([counted.dryRun, counted.plans >= 1, counted.guests >= 2]).toEqual([true, true, true]);
      expect((await kept(plan)).names).toHaveLength(2);

      await pass(midnight);
      expect(await kept(plan)).toMatchObject({ record: { revision: 6, removals: 3, saveIds: [lastSave], changedAt: noticeAt, noticeAt, noticeVersion: expect.any(String) as unknown }, names: [] });
      expect(await auditOf(plan)).toEqual([{ action: "retention.plan_guests_removed", actor: null, metadata: { seated: 1, waiting: 1, reason: "day", removeOn: "2027-08-02" } }]);
      // Nothing is left to take, so the next night takes and counts nothing.
      await pass(midnight + DAY_MS);
      expect([(await kept(plan)).record?.removals, (await auditOf(plan)).length]).toEqual([3, 1]);
    });

    it("with nothing that dates them goes by their last change, and by the plan's own date where it has one", async () => bench.whileOpen(async () => {
      const undated = await owned();
      await plantGuests(bench.pool, undated.id, of("Morven"), { changedAt: new Date(NOON) });
      // The document says the twenty-third of January: thirty days on is the twenty-second of February.
      const dated = await bench.plant(storedPlan("event-details"), { ownerId: bench.them.readers.owner.id });
      await plantGuests(bench.pool, dated.id, of("Iain"), { changedAt: new Date(Date.UTC(2027, 0, 2)) });
      await pass(Date.UTC(2027, 0, 3));
      await pass(Date.UTC(2027, 1, 21, 23, 59));
      expect((await kept(dated)).names).toEqual(["Iain"]);
      await pass(Date.UTC(2027, 1, 22));
      expect((await kept(dated)).names).toEqual([]);
      // Ninety days from the fourteenth of June is the twelfth of September, an hour earlier in summer time.
      await pass(Date.UTC(2027, 8, 11, 22, 59));
      expect((await kept(undated)).names).toEqual(["Morven"]);
      await pass(Date.UTC(2027, 8, 11, 23));
      expect((await kept(undated)).names).toEqual([]);
    }));

    it("takes nobody by a day that it has not noted before: it notes it, and they go a week later", async () => {
      const plan = await owned();
      const event = await eventFor(plan, new Date(NOON + 10 * DAY_MS));
      await plantGuests(bench.pool, plan.id, both(), { noted: "2027-07-24" });
      const before = await pass(NOON, { dryRun: true });
      const long = new Date(NOON - 355 * DAY_MS);
      await bench.db.update(schema.events).set({ startsAt: long, endsAt: long }).where(eq(schema.events.id, event));
      // Counting what would go notes nothing, and does not count these: tonight they stay.
      const counted = await pass(NOON, { dryRun: true });
      expect([counted.plans, counted.guests]).toEqual([before.plans, before.guests]);
      expect((await kept(plan)).record).toMatchObject({ removalDay: "2027-07-24" });
      await pass(NOON);
      expect(await kept(plan)).toMatchObject({ record: { removals: 0, removalDay: "2026-07-24", removalFrom: "2027-06-21" }, names: ["CANARYGUEST Morven", "CANARYWAITS Iain"] });
      // The nights between put nothing off.
      await pass(NOON + 3 * DAY_MS);
      expect((await kept(plan)).record).toMatchObject({ removalFrom: "2027-06-21" });
      await pass(Date.UTC(2027, 5, 20, 22, 59));
      expect((await kept(plan)).names).toHaveLength(2);
      await pass(Date.UTC(2027, 5, 20, 23));
      expect(await kept(plan)).toMatchObject({ record: { removals: 1 }, names: [] });
      expect(await auditOf(plan)).toMatchObject([{ action: "retention.plan_guests_removed", metadata: { reason: "day", removeOn: "2027-06-21" } }]);
    });

    it("takes those of a plan that was deleted the same night, whenever its event is, and while keeping them is closed too", async () => {
      const plan = await owned();
      await eventFor(plan, new Date(NOON + 90 * DAY_MS));
      await plantGuests(bench.pool, plan.id, both());
      await pass(NOON);
      expect((await kept(plan)).names).toHaveLength(2);
      await bench.db.update(schema.configurations).set({ deletedAt: new Date(NOON) }).where(eq(schema.configurations.id, plan.id));
      await pass(NOON);
      expect(await kept(plan)).toMatchObject({ record: { removals: 1 }, names: [] });
      expect(await auditOf(plan)).toEqual([{ action: "retention.plan_guests_removed", actor: null, metadata: { seated: 1, waiting: 1, reason: "deleted", removeOn: null } }]);
    });

    it("a plan that somebody holds keeps its guests for the next night, is counted with its SQLSTATE, and holds no other up", async () => {
      const [held, next] = [await owned(), await owned()];
      for (const plan of [held, next]) await plantGuests(bench.pool, plan.id, both(), { changedAt: new Date(NOON - 200 * DAY_MS), noted: "2027-02-24" });
      const client = await bench.pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT 1 FROM configurations WHERE id = $1 FOR UPDATE", [held.id]);
        const done = await pass(NOON, { lockTimeoutMs: 200 });
        expect(done).toMatchObject({ failed: 1, failedStates: ["55P03"] });
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
      expect([(await kept(held)).names.length, (await kept(next)).names.length]).toEqual([2, 0]);
      expect(await auditOf(held)).toEqual([{ action: "retention.plan_guests_failed", actor: null, metadata: { sqlState: "55P03" } }]);
      await pass(NOON);
      expect((await kept(held)).names).toEqual([]);
    });

    it("an event that is moved after the plan was found and before it is held keeps its guests", async () => {
      if (target === undefined) return;
      const mine = watchedDatabase(target, `guests_pass_${randomUUID()}`);
      const theirs: WatchedDatabase = watchedDatabase(target, `guests_diary_${randomUUID()}`);
      try {
        const plan = await owned();
        const event = await eventFor(plan, new Date(NOON - 40 * DAY_MS));
        await plantGuests(bench.pool, plan.id, of("Morven"), { noted: "2027-06-04" });
        const later = new Date(NOON + 20 * DAY_MS);
        const met = await race(bench.pool, mine, theirs, (text) => / for no key update\b/u.test(text),
          () => removeLapsedPlanGuests(mine.db, { now: new Date(NOON) }),
          () => theirs.db.update(schema.events).set({ startsAt: later, endsAt: later }).where(eq(schema.events.id, event)).then(() => "moved"));
        expect(met.reached).toBe(true);
        expect(await kept(plan)).toMatchObject({ record: { removals: 0 }, names: ["Morven"] });
        expect(await auditOf(plan)).toEqual([]);
      } finally {
        await mine.close();
        await theirs.close();
      }
    });
  });

  describe("with a person whom the venue erases", () => {
    interface Person { readonly id: string; readonly name: string; readonly email: string }
    async function person(name: string): Promise<Person> {
      const id = randomUUID();
      const email = `${name.toLowerCase().replace(/[^a-z]+/gu, ".")}-${id.slice(0, 8)}@example.com`;
      await bench.pool.query("INSERT INTO contacts (id, venue_id, name, email) VALUES ($1, $2, $3, $4)", [id, bench.them.venueId, name, email]);
      await bench.pool.query(
        `INSERT INTO contact_points (venue_id, contact_id, kind, value, display_value, is_primary)
         VALUES ($1, $2, 'email', people_normalise_email($3), people_trim($3), true)`, [bench.them.venueId, id, email]);
      return { id, name, email };
    }
    async function enquiryOf(who: Person, configurationId: string | null = null): Promise<string> {
      const id = randomUUID();
      await bench.db.insert(schema.enquiries).values({
        id, venueId: bench.them.venueId, spaceId: bench.them.hallId, configurationId, name: who.name, guestName: who.name, email: who.email, guestEmail: who.email, contactId: who.id,
      });
      return id;
    }
    async function dealOf(who: Person, plan: PlantedPlan): Promise<void> {
      await bench.db.insert(schema.proposals).values({ venueId: bench.them.venueId, enquiryId: await enquiryOf(who), title: "TEST ONLY proposal", configurationId: plan.id });
    }
    const erase = async (who: Person): Promise<number> => {
      const answer = await bench.server.inject({ method: "POST", url: `/people/${who.id}/erase`, headers: as("the venue's admin"), payload: {} });
      expect(answer.statusCode, answer.body).toBe(200);
      return answer.json<{ data: { counts: { planGuests: number } } }>().data.counts.planGuests;
    };

    it("every guest of a plan that was theirs goes: one of their enquiry, of their deal, or under their account", async () => {
      const who = await person("Morag Ownguests");
      const account = randomUUID();
      await bench.db.insert(schema.users).values({ id: account, email: who.email, name: "TEST ONLY account", role: "client" });
      const [asked, offered, made] = [await owned(), await owned(), await owned(account)];
      await enquiryOf(who, asked.id);
      await dealOf(who, offered);
      const untouched = await owned();
      for (const plan of [asked, offered, made, untouched]) await plantGuests(bench.pool, plan.id, both(), { revision: 3, removals: 1 });
      bench.lines.length = 0;
      expect(await erase(who)).toBe(6);
      for (const plan of [asked, offered, made]) expect(await kept(plan)).toMatchObject({ record: { revision: 3, removals: 2 }, names: [] });
      // No plan of anybody else's is looked through: the same name there may be another guest.
      expect(await kept(untouched)).toMatchObject({ record: { removals: 1 }, names: ["CANARYGUEST Morven", "CANARYWAITS Iain"] });
      expect(bench.lines.filter((line) => line.includes("CANARY"))).toEqual([]);
    });

    it("of a plan that is somebody else's deal too, only the guest who bears their name goes, and everybody else keeps their seat and their need", async () => {
      const [who, other] = [await person("Fergus Gaveaway"), await person("Ailsa Tookover")];
      const plan = await owned();
      await enquiryOf(who, plan.id);
      await dealOf(other, plan);
      const [fergus, una, ross] = [seated("Fergus Gaveaway"), seated("Una", allergicTo("nuts, ask Fergus Gaveaway")), seated("Fergus")];
      const [iain, lost] = [waitingFor("Iain", { guestParty: "Fergus Gaveaway" }), waitingFor("fergus gaveaway", { was: { tableId: fergus.tableId, seatId: fergus.seatId } })];
      await plantGuests(bench.pool, plan.id, { cards: [fergus, una, ross], waiting: [iain, lost] }, { revision: 3 });
      expect(await erase(who)).toBe(4);
      const { record, guests } = await kept(plan);
      // One removal, however many went by it.
      expect(record).toMatchObject({ revision: 3, removals: 1 });
      // A first name alone is not theirs to take: it may be anybody.
      expect(guests.map((guest) => [guest.guestName, guest.guestParty])).toEqual([["Una", ""], ["Fergus", ""], ["Iain", ""]]);
      const needs = PlanGuestNeedsSchema.parse(guests[0]?.guestNeeds);
      expect([needs.allergy, needs.guestAllergens.startsWith("nuts"), needs.guestAllergens.includes("Gaveaway")]).toEqual([true, true, false]);
      expect(await tablesThatSay(bench.pool, "Fergus Gaveaway")).not.toContain("plan_guest_cards");

      // The plan is that other person's alone now, and with them every guest goes.
      expect(await erase(other)).toBe(3);
      expect(await kept(plan)).toMatchObject({ record: { revision: 3, removals: 2 }, names: [] });
    });

    it("an enquiry that lapses takes the guests of its plan with it, and not where its person is one whom the venue keeps", async () => {
      if (target === undefined) return;
      const mine = watchedDatabase(target, `guests_lapse_${randomUUID()}`);
      try {
        for (const [name, stays] of [["Lorna Lapsedaway", false], ["Struan Stayson", true]] as const) {
          const who = await person(name);
          const plan = await owned();
          const id = await enquiryOf(who, plan.id);
          await plantGuests(bench.pool, plan.id, both());
          // As the twenty-four-month pass removes it: with its person, or alone.
          const counts = await mine.db.transaction(async (tx) => {
            const [enquiry] = await tx.select(ENQUIRY_FIELDS).from(schema.enquiries).where(eq(schema.enquiries.id, id));
            if (enquiry === undefined) throw new Error("The enquiry is not there");
            return removeEnquiryRecords(tx, await findEnquiryRecords(tx, enquiry, stays ? { reword: false, writers: [who.id] } : { reword: true }));
          });
          expect([counts.enquiries, counts.planGuests], name).toEqual([1, stays ? 0 : 2]);
          expect(await kept(plan), name).toMatchObject({ record: { removals: stays ? 0 : 1 }, names: stays ? ["CANARYGUEST Morven", "CANARYWAITS Iain"] : [] });
        }
      } finally {
        await mine.close();
      }
    });

    it("a device that was away is told, and its save puts nobody back", async () => whileKeeping(bench, async () => {
      const who = await person("Catriona Wasaway");
      const plan = await owned();
      await enquiryOf(who, plan.id);
      const set = both();
      await plantGuests(bench.pool, plan.id, set);
      await erase(who);
      const answer = await putGuests(bench.server, plan.id, guestSave(set, { expectedRevision: 1 }), as("the owner", plan));
      expect([answer.statusCode, answer.json()]).toMatchObject([409, { code: "GUESTS_REMOVED", details: { removals: 1 } }]);
      expect((await kept(plan)).names).toEqual([]);
    }));
  });

  it("a client who closes their account takes the guests of their plans along, but for those of a plan that the venue has", async () => {
    const client = bench.them.readers.owner.id, by = (review: "draft" | "withdrawn" | "submitted" | "approved" | "changes_requested") => bench.them.insertPlan({ ownerId: client, review });
    const [draft, back, sent, approved, asked, tied, filed, unsent, another] = [
      await by("draft"), await by("withdrawn"), await by("submitted"), await by("approved"), await by("changes_requested"), await by("draft"), await by("draft"), await by("draft"),
      await bench.them.insertPlan({ ownerId: bench.them.readers.staff.id }),
    ];
    for (const plan of [draft, back, sent, approved, asked, tied, filed, unsent, another]) await plantGuests(bench.pool, plan.id, both());
    await eventFor(tied, new Date(NOON + 10 * DAY_MS));
    for (const [plan, state] of [[filed, "submitted"], [unsent, "draft"]] as const) {
      await bench.db.insert(schema.enquiries).values({ venueId: bench.them.venueId, spaceId: bench.them.hallId, configurationId: plan.id, name: "TEST ONLY asker", email: "asker@example.com", state });
    }
    // What the cases before this one have left of the owner's is none of it: only these plans are looked at.
    await bench.db.transaction((tx) => takeGuestsWithAccount(tx, client));
    const left = async (plan: PlantedPlan) => { const { record, guests } = await kept(plan); return [guests.length, record?.removals]; };
    expect(await Promise.all([draft, back, unsent].map(left))).toEqual([[0, 1], [0, 1], [0, 1]]);
    expect(await Promise.all([sent, approved, asked, tied, filed, another].map(left))).toEqual(Array.from({ length: 6 }, () => [2, 0]));
    await bench.db.delete(schema.enquiries).where(inArray(schema.enquiries.configurationId, [filed.id, unsent.id]));
  });

  describe("when a guest asks", () => {
    const post = (url: string, body: unknown, asker: PlanAskerName): Promise<Answered> => bench.server.inject({
      method: "POST", url, headers: { "content-type": "application/json", ...as(asker, bench.them.plan("a claimed plan")) }, payload: JSON.stringify(body),
    });
    const find = async (request: GuestFindRequest, asker: PlanAskerName = "the venue's manager") => {
      const answer = await post("/guest-cards/find", request, asker);
      expect([answer.statusCode, answer.headers["cache-control"]], answer.body).toEqual([200, "private, no-store"]);
      return GuestFindAnswerSchema.strict().parse(answer.json()).data;
    };
    const remove = (request: GuestRemoveRequest, asker: PlanAskerName = "the venue's manager"): Promise<Answered> => post("/guest-cards/remove", request, asker);

    it("the venue's administrators and managers can look for them, and nobody else, whoever they are", async () => {
      for (const asker of PLAN_ASKER_NAMES) {
        bench.nextMinute();
        const expected = ["the venue's admin", "the venue's manager", "another venue's admin"].includes(asker) ? 200
          : "user" in PLAN_ASKERS[asker] ? 403 : 401;
        const found = await post("/guest-cards/find", { name: "Nobody Atall", planId: null }, asker);
        expect(found.statusCode, asker).toBe(expected);
        const gone = await post("/guest-cards/remove", { guests: [{ planId: randomUUID(), seated: true, key: randomUUID(), guestName: "Nobody Atall", guestParty: "", take: "guest" }] }, asker);
        expect(gone.statusCode, asker).toBe(expected === 200 ? 404 : expected);
      }
      for (const body of [{ name: "x", planId: null }, { name: "", planId: null }, { name: "two\nlines", planId: null }, { name: "Morven" }, { name: "Morven", planId: "x" }]) {
        const answer = await post("/guest-cards/find", body, "the venue's admin");
        expect([answer.statusCode, answer.json<{ code: string }>().code]).toEqual([400, "VALIDATION_ERROR"]);
      }
    });

    it("every word of the name is found wherever it stands, in any case and without its accents, at that venue or in one plan, and it says where", async () => {
      const run = `Q${randomUUID().slice(0, 6)}`;
      const [one, other, elsewhere] = [await owned(), await owned(), await bench.them.insertPlan({ venueId: bench.them.otherVenueId, ownerId: bench.them.readers.owner.id })];
      await eventFor(one, new Date(NOON + 10 * DAY_MS));
      const zoe = seated(`Zoë ${run}`, allergicTo("nuts"));
      const withZoe = waitingFor("Iain", { guestParty: `zoe's table, ${run}` });
      const told = seated("Una", allergicTo(`as ZOE ${run.toLowerCase()} has`));
      await plantGuests(bench.pool, one.id, { cards: [zoe, told, seated(`Ross ${run}`)], waiting: [withZoe] });
      await plantGuests(bench.pool, other.id, { cards: [], waiting: [waitingFor(`${run} Zoe`)] });
      await plantGuests(bench.pool, elsewhere.id, of(`Zoe ${run}`));
      await bench.db.update(schema.configurations).set({ name: "TEST ONLY a dinner" }).where(eq(schema.configurations.id, one.id));
      // A deleted plan is looked through until its guests have gone with it.
      await bench.db.update(schema.configurations).set({ name: "TEST ONLY b dinner", deletedAt: new Date(NOON) }).where(eq(schema.configurations.id, other.id));
      bench.lines.length = 0;

      const { found, more } = await find({ name: `zoé ${run}`, planId: null });
      expect(more).toBe(false);
      const ross = { planId: one.id, seated: true, guestName: `Ross ${run}`, fits: "part", standsIn: ["name"] };
      const inOne = { planId: one.id, fits: "whole", planName: "TEST ONLY a dinner", planDeleted: false, removeOn: "2027-07-24" };
      expect(found).toEqual([
        { ...inOne, seated: true, key: zoe.seatId, guestName: zoe.guestName, guestParty: "", hasNeeds: true, standsIn: ["name"] },
        { ...inOne, seated: true, key: told.seatId, guestName: "Una", guestParty: "", hasNeeds: true, standsIn: ["foods"] },
        { ...inOne, seated: false, key: withZoe.id, guestName: "Iain", guestParty: withZoe.guestParty, hasNeeds: false, standsIn: ["party"] },
        expect.objectContaining({ planId: other.id, planDeleted: true, fits: "whole", guestName: `${run} Zoe`, standsIn: ["name"] }),
        // Who has one of the two words comes after all of those, and is told as that.
        expect.objectContaining(ross),
      ]);
      expect((await find({ name: `zoe ${run}`, planId: other.id })).found.map(({ planId }) => planId)).toEqual([other.id]);
      // Another venue's plan is not there for this one, not even by its id.
      expect((await find({ name: `zoe ${run}`, planId: elsewhere.id })).found).toEqual([]);
      expect((await find({ name: `zoe ${run}`, planId: null }, "another venue's admin")).found.map(({ planId }) => planId)).toEqual([elsewhere.id]);
      // What the database would take for "any letter" is a letter like the others: nobody fits whole.
      for (const name of [`Zo_ ${run}`, `Zo% ${run}`]) {
        const nearly = (await find({ name, planId: null })).found;
        expect([nearly.length > 0, nearly.every(({ fits }) => fits === "part")], name).toEqual([true, true]);
        expect((await find({ name: name.slice(0, 3), planId: null })).found, name).toEqual([]);
      }
      expect([bench.lines.some((line) => line.includes("guest_cards.searched")), bench.lines.filter((line) => line.includes(run))]).toEqual([true, []]);
    });

    it("somebody is found whose card says less than their letter, or writes it otherwise, and nobody by a single letter", async () => {
      const plan = await owned();
      const names = ["Zoe", "Mrs Baird", "Zoella Smith", "S\u00f8ren O\u2019Neill", "Anne-Marie \u0141uczak", "B. Jones", "Iain"];
      await plantGuests(bench.pool, plan.id, of(...names));
      const who = async (name: string) => (await find({ name, planId: plan.id })).found.map(({ guestName, fits }) => `${guestName}: ${fits}`);
      expect(await who("Zo\u00eb Baird")).toEqual(["Zoe: part", "Mrs Baird: part", "Zoella Smith: part"]);
      expect(await who("zoella smith")).toEqual(["Zoella Smith: whole"]);
      expect(await who("Soren ONeill")).toEqual(["S\u00f8ren O\u2019Neill: whole"]);
      expect(await who("S\u00f8ren O'Neill")).toEqual(["S\u00f8ren O\u2019Neill: whole"]);
      expect(await who("Annemarie Luczak")).toEqual(["Anne-Marie \u0141uczak: whole"]);
      expect(await who("anne marie \u0142uczak")).toEqual(["Anne-Marie \u0141uczak: whole"]);
      // An initial says too little to be found by, and "aird" begins no word.
      expect([await who("B. Nobody"), await who("Nobody aird")]).toEqual([[], []]);
    });

    it("says when there are more than it shows", async () => {
      const run = `Q${randomUUID().slice(0, 6)}`;
      const plan = await owned();
      await plantGuests(bench.pool, plan.id, of(...Array.from({ length: 201 }, (_, n) => `${run} ${String(n)}`)));
      const { found, more } = await find({ name: run, planId: null });
      expect([found.length, more]).toEqual([200, true]);
    });

    it("what the office names goes, and nothing beside it: the guest with their needs, or the words that say whom another came with", async () => whileKeeping(bench, async () => {
      const [one, other, elsewhere] = [await owned(), await owned(), await bench.them.insertPlan({ venueId: bench.them.otherVenueId, ownerId: bench.them.readers.owner.id })];
      const [morven, una] = [seated("CANARYGUEST Morven", allergicTo("nuts")), seated("Una")];
      const iain = waitingFor("Iain", { guestParty: "CANARYGUEST Morven" });
      const set: PlanGuestSet = { cards: [morven, una], waiting: [iain] };
      await plantGuests(bench.pool, one.id, set, { revision: 5 });
      const away = waitingFor("CANARYGUEST Morven");
      await plantGuests(bench.pool, other.id, { cards: [], waiting: [away] });
      const theirs = seated("CANARYGUEST Morven");
      await plantGuests(bench.pool, elsewhere.id, { cards: [theirs], waiting: [] });
      const asked: GuestRemoveRequest["guests"] = [
        { planId: one.id, seated: true, key: morven.seatId, guestName: morven.guestName, guestParty: "", take: "guest" },
        { planId: one.id, seated: false, key: iain.id, guestName: "Iain", guestParty: iain.guestParty, take: "party" },
        { planId: other.id, seated: false, key: away.id, guestName: away.guestName, guestParty: "", take: "guest" },
      ];

      // One plan that is not this venue's, and nothing of the others is touched.
      const refused = await remove({ guests: [...asked, { planId: elsewhere.id, seated: true, key: theirs.seatId, guestName: theirs.guestName, guestParty: "", take: "guest" }] });
      expect([refused.statusCode, refused.json<{ code: string }>().code]).toEqual([404, "PLAN_NOT_FOUND"]);
      expect([(await kept(one)).names.length, (await kept(other)).names.length, (await kept(elsewhere)).names.length]).toEqual([3, 1, 1]);

      bench.lines.length = 0;
      const answer = await remove({ guests: asked });
      expect(GuestRemoveAnswerSchema.strict().parse(answer.json()).data).toEqual({ guests: 2, parties: 1 });
      const { record, guests } = await kept(one);
      expect([record?.revision, record?.removals, guests.map((guest) => [guest.guestName, guest.guestParty])]).toEqual([5, 1, [["Una", ""], ["Iain", ""]]]);
      expect(await kept(other)).toMatchObject({ record: { removals: 1 }, names: [] });
      const actor = bench.them.readers.manager.id;
      expect(await auditOf(one)).toEqual([{ action: "plan_guests.removed_on_request", actor, metadata: { venueId: bench.them.venueId, seated: 1, waiting: 0, parties: 1 } }]);
      expect(await auditOf(other)).toEqual([{ action: "plan_guests.removed_on_request", actor, metadata: { venueId: bench.them.venueId, seated: 0, waiting: 1, parties: 0 } }]);
      expect(bench.lines.filter((line) => line.includes("CANARY"))).toEqual([]);

      // Pressed again, nobody is there to go, and nothing is counted: whoever presses is told to look again, and finds nobody.
      const again = await remove({ guests: asked });
      expect([again.statusCode, again.json<{ code: string }>().code]).toEqual([409, "GUESTS_CHANGED"]);
      expect((await kept(one)).record?.removals).toBe(1);
      // A device that was away is told, and puts nobody back.
      const late = await putGuests(bench.server, one.id, guestSave(set, { expectedRevision: 5 }), as("the owner", one));
      expect(late.json()).toMatchObject({ code: "GUESTS_REMOVED", details: { removals: 1 } });
      expect((await kept(one)).names).toEqual(["Una", "Iain"]);
    }));

    it("whoever was given their seat since they were found stays, and so does everybody, until the office has looked again", async () => whileKeeping(bench, async () => {
      const plan = await owned();
      const anna = seated("CANARYGUEST Anna"), tom = waitingFor("Tom", { guestNeeds: allergicTo("nuts") }), freed = seated("");
      await plantGuests(bench.pool, plan.id, { cards: [anna], waiting: [tom] });
      const [found] = (await find({ name: "canaryguest anna", planId: plan.id })).found;
      expect(found).toMatchObject({ seated: true, key: anna.seatId, guestName: anna.guestName });
      const press = (guest: typeof found): Promise<Answered> => remove({ guests: [{ planId: plan.id, seated: guest?.seated ?? false, key: guest?.key ?? "", guestName: guest?.guestName ?? "", guestParty: guest?.guestParty ?? "", take: "guest" }] });
      // The host moves Anna to another seat, and gives hers to Tom.
      const moved: PlanGuestSet = { cards: [{ ...freed, guestName: anna.guestName, guestNeeds: anna.guestNeeds }, { ...anna, guestName: tom.guestName, guestNeeds: tom.guestNeeds }], waiting: [] };
      expect((await putGuests(bench.server, plan.id, guestSave(moved, { expectedRevision: 1 }), as("the owner", plan))).statusCode).toBe(200);
      const early = await press(found);
      expect([early.statusCode, early.json<{ code: string }>().code]).toEqual([409, "GUESTS_CHANGED"]);
      expect([[...(await kept(plan)).names].sort(), (await kept(plan)).record?.removals, await auditOf(plan)]).toEqual([["CANARYGUEST Anna", "Tom"], 0, []]);
      const [again] = (await find({ name: "canaryguest anna", planId: plan.id })).found;
      expect(GuestRemoveAnswerSchema.parse((await press(again)).json()).data).toEqual({ guests: 1, parties: 0 });
      expect((await kept(plan)).names).toEqual(["Tom"]);
    }));

    it("the words that say whom somebody came with are taken out as they were found, and not once they say another name", async () => whileKeeping(bench, async () => {
      const plan = await owned();
      const iain = waitingFor("Iain", { guestParty: "CANARYGUEST Anna" });
      await plantGuests(bench.pool, plan.id, { cards: [], waiting: [iain] });
      expect((await putGuests(bench.server, plan.id, guestSave({ cards: [], waiting: [{ ...iain, guestParty: "Una" }] }, { expectedRevision: 1 }), as("the owner", plan))).statusCode).toBe(200);
      const early = await remove({ guests: [{ planId: plan.id, seated: false, key: iain.id, guestName: "Iain", guestParty: iain.guestParty, take: "party" }] });
      expect([early.statusCode, early.json<{ code: string }>().code]).toEqual([409, "GUESTS_CHANGED"]);
      expect([(await kept(plan)).guests.map((guest) => guest.guestParty), (await kept(plan)).record?.removals]).toEqual([["Una"], 0]);
    }));
  });
});
