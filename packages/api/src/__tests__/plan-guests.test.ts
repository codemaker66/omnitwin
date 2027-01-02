import { randomUUID } from "node:crypto";
import type { PlanReader } from "@omnitwin/types";
import { DocumentInvalidDetailsSchema } from "@omnitwin/types/plan-save";
import { PLAN_GUEST_LIMITS, PLAN_GUEST_NOTICE_VERSION, PLAN_GUEST_NO_NEEDS, type PlanGuestSet, type PlanGuestsSaveRequest } from "@omnitwin/types/plan-guests";
import { getTableName, type Table } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { planGuestCards, planGuests } from "../db/plan-schema.js";
import { configurations } from "../db/schema.js";
import type { JwtUser } from "../middleware/auth.js";
import { planRoutes } from "../routes/plans.js";
import { SWITCHES_CLOSED, type PlanOpening, type PlanRecord, type PlanSwitches } from "../services/plan-access.js";
import { guestChanges, guestSetOf, guestsShownTo } from "../services/plan-guests.js";
import { closedSaving } from "../routes/plan-save-routes.js";
import { needing, seated, waitingFor } from "./helpers/plan-guest-cards.js";

// ---------------------------------------------------------------------------
// Guests kept with a plan, with no database: who is shown a name, what of a
// saved set has to be written, and what PUT /plans/:id/guests asks, in which
// order, and asks again once it holds the plan. The statements themselves,
// their locks and every kind of reader are proven on a real database, by
// plan-guests-postgres.test.ts.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyToken: () => Promise.reject(new Error("not a token of this suite")),
  createClerkClient: () => ({ users: { getUser: () => Promise.reject(Object.assign(new Error("no such user"), { status: 404 })) } }),
}));

/** What the plan's read answers each time it is asked, the last of them from then on, and how each time it was to be held. */
const read = vi.hoisted(() => ({ openings: [] as unknown[], holds: [] as unknown[] }));
vi.mock("../services/plan-access.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  openPlanFor: (_tx: unknown, _ref: unknown, _caller: unknown, hold: unknown) => {
    read.holds.push(hold);
    return Promise.resolve(read.openings.length > 1 ? read.openings.shift() : read.openings[0]);
  },
}));

const PLAN = "5e4f0a2c-7b1d-4c3e-9f20-6a8b1c2d3e4f";
const VENUE = "3c1d9b52-8e07-4f6a-b2d4-71a05c9e8f13";
const [SAVE, EARLIER] = ["a41e7c05-2d6b-4f38-8c19-0b5e7d3f6a21", "b52f8d16-3e7c-4049-9d2a-1c6f8e407b32"] as const;
const person = (role: string, venueId: string | null = null, platformRole: JwtUser["platformRole"] = "none"): JwtUser =>
  ({ id: randomUUID(), email: "somebody@example.com", name: "TEST ONLY", role, venueId, platformRole });
const OWNER = person("client");
const STAFF = person("staff", VENUE);

function record(change: Partial<PlanRecord> = {}): PlanRecord {
  return {
    id: PLAN, code: "abc234", name: "A dinner", ownerId: OWNER.id, isPublicPreview: false, planFormat: 2, revision: 7, removals: 1, notesRemovedAt: 1, guestCount: 10,
    reviewStatus: "draft", reviewNote: null, submittedAt: null, updatedAt: new Date("2026-12-01T10:00:00.000Z"), documentSavedAt: null,
    venue: { id: VENUE, slug: "trades-hall-glasgow", name: "Trades Hall" },
    space: { id: randomUUID(), venueId: VENUE, slug: "grand-hall", name: "Grand Hall", widthM: "21.140", lengthM: "10.590", heightM: "7.000", floorPlanOutline: [] },
    ...change,
  };
}
const opened = (reader: PlanReader, change: Partial<PlanRecord> = {}): PlanOpening => ({ kind: "open", plan: record(change), reader });
const PREVIEW = { isPublicPreview: true, ownerId: null } as const;

describe("who is shown a plan's guests", () => {
  it("the owner and the admin, managers and staff of its venue see the names; whoever else works with it sees which seats are taken; nobody else is told of any", () => {
    const shown = (user: JwtUser | null, reader: PlanReader, change: Partial<PlanRecord> = {}) => guestsShownTo(record(change), user, reader);
    expect(shown(OWNER, "owner")).toBe("names");
    for (const role of ["admin", "manager", "staff"]) {
      expect(shown(person(role, VENUE), "venue"), role).toBe("names");
      // At another venue the role says nothing, and a plan of nobody's shows nothing to anybody.
      expect(shown(person(role, randomUUID()), "link"), role).toBeNull();
      expect(shown(person(role, VENUE), "venue", PREVIEW), role).toBeNull();
    }
    for (const role of ["hallkeeper", "sales", "caterer", "planner"]) expect(shown(person(role, VENUE), "venue"), role).toBe("seats");
    // A platform administrator sees the plan, and the names only with one of the roles at that venue.
    expect(shown(person("client", null, "admin"), "platform")).toBe("seats");
    expect(shown(person("admin", randomUUID(), "admin"), "platform")).toBe("seats");
    expect(shown(person("staff", VENUE, "admin"), "platform")).toBe("names");
    for (const reader of ["link", "maker"] as const) {
      expect(shown(null, reader, PREVIEW)).toBeNull();
      expect(shown(person("client"), reader, PREVIEW)).toBeNull();
      expect(shown(null, reader)).toBeNull();
    }
    // The venue's own plan has no owner, and nobody signed in with no id of theirs is taken for one.
    expect(shown(STAFF, "venue", { ownerId: null })).toBe("names");
    expect(shown(null, "link", { ownerId: null })).toBeNull();
  });
});

const asStored = ({ cards, waiting }: PlanGuestSet) => [
  ...cards.map(({ tableId, seatId, guestName, guestNeeds }) => ({ seated: true, guestKey: seatId, tableId, wasTableId: null, wasSeatId: null, guestName, guestParty: "", guestNeeds: guestNeeds as unknown })),
  ...waiting.map(({ id, was, guestName, guestParty, guestNeeds }) => ({ seated: false, guestKey: id, tableId: null, wasTableId: was?.tableId ?? null, wasSeatId: was?.seatId ?? null, guestName, guestParty, guestNeeds: guestNeeds as unknown })),
];

describe("what of a saved set is written", () => {
  const [morven, iain] = [seated("Morven"), seated("Iain", needing({ diet: "vegan" }))];
  const calum = waitingFor("Calum", { guestParty: "the Reids", was: { tableId: randomUUID(), seatId: randomUUID() } });
  const set: PlanGuestSet = { cards: [morven, iain], waiting: [calum] };
  const told = (sent: PlanGuestSet, stored = asStored(set)) => {
    const { put, gone } = guestChanges(stored, sent);
    return [put.map(({ guestName }) => guestName), gone.map(({ guestName }) => guestName)];
  };

  it("nothing of what is there already, in whatever order it is sent", () => {
    expect(told(set)).toEqual([[], []]);
    expect(told({ cards: [iain, morven], waiting: [calum] })).toEqual([[], []]);
    expect(guestSetOf(asStored(set))).toEqual(set);
  });

  it("each thing that is told of a guest, by itself", () => {
    const needs = PLAN_GUEST_NO_NEEDS;
    for (const [what, change] of [
      ["name", { guestName: "Morven R." }], ["table", { tableId: randomUUID() }], ["wheelchair", { guestNeeds: { ...needs, wheelchair: true } }],
      ["diet", { guestNeeds: { ...needs, diet: "vegetarian" as const } }], ["halal", { guestNeeds: { ...needs, halal: true } }], ["child", { guestNeeds: { ...needs, child: true } }],
      ["allergy", { guestNeeds: { ...needs, allergy: true } }], ["foods", { guestNeeds: { ...needs, allergy: true, guestAllergens: "nuts" } }],
    ] as const) expect(told({ ...set, cards: [{ ...morven, ...change }, iain] })[0], what).toHaveLength(1);
    const wheelchair = { cards: [seated("Una", needing({ wheelchair: true }))], waiting: [] };
    const [una] = wheelchair.cards;
    if (una === undefined) throw new Error("No card");
    expect(told({ cards: [{ ...una, guestNeeds: needing({ wheelchair: true, chairAway: true }) }], waiting: [] }, asStored(wheelchair))[0]).toEqual(["Una"]);
    for (const [what, change] of [["party", { guestParty: "" }], ["where they sat", { was: null }], ["the seat they lost", { was: { tableId: calum.was?.tableId ?? "", seatId: randomUUID() } }]] as const) {
      expect(told({ ...set, waiting: [{ ...calum, ...change }] })[0], what).toEqual(["Calum"]);
    }
  });

  it("who came, who went, and a guest whose chair went, who is another row now, also under the same id", () => {
    expect(told({ cards: [morven], waiting: [calum] })).toEqual([[], ["Iain"]]);
    expect(told({ cards: [morven, iain, seated("Una")], waiting: [] })).toEqual([["Una"], ["Calum"]]);
    const lost = waitingFor("Iain", { id: iain.seatId, was: { tableId: iain.tableId, seatId: iain.seatId } });
    expect(told({ cards: [morven], waiting: [calum, lost] })).toEqual([["Iain"], ["Iain"]]);
  });

  it("a guest who cannot be read is none that was sent: nobody is shown in their place, and a save writes them whole", () => {
    const odd = asStored(set).map((guest) => (guest.guestName === "Iain" ? { ...guest, guestNeeds: { vegetarian: true } } : guest));
    expect(guestSetOf(odd)).toBeNull();
    expect(told(set, odd)).toEqual([["Iain"], []]);
    expect(guestSetOf([{ ...asStored({ cards: [morven], waiting: [] })[0], tableId: null } as never])).toBeNull();
  });
});

describe("a save of guests", () => {
  const SAVED_AT = new Date("2027-06-10T09:00:00.000Z");
  const NOW = new Date("2027-06-14T12:00:00.000Z");
  type Kept = typeof planGuests.$inferSelect;
  const kept: { record: Kept | null; guests: ReturnType<typeof asStored>; diaryEnd: Date | null; switches: PlanSwitches } =
    { record: null, guests: [], diaryEnd: null, switches: { ...SWITCHES_CLOSED, guestsRoute: "open" } };
  /** What was written, and to which table, and how each transaction was asked for. */
  const wrote: (readonly [string, string, unknown?])[] = [];
  const transactions: unknown[] = [];
  const answering = (rows: readonly unknown[]) => Object.assign(Promise.resolve(rows), { for: () => Promise.resolve(rows) });
  const tx = {
    select: () => ({
      from: (table: Table) => {
        if (table === planGuests) return { where: () => ({ limit: () => answering(kept.record === null ? [] : [kept.record]) }) };
        if (table === planGuestCards) return { where: () => Object.assign(Promise.resolve([{ listed: kept.guests.length }]), { orderBy: () => Promise.resolve(kept.guests), limit: () => Promise.resolve(kept.guests.slice(0, 1).map(({ guestKey }) => ({ key: guestKey }))) }) };
        if (table === configurations) return { innerJoin: () => ({ where: () => ({ limit: () => Promise.resolve([{ timeZone: "Europe/London", diaryEnd: kept.diaryEnd, briefDate: null, enquiryDay: null }]) }) }) };
        throw new Error(`Nothing of ${getTableName(table)} is asked here`);
      },
    }),
    insert: (table: Table) => ({ values: (values: unknown) => {
      wrote.push(["insert", getTableName(table), values]);
      return Object.assign(Promise.resolve(), { onConflictDoUpdate: () => Promise.resolve() });
    } }),
    update: (table: Table) => ({ set: (values: unknown) => ({ where: () => {
      wrote.push(["update", getTableName(table), values]);
      return Promise.resolve();
    } }) }),
    delete: (table: Table) => ({ where: () => {
      wrote.push(["delete", getTableName(table)]);
      return Promise.resolve();
    } }),
  };
  const db = { transaction: (work: (tx: unknown) => Promise<unknown>, settings?: unknown) => {
    transactions.push(settings ?? "to write");
    return work(tx);
  } } as never;

  const lines: string[] = [];
  let server: FastifyInstance;
  // The first request to a server loads what every request needs, which on a cold disk takes longer than a case may.
  beforeAll(async () => {
    server = Fastify({ logger: { level: "info", stream: { write: (line: string) => { lines.push(line); } } } });
    await server.register(planRoutes, { db, codeLimit: () => Promise.resolve(), saving: { ...closedSaving, switches: () => Promise.resolve(kept.switches) }, prefix: "/plans" });
    await server.inject({ method: "GET", url: "/plans/new" });
    return async () => { await server.close(); };
  }, 60_000);
  afterEach(() => {
    vi.useRealTimers();
    Object.assign(kept, { record: null, guests: [], diaryEnd: null, switches: { ...SWITCHES_CLOSED, guestsRoute: "open" } });
    read.openings.length = 0;
    read.holds.length = 0;
    wrote.length = 0;
    transactions.length = 0;
    lines.length = 0;
  });

  const put = async (body: unknown, { user = OWNER, planId = PLAN }: { readonly user?: JwtUser | null; readonly planId?: string } = {}) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    if (read.openings.length === 0) read.openings.push(opened("owner"));
    const answer = await server.inject({
      method: "PUT", url: `/plans/${planId}/guests`, headers: { "content-type": "application/json", ...(user === null ? {} : { authorization: `Bearer ${JSON.stringify(user)}` }) },
      payload: typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: answer.statusCode, body: answer.json<{ code?: string; details?: unknown; data?: unknown }>(), text: answer.body, headers: answer.headers };
  };
  const saveOf = (change: Partial<PlanGuestsSaveRequest> = {}): PlanGuestsSaveRequest =>
    ({ saveId: SAVE, expectedRevision: 0, removals: 0, removal: false, noticeVersion: PLAN_GUEST_NOTICE_VERSION, cards: [seated("CANARYGUEST")], waiting: [], ...change });
  const recordOf = (change: Partial<Kept> = {}): Kept => ({
    configurationId: PLAN, revision: 3, removals: 2, saveIds: [EARLIER], changedAt: SAVED_AT, noticeVersion: PLAN_GUEST_NOTICE_VERSION, noticeAt: SAVED_AT, noticeBy: OWNER.id,
    removalDay: null, removalFrom: null, saidEventDay: null, saidInsteadOf: null, ...change,
  });
  /** What a save notes of the day on which they go, with no date for the event: ninety days from now. */
  const NOTED = { removalDay: "2027-09-12", removalFrom: "2027-09-12" } as const;
  const SOMEBODY = asStored({ cards: [seated("Morven")], waiting: [] });

  it("is judged without a lock and then once more with the plan held, and written in one transaction", async () => {
    const answer = await put(saveOf({ waiting: [waitingFor("Iain")] }));
    expect([answer.status, answer.body, answer.headers["cache-control"]])
      .toEqual([200, { data: { revision: 1, removals: 0, removeOn: "2027-09-12", savedAt: NOW.toISOString() } }, "private, no-store"]);
    expect(transactions).toEqual([{ isolationLevel: "repeatable read", accessMode: "read only" }, "to write"]);
    expect(read.holds).toEqual([{ forGuests: false }, { forGuests: true }]);
    expect(wrote.map(([how, table]) => `${how} ${table}`)).toEqual(["insert plan_guests", "insert plan_guest_cards"]);
    expect(wrote[0]?.[2]).toEqual({ configurationId: PLAN, revision: 1, removals: 0, saveIds: [SAVE], changedAt: NOW, ...NOTED, noticeVersion: PLAN_GUEST_NOTICE_VERSION, noticeAt: NOW, noticeBy: OWNER.id });
    // One line of it, with counts.
    const said = lines.filter((line) => line.includes("plan.guests_saved")).map((line) => JSON.parse(line) as unknown);
    expect(said).toEqual([expect.objectContaining({ configId: PLAN, venueId: VENUE, revision: 1, seated: 1, unseated: 1, changed: 2 })]);
    expect(lines.join("")).not.toContain("CANARYGUEST");
  });

  it("what changed in between is what counts: the plan that went, the person whose it is no more, and the colleague who was first", async () => {
    const between: readonly (readonly [PlanOpening, JwtUser, number, string])[] = [
      [{ kind: "not-found" }, OWNER, 404, "PLAN_NOT_FOUND"],
      [opened("venue", { ownerId: null }), person("hallkeeper", VENUE), 403, "GUESTS_NOT_YOURS"],
    ];
    for (const [then, user, status, code] of between) {
      read.openings.splice(0, read.openings.length, opened("venue", { ownerId: user.id }), then);
      const answer = await put(saveOf(), { user });
      expect([answer.status, answer.body.code]).toEqual([status, code]);
    }
    expect(wrote).toEqual([]);
  });

  it("is refused in one order, each by its code, and writes nothing", async () => {
    Object.assign(kept, { record: recordOf(), diaryEnd: new Date("2027-04-15T20:00:00Z") });
    const wrong = { expectedRevision: 9, removals: 9, noticeVersion: "2026-01-01" };
    const asked = async (change: Partial<PlanGuestsSaveRequest>, opening: PlanOpening = opened("owner"), user: JwtUser | null = OWNER) => {
      read.openings.splice(0, read.openings.length, opening);
      const { status, body } = await put(saveOf(change), { user });
      return [status, body.code, ...(body.details === undefined ? [] : [body.details])];
    };
    expect(await asked(wrong, { kind: "not-yours" } as PlanOpening)).toEqual([403, "PLAN_NOT_YOURS"]);
    const keeping = kept.switches;
    for (const switches of [SWITCHES_CLOSED, keeping]) {
      kept.switches = switches;
      // Whoever may not see them is told only that, whatever the switch says.
      for (const [reader, user, change] of [["venue", person("hallkeeper", VENUE), {}], ["platform", person("client", null, "admin"), {}], ["link", null, PREVIEW], ["link", OWNER, PREVIEW]] as const) {
        expect(await asked(wrong, opened(reader, change), user), reader).toEqual([403, "GUESTS_NOT_YOURS"]);
      }
    }
    kept.switches = { ...SWITCHES_CLOSED, saveRoute: "open", sendRoute: "open" };
    expect(await asked(wrong)).toEqual([409, "GUESTS_NOT_OPEN"]);
    expect(await asked(wrong, opened("maker", PREVIEW), null)).toEqual([409, "GUESTS_NOT_OPEN"]);
    kept.switches = keeping;
    expect(await asked(wrong, opened("maker", PREVIEW), null)).toEqual([409, "GUESTS_NEED_AN_ACCOUNT"]);
    expect(await asked(wrong, opened("maker", PREVIEW))).toEqual([409, "GUESTS_NEED_AN_ACCOUNT"]);
    expect(await asked(wrong, opened("venue", PREVIEW), STAFF)).toEqual([409, "GUESTS_NEED_AN_ACCOUNT"]);
    expect(await asked(wrong)).toEqual([409, "NOTICE_NEEDED", { noticeVersion: PLAN_GUEST_NOTICE_VERSION }]);
    expect(await asked({ ...wrong, noticeVersion: "" })).toEqual([409, "NOTICE_NEEDED", { noticeVersion: PLAN_GUEST_NOTICE_VERSION }]);
    expect(await asked({ expectedRevision: 9, removals: 9 })).toEqual([409, "GUESTS_REMOVED", { removals: 2 }]);
    // Whatever revision it names, the right one too.
    expect(await asked({ expectedRevision: 3, removals: 1 })).toEqual([409, "GUESTS_REMOVED", { removals: 2 }]);
    expect(await asked({ expectedRevision: 2, removals: 2 })).toEqual([409, "GUESTS_CONFLICT", { currentRevision: 3 }]);
    expect(await asked({ expectedRevision: 3, removals: 2 })).toEqual([409, "GUESTS_DAY_PASSED", { eventDay: "2027-04-15", removeOn: "2027-05-15" }]);
    expect(wrote).toEqual([]);
    expect(lines.join("")).not.toContain("CANARYGUEST");
  });

  it("everybody can be taken away at any time, under no notice, and that is no press of it", async () => {
    Object.assign(kept, { guests: asStored({ cards: [seated("Morven")], waiting: [waitingFor("Iain")] }), diaryEnd: new Date("2027-04-15T20:00:00Z") });
    // Also on a day after theirs, before the night has taken them: nobody else can be written down beside them then.
    const over = { removalDay: "2027-05-15", removalFrom: "2027-05-15" };
    Object.assign(kept, { record: recordOf(over) });
    expect((await put(saveOf({ expectedRevision: 3, removals: 2, cards: [seated("Morven"), seated("Una")] }))).status).toBe(409);
    for (const [removal, removals, noted] of [[false, 2, {}], [true, 3, {}], [false, 2, over], [true, 3, over]] as const) {
      Object.assign(kept, { record: recordOf(noted) });
      wrote.length = 0;
      const answer = await put(saveOf({ expectedRevision: 3, removals: 2, removal, noticeVersion: "", cards: [] }));
      expect([answer.status, answer.body]).toEqual([200, { data: { revision: 4, removals, removeOn: "2027-05-15", savedAt: NOW.toISOString() } }]);
      // With nobody left there is no day to note.
      expect(wrote).toEqual([["update", "plan_guests", { revision: 4, removals, saveIds: [SAVE, EARLIER], changedAt: NOW, removalDay: null, removalFrom: null }], ["delete", "plan_guest_cards"]]);
    }
  });

  it("whoever asks for all of them to go while nobody is there has taken nobody away, also where somebody is written down in the same save", async () => {
    Object.assign(kept, { record: recordOf() });
    const answer = await put(saveOf({ expectedRevision: 3, removals: 2, removal: true }));
    expect(answer.body).toEqual({ data: { revision: 4, removals: 2, removeOn: "2027-09-12", savedAt: NOW.toISOString() } });
  });

  it("the notice's first press stands until its words change, and then it is whoever saves next", async () => {
    read.openings.push(opened("venue"));
    const changed = { revision: 4, removals: 2, saveIds: [SAVE, EARLIER], changedAt: NOW, ...NOTED };
    const pressed = { ...changed, noticeVersion: PLAN_GUEST_NOTICE_VERSION, noticeAt: NOW, noticeBy: STAFF.id };
    for (const [what, record, guests, written] of [
      ["a colleague writes somebody down beside them", recordOf(), SOMEBODY, changed],
      ["the words have changed since", recordOf({ noticeVersion: "2026-06-01" }), SOMEBODY, pressed],
      ["everybody had gone, and it begins anew", recordOf(), [], pressed],
    ] as const) {
      wrote.length = 0;
      Object.assign(kept, { record, guests });
      await put(saveOf({ expectedRevision: 3, removals: 2 }), { user: STAFF });
      expect(wrote[0], what).toEqual(["update", "plan_guests", written]);
    }
  });

  it("keeps the numbers of the last saves, the newest first, as many as a load names", async () => {
    const earlier = Array.from({ length: PLAN_GUEST_LIMITS.saves }, () => randomUUID());
    Object.assign(kept, { record: recordOf({ revision: 30, saveIds: earlier }), guests: SOMEBODY });
    await put(saveOf({ expectedRevision: 30, removals: 2 }));
    expect(wrote[0]).toEqual(["update", "plan_guests", { revision: 31, removals: 2, saveIds: [SAVE, ...earlier.slice(0, -1)], changedAt: NOW, ...NOTED }]);
  });

  it("one that changes nothing is well, and moves nothing: not the revision, the time or the day", async () => {
    const card = seated("Morven");
    Object.assign(kept, { record: recordOf({ changedAt: SAVED_AT }), guests: asStored({ cards: [card], waiting: [] }) });
    const answer = await put(saveOf({ expectedRevision: 3, removals: 2, cards: [card] }));
    expect(answer.body).toEqual({ data: { revision: 3, removals: 2, removeOn: "2027-09-08", savedAt: SAVED_AT.toISOString() } });
    Object.assign(kept, { record: null, guests: [] });
    expect((await put(saveOf({ cards: [] }))).body).toEqual({ data: { revision: 0, removals: 0, removeOn: null, savedAt: null } });
    expect([wrote, lines.filter((line) => line.includes("plan.guests_saved"))]).toEqual([[], []]);
  });

  it("what is no set of guests is refused before anything is read, by where it is wrong and not by what stands there", async () => {
    const card = seated("CANARYGUEST");
    const sent: readonly (readonly [string, unknown, string, string])[] = [
      ["no body of this kind", [], "", "invalid_type"],
      ["one half missing", { ...saveOf(), waiting: undefined }, "waiting", "invalid_type"],
      ["a seat twice", saveOf({ cards: [card, card] }), "cards.1.seatId", "custom"],
      ["a name over its length", saveOf({ cards: [card, { ...seated("x"), guestName: "CANARYGUEST".repeat(8) }] }), "cards.1.guestName", "too_big"],
      ["a need it does not know", { ...saveOf(), cards: [{ ...card, guestNeeds: { ...card.guestNeeds, mobility: "CANARYGUEST" } }] }, "cards.0.guestNeeds.mobility", "unknown_key"],
      ["what stays on the device", { ...saveOf(), keptApart: [["CANARYGUEST", "Iain"]] }, "keptApart", "unknown_key"],
    ];
    for (const [what, body, path, rule] of sent) {
      const answer = await put(body);
      expect([answer.status, answer.body.code], what).toEqual([422, "GUESTS_INVALID"]);
      const { issues } = DocumentInvalidDetailsSchema.parse(answer.body.details);
      expect(issues.map((issue) => [issue.path.join("."), issue.rule]), what).toEqual([[path, rule]]);
      expect(answer.text, what).not.toContain("CANARYGUEST");
    }
    expect((await put(saveOf(), { planId: "abc234" })).status).toBe(400);
    const heavy = await put(JSON.stringify(saveOf()).padEnd(PLAN_GUEST_LIMITS.bodyBytes + 1));
    expect(heavy.status).toBe(413);
    expect([transactions, read.holds]).toEqual([[], []]);
    // A whole megabyte and a half is none too many.
    expect((await put(JSON.stringify(saveOf()).padEnd(1_500_000))).status).toBe(200);
  });
});
