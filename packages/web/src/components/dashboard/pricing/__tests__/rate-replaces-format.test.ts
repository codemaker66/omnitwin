import { describe, expect, it } from "vitest";
import type { RateReplaces } from "@omnitwin/types";
import type { DeskRule } from "../../../../api/pricing-desk.js";
import { draftOf, EMPTY_DRAFT, readDraft, specificityOf, spoken, type RateDraft } from "../pricing-desk-format.js";
import {
  besideOthersWords, chargesToChoose, choiceWords, draftToSave, leavesAskingLines, madeFor, offMeanwhile, replacesFieldWords, replacesQuestion, sayWhichWords, type ReplacesQuestion,
} from "../rate-replaces-format.js";

// ---------------------------------------------------------------------------
// Which charge a dated rate is for: when it is asked, that nobody but a person
// answers it, what is taken back, and what the list says of a rate that has not been told.
// ---------------------------------------------------------------------------

const HALL = "aaaaaaaa-0000-4000-8000-000000000001";
const SALOON = "aaaaaaaa-0000-4000-8000-000000000002";
const id = (last: number): string => `bbbbbbbb-0000-4000-8000-${String(last).padStart(12, "0")}`;
const TODAY = "2027-03-01";

function rule(overrides: Partial<DeskRule> = {}): DeskRule {
  return {
    id: id(1), venueId: "v1", spaceId: HALL, name: "Evening hire", type: "flat_rate", amount: "2400.00", currency: "GBP",
    minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null, appliesFrom: "19:00:00", appliesUntil: "00:30:00",
    isActive: true, validFrom: null, validTo: null, replaces: null,
    createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-01-05T10:00:00.000Z", deletedAt: null, history: [], ...overrides,
  };
}
const forIt = (ruleId: string): RateReplaces => ({ kind: "rate", ruleId });
const hire = rule();
const cleaning = rule({ id: id(2), name: "Evening cleaning", amount: "300.00" });
const hogmanay = (overrides: Partial<DeskRule> = {}): DeskRule =>
  rule({ id: id(9), name: "Evening hire, Hogmanay", amount: "4000.00", validFrom: "2027-12-31", validTo: "2027-12-31", createdAt: "2026-02-10T10:00:00.000Z", ...overrides });
const december = (overrides: Partial<DeskRule> = {}): DeskRule =>
  rule({ id: id(3), name: "December hire", amount: "3000.00", validFrom: "2027-12-01", validTo: "2027-12-31", ...overrides });

/** A year's rate, which came onto the list before or after a charge for every date. */
const year = (name: string, overrides: Partial<DeskRule> = {}): DeskRule =>
  rule({ id: id(name === "Evening hire" ? 21 : 22), name: `${name} 2027`, amount: name === "Evening hire" ? "2400.00" : "300.00", validFrom: "2027-01-01", validTo: "2027-12-31", createdAt: "2026-01-20T10:00:00.000Z", ...overrides });

const fresh: RateDraft = { ...EMPTY_DRAFT, spaceId: HALL, from: "19:00", until: "00:30", validFrom: "2027-12-31", validTo: "2027-12-31" };
const asked = (draft: RateDraft, others: readonly DeskRule[], own: DeskRule | null = null): ReplacesQuestion | null =>
  replacesQuestion({ draft, rule: own, others, today: TODAY });
const names = (question: ReplacesQuestion | null): readonly string[] | null => question?.choices.map(({ name }) => name) ?? null;

describe("the question in the form", () => {
  it("is asked once a rate has dates and there is something for more dates to replace, before it has a name or a price", () => {
    expect(names(asked(fresh, [hire, cleaning]))).toEqual(["Evening hire", "Evening cleaning"]);
    expect(asked({ ...fresh, validFrom: "", validTo: "" }, [hire, cleaning])).toBeNull();
    // Another room, another time, another way of charging, not in use, for as few dates, or on none of its dates.
    for (const other of [
      { spaceId: SALOON }, { spaceId: null }, { appliesFrom: null, appliesUntil: null }, { type: "per_head" as const }, { isActive: false },
      { validFrom: "2027-12-31", validTo: "2027-12-31" }, { validTo: "2027-12-30" }, { validFrom: "2028-01-01" },
    ]) expect(asked(fresh, [rule(other)]), JSON.stringify(other)).toBeNull();
    // Dates or a time that cannot be read yet.
    expect(asked({ ...fresh, until: "" }, [hire])).toBeNull();
    expect(asked({ ...fresh, validTo: "2027-12-30" }, [hire])).toBeNull();
  });

  it("chooses neither one of several nor the only one there is, and cannot be saved until somebody does", () => {
    // Beside the cleaning alone, the hire that this one is for may not be on the list yet.
    expect(asked(fresh, [cleaning])).toEqual({ choices: [cleaning], chosen: "", said: null, needed: true, othersStay: false });
    expect(asked(fresh, [hire, cleaning])).toMatchObject({ chosen: "", said: null, needed: true });
    for (const replaces of [hire.id, cleaning.id, "none"]) {
      expect(asked({ ...fresh, replaces }, [hire, cleaning])).toMatchObject({ chosen: replaces, said: null, needed: false });
    }
    // One that is not offered charges nobody meanwhile, so it can wait.
    expect(asked({ ...fresh, isActive: false }, [hire, cleaning])).toMatchObject({ chosen: "", needed: false });
  });

  it("offers what is charged on those dates, and not twice what is one charge", () => {
    // In December the hire is December's; its rate for the day is made for that one.
    const itsOwn = december({ replaces: forIt(hire.id) });
    expect(names(asked(fresh, [hire, cleaning, itsOwn]))).toEqual(["Evening cleaning", "December hire"]);
    // Over the new year, the hire itself covers both: a rate made for it takes December's place too.
    const newYear = { ...fresh, validFrom: "2027-12-20", validTo: "2028-01-05" };
    expect(names(asked(newYear, [hire, cleaning, itsOwn]))).toEqual(["Evening hire", "Evening cleaning"]);
    // One that has taken the place of both is a choice of its own there.
    expect(names(asked(newYear, [hire, cleaning, december()]))).toEqual(["Evening hire", "Evening cleaning", "December hire"]);
    expect(names(asked(fresh, [hire, cleaning, december()]))).toEqual(["December hire"]);
    // An added charge is one like any other.
    expect(names(asked(fresh, [hire, december({ name: "December lights", replaces: { kind: "none" } })]))).toEqual(["Evening hire", "December lights"]);
  });

  it("looks only at the dates still to come, while there are any", () => {
    const old = rule({ validTo: "2027-06-30" });
    const next = rule({ id: id(4), name: "Evening hire, new price", validFrom: "2027-07-01" });
    const summer = specificityOf(rule({ validFrom: "2027-06-15", validTo: "2027-07-15" }));
    expect(chargesToChoose(summer, [old, next], TODAY)).toEqual([old, next]);
    expect(chargesToChoose(summer, [old, next], "2027-06-30")).toEqual([old, next]);
    expect(chargesToChoose(summer, [old, next], "2027-07-01")).toEqual([next]);
    expect(chargesToChoose(summer, [old, next], "2027-08-01")).toEqual([old, next]);
  });

  it("takes a choice back that no longer fits, says why, and chooses no other in its place", () => {
    const chosen = { ...fresh, replaces: hire.id };
    const there = rule({ id: id(5), name: "Saloon hire", spaceId: SALOON });
    expect(asked({ ...chosen, spaceId: SALOON }, [hire, there])).toEqual({
      choices: [there], chosen: "", said: "“Evening hire” is for another room, so it is no longer chosen.", needed: true, othersStay: false,
    });
    const said = (draft: Partial<RateDraft>, others: readonly DeskRule[]): string | null | undefined => asked({ ...chosen, ...draft }, others)?.said;
    expect(said({ until: "01:00" }, [hire])).toBe("“Evening hire” is for another time of day, so it is no longer chosen.");
    expect(said({ type: "per_head" }, [hire])).toBe("“Evening hire” is charged another way, so it is no longer chosen.");
    expect(said({ replaces: id(3) }, [december({ validTo: "2027-12-01" })])).toBe("“December hire” is not for more dates than this rate, so it is no longer chosen.");
    expect(said({ validFrom: "2028-01-01", validTo: "2028-01-01", replaces: id(3) }, [december()])).toBe("“December hire” is not on the list on these dates, so it is no longer chosen.");
    expect(said({}, [cleaning])).toBe("The charge it was for is no longer on the list.");
    // With nothing left to choose, nothing stands in the way of saving it.
    expect(asked({ ...chosen, spaceId: SALOON }, [hire])).toMatchObject({ choices: [], chosen: "", needed: false });
    // "None" fits everywhere.
    expect(asked({ ...chosen, replaces: "none", spaceId: SALOON }, [hire])).toMatchObject({ choices: [], chosen: "none", said: null, needed: false });
  });

  it("asks again of a rate whose charge had its last date before those still to come", () => {
    const old = rule({ validTo: "2027-06-30" });
    const next = rule({ id: id(4), name: "Evening hire, new price", validFrom: "2027-07-01" });
    const own = rule({ id: id(9), validFrom: "2027-06-15", validTo: "2027-07-15", replaces: forIt(old.id) });
    const on = (today: string): ReplacesQuestion | null => replacesQuestion({ draft: draftOf(own), rule: own, others: [old, next], today });
    expect(on(TODAY)).toMatchObject({ chosen: old.id, said: null });
    expect(on("2027-07-01")).toMatchObject({ chosen: "", needed: true, said: "“Evening hire” is not on the list on these dates, so it is no longer chosen." });
  });

  it("keeps a charge that is not in use for the time being, and says that of it", () => {
    const paused = { ...hire, isActive: false };
    const question = asked({ ...fresh, replaces: hire.id }, [paused, cleaning]);
    expect(question).toMatchObject({ choices: [paused, cleaning], chosen: hire.id, needed: false });
    expect(question?.choices.map(choiceWords)).toEqual(["Evening hire, £2,400, not in use", "Evening cleaning, £300"]);
    expect(choiceWords(december())).toBe("December hire, £3,000, 1 Dec 2027 to 31 Dec 2027");
  });

  it("says that any other charge stays only where it does, whichever of them is chosen", () => {
    const stays = (others: readonly DeskRule[], draft: Partial<RateDraft> = {}): boolean | undefined => asked({ ...fresh, ...draft }, others)?.othersStay;
    expect(stays([hire, cleaning])).toBe(true);
    expect(stays([hire, cleaning], { replaces: hire.id })).toBe(true);
    // One that has no other beside it says nothing of others.
    expect(stays([hire])).toBe(false);
    // Two years' rates of which nobody has said: with either of them the everyday hire stays off.
    const both = [hire, year("Evening hire"), year("Evening cleaning")];
    expect(names(asked(fresh, both))).toEqual(["Evening hire 2027", "Evening cleaning 2027"]);
    expect(stays(both)).toBe(false);
    expect(stays(both, { replaces: id(21) })).toBe(false);
    expect(stays([hire, cleaning, year("Evening hire", { replaces: forIt(hire.id) }), year("Evening cleaning", { replaces: forIt(cleaning.id) })])).toBe(true);
    // Nor where one of them is missing on some of the dates: the rate takes the place of every other there.
    const ends = [rule({ validTo: "2027-12-30", replaces: { kind: "none" } }), cleaning];
    expect(names(asked({ ...fresh, validFrom: "2027-12-30" }, ends))).toEqual(["Evening hire", "Evening cleaning"]);
    expect(stays(ends, { validFrom: "2027-12-30" })).toBe(false);
  });

  it("is not asked beside a server that cannot be told", () => {
    expect(asked(fresh, [hire, { ...cleaning, replaces: undefined }])).toBeNull();
    const own = hogmanay({ replaces: undefined });
    expect(asked(draftOf(own), [hire, cleaning], own)).toBeNull();
  });
});

describe("what is saved of it", () => {
  it("is what somebody chose, and nothing while nobody has", () => {
    expect(draftToSave(fresh, asked(fresh, [hire]), null).replaces).toBe("");
    expect(draftToSave({ ...fresh, replaces: "none" }, asked({ ...fresh, replaces: "none" }, [hire, cleaning]), null).replaces).toBe("none");
    // Taken back, with nothing else to choose: nobody has said.
    const moved = { ...fresh, spaceId: SALOON, replaces: hire.id };
    expect(draftToSave(moved, asked(moved, [hire]), draftOf(hogmanay({ replaces: forIt(hire.id) }))).replaces).toBe("");
  });

  it("is nothing for a rate for every date, and what is stored where it could not be asked", () => {
    const stored = draftOf(hogmanay({ replaces: forIt(hire.id) }));
    expect(draftToSave({ ...stored, validFrom: "", validTo: "" }, null, stored).replaces).toBe("");
    expect(draftToSave(stored, null, stored).replaces).toBe(hire.id);
    expect(draftToSave({ ...stored, replaces: "none" }, null, stored).replaces).toBe(hire.id);
    expect(draftToSave({ ...fresh, replaces: hire.id }, null, null).replaces).toBe("");
  });

  it("is said by name beside a colleague's", () => {
    expect(["", "none", hire.id, id(8)].map((said) => replacesFieldWords(said, [hire])))
      .toEqual(["not said", "none, it is added on its dates", "Evening hire", "a charge no longer on the list"]);
  });
});

describe("the line in the list", () => {
  const line = (own: DeskRule, others: readonly DeskRule[], today = TODAY): string | null => sayWhichWords(own, [...others, own], today);

  it("asks of a rate that takes the place of several, of which nobody has said", () => {
    expect(line(hogmanay(), [hire, cleaning])).toBe("It takes the place of 2 charges: Evening hire (£2,400) and Evening cleaning (£300). Say which one it is for.");
    expect(line(hogmanay(), [hire, cleaning, rule({ id: id(4), name: "Piano" })]))
      .toBe("It takes the place of 3 charges: Evening hire (£2,400), Evening cleaning (£300) and Piano (£2,400). Say which one it is for.");
    // Two of one name, one after the other, are told apart by their dates.
    expect(line(hogmanay({ validTo: "2028-01-02" }), [rule({ validTo: "2027-12-31" }), rule({ id: id(4), validFrom: "2028-01-01" })]))
      .toBe("It takes the place of 2 charges: Evening hire (£2,400, Until 31 Dec 2027) and Evening hire (£2,400, From 1 Jan 2028). Say which one it is for.");
    const many = [1, 2, 3, 4, 5, 6].map((last) => rule({ id: id(30 + last), name: `Charge ${String(last)}`, amount: "100.00" }));
    expect(line(hogmanay(), many)).toBe("It takes the place of 6 charges: Charge 1 (£100), Charge 2 (£100), Charge 3 (£100), Charge 4 (£100) and 2 more. Say which one it is for.");
  });

  it("asks of one that takes the place of a single charge, where that charge came onto the list after it", () => {
    const own = year("Evening hire", { createdAt: "2026-02-01T10:00:00.000Z" });
    const after = { ...cleaning, createdAt: "2026-02-01T10:00:00.001Z" };
    expect(line(own, [after])).toBe("It takes the place of Evening cleaning (£300), a charge added after it. Say which one it is for.");
    // One that was there when it was typed was put to whoever typed it, or stood alone for it to replace.
    expect(line(own, [cleaning])).toBeNull();
    // Of two kept at one moment nobody can tell which was there first.
    expect(line(own, [{ ...cleaning, createdAt: own.createdAt }])).toBe("It takes the place of Evening cleaning (£300), a charge added at the same moment. Say which one it is for.");
    // Answered, it is quiet; and another for as few dates takes nobody's place.
    expect(line({ ...own, replaces: { kind: "none" } }, [after])).toBeNull();
    expect(line({ ...own, replaces: forIt(cleaning.id) }, [after])).toBeNull();
    expect(line(own, [{ ...after, validFrom: "2027-01-01", validTo: "2027-12-31" }])).toBeNull();
  });

  it("asks of one of which nobody has said, where what was said of another does not hold until it is told", () => {
    const own = year("Evening hire");
    const onIt = hogmanay({ replaces: forIt(own.id) });
    // The cleaning was there first, so of the year's rate alone the list is quiet; the evening made for it keeps the cleaning off too.
    expect(line(own, [cleaning])).toBeNull();
    expect(line(own, [cleaning, onIt])).toBe("Nobody has said which charge it is for, so “Evening cleaning” (£300) is off on the dates of “Evening hire, Hogmanay” too. Say which one it is for.");
    expect(line({ ...own, replaces: { kind: "none" } }, [cleaning, onIt])).toBeNull();
    expect(line(onIt, [cleaning, own])).toBeNull();
    // Made for the charge that the year's rate replaces, the evening takes the year's rate off as well.
    const onEvery = hogmanay({ replaces: forIt(hire.id) });
    expect(line(own, [hire, onEvery])).toBe("Nobody has said which charge it is for, so “Evening hire, Hogmanay” takes its place too. Say which one it is for.");
    expect(line(own, [hire, onEvery, { ...onEvery, id: id(40), name: "Burns Night" }]))
      .toBe("Nobody has said which charge it is for, so “Evening hire, Hogmanay” and “Burns Night” take its place too. Say which one it is for.");
    expect(line(own, [hire, onEvery], "2028-01-01")).toBeNull();
  });

  it("is quiet of every other rate", () => {
    expect(line(hogmanay(), [hire])).toBeNull();
    expect(line(hogmanay({ replaces: forIt(hire.id) }), [hire, cleaning])).toBeNull();
    expect(line(hogmanay({ replaces: { kind: "none" } }), [hire, cleaning])).toBeNull();
    expect(line(hogmanay({ isActive: false }), [hire, cleaning])).toBeNull();
    expect(line(hogmanay({ deletedAt: "2027-01-01T10:00:00.000Z" }), [hire, cleaning])).toBeNull();
    expect(line(rule({ id: id(9) }), [hire, cleaning])).toBeNull();
    // Its dates have passed; on the last of them it is still asked.
    expect(line(hogmanay(), [hire, cleaning], "2028-01-01")).toBeNull();
    expect(line(hogmanay(), [hire, cleaning], "2027-12-31")).not.toBeNull();
    // Another that is charged on all its dates: it takes nobody's place.
    const day = (last: number, date: string): DeskRule => rule({ id: id(last), name: `Gala ${date}`, validFrom: date, validTo: date });
    expect(line(hogmanay({ validFrom: "2027-12-30" }), [hire, cleaning, day(5, "2027-12-30"), day(6, "2027-12-31")])).toBeNull();
    // A server from before says it of no rate, and then nothing is asked.
    expect(line(hogmanay(), [hire, { ...cleaning, replaces: undefined }])).toBeNull();
    expect(line(hogmanay({ replaces: undefined }), [hire, cleaning])).toBeNull();
  });

  it("asks where the charge it was made for is no longer there", () => {
    const own = hogmanay({ replaces: forIt(hire.id) });
    const GONE = "The charge it was made for is no longer on the list on these dates. Say which one it is for now.";
    expect(line(own, [cleaning])).toBe(GONE);
    // Nothing else to take the place of: it is still said, never silent.
    expect(line(own, [])).toBe(GONE);
    expect(line(own, [rule({ validTo: "2027-11-30" }), cleaning])).toBe(GONE);
    // Changed since so that it could not be the one: said as it is, for it is on the list.
    expect(line(own, [{ ...hire, spaceId: SALOON }, cleaning])).toBe("“Evening hire”, the charge it was made for, is for another room. Say which one it is for now.");
    expect(line(own, [{ ...hire, appliesUntil: "01:00:00" }])).toBe("“Evening hire”, the charge it was made for, is for another time of day. Say which one it is for now.");
    // Not in use for the time being: asked only while it takes another's place meanwhile.
    expect(line(own, [{ ...hire, isActive: false }, cleaning])).toBe("“Evening hire”, the charge it was made for, is not in use. Say which one it is for now.");
    expect(line(own, [{ ...hire, isActive: false }])).toBeNull();
  });

  it("says on which of its dates, where that is only some of them", () => {
    const own = hogmanay({ validFrom: "2027-12-30", validTo: "2028-01-02", replaces: forIt(hire.id) });
    const old = rule({ validTo: "2027-12-31" });
    const next = rule({ id: id(4), name: "Evening hire 2028", validFrom: "2028-01-01" });
    const REST = "the charge it was made for is not on the list. Give those dates a rate of their own, or say which one it is for now.";
    expect(line(own, [old, next])).toBe(`From 1 Jan 2028 to 2 Jan 2028 ${REST}`);
    expect(line(own, [old, next], "2028-01-02")).toBe("The charge it was made for is no longer on the list on these dates. Say which one it is for now.");
    // Next year's is not entered yet: there it takes nobody's place, and there is nothing to say.
    expect(line(own, [old])).toBeNull();
    // Before its first date as after its last, and once however many others it meets there.
    const before = rule({ id: id(5), name: "Evening hire, old", validTo: "2027-12-30" });
    expect(line({ ...own, replaces: forIt(id(6)) }, [before, rule({ id: id(6), validFrom: "2027-12-31", validTo: "2028-01-10" })])).toBe(`On Thu 30 Dec 2027 ${REST}`);
    expect(line({ ...own, validTo: "2028-01-06" }, [old, { ...cleaning, validTo: "2028-01-03" }, { ...cleaning, id: id(7), validFrom: "2028-01-04" }]))
      .toBe(`From 1 Jan 2028 to 6 Jan 2028 ${REST}`);
  });
});

describe("what the rate's own panel says", () => {
  const words = (own: DeskRule, others: readonly DeskRule[], today = TODAY): readonly string[] => besideOthersWords(own, [...others, own], today);

  it("says what it has been told and what is charged with it", () => {
    expect(words(hogmanay({ replaces: forIt(hire.id) }), [hire, cleaning])).toEqual(["It takes the place of “Evening hire” on its dates.", "“Evening cleaning” (£300) is charged as well."]);
    expect(words(hogmanay({ replaces: { kind: "none" } }), [hire])).toEqual(["It takes no charge's place: it is added on its dates.", "“Evening hire” (£2,400) is charged as well."]);
    expect(words(hogmanay(), [hire, cleaning])).toEqual([]);
    expect(words(hogmanay({ replaces: forIt(hire.id) }), [cleaning])).toEqual([]);
    expect(words(hogmanay({ replaces: forIt(hire.id) }), [{ ...hire, isActive: false }])).toEqual([]);
    expect(words(hogmanay({ replaces: forIt(hire.id) }), [hire], "2028-01-01")).toEqual([]);
  });

  it("says on some of its dates where a rate for fewer has its place on others", () => {
    const own = december({ replaces: forIt(hire.id) });
    const night = hogmanay({ replaces: forIt(own.id) });
    expect(words(own, [hire, cleaning, night])).toEqual(["It takes the place of “Evening hire” on some of its dates.", "“Evening cleaning” (£300) is charged as well."]);
    expect(words(own, [hire, cleaning, night], "2027-12-31")).toEqual([]);
    // Or where the charge it was made for ends before it does; on the other dates the list asks.
    expect(words({ ...own, validTo: "2028-01-02" }, [rule({ validTo: "2027-12-31" })])).toEqual(["It takes the place of “Evening hire” on some of its dates."]);
    expect(words(december({ replaces: { kind: "none" } }), [hire, hogmanay()]).slice(0, 3)).toEqual([
      "It takes no charge's place: it is added on some of its dates.", "“Evening hire” (£2,400) is charged as well.",
      "“Evening hire, Hogmanay” (£4,000, 31 Dec 2027 only) takes the place of this rate on its dates: nobody has said which charge it is for.",
    ]);
  });

  it("says which charges it keeps off besides the one it names, by name and price, and which rate has to be told", () => {
    const [hire27, cleaning27] = [year("Evening hire"), year("Evening cleaning")];
    // The year's hire came after the cleaning and nobody has said that it is not for it.
    expect(words(hogmanay({ replaces: forIt(hire27.id) }), [cleaning, hire27])).toEqual([
      "It takes the place of “Evening hire 2027” on its dates.",
      "“Evening hire 2027” keeps “Evening cleaning” (£300) off these dates, and this rate with it.",
      "Say in “Evening hire 2027” which charge it is for.",
    ]);
    // It names the charge whose place two others have.
    const onEvery = hogmanay({ replaces: forIt(hire.id) });
    expect(words(onEvery, [hire, hire27, cleaning27])).toEqual([
      "It takes the place of “Evening hire” on its dates.",
      "This rate keeps “Evening hire 2027” (£2,400) and “Evening cleaning 2027” (£300) off these dates too.",
      "Say in “Evening hire 2027” and “Evening cleaning 2027” which charge each of them is for.",
    ]);
    // On some of them only.
    expect(words({ ...onEvery, validFrom: "2027-12-30", validTo: "2028-01-02" }, [hire, hire27])).toContain("This rate keeps “Evening hire 2027” (£2,400) off some of these dates too.");
    // Told, nothing else goes.
    expect(words(hogmanay({ replaces: forIt(hire27.id) }), [cleaning, { ...hire27, replaces: { kind: "none" } }])).toEqual([
      "It takes the place of “Evening hire 2027” on its dates.", "“Evening cleaning” (£300) is charged as well.",
    ]);
    // Whoever does not set prices is told what is so, and is sent nowhere.
    expect(besideOthersWords(onEvery, [hire, hire27, onEvery], TODAY, false)).toEqual([
      "It takes the place of “Evening hire” on its dates.", "This rate keeps “Evening hire 2027” (£2,400) off these dates too.",
    ]);
  });

  it("says on a charge for every date which rates are charged as well as it, and why", () => {
    const told = hogmanay({ replaces: forIt(cleaning.id) });
    expect(words(hire, [cleaning, told])).toEqual([
      "“Evening hire, Hogmanay” (£4,000, 31 Dec 2027 only) is charged as well as this rate: it takes the place of “Evening cleaning”, not of this one.",
      "If it should take the place of this rate, open it and say so.",
    ]);
    // Of the charge that it is for there is nothing to say, nor of a rate not in use, retired, or past.
    expect(words(cleaning, [hire, told])).toEqual([]);
    expect(words({ ...hire, isActive: false }, [cleaning, told])).toEqual([]);
    expect(words({ ...hire, deletedAt: "2027-02-01T10:00:00.000Z" }, [cleaning, told])).toEqual([]);
    expect(words(hire, [cleaning, { ...told, isActive: false }])).toEqual([]);
    expect(words(hire, [cleaning, told], "2027-12-31")).toHaveLength(2);
    expect(words(hire, [cleaning, told], "2028-01-01")).toEqual([]);
  });

  it("says on a charge which rates take its place though nobody has said what they are for", () => {
    const year = rule({ id: id(8), name: "Evening hire 2027", validFrom: "2027-01-01", validTo: "2027-12-31" });
    const YEAR = "“Evening hire 2027” (1 Jan 2027 to 31 Dec 2027)";
    const SAID = "“Evening hire 2027” (£2,400, 1 Jan 2027 to 31 Dec 2027) takes the place of this rate on its dates: nobody has said which charge it is for.";
    expect(words(cleaning, [year])).toEqual([SAID, "If this rate should be charged then too, open that one and say which charge it is for."]);
    // Told, it is somebody's answer; not in use, retired, past, or for as few dates as this one, it takes no place of it.
    expect(words(cleaning, [hire, { ...year, replaces: forIt(cleaning.id) }])).toEqual([]);
    for (const other of [{ isActive: false }, { validFrom: "2026-01-01", validTo: "2026-12-31" }, { spaceId: SALOON }]) {
      expect(words(cleaning, [{ ...year, ...other }]), JSON.stringify(other)).toEqual([]);
    }
    expect(words({ ...cleaning, validFrom: "2027-01-01", validTo: "2027-12-31" }, [year])).toEqual([]);
    expect(words({ ...cleaning, validTo: "2027-02-28" }, [year])).toEqual([]);
    // Several of which the same is so: one sentence, in the list's order, and one that itself gives way for a night no less.
    const OPEN = "If this rate should be charged then too, open each of them and say which charge it is for.";
    expect(words(cleaning, [year, hogmanay()])).toEqual([
      `${YEAR} and “Evening hire, Hogmanay” (31 Dec 2027 only) take the place of this rate on their dates: nobody has said which charge they are for.`, OPEN,
    ]);
    const months = [4, 5, 6, 7, 8, 9].map((month) => rule({ id: id(20 + month), name: `Month ${String(month)}`, validFrom: `2027-0${String(month)}-01`, validTo: `2027-0${String(month)}-02` }));
    const FOUR = [4, 5, 6, 7].map((month) => `“Month ${String(month)}” (1 ${["Apr", "May", "Jun", "Jul"][month - 4] ?? ""} 2027 to 2 ${["Apr", "May", "Jun", "Jul"][month - 4] ?? ""} 2027)`);
    expect(words(cleaning, months.slice(0, 4))[0]).toBe(`${FOUR.slice(0, 3).join(", ")} and ${FOUR[3] ?? ""} take the place of this rate on their dates: nobody has said which charge they are for.`);
    expect(words(cleaning, [...months, year])).toEqual([`${FOUR.join(", ")} and 3 more take the place of this rate on their dates: nobody has said which charge they are for.`, OPEN]);
    // On its own dates, or on some of them only: a charge that begins within the year.
    expect(words({ ...cleaning, validFrom: "2027-07-01" }, [year])[0]).toBe(SAID.replace("on its dates", "on some of its dates"));
    // Whoever does not set prices is told, and is sent nowhere; a server from before can be told nothing.
    expect(besideOthersWords(cleaning, [cleaning, year], TODAY, false)).toEqual([SAID]);
    expect(besideOthersWords(hire, [hire, cleaning, hogmanay({ replaces: { kind: "none" } })], TODAY, false)).toHaveLength(1);
    expect(words(cleaning, [{ ...year, replaces: undefined }])).toEqual([]);
  });

  it("says on a charge which rates take its place since the one they were made for has gone, or has lost its own place", () => {
    const gone = hogmanay({ replaces: forIt(id(77)) });
    expect(words(cleaning, [gone])).toEqual([
      "“Evening hire, Hogmanay” (£4,000, 31 Dec 2027 only) takes the place of this rate on its dates: the charge it was made for is not on the list then.",
      "If this rate should be charged then too, open that one and say which charge it is for.",
    ]);
    expect(besideOthersWords(cleaning, [cleaning, gone], TODAY, false)).toHaveLength(1);
    // The year's rate, which nobody has told, goes with the charge that it replaces: it is the one to change.
    const onEvery = hogmanay({ replaces: forIt(hire.id) });
    expect(words(year("Evening hire"), [hire, onEvery])).toEqual([
      "“Evening hire, Hogmanay” (£4,000, 31 Dec 2027 only) takes the place of this rate on its dates: it was made for “Evening hire”, and nobody has said which charge this rate is for.",
      "If this rate should be charged then too, change it and say which charge it is for.",
    ]);
    expect(words(year("Evening hire", { replaces: forIt(hire.id) }), [hire, onEvery])).toEqual(["It takes the place of “Evening hire” on some of its dates."]);
    // Where a month's rate took its place first, the evening has it from that one, which is the one to open.
    expect(words(year("Evening hire"), [hire, december(), onEvery])).toEqual([
      "“December hire” (£3,000, 1 Dec 2027 to 31 Dec 2027) takes the place of this rate on its dates: nobody has said which charge it is for.",
      "If this rate should be charged then too, open that one and say which charge it is for.",
    ]);
  });

  it("says before a charge is changed which rates made for it will miss it, where the list will ask of them", () => {
    const own = hogmanay({ replaces: forIt(hire.id) });
    const asked = (change: Partial<RateDraft>, others: readonly DeskRule[] = [cleaning, own], charge = hire): readonly string[] => {
      const reading = readDraft({ ...draftOf(charge), ...change });
      if (!reading.ok) throw new Error(reading.problem);
      return spoken(leavesAskingLines(charge, reading.body, others, TODAY));
    };
    const MISSED = "“Evening hire, Hogmanay” was made for this rate and will not find it on its dates: the list will ask which charge it is for. Until somebody says, it keeps “Evening cleaning” (£300) off its dates.";
    for (const change of [{ spaceId: SALOON }, { type: "per_hour" as const }, { until: "01:00" }, { validTo: "2027-11-30" }, { isActive: false }]) {
      expect(asked(change), JSON.stringify(change)).toEqual([MISSED]);
    }
    expect(asked({ amount: "2500" })).toEqual([]);
    expect(asked({ validTo: "2028-12-31" })).toEqual([]);
    // Several are named in one sentence.
    const more = [1, 2, 3, 4].map((last) => ({ ...own, id: id(50 + last), name: `Night ${String(last)}` }));
    expect(asked({ spaceId: SALOON }, [cleaning, own, more[0] as DeskRule])).toEqual(["“Evening hire, Hogmanay” and “Night 1” were made for this rate and will not find it on their dates: the list will ask which charge they are for. Until somebody says, they keep “Evening cleaning” (£300) off their dates."]);
    expect(asked({ spaceId: SALOON }, [cleaning, own, ...more])[0]).toMatch(/^“Evening hire, Hogmanay”, “Night 1”, “Night 2”, “Night 3” and 1 more were made for this rate /u);
    // Paused with nothing else there, the list is quiet, and so is this.
    expect(asked({ isActive: false }, [own])).toEqual([]);
    // Of one that was missing it already the list asks today: made for a charge that is gone, or for this one while it is paused.
    expect(asked({ spaceId: SALOON }, [cleaning, hogmanay({ replaces: forIt(id(77)) })])).toEqual([]);
    expect(asked({ spaceId: SALOON }, [cleaning, own], { ...hire, isActive: false })).toEqual([]);
  });

  it("says of a rate that is itself moved away from the charge it was made for that the list will ask of it", () => {
    const own = hogmanay({ replaces: forIt(hire.id) });
    const moved = (to: Partial<DeskRule>): readonly string[] => spoken(leavesAskingLines(own, { ...specificityOf({ ...own, ...to }), name: own.name, type: to.type ?? own.type, amount: 4000 }, [hire, cleaning], TODAY));
    expect(moved({ spaceId: SALOON })).toEqual(["“Evening hire”, the charge it was made for, is for another room: the list will ask which charge it is for now."]);
    expect(moved({ type: "per_hour" })).toEqual(["“Evening hire”, the charge it was made for, is charged another way: the list will ask which charge it is for now."]);
    expect(moved({})).toEqual([]);
  });

  it("names the rates made for one that is about to be retired, while they are still charged", () => {
    const own = hogmanay({ replaces: forIt(hire.id) });
    expect(madeFor(hire, [hire, cleaning, own], TODAY)).toEqual([own]);
    expect(madeFor(cleaning, [hire, cleaning, own], TODAY)).toEqual([]);
    expect(madeFor(hire, [hire, { ...own, isActive: false }], TODAY)).toEqual([]);
    expect(madeFor(hire, [hire, own], "2028-01-01")).toEqual([]);
  });

  it("knows which other charges those keep off their dates once it has gone: none while it is there, on dates gone by, or for another room", () => {
    const own = hogmanay({ replaces: forIt(hire.id) }), off = (rates: readonly DeskRule[], live: readonly DeskRule[], today = TODAY): readonly DeskRule[] => offMeanwhile(rates, live, today);
    expect(off([own], [cleaning, own])).toEqual([cleaning]);
    expect(off([own], [{ ...hire, isActive: false }, cleaning, own])).toEqual([cleaning]);
    expect(off([own], [hire, cleaning, own])).toEqual([]);
    expect(off([own], [{ ...cleaning, spaceId: SALOON }, own])).toEqual([]);
    expect(off([own], [cleaning, own], "2028-01-01")).toEqual([]);
    // The hire came back in the middle of February: what the rate kept off before then is over.
    const long = hogmanay({ validFrom: "2027-02-01", replaces: forIt(hire.id) }), back = { ...hire, validFrom: "2027-02-15" };
    expect(off([long], [back, cleaning, long], "2027-02-10")).toEqual([cleaning]);
    expect(off([long], [back, cleaning, long])).toEqual([]);
    expect(off([], [cleaning])).toEqual([]);
  });
});
