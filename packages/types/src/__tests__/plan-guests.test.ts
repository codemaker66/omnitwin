import { describe, expect, it } from "vitest";
import { readAnswer } from "../plan-answer.js";
import { PLAN_BODY_LIMIT_BYTES } from "../plan-envelope.js";
import {
  GUEST_FINDER_LIMITS,
  GuestFindAnswerSchema,
  GuestFindRequestSchema,
  GuestRemoveRequestSchema,
  PLAN_GUEST_LIMITS,
  PLAN_GUEST_NOTICE_VERSION,
  PLAN_GUEST_NO_NEEDS,
  PLAN_GUEST_REFUSAL_CODES,
  PlanGuestCardSchema,
  PlanGuestNeedsSchema,
  PlanGuestsDayRequestSchema,
  PlanGuestsLoadSchema,
  PlanGuestsSaveAnswerSchema,
  PlanGuestsSaveRequestSchema,
  PlanWaitingGuestSchema,
  planGuestDayHasCome,
  planGuestDayToGo,
  planGuestEventDay,
  planGuestHasNeeds,
  planGuestIssues,
  planGuestRemovalDay,
  type PlanGuestCard,
  type PlanGuestDates,
  type PlanGuestNeeds,
  type PlanGuestsSaveRequest,
  type PlanWaitingGuest,
} from "../plan-guests.js";
import { PLAN_REFUSAL_CODES } from "../plan-save.js";

const idOf = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const needs = (over: Partial<PlanGuestNeeds> = {}): PlanGuestNeeds => ({ ...PLAN_GUEST_NO_NEEDS, ...over });
const card = (n: number, over: Partial<PlanGuestCard> = {}): PlanGuestCard => ({ tableId: idOf(9000), seatId: idOf(n), guestName: `Guest ${String(n)}`, guestNeeds: needs(), ...over });
const waiting = (n: number, over: Partial<PlanWaitingGuest> = {}): PlanWaitingGuest => ({ id: idOf(5000 + n), guestName: `Guest ${String(n)}`, guestNeeds: needs(), guestParty: "", was: null, ...over });
const save = (over: Partial<PlanGuestsSaveRequest> = {}): PlanGuestsSaveRequest => ({
  saveId: idOf(7001), expectedRevision: 0, removals: 0, removal: false, noticeVersion: PLAN_GUEST_NOTICE_VERSION, cards: [card(1)], waiting: [waiting(1)], ...over,
});
const ok = (sent: unknown): boolean => PlanGuestsSaveRequestSchema.safeParse(sent).success;

describe("what a guest needs", () => {
  it("is every key, always, and no other", () => {
    expect(PlanGuestNeedsSchema.parse(PLAN_GUEST_NO_NEEDS)).toEqual(PLAN_GUEST_NO_NEEDS);
    for (const key of Object.keys(PLAN_GUEST_NO_NEEDS)) {
      const without = Object.fromEntries(Object.entries(PLAN_GUEST_NO_NEEDS).filter(([one]) => one !== key));
      expect(PlanGuestNeedsSchema.safeParse(without).success, key).toBe(false);
    }
    expect(PlanGuestNeedsSchema.safeParse({ ...PLAN_GUEST_NO_NEEDS, kosher: true }).success).toBe(false);
    for (const diet of ["", "vegetarian", "vegan"] as const) expect(PlanGuestNeedsSchema.safeParse(needs({ diet })).success).toBe(true);
    expect(PlanGuestNeedsSchema.safeParse({ ...PLAN_GUEST_NO_NEEDS, diet: "pescatarian" }).success).toBe(false);
  });

  it("names foods only with an allergy, and takes a chair away only for a wheelchair", () => {
    const fine = (over: Partial<PlanGuestNeeds>): boolean => PlanGuestNeedsSchema.safeParse(needs(over)).success;
    expect([fine({ allergy: true }), fine({ allergy: true, guestAllergens: "sesame" }), fine({ guestAllergens: "sesame" })]).toEqual([true, true, false]);
    expect([fine({ wheelchair: true }), fine({ wheelchair: true, chairAway: true }), fine({ chairAway: true })]).toEqual([true, true, false]);
  });

  it("counts as a need when something is asked for, and a chair that is away is part of the wheelchair's", () => {
    expect(planGuestHasNeeds(needs())).toBe(false);
    for (const over of [{ wheelchair: true }, { diet: "vegan" }, { halal: true }, { child: true }, { allergy: true }] as const) expect(planGuestHasNeeds(needs(over)), JSON.stringify(over)).toBe(true);
  });
});

describe("one guest", () => {
  it("has a name, a need or both", () => {
    const nobody = { guestName: "", guestNeeds: needs() };
    expect(PlanGuestCardSchema.safeParse(card(1, nobody)).success).toBe(false);
    expect(PlanWaitingGuestSchema.safeParse(waiting(1, nobody)).success).toBe(false);
    // Whom they came with says nothing of who they are.
    expect(PlanWaitingGuestSchema.safeParse(waiting(1, { ...nobody, guestParty: "Reid" })).success).toBe(false);
    for (const somebody of [{ guestName: "Isla" }, { guestName: "", guestNeeds: needs({ halal: true }) }]) {
      expect(PlanGuestCardSchema.safeParse(card(1, somebody)).success).toBe(true);
      expect(PlanWaitingGuestSchema.safeParse(waiting(1, somebody)).success).toBe(true);
    }
  });

  it.each([
    ["a name", 80, (text: string) => PlanGuestCardSchema.safeParse(card(1, { guestName: text, guestNeeds: needs({ halal: true }) })).success],
    ["a waiting guest's name", 80, (text: string) => PlanWaitingGuestSchema.safeParse(waiting(1, { guestName: text, guestNeeds: needs({ halal: true }) })).success],
    ["a party", 60, (text: string) => PlanWaitingGuestSchema.safeParse(waiting(1, { guestParty: text })).success],
    ["the foods", 120, (text: string) => PlanGuestNeedsSchema.safeParse(needs({ allergy: true, guestAllergens: text })).success],
  ])("%s is one plain line of up to %i", (_what, most, takes) => {
    for (const text of ["", "Ruairidh MacÙisdean", "O'Brien, Seán", "王小明", "a".repeat(most), "😀".repeat(most / 2)]) expect(takes(text), text.slice(0, 20)).toBe(true);
    for (const [why, text] of Object.entries({
      long: "a".repeat(most + 1), "long as the planner counts": `${"😀".repeat(most / 2)}a`, "room before": " Isla", "room after": "Isla ", "a line break": "Isla\nReid", "a tab": "Isla\tReid", "a null": "Isla\u0000",
      "half a pair": "Isla\ud83d", "a line separator": "Isla\u2028Reid", "a mark that turns the line round": "Isla\u202eReid",
    })) expect(takes(text), why).toBe(false);
  });

  it("is told by ids in lower case, and the seat that somebody lost is a whole seat or none", () => {
    expect(PlanGuestCardSchema.safeParse(card(1, { seatId: "ABCDEF00-0000-4000-8000-000000000001" })).success).toBe(false);
    const was = { tableId: idOf(1), seatId: idOf(2) };
    expect(PlanWaitingGuestSchema.safeParse(waiting(1, { was })).success).toBe(true);
    for (const wrong of [{}, { seatId: idOf(2) }, { ...was, at: 3 }, undefined]) expect(PlanWaitingGuestSchema.safeParse({ ...waiting(1), was: wrong }).success).toBe(false);
  });
});

describe("a save of the whole set", () => {
  it("has one card a seat and each waiting guest once, and a waiting guest may have lost a seat that somebody has now", () => {
    expect(ok(save())).toBe(true);
    expect(ok(save({ cards: [card(1), card(1, { guestName: "Another" })] }))).toBe(false);
    expect(ok(save({ waiting: [waiting(1), waiting(1, { guestName: "Another" })] }))).toBe(false);
    expect(ok(save({ cards: [card(1)], waiting: [waiting(1, { was: { tableId: idOf(9000), seatId: idOf(1) } })] }))).toBe(true);
    expect(ok(save({ cards: [], waiting: [] }))).toBe(true);
  });

  it("holds as many as the planner does, and a full set of the longest names fits in one request", () => {
    const text = (most: number): string => "a".repeat(most);
    const most = needs({ wheelchair: true, chairAway: true, diet: "vegetarian", halal: true, child: true, allergy: true, guestAllergens: text(PLAN_GUEST_LIMITS.allergens) });
    const cards = Array.from({ length: PLAN_GUEST_LIMITS.cards }, (_, n) => card(n, { guestName: text(PLAN_GUEST_LIMITS.name), guestNeeds: most }));
    const queue = Array.from({ length: PLAN_GUEST_LIMITS.waiting }, (_, n) => waiting(n, { guestName: text(PLAN_GUEST_LIMITS.name), guestNeeds: most, guestParty: text(PLAN_GUEST_LIMITS.party), was: { tableId: idOf(1), seatId: idOf(n) } }));
    const full = save({ cards, waiting: queue });
    expect(ok(full)).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(full))).toBeLessThan(PLAN_GUEST_LIMITS.bodyBytes);
    expect(PLAN_GUEST_LIMITS.bodyBytes).toBe(PLAN_BODY_LIMIT_BYTES.general);
    expect(ok(save({ cards: [...cards, card(PLAN_GUEST_LIMITS.cards)] }))).toBe(false);
    expect(ok(save({ waiting: [...queue, waiting(PLAN_GUEST_LIMITS.waiting)] }))).toBe(false);
  });

  it("refuses what stays on the device: who is kept apart, what a table is called, the other planner's list", () => {
    for (const more of [{ apart: [["Isla", "Hamish"]] }, { tableNames: [{ tableId: idOf(1), name: "Top table" }] }, { guests: [] }, { list: {} }]) {
      expect(ok({ ...save(), ...more }), Object.keys(more)[0]).toBe(false);
    }
    expect(ok(save({ cards: [{ ...card(1), ...{ tableName: "Top table" } }] }))).toBe(false);
  });

  it("has a number of its own, and names the revision and the removals that its copy was read at, and the notice", () => {
    for (const wrong of ["", "first", 1, null]) expect(ok({ ...save(), saveId: wrong }), String(wrong)).toBe(false);
    for (const key of ["saveId", "expectedRevision", "removals", "noticeVersion", "cards", "waiting"]) {
      expect(ok(Object.fromEntries(Object.entries(save()).filter(([one]) => one !== key))), key).toBe(false);
    }
    for (const wrong of [-1, 0.5, "0", null]) expect([ok({ ...save(), expectedRevision: wrong }), ok({ ...save(), removals: wrong })], String(wrong)).toEqual([false, false]);
    expect([ok(save({ noticeVersion: "" })), ok(save({ noticeVersion: "a".repeat(41) }))]).toEqual([true, false]);
  });

  it("that is refused is told where and by which rule, and never with what somebody wrote", () => {
    const wrong = { ...save({ cards: [card(1, { guestName: "Striking Name ".repeat(9) }), card(2), card(2)], waiting: [waiting(1, { guestParty: " Striking" })] }), apart: [["Striking", "Name"]] };
    const read = PlanGuestsSaveRequestSchema.safeParse(wrong);
    if (read.success) throw new Error("It was taken");
    const told = planGuestIssues(read.error);
    expect(told.issues).toContainEqual({ path: ["cards", 0, "guestName"], rule: "too_big" });
    expect(told.issues).toContainEqual({ path: ["waiting", 0, "guestParty"], rule: "custom" });
    expect(told.issues).toContainEqual({ path: ["apart"], rule: "unknown_key" });
    expect(JSON.stringify(told)).not.toContain("Striking");
    const many = PlanGuestsSaveRequestSchema.safeParse(save({ cards: Array.from({ length: 80 }, (_, n) => card(n, { guestName: " " })) }));
    expect(many.success ? 0 : planGuestIssues(many.error).issues.length).toBe(50);
  });
});

describe("what the load says of a plan's guests", () => {
  const names = { as: "names", revision: 3, removals: 1, event: { day: "2027-06-12", inDiary: true }, removeOn: "2027-07-12", hasCome: false, noticeVersion: PLAN_GUEST_NOTICE_VERSION, saves: [idOf(7002), idOf(7001)], cards: [card(1)], waiting: [waiting(1)] } as const;
  const seats = { as: "seats", revision: 3, removals: 1, taken: [{ tableId: idOf(9000), seatId: idOf(1) }] } as const;

  it("is everything for whoever may see names, and for the others the seats that are taken", () => {
    expect(PlanGuestsLoadSchema.parse(names)).toEqual(names);
    expect(PlanGuestsLoadSchema.parse({ ...names, event: null, removeOn: null, noticeVersion: null, cards: [], waiting: [] })).toMatchObject({ event: null, removeOn: null, noticeVersion: null });
    expect(PlanGuestsLoadSchema.parse(seats)).toEqual(seats);
  });

  it("names the saves that made its last revisions, as many as are kept and no more", () => {
    const saves = (count: number): boolean => PlanGuestsLoadSchema.safeParse({ ...names, saves: Array.from({ length: count }, (_, n) => idOf(7100 + n)) }).success;
    expect([saves(0), saves(PLAN_GUEST_LIMITS.saves), saves(PLAN_GUEST_LIMITS.saves + 1)]).toEqual([true, true, false]);
    for (const wrong of [undefined, null, ["first"]]) expect(PlanGuestsLoadSchema.safeParse({ ...names, saves: wrong }).success, String(wrong)).toBe(false);
  });

  it("can't say a name, a need, or that anybody is waiting, to whoever only sees the seats", () => {
    for (const more of [{ cards: [card(1)] }, { waiting: [waiting(1)] }, { waiting: 1 }, { removeOn: "2027-07-12" }, { event: names.event }, { saves: [] }, { taken: [{ ...seats.taken[0], guestName: "Isla" }] }, { taken: [{ ...seats.taken[0], chairAway: true }] }]) {
      expect(PlanGuestsLoadSchema.safeParse({ ...seats, ...more }).success, JSON.stringify(Object.keys(more))).toBe(false);
    }
  });

  it("is read without a field that a later release adds to either, and not with a need that it adds", () => {
    expect(readAnswer(PlanGuestsLoadSchema, { ...names, addedLater: 1, cards: [{ ...card(1), addedLater: 2 }] })).toEqual({ success: true, data: names });
    expect(readAnswer(PlanGuestsLoadSchema, { ...seats, addedLater: 1 })).toEqual({ success: true, data: seats });
    expect(readAnswer(PlanGuestsLoadSchema, { ...names, cards: [{ ...card(1), guestNeeds: { ...needs(), diet: "pescatarian" } }] }).success).toBe(false);
  });

  it("and the answer to a save is the revision, the day and the moment, or nothing where there is nothing", () => {
    for (const data of [{ revision: 4, removals: 2, removeOn: "2027-07-12", savedAt: "2027-01-01T10:00:00.000Z" }, { revision: 0, removals: 0, removeOn: null, savedAt: null }]) expect(PlanGuestsSaveAnswerSchema.parse({ data })).toEqual({ data });
    expect(PlanGuestsSaveAnswerSchema.safeParse({ data: { revision: 4, removals: 2, removeOn: "12 July", savedAt: null } }).success).toBe(false);
    expect(PlanGuestsSaveAnswerSchema.safeParse({ data: { revision: 4, removeOn: null, savedAt: null } }).success).toBe(false);
  });

  it("a save says each time whether somebody asked for all of them to go, and a day is a day of the calendar", () => {
    expect([ok(save({ removal: true })), ok({ ...save(), removal: undefined })]).toEqual([true, false]);
    const day = (eventDay: unknown): boolean => PlanGuestsDayRequestSchema.safeParse({ eventDay }).success;
    expect([day("2027-06-12"), day("2027-02-30"), day("12 June"), day(null), day("")]).toEqual([true, false, false, false, false]);
  });
});

describe("a guest who asks for their name to be taken away", () => {
  const finds = (name: unknown, planId: unknown = null): boolean => GuestFindRequestSchema.safeParse({ name, planId }).success;

  it("is looked for by two letters or more, in one plan or in all of them, and the request says which", () => {
    for (const name of ["Zoë Baird", "Jo", "李雷", "O\u0027Neill", "x".repeat(GUEST_FINDER_LIMITS.name)]) expect(finds(name), name).toBe(true);
    for (const name of ["", "J", "J.", "%%", "__", " Jo", "Jo\nAnn", "x".repeat(GUEST_FINDER_LIMITS.name + 1), 12]) expect(finds(name), String(name)).toBe(false);
    expect([finds("Jo", idOf(1)), finds("Jo", "a plan"), GuestFindRequestSchema.safeParse({ name: "Jo" }).success]).toEqual([true, false, false]);
  });

  it("goes whole, or only loses the words that say whom a waiting guest came with", () => {
    const named = { planId: idOf(1), seated: true, key: idOf(2), guestName: "Zoë Baird", guestParty: "", take: "guest" };
    const takes = (...guests: unknown[]): boolean => GuestRemoveRequestSchema.safeParse({ guests }).success;
    expect([takes(named), takes({ ...named, seated: false }), takes({ ...named, seated: false, take: "party" })]).toEqual([true, true, true]);
    // A seated guest has no such words, and nobody is asked to take nobody away.
    expect([takes({ ...named, take: "party" }), takes({ ...named, take: "needs" }), takes({ ...named, hasNeeds: true }), takes()]).toEqual([false, false, false, false]);
    // And nobody by their seat alone.
    expect([takes({ ...named, guestName: undefined }), takes({ ...named, guestParty: undefined })]).toEqual([false, false]);
    expect(takes(...Array.from({ length: GUEST_FINDER_LIMITS.found + 1 }, () => named))).toBe(false);
  });

  it("is told apart by the plan and by where the name stands, and of their needs only that there are some", () => {
    const found = {
      planId: idOf(1), seated: false, key: idOf(2), fits: "part", planName: "A dinner", planDeleted: false, removeOn: "2027-07-24", guestName: "Iain", guestParty: "with Zoë Baird", hasNeeds: true, standsIn: ["party"],
    };
    expect(GuestFindAnswerSchema.safeParse({ data: { found: [found], more: false } }).success).toBe(true);
    expect(GuestFindAnswerSchema.safeParse({ data: { found: [{ ...found, fits: undefined }], more: false } }).success).toBe(false);
    expect(GuestFindAnswerSchema.safeParse({ data: { found: [{ ...found, guestNeeds: PLAN_GUEST_NO_NEEDS }], more: false } }).success).toBe(false);
  });
});

describe("the day on which the cards are taken away", () => {
  const none: PlanGuestDates = { diaryDay: null, briefDay: null, enquiryDay: null, changedDay: null };

  it("is thirty days after the event, and the diary's event comes before any date that somebody wrote", () => {
    expect(planGuestRemovalDay({ ...none, diaryDay: "2027-06-12", briefDay: "2027-09-01", enquiryDay: "2028-01-01", changedDay: "2027-06-13" })).toBe("2027-07-12");
    expect(planGuestEventDay({ ...none, diaryDay: "2027-06-12", briefDay: "2027-09-01" })).toBe("2027-06-12");
  });

  it("goes by the later of the plan's own date and an enquiry's when the diary has none", () => {
    expect(planGuestEventDay({ ...none, briefDay: "2027-06-12", enquiryDay: "2027-06-19" })).toBe("2027-06-19");
    expect(planGuestEventDay({ ...none, briefDay: "2027-06-19", enquiryDay: "2027-06-12" })).toBe("2027-06-19");
    expect(planGuestEventDay({ ...none, briefDay: "2027-06-12" })).toBe("2027-06-12");
    expect(planGuestEventDay({ ...none, enquiryDay: "2027-06-12" })).toBe("2027-06-12");
    // However lately a card changed.
    expect(planGuestRemovalDay({ ...none, briefDay: "2027-06-12", changedDay: "2027-12-01" })).toBe("2027-07-12");
  });

  it("is ninety days after the cards last changed when nothing has a date, and no day at all without a card", () => {
    expect(planGuestRemovalDay({ ...none, changedDay: "2027-01-01" })).toBe("2027-04-01");
    expect(planGuestRemovalDay(none)).toBeNull();
  });

  it("is counted in days of the calendar, over a month's end, a leap day and the change of the clocks", () => {
    expect(planGuestRemovalDay({ ...none, diaryDay: "2027-12-31" })).toBe("2028-01-30");
    expect(planGuestRemovalDay({ ...none, diaryDay: "2028-02-15" })).toBe("2028-03-16");
    expect(planGuestRemovalDay({ ...none, diaryDay: "2027-03-01" })).toBe("2027-03-31");
    expect(planGuestRemovalDay({ ...none, diaryDay: "2027-10-10" })).toBe("2027-11-09");
  });

  it("takes a year that nobody can have meant for no date: neither the first century nor one that no calendar reaches", () => {
    for (const wrong of ["0027-06-12", "1999-12-31", "2200-01-01", "9999-12-31"]) {
      expect(planGuestEventDay({ ...none, briefDay: wrong }), wrong).toBeNull();
      expect(planGuestEventDay({ ...none, briefDay: wrong, enquiryDay: "2027-06-12" }), wrong).toBe("2027-06-12");
      expect(planGuestRemovalDay({ ...none, enquiryDay: wrong, changedDay: "2027-01-01" }), wrong).toBe("2027-04-01");
    }
  });

  it("is never later than three years after the cards last changed, whatever the event's date says", () => {
    expect(planGuestRemovalDay({ ...none, briefDay: "2072-06-12", changedDay: "2027-01-01" })).toBe("2029-12-31");
    expect(planGuestRemovalDay({ ...none, diaryDay: "2029-11-30", changedDay: "2027-01-01" })).toBe("2029-12-30");
  });

  it("goes by the day that somebody said since, for as long as the plan's own date is the one it was said instead of", () => {
    const said = { day: "2027-08-20", insteadOf: "2027-06-12" };
    expect(planGuestEventDay({ ...none, briefDay: "2027-06-12", said })).toBe("2027-08-20");
    expect(planGuestEventDay({ ...none, briefDay: "2027-06-13", said })).toBe("2027-06-13");
    expect(planGuestEventDay({ ...none, briefDay: "2027-06-12", enquiryDay: "2027-07-01", said })).toBe("2027-07-01");
    expect([planGuestEventDay({ ...none, said }), planGuestEventDay({ ...none, said: { ...said, insteadOf: null } })]).toEqual([null, "2027-08-20"]);
    // The venue's diary knows better than either.
    expect(planGuestEventDay({ ...none, diaryDay: "2027-09-01", briefDay: "2027-06-12", said })).toBe("2027-09-01");
  });

  it("leaves whoever is there a week at least once it is another day than it was", () => {
    const today = "2027-06-14";
    // The one that was noted: on that day, and not before.
    expect(planGuestDayToGo("2027-06-15", { day: "2027-06-15", from: "2027-06-15" }, today)).toBe("2027-06-15");
    expect(planGuestDayToGo("2027-03-01", { day: "2027-03-01", from: "2027-06-20" }, today)).toBe("2027-06-20");
    // Another, or one that nobody has noted.
    for (const noted of [{ day: "2027-07-12", from: "2027-07-12" }, null]) expect(planGuestDayToGo("2027-03-01", noted, today)).toBe("2027-06-21");
    expect(planGuestDayToGo("2027-09-01", { day: "2027-07-12", from: "2027-07-12" }, today)).toBe("2027-09-01");
  });

  it("has come on the day itself, and not on the evening before", () => {
    expect([planGuestDayHasCome("2027-07-12", "2027-07-11"), planGuestDayHasCome("2027-07-12", "2027-07-12"), planGuestDayHasCome("2027-07-12", "2028-01-01"), planGuestDayHasCome(null, "2028-01-01")]).toEqual([false, true, true, false]);
  });
});

it("adds no refusal that the plan's own routes already use for something else", () => {
  expect(PLAN_GUEST_REFUSAL_CODES.filter((code) => (PLAN_REFUSAL_CODES as readonly string[]).includes(code))).toEqual([]);
});
