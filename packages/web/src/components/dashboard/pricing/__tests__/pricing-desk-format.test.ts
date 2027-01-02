import { describe, expect, it } from "vitest";
import { standingRates, type PricingAdvice, type PricingAdviceItem } from "@omnitwin/types";
import type { CreatePricingRuleInput } from "../../../../api/pricing.js";
import type { DeskRule } from "../../../../api/pricing-desk.js";
import {
  adjustmentWords,
  adviceHeadline,
  basisWords,
  changeLine,
  changeOf,
  chargeIsGone,
  consequenceWords,
  datesWords,
  dayWords,
  draftChanged,
  draftFromAdvice,
  draftOf,
  EMPTY_DRAFT,
  groupAdvice,
  groupRates,
  guestBandsWords,
  lastChangeLine,
  leadWords,
  listedRates,
  priceWords,
  putThereByOwn,
  rangeWords,
  rateStretches,
  readDraft,
  recordsWords,
  retireWords,
  seenOf,
  settersWords,
  specificityOf,
  timeTile,
  timeWords,
} from "../pricing-desk-format.js";

const ZONE = "Europe/London";
/** The day it is at the venue. */
const TODAY = "2027-03-01";
const HALL = "aaaaaaaa-0000-4000-8000-000000000001";
const SALOON = "aaaaaaaa-0000-4000-8000-000000000002";

function rule(overrides: Partial<DeskRule> = {}): DeskRule {
  return {
    id: "bbbbbbbb-0000-4000-8000-000000000001", venueId: "v1", spaceId: HALL, name: "Grand Hall — Evening",
    type: "flat_rate", amount: "2800.00", currency: "GBP", minHours: null, minGuests: null, tiers: null,
    dayOfWeekModifiers: null, seasonalModifiers: null, appliesFrom: "19:00:00", appliesUntil: "00:30:00",
    isActive: true, validFrom: null, validTo: null, createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-01-05T10:00:00.000Z",
    deletedAt: null, history: [], ...overrides,
  };
}

function item(overrides: Partial<PricingAdviceItem> = {}): PricingAdviceItem {
  return {
    key: "bbbbbbbb-0000-4000-8000-000000000001:2027-06-12:raise", kind: "raise", ruleId: "bbbbbbbb-0000-4000-8000-000000000001",
    ruleName: "Grand Hall — Evening", spaceId: HALL, roomName: "Grand Hall", date: "2027-06-12", dayPart: "Evening, 19:00–00:30",
    per: "booking", currency: "GBP", currentMinor: 280_000, lowMinor: 300_000, highMinor: 335_000, suggestedMinor: 315_000,
    reasons: [], records: 10, leadDays: 238, accept: "add_dated", ...overrides,
  };
}

describe("a rate in the venue's words", () => {
  it("says its price, its time and its dates", () => {
    expect(priceWords(rule())).toBe("£2,800");
    expect(priceWords(rule({ type: "per_head", amount: "45.50", minGuests: 100 }))).toBe("£45.50 a head, at least 100 guests");
    expect(priceWords(rule({ type: "per_hour", amount: "18.00", minHours: 4 }))).toBe("£18 an hour, at least 4 hours");
    expect(priceWords(rule({ type: "tiered" }))).toBe("Tiered by guest numbers");
    expect(timeWords(rule())).toBe("19:00–00:30 (past midnight)");
    expect(timeWords(rule({ appliesFrom: null, appliesUntil: null }))).toBe("Any time");
    expect(timeTile(rule())).toEqual({ from: "19:00", until: "00:30" });
    expect(datesWords(rule())).toBe("Every date");
    expect(datesWords(rule({ validFrom: "2027-06-12", validTo: "2027-06-12" }))).toBe("12 Jun 2027 only");
    expect(datesWords(rule({ validFrom: "2027-06-01", validTo: "2027-06-30" }))).toBe("1 Jun 2027 to 30 Jun 2027");
    expect(datesWords(rule({ validFrom: "2027-01-01" }))).toBe("From 1 Jan 2027");
    expect(dayWords("2027-06-12")).toBe("Sat 12 Jun 2027");
  });

  it("lists rates room by room in the venue's order, then for every room, then rooms that have gone", () => {
    const rooms = [{ id: HALL, name: "Grand Hall" }, { id: SALOON, name: "Saloon" }];
    const groups = groupRates([
      rule({ id: "1", name: "Evening" }),
      rule({ id: "2", name: "Morning", appliesFrom: "09:00:00", appliesUntil: "13:00:00" }),
      rule({ id: "3", spaceId: SALOON, name: "Saloon evening" }),
      rule({ id: "4", spaceId: null, name: "Cloakroom" }),
      rule({ id: "5", spaceId: "gone", name: "Old room" }),
    ], rooms);
    expect(groups.map((group) => [group.heading, group.rules.map((entry) => entry.name)])).toEqual([
      ["Grand Hall", ["Morning", "Evening"]],
      ["Saloon", ["Saloon evening"]],
      ["Every room", ["Cloakroom"]],
      ["Rooms no longer listed", ["Old room"]],
    ]);
  });
});

describe("a rate charged by guest numbers", () => {
  const bands = [{ upTo: 100, amount: 800 }, { upTo: 50, amount: 500 }];

  it("says its bands in order, and what the largest party pays", () => {
    expect(guestBandsWords({ tiers: bands, currency: "GBP" })).toBe("Up to 50 guests: £500; up to 100 guests: £800. More guests pay the last band.");
    // The rate's own bands are read, never put in another order.
    expect(bands.map((band) => band.upTo)).toEqual([100, 50]);
    expect(guestBandsWords({ tiers: [{ upTo: 1, amount: 45.5 }, { upTo: 20, amount: 0 }], currency: "GBP" }))
      .toBe("Up to 1 guest: £45.50; up to 20 guests: £0. More guests pay the last band.");
    // More than the price list can read is no price there, so it is none here.
    expect(guestBandsWords({ tiers: [{ upTo: 50, amount: 12_345_678 }], currency: "GBP" })).toBe("Up to 50 guests: no price. More guests pay the same.");
    expect(guestBandsWords({ tiers: [{ upTo: 50, amount: 500 }], currency: "GBP" })).toBe("Up to 50 guests: £500. More guests pay the same.");
  });

  it("says when it has no bands, and when they could not be read", () => {
    const none = "It has no guest bands, so quotes and estimates do not use it.";
    expect(guestBandsWords({ tiers: null, currency: "GBP" })).toBe(none);
    expect(guestBandsWords({ tiers: [], currency: "GBP" })).toBe(none);
    expect(guestBandsWords({ tiers: undefined, currency: "GBP" })).toBe("Its guest bands could not be read.");
  });

  it("never claims that quotes use a rate without bands", () => {
    const original = draftOf(rule({ type: "tiered", amount: "500.00" }));
    const saving = (tiers: DeskRule["tiers"], edit: Partial<typeof original> = {}): readonly string[] => {
      const reading = readDraft({ ...original, name: "Grand Hall — Reception", ...edit });
      if (!reading.ok) throw new Error(reading.problem);
      return consequenceWords({ mode: "edit", original, body: reading.body, currency: "GBP", today: TODAY, others: [], tiers });
    };
    const none = "It has no guest bands, so quotes and estimates do not use it.";
    const used = "Quotes made from now, and enquiry estimates, use this rate. Quotes already made keep theirs.";
    expect(saving(null)).toEqual([none]);
    expect(saving([])).toEqual([none]);
    expect(saving(undefined)).toEqual([]);
    expect(saving(bands)).toEqual([used]);
    // Not offered, it says that and no more, whatever its bands.
    expect(saving(null, { isActive: false })).toEqual(["It stays on the list but is not offered: quotes and estimates do not use it until it is in use again."]);
    // Every other rate has no bands, and is used all the same.
    expect(saving(null, { type: "flat_rate" })).toEqual([used]);
  });
});

describe("who changed it and when", () => {
  it("names the person and the venue's time", () => {
    expect(changeLine({ action: "updated", at: "2026-10-17T13:32:00.000Z", by: "Callum Reid", summary: "" }, ZONE))
      .toBe("Changed by Callum Reid, 17 Oct 2026, 14:32");
    expect(changeLine({ action: "deleted", at: "2026-01-17T13:32:00.000Z", by: null, summary: "" }, ZONE))
      .toBe("Retired by someone no longer on the team, 17 Jan 2026, 13:32");
  });

  it("says plainly when a rate was entered before changes were recorded", () => {
    expect(lastChangeLine(rule(), ZONE)).toBe("Entered 5 Jan 2026, 10:00; who entered it was not recorded");
  });

  it("names who can set a price, as the way forward", () => {
    expect(settersWords([])).toBe("an administrator or a manager at the venue");
    expect(settersWords(["Moira Stewart"])).toBe("Moira Stewart");
    expect(settersWords(["Callum Reid", "Ailsa Grant", "Moira Stewart"])).toBe("Callum Reid, Ailsa Grant or Moira Stewart");
  });
});

describe("the form", () => {
  it("reads a draft the way the API will", () => {
    const reading = readDraft({ ...draftOf(rule()), amount: "2950.5" });
    expect(reading).toEqual({
      ok: true,
      body: {
        name: "Grand Hall — Evening", type: "flat_rate", amount: 2950.5, spaceId: HALL, appliesFrom: "19:00", appliesUntil: "00:30",
        validFrom: null, validTo: null, minHours: null, minGuests: null, isActive: true,
      },
    });
  });

  it("reads a price with its thousands comma, exactly", () => {
    const draft = draftOf(rule());
    expect(readDraft({ ...draft, amount: "2,800" })).toMatchObject({ ok: true, body: { amount: 2800 } });
    expect(readDraft({ ...draft, amount: "£11,000.50" })).toMatchObject({ ok: true, body: { amount: 11000.5 } });
  });

  it("says the first problem plainly", () => {
    const draft = draftOf(rule());
    expect(readDraft({ ...draft, name: " " })).toMatchObject({ ok: false, field: "name" });
    expect(readDraft({ ...draft, amount: "2800 pounds" })).toMatchObject({ ok: false, field: "amount", problem: "Enter the price in pounds, as 2,800 or 45.50." });
    expect(readDraft({ ...draft, amount: "42,50" })).toMatchObject({
      ok: false, field: "amount",
      problem: "Enter the price in pounds, as 2,800 or 45.50. A comma is for thousands, as in 2,800. The pence come after a point, as in 42.50.",
    });
    expect(readDraft({ ...draft, until: "" })).toMatchObject({ ok: false, field: "time", problem: "Enter both times, or neither." });
    expect(readDraft({ ...draft, validFrom: "2027-02-30" })).toMatchObject({ ok: false, field: "dates" });
    expect(readDraft({ ...draft, validFrom: "2027-06-13", validTo: "2027-06-12" })).toMatchObject({ ok: false, field: "dates", problem: "The first date comes on or before the last." });
    expect(readDraft({ ...draft, type: "per_head", minGuests: "ten" })).toMatchObject({ ok: false, field: "minimum" });
  });

  it("sends only what changed", () => {
    const original = draftOf(rule());
    const draft = { ...original, amount: "2900", validFrom: "2027-01-01" };
    const reading = readDraft(draft);
    if (!reading.ok) throw new Error(reading.problem);
    expect(changeOf(original, reading.body, draft)).toEqual({ amount: 2900, validFrom: "2027-01-01" });
  });

  it("sends a validity date alone when only that date changed, so a colleague's other date is not sent back", () => {
    const original = draftOf(rule({ validFrom: "2027-06-01", validTo: "2027-06-30" }));
    const change = (edit: Partial<typeof original>) => {
      const draft = { ...original, ...edit };
      const reading = readDraft(draft);
      if (!reading.ok) throw new Error(reading.problem);
      return changeOf(original, reading.body, draft);
    };
    expect(change({ validFrom: "2027-06-08" })).toEqual({ validFrom: "2027-06-08" });
    expect(change({ validTo: "2027-06-20" })).toEqual({ validTo: "2027-06-20" });
    // A date emptied is cleared; both changed are both sent.
    expect(change({ validTo: "" })).toEqual({ validTo: null });
    expect(change({ validFrom: "2027-07-01", validTo: "2027-07-31" })).toEqual({ validFrom: "2027-07-01", validTo: "2027-07-31" });
    expect(change({ validFrom: "", validTo: "" })).toEqual({ validFrom: null, validTo: null });
    expect(change({})).toEqual({});
  });

  it("sends one end of the time window alone when only that end changed, so a colleague's other end is not sent back", () => {
    const original = draftOf(rule({ appliesFrom: "19:00:00", appliesUntil: "00:30:00" }));
    const change = (edit: Partial<typeof original>) => {
      const draft = { ...original, ...edit };
      const reading = readDraft(draft);
      if (!reading.ok) throw new Error(reading.problem);
      return changeOf(original, reading.body, draft);
    };
    expect(change({ until: "01:00" })).toEqual({ appliesUntil: "01:00" });
    expect(change({ from: "18:30" })).toEqual({ appliesFrom: "18:30" });
    // Both changed are both sent; both emptied is any time.
    expect(change({ from: "09:00", until: "13:00" })).toEqual({ appliesFrom: "09:00", appliesUntil: "13:00" });
    expect(change({ from: "", until: "" })).toEqual({ appliesFrom: null, appliesUntil: null });
  });

  it("does not send back an end of the time window whose clock is unchanged but for spaces around it", () => {
    const original = draftOf(rule({ appliesFrom: "19:00:00", appliesUntil: "00:30:00" }));
    const draft = { ...original, from: "19:00 ", until: "01:00" };
    const reading = readDraft(draft);
    if (!reading.ok) throw new Error(reading.problem);
    expect(changeOf(original, reading.body, draft)).toEqual({ appliesUntil: "01:00" });
  });

  it("does not send back the end of the time window when only its start changed and the end has spaces around its clock", () => {
    const original = draftOf(rule({ appliesFrom: "19:00:00", appliesUntil: "00:30:00" }));
    const draft = { ...original, from: "18:30", until: " 00:30 " };
    const reading = readDraft(draft);
    if (!reading.ok) throw new Error(reading.problem);
    expect(changeOf(original, reading.body, draft)).toEqual({ appliesFrom: "18:30" });
  });
});

describe("what saving does, said before Save", () => {
  it("states the change and what happens to quotes", () => {
    const original = draftOf(rule());
    const reading = readDraft({ ...original, amount: "2900" });
    if (!reading.ok) throw new Error(reading.problem);
    expect(consequenceWords({ mode: "edit", original, body: reading.body, currency: "GBP", today: TODAY, others: [] })).toEqual([
      "£2,800 becomes £2,900.",
      "Quotes made from now, and enquiry estimates, use this rate. Quotes already made keep theirs.",
    ]);
  });

  it("says which everyday rate a rate for one date takes the place of", () => {
    const everyday = rule();
    const reading = readDraft({ ...draftOf(everyday), name: "Grand Hall — Evening, 12 Jun 2027", amount: "3150", validFrom: "2027-06-12", validTo: "2027-06-12" });
    if (!reading.ok) throw new Error(reading.problem);
    expect(consequenceWords({ mode: "create", original: null, body: reading.body, currency: "GBP", today: TODAY, others: [everyday] })).toEqual([
      "Quotes made from now, and enquiry estimates, can use this rate. Quotes already made are unchanged.",
      "On Sat 12 Jun 2027 it takes the place of “Grand Hall — Evening” (£2,800).",
    ]);
  });

  it("says a second rate for a date takes the everyday rate's place too, beside the first", () => {
    const everyday = rule();
    const hire = rule({ id: "00000000-0000-4000-8000-0000000000d1", name: "Gala hire", validFrom: "2027-06-12", validTo: "2027-06-12" });
    const reading = readDraft({ ...draftOf(everyday), name: "Gala crew", amount: "400", validFrom: "2027-06-12", validTo: "2027-06-12" });
    if (!reading.ok) throw new Error(reading.problem);
    for (const others of [[everyday, hire], [hire, everyday]]) {
      expect(consequenceWords({ mode: "create", original: null, body: reading.body, currency: "GBP", today: TODAY, others }))
        .toContain("On Sat 12 Jun 2027 it takes the place of “Grand Hall — Evening” (£2,800).");
    }
  });

  it("says a paused rate is not offered", () => {
    const reading = readDraft({ ...draftOf(rule()), isActive: false });
    if (!reading.ok) throw new Error(reading.problem);
    expect(consequenceWords({ mode: "edit", original: draftOf(rule()), body: reading.body, currency: "GBP", today: TODAY, others: [] }))
      .toEqual(["It stays on the list but is not offered: quotes and estimates do not use it until it is in use again."]);
  });

  it("says what retiring does, and the way back", () => {
    expect(retireWords(rule())).toBe("“Grand Hall — Evening” leaves the price list. Quotes made from now cannot use it; quotes already made keep it. You can bring it back from Retired.");
  });
});

describe("which rates a dated rate replaces, and on which dates", () => {
  const NOW = "Quotes made from now, and enquiry estimates, can use this rate. Quotes already made are unchanged.";
  const everyday = rule();
  const gala = (date: string, overrides: Partial<DeskRule> = {}): DeskRule =>
    rule({ id: `gala-${date}`, name: "Grand Hall — Gala", amount: "3500.00", validFrom: date, validTo: date, ...overrides });

  /** A rate for these dates as the form reads it: the Grand Hall's evening, for the booking. */
  function dated(validFrom: string | null, validTo: string | null, overrides: Partial<CreatePricingRuleInput> = {}): CreatePricingRuleInput {
    return { name: "Grand Hall — June", type: "flat_rate", amount: 3150, spaceId: HALL, appliesFrom: "19:00", appliesUntil: "00:30", validFrom, validTo, isActive: true, ...overrides };
  }
  const june = dated("2027-06-01", "2027-06-30");
  function saving(body: CreatePricingRuleInput, others: readonly DeskRule[]): readonly string[] {
    return consequenceWords({ mode: "create", original: null, body, currency: "GBP", today: TODAY, others });
  }

  it("names every rate that a dated rate takes the place of", () => {
    const hire = rule({ id: "hire", name: "Evening hire", amount: "500.00" });
    const stewards = rule({ id: "stewards", name: "Evening stewards", amount: "100.00", appliesFrom: "19:00", appliesUntil: "00:30" });
    const piano = rule({ id: "piano", name: "Evening piano", amount: "80.00" });
    expect(saving(dated("2027-06-12", "2027-06-12"), [hire, stewards])).toEqual([
      NOW, "On Sat 12 Jun 2027 it takes the place of “Evening hire” (£500) and “Evening stewards” (£100).",
    ]);
    expect(saving(june, [hire, stewards, piano])).toEqual([
      NOW, "From 1 Jun 2027 to 30 Jun 2027 it takes the place of “Evening hire” (£500), “Evening stewards” (£100) and “Evening piano” (£80).",
    ]);
    // Another room, time or way of charging, and a rate not offered, change nothing.
    const apart = [
      rule({ id: "1", spaceId: SALOON }), rule({ id: "2", spaceId: null }), rule({ id: "3", appliesFrom: null, appliesUntil: null }),
      rule({ id: "4", appliesUntil: "01:00:00" }), rule({ id: "5", type: "per_head" }), rule({ id: "6", isActive: false }),
      gala("2027-06-15", { spaceId: SALOON }), gala("2027-06-16", { isActive: false }),
    ];
    const places = (others: readonly DeskRule[]): readonly string[] => saving(june, others).filter((line) => / the place of /u.test(line));
    expect(places(apart)).toEqual([]);
    expect(places([...apart, hire])).toEqual(["From 1 Jun 2027 to 30 Jun 2027 it takes the place of “Evening hire” (£500)."]);
    // A rate for every date says nothing of replacing, and neither does one that is not offered.
    expect(rateStretches(dated(null, null), [hire])).toEqual([]);
    expect(rateStretches({ ...june, isActive: false }, [hire])).toEqual([]);
  });

  it("does not name a rate that another had already replaced", () => {
    const week = dated("2027-06-07", "2027-06-13");
    const month = rule({ id: "month", name: "Grand Hall — June evenings", amount: "3000.00", validFrom: "2027-06-01", validTo: "2027-06-30" });
    expect(saving(week, [everyday, month])).toEqual([
      NOW, "From 7 Jun 2027 to 13 Jun 2027 it takes the place of “Grand Hall — June evenings” (£3,000).",
    ]);
    // For exactly as many dates, it is charged beside this one, and both have the everyday rate's place.
    expect(saving(june, [everyday, month])).toEqual([NOW, "From 1 Jun 2027 to 30 Jun 2027 it takes the place of “Grand Hall — Evening” (£2,800)."]);
    // Beside another rate for the same week, too, the month's is the one that would be charged.
    const crew = rule({ id: "crew", name: "Week's crew", amount: "400.00", validFrom: "2027-06-07", validTo: "2027-06-13" });
    expect(saving(week, [everyday, month, crew])).toEqual([
      NOW, "From 7 Jun 2027 to 13 Jun 2027 it takes the place of “Grand Hall — June evenings” (£3,000).",
    ]);
  });

  it("says where a rate for fewer dates is charged instead", () => {
    expect(saving(june, [everyday, gala("2027-06-15")])).toEqual([
      NOW,
      "From 1 Jun 2027 to 30 Jun 2027 it takes the place of “Grand Hall — Evening” (£2,800), except on the dates below.",
      "On Tue 15 Jun 2027 “Grand Hall — Gala” (£3,500) takes the place of this rate, because it is for fewer dates.",
    ]);
    // On the first date and on the last, the dates it does charge are said as they are.
    expect(saving(june, [everyday, gala("2027-06-01")])).toEqual([
      NOW,
      "From 2 Jun 2027 to 30 Jun 2027 it takes the place of “Grand Hall — Evening” (£2,800).",
      "On Tue 1 Jun 2027 “Grand Hall — Gala” (£3,500) takes the place of this rate, because it is for fewer dates.",
    ]);
    expect(saving(june, [everyday, gala("2027-06-30")])).toEqual([
      NOW,
      "From 1 Jun 2027 to 29 Jun 2027 it takes the place of “Grand Hall — Evening” (£2,800).",
      "On Wed 30 Jun 2027 “Grand Hall — Gala” (£3,500) takes the place of this rate, because it is for fewer dates.",
    ]);
    // Two of them on one day, and no everyday rate to replace.
    expect(saving(june, [gala("2027-06-15"), gala("2027-06-15", { id: "fireworks", name: "Fireworks", amount: "200.00" })])).toEqual([
      NOW,
      "On Tue 15 Jun 2027 “Grand Hall — Gala” (£3,500) and “Fireworks” (£200) take the place of this rate, because they are for fewer dates.",
    ]);
  });

  it("says each part of the period when the replaced rate changes in the middle", () => {
    const old = rule({ id: "old", name: "Evening, old price", validTo: "2027-06-30" });
    const next = rule({ id: "next", name: "Evening, new price", amount: "3000.00", validFrom: "2027-07-01" });
    const summer = dated("2027-06-15", "2027-07-15");
    expect(saving(summer, [old, next])).toEqual([
      NOW,
      "From 15 Jun 2027 to 30 Jun 2027 it takes the place of “Evening, old price” (£2,800).",
      "From 1 Jul 2027 to 15 Jul 2027 it takes the place of “Evening, new price” (£3,000).",
    ]);
    // Dates on which nothing is replaced are not mentioned.
    expect(saving(summer, [old, { ...next, validFrom: "2027-07-05" }])).toEqual([
      NOW,
      "From 15 Jun 2027 to 30 Jun 2027 it takes the place of “Evening, old price” (£2,800).",
      "From 5 Jul 2027 to 15 Jul 2027 it takes the place of “Evening, new price” (£3,000).",
    ]);
    // A day between the two is an exception to neither.
    expect(saving(summer, [{ ...old, validTo: "2027-06-29" }, next, gala("2027-06-30")])).toEqual([
      NOW,
      "From 15 Jun 2027 to 29 Jun 2027 it takes the place of “Evening, old price” (£2,800).",
      "From 1 Jul 2027 to 15 Jul 2027 it takes the place of “Evening, new price” (£3,000).",
      "On Wed 30 Jun 2027 “Grand Hall — Gala” (£3,500) takes the place of this rate, because it is for fewer dates.",
    ]);
  });

  it("keeps an open period open, and gives no reason that is not true", () => {
    const from = rule({ id: "from", name: "Evening from 2027", amount: "3000.00", validFrom: "2027-01-01" });
    const until = rule({ id: "until", name: "Evening until 2028", amount: "2600.00", validTo: "2027-12-31" });
    expect(saving(dated("2027-01-01", null), [until])).toEqual([
      NOW, "From 1 Jan 2027 to 31 Dec 2027 it takes the place of “Evening until 2028” (£2,600).",
    ]);
    expect(saving(dated(null, "2027-12-31"), [from])).toEqual([
      NOW, "From 1 Jan 2027 to 31 Dec 2027 “Evening from 2027” (£3,000) takes the place of this rate.",
    ]);
    // With an everyday rate under both, the side that is open stays open.
    expect(saving(dated("2027-01-01", null), [everyday])).toEqual([NOW, "From 1 Jan 2027 it takes the place of “Grand Hall — Evening” (£2,800)."]);
    expect(saving(dated(null, "2027-12-31"), [everyday])).toEqual([NOW, "Until 31 Dec 2027 it takes the place of “Grand Hall — Evening” (£2,800)."]);
    expect(saving(dated("2027-01-01", null), [everyday, until])).toEqual([
      NOW,
      "From 1 Jan 2027 to 31 Dec 2027 it takes the place of “Evening until 2028” (£2,600).",
      "From 1 Jan 2028 it takes the place of “Grand Hall — Evening” (£2,800).",
    ]);
    expect(saving(dated(null, "2027-12-31"), [everyday, from])).toEqual([
      NOW,
      "Until 31 Dec 2026 it takes the place of “Grand Hall — Evening” (£2,800).",
      "From 1 Jan 2027 to 31 Dec 2027 “Evening from 2027” (£3,000) takes the place of this rate.",
    ]);
    // The last date a rate can name has no day after it.
    expect(saving(dated("2027-01-01", null), [{ ...everyday, validTo: "9999-12-31" }])).toEqual([NOW, "From 1 Jan 2027 it takes the place of “Grand Hall — Evening” (£2,800)."]);
    expect(saving(dated(null, "2027-12-31"), [{ ...everyday, validTo: "9999-12-31" }])).toEqual([NOW, "Until 31 Dec 2027 it takes the place of “Grand Hall — Evening” (£2,800)."]);
    // Neither is a rate with no first date said to be for fewer dates.
    expect(saving(dated(null, "2027-12-31"), [{ ...until, validTo: "2027-06-30" }])).toEqual([
      NOW, "Until 30 Jun 2027 “Evening until 2028” (£2,600) takes the place of this rate.",
    ]);
  });

  it("names whose adjustments it keeps when it replaces several", () => {
    const hire = rule({ id: "hire", name: "Evening hire", amount: "500.00", dayOfWeekModifiers: { saturday: 1.2 } });
    const stewards = rule({ id: "stewards", name: "Evening stewards", amount: "100.00" });
    const piano = rule({ id: "piano", name: "Evening piano", amount: "80.00", seasonalModifiers: { december: 1.1 } });
    const body = { ...june, dayOfWeekModifiers: { saturday: 1.2 } };
    expect(saving(body, [hire, stewards, piano])).toEqual([
      NOW,
      "From 1 Jun 2027 to 30 Jun 2027 it takes the place of “Evening hire” (£500), “Evening stewards” (£100) and “Evening piano” (£80).",
      "It keeps the same adjustments as “Evening hire”: Saturdays 20% more.",
      "This rate does not carry “Evening piano”'s adjustments (December 10% more).",
    ]);
    // Once for each rate, however many times it is named; and one rate alone is not named again.
    expect(saving(body, [{ ...hire, validFrom: "2027-05-02", validTo: "2027-06-30" }, { ...stewards, validFrom: "2027-04-22", validTo: "2027-06-20" }])).toEqual([
      NOW,
      "From 1 Jun 2027 to 20 Jun 2027 it takes the place of “Evening hire” (£500) and “Evening stewards” (£100).",
      "From 21 Jun 2027 to 30 Jun 2027 it takes the place of “Evening hire” (£500).",
      "It keeps the same adjustments as “Evening hire”: Saturdays 20% more.",
    ]);
    expect(saving(body, [hire, gala("2027-06-15")])).toEqual([
      NOW,
      "From 1 Jun 2027 to 30 Jun 2027 it takes the place of “Evening hire” (£500), except on the dates below.",
      "It keeps the same adjustments: Saturdays 20% more.",
      "On Tue 15 Jun 2027 “Grand Hall — Gala” (£3,500) takes the place of this rate, because it is for fewer dates.",
    ]);
    // Two rates of one name and one adjustment: the form keys each line by its words.
    expect(saving(body, [hire, { ...hire, id: "hire-again" }])).toEqual([
      NOW,
      "From 1 Jun 2027 to 30 Jun 2027 it takes the place of “Evening hire” (£500) and “Evening hire” (£500).",
      "It keeps the same adjustments as “Evening hire”: Saturdays 20% more.",
    ]);
  });

  it("says which charges of its room come beside it all the same, and what sets them apart", () => {
    const beside = (other: Partial<DeskRule>, body = june): readonly string[] => saving(body, [rule({ id: "other", name: "Evening hire", amount: "2400.00", ...other })]).slice(1);
    expect(beside({ type: "per_head", amount: "65.00" })).toEqual(["“Evening hire” (£65 a head) is charged as well: it is charged another way."]);
    expect(beside({ appliesFrom: null, appliesUntil: null })).toEqual(["“Evening hire” (£2,400) is charged as well: it is for another time of day."]);
    expect(beside({ spaceId: null })).toEqual(["“Evening hire” (£2,400) is charged as well: it is for every room."]);
    expect(beside({}, { ...june, spaceId: null })).toEqual(["“Evening hire” (£2,400) is charged as well: it is for one room."]);
    // Another way is said first, where more than one thing sets it apart.
    expect(beside({ type: "per_head", amount: "65.00", spaceId: null, appliesFrom: null, appliesUntil: null })).toEqual(["“Evening hire” (£65 a head) is charged as well: it is charged another way."]);
    // For hours of another length the estimate charges one of the two, not both; for hours that never meet there is nothing to say.
    expect(beside({ appliesUntil: "01:00:00" })).toEqual(["“Evening hire” (£2,400) is for other hours. An event that fits both is charged the one for the shorter time."]);
    expect(beside({ appliesFrom: "09:00:00", appliesUntil: "13:00:00" })).toEqual([]);
    expect(beside({ type: "per_head", appliesFrom: "09:00:00", appliesUntil: "13:00:00" })).toEqual([]);
    // Another room's, one that is not in use, and one that is on none of its dates.
    for (const other of [{ spaceId: SALOON }, { isActive: false }, { validTo: "2027-05-31" }]) expect(beside({ type: "per_hour", ...other }), JSON.stringify(other)).toEqual([]);
    // On some of its dates only, several at once, and never of a rate for every date.
    expect(beside({ type: "per_hour", amount: "300.00", validFrom: "2027-06-10" })).toEqual(["On some of its dates “Evening hire” (£300 an hour) is charged as well: it is charged another way."]);
    const dinner = rule({ id: "dinner", name: "Dinner", type: "per_head", amount: "65.00" });
    const staff = rule({ id: "staff", name: "Staff", type: "per_hour", amount: "20.00" });
    expect(saving(june, [dinner, staff]).slice(1)).toEqual(["“Dinner” (£65 a head) and “Staff” (£20 an hour) are charged as well: they are charged another way."]);
    expect(saving(dated(null, null), [dinner, staff])).toEqual([NOW]);
  });

  const galas = (count: number): readonly DeskRule[] =>
    Array.from({ length: count }, (_, index) => gala(`2027-06-${String(2 + index * 2).padStart(2, "0")}`));

  it("says five of many, then counts the rest", () => {
    const month = "From 1 Jun 2027 to 30 Jun 2027 it takes the place of “Grand Hall — Evening” (£2,800), except on the dates below.";
    const each = ["Wed 2", "Fri 4", "Sun 6", "Tue 8", "Thu 10", "Sat 12"]
      .map((day) => `On ${day} Jun 2027 “Grand Hall — Gala” (£3,500) takes the place of this rate, because it is for fewer dates.`);
    expect(saving(june, [everyday, ...galas(6)])).toEqual([NOW, month, ...each]);
    expect(saving(june, [everyday, ...galas(7)])).toEqual([
      NOW, month, ...each.slice(0, 5), "On 2 more dates or spans of dates another rate takes the place of this one.",
    ]);
  });

  // -------------------------------------------------------------------------
  // The proof. What the stretches and the sentences say of each day is held
  // against the rule that charges (standingRates), asked about that day alone,
  // with the new rate, and without it and those charged beside it.
  // -------------------------------------------------------------------------

  interface OneDay { readonly day: string; readonly takes: readonly string[]; readonly gives: readonly string[] }

  const FIRST = Date.UTC(2027, 2, 1);
  /** The day so many days after 1 March 2027; the clocks change on the 28th. */
  const dayAt = (index: number): string => new Date(FIRST + index * 86_400_000).toISOString().slice(0, 10);
  const holds = (from: string | null | undefined, to: string | null | undefined, day: string): boolean =>
    (from ?? "0000-00-00") <= day && day <= (to ?? "9999-99-99");
  const fieldsOf = (rate: DeskRule | CreatePricingRuleInput) => ({
    id: "id" in rate ? rate.id : "this one", spaceId: rate.spaceId ?? null, type: rate.type, appliesFrom: rate.appliesFrom ?? null, appliesUntil: rate.appliesUntil ?? null,
    validFrom: rate.validFrom ?? null, validTo: rate.validTo ?? null,
  });

  /** What the rule that charges says of one day, and of nothing but that day. */
  function charged(body: CreatePricingRuleInput, others: readonly DeskRule[], day: string): OneDay {
    const own = fieldsOf(body);
    const valid = others.filter((rate) => rate.isActive && holds(rate.validFrom, rate.validTo, day)).map(fieldsOf);
    const together = standingRates([own, ...valid]);
    const stands = together.includes(own);
    // Without the new rate, and without those charged beside it.
    const without = standingRates(valid.filter((rate) => standingRates([own, rate]).length < 2));
    return {
      day,
      takes: stands ? without.filter((rate) => !together.includes(rate)).map((rate) => rate.id) : [],
      gives: stands ? [] : together.filter((rate) => !standingRates([own, rate]).includes(own)).map((rate) => rate.id),
    };
  }

  /** The same day as the stretches say it, when exactly one of them covers it. */
  function stretched(stretches: ReturnType<typeof rateStretches>, day: string): OneDay | string {
    const [stretch, ...more] = stretches.filter(({ from, to }) => holds(from, to, day));
    if (stretch === undefined || more.length > 0) return `${day} is in ${String(more.length + (stretch === undefined ? 0 : 1))} stretches`;
    return { day, takes: stretch.takesPlaceOf.map((rate) => rate.id), gives: stretch.givesWayTo.map((rate) => rate.id) };
  }

  /** A line's own dates and the rates it names, read back out of its words. */
  function readBack(line: string): { readonly from: string; readonly to: string; readonly names: readonly string[] } {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const when = line.slice(0, line.search(/ it takes| “/u));
    const dates = [...when.matchAll(/(\d+) (\w{3}) (\d{4})/gu)].map(([, day = "", month = "", year = ""]) =>
      `${year}-${String(months.indexOf(month) + 1).padStart(2, "0")}-${day.padStart(2, "0")}`);
    const [one = "", other] = dates;
    const open = when.startsWith("On ") ? one : "9999-99-99";
    return {
      from: when.startsWith("Until ") ? "0000-00-00" : one, to: when.startsWith("Until ") ? one : other ?? open,
      names: [...line.matchAll(/“([^”]*)”/gu)].map(([, name = ""]) => name),
    };
  }

  /** The same day as the sentences say it. */
  function said(lines: readonly string[], day: string): OneDay {
    const covering = lines.filter((line) => / takes? the place of /u.test(line) && !/ more dates or /u.test(line))
      .map((line) => ({ line, ...readBack(line) })).filter(({ from, to }) => holds(from, to, day));
    const gives = covering.filter(({ line }) => / the place of this rate/u.test(line));
    const takes = covering.filter((one) => !gives.includes(one));
    // A period with exceptions says so, and only a day said below it is one.
    const except = takes.every(({ line }) => line.endsWith(", except on the dates below."));
    return { day, takes: gives.length > 0 && except ? [] : takes.flatMap(({ names }) => names), gives: gives.flatMap(({ names }) => names) };
  }

  /** Holds a price list against the rule that charges, day by day; true when
   *  the new rate replaces a rate on some of its dates and gives way on others. */
  function agrees(what: string, body: CreatePricingRuleInput, others: readonly DeskRule[], indexes: readonly number[]): boolean {
    const days = indexes.map(dayAt).filter((day) => holds(body.validFrom, body.validTo, day));
    expect(days.length, what).toBeGreaterThan(0);
    const right = days.map((day) => charged(body, others, day));
    const stretches = rateStretches(body, others);
    expect(days.map((day) => stretched(stretches, day)), what).toEqual(right);
    expect([stretches[0]?.from, stretches[stretches.length - 1]?.to], what).toEqual([body.validFrom, body.validTo]);
    const held = stretches.map(({ takesPlaceOf, givesWayTo }) => JSON.stringify([takesPlaceOf, givesWayTo].map((rates) => rates.map((rate) => rate.id))));
    expect(held.filter((rates, index) => rates === held[index - 1]), `${what}: neighbours alike`).toEqual([]);

    const lines = saving(body, others);
    expect(new Set(lines).size, what).toBe(lines.length);
    const mixed = right.some(({ takes }) => takes.length > 0) && right.some(({ gives }) => gives.length > 0);
    if (lines.some((line) => / more dates or /u.test(line))) return mixed;
    // "Except on the dates below" is said of a period that has some, and of no other.
    const excepted = lines.filter((line) => / it takes the place of /u.test(line)).map((line) => ({ line, ...readBack(line) }))
      .filter(({ line, from, to }) => line.endsWith(", except on the dates below.") !== right.some(({ day, gives }) => gives.length > 0 && holds(from, to, day)));
    expect(excepted, what).toEqual([]);
    const names = new Map(others.map((rate) => [rate.id, rate.name]));
    const named = (ids: readonly string[]): readonly string[] => ids.map((id) => names.get(id) ?? id);
    expect(days.map((day) => said(lines, day)), `${what}, in words`).toEqual(right.map(({ day, takes, gives }) => ({ day, takes: named(takes), gives: named(gives) })));
    return mixed;
  }

  /** Whole numbers from 0 up to `below`, the same ones each time for a seed (mulberry32). */
  function numbers(seed: number): (below: number) => number {
    let state = seed;
    return (below) => {
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * below);
    };
  }

  it("agrees with the rule that charges, day by day", () => {
    const year = Array.from({ length: 700 }, (_, index) => index - 150);
    const until = rule({ id: "until", name: "Until", validTo: "2027-12-31" });
    const from = rule({ id: "from", name: "From", validFrom: "2027-01-01" });
    const may = rule({ id: "may", name: "Into June", validFrom: "2027-05-15", validTo: "2027-06-13" });
    agrees("two everyday rates", june, [everyday, { ...everyday, id: "second", name: "Second" }], year);
    for (const date of ["2027-06-01", "2027-06-15", "2027-06-30"]) agrees(`a gala on ${date}`, june, [everyday, gala(date)], year);
    agrees("a change in the middle", dated("2027-06-15", "2027-07-15"), [{ ...until, validTo: "2027-06-30" }, { ...from, validFrom: "2027-07-01" }], year);
    agrees("open to the right", dated("2027-01-01", null), [everyday, until], year);
    agrees("open to the left", dated(null, "2027-12-31"), [everyday, from], year);
    agrees("as many dates, half of them shared", june, [everyday, may], year);
    agrees("a rate already replaced", dated("2027-06-07", "2027-06-13"), [everyday, { ...may, validFrom: "2027-06-01", validTo: "2027-06-30" }], year);
    agrees("seven galas", june, [everyday, ...galas(7)], year);

    const span = Array.from({ length: 110 }, (_, index) => index - 10);
    let mixed = 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const below = numbers(seed);
      const pick = <T>(...choices: readonly [T, ...T[]]): T => choices[below(choices.length)] ?? choices[0];
      const dates = (kind: "day" | "few" | "month" | "from" | "until" | "every"): { readonly validFrom: string | null; readonly validTo: string | null } => {
        const start = below(60);
        if (kind === "every") return { validFrom: null, validTo: null };
        if (kind === "from") return { validFrom: dayAt(start), validTo: null };
        if (kind === "until") return { validFrom: null, validTo: dayAt(start) };
        const length = kind === "day" ? 1 : kind === "few" ? pick(3, 5) : pick(28, 30);
        return { validFrom: dayAt(start), validTo: dayAt(start + length - 1) };
      };
      // Mostly one room, one time and one way of charging, so that the rates meet.
      const place = () => ({
        spaceId: pick(HALL, HALL, HALL, HALL, HALL, SALOON), type: pick("flat_rate", "flat_rate", "flat_rate", "flat_rate", "flat_rate", "per_head"),
        ...(below(6) === 0 ? { appliesFrom: "09:00:00", appliesUntil: "13:00:00" }
          : pick({ appliesFrom: "19:00:00", appliesUntil: "00:30:00" }, { appliesFrom: "19:00", appliesUntil: "00:30" })),
      } as const);
      const others = Array.from({ length: 1 + Math.max(below(8), below(8)) }, (_, index) => rule({
        id: `rate-${String(index)}`, name: `Rate ${String(index)}`, ...place(), isActive: below(7) > 0,
        ...dates(pick("day", "day", "few", "few", "month", "from", "until", "every", "every")),
      }));
      const { validFrom, validTo } = dates(pick("day", "few", "month", "month", "month", "from", "until"));
      if (agrees(`seed ${String(seed)}`, dated(validFrom, validTo, below(6) === 0 ? place() : {}), others, span)) mixed += 1;
    }
    // The lists are worth asking about: in many, the new rate replaces some and gives way to others.
    expect(mixed).toBeGreaterThan(40);
  });
});

describe("a dated rate that says which charge it is for", () => {
  const NOW = "Quotes made from now, and enquiry estimates, can use this rate. Quotes already made are unchanged.";
  const HIRE = "cccccccc-0000-4000-8000-000000000001";
  const CLEANING = "cccccccc-0000-4000-8000-000000000002";
  const JUNE = "cccccccc-0000-4000-8000-000000000003";
  const hire = rule({ id: HIRE, name: "Evening hire", amount: "2400.00", replaces: null });
  const cleaning = rule({ id: CLEANING, name: "Evening cleaning", amount: "300.00", replaces: null });
  const forIt = (ruleId: string) => ({ kind: "rate" as const, ruleId });
  function dated(validFrom: string | null, validTo: string | null, replaces: CreatePricingRuleInput["replaces"]): CreatePricingRuleInput {
    return { name: "Evening hire, Hogmanay", type: "flat_rate", amount: 4000, spaceId: HALL, appliesFrom: "19:00", appliesUntil: "00:30", validFrom, validTo, isActive: true, replaces };
  }
  const saving = (body: CreatePricingRuleInput, others: readonly DeskRule[], ruleId?: string): readonly string[] =>
    consequenceWords({ mode: "create", original: null, body, currency: "GBP", today: TODAY, others, ruleId });

  it("misses its charge where that has gone from the list, and where it is no longer one it could be for", () => {
    const own = specificityOf(dated("2027-12-31", "2027-12-31", forIt(HIRE)));
    const gone = (others: readonly DeskRule[]): boolean => chargeIsGone(own, listedRates(others));
    expect(gone([hire, cleaning])).toBe(false);
    expect(gone([cleaning])).toBe(true);
    expect(gone([{ ...hire, spaceId: SALOON }, cleaning])).toBe(true);
    // Changed to that one night itself: it is for no more dates than the rate that would stand in for it.
    expect(gone([{ ...hire, validFrom: "2027-12-31", validTo: "2027-12-31" }])).toBe(true);
  });

  it("says the one it takes the place of, and that the others are charged as well", () => {
    const hogmanay = (replaces: CreatePricingRuleInput["replaces"]): readonly string[] => saving(dated("2027-12-31", "2027-12-31", replaces), [hire, cleaning]);
    expect(hogmanay(forIt(HIRE))).toEqual([
      NOW, "On Fri 31 Dec 2027 it takes the place of “Evening hire” (£2,400).", "“Evening cleaning” (£300) is charged as well.",
    ]);
    expect(hogmanay({ kind: "none" })).toEqual([
      NOW, "It takes no charge's place: it is added on its dates.", "“Evening hire” (£2,400) and “Evening cleaning” (£300) are charged as well.",
    ]);
    // Nobody has said: word for word what it said before the question.
    expect(hogmanay(null)).toEqual([NOW, "On Fri 31 Dec 2027 it takes the place of “Evening hire” (£2,400) and “Evening cleaning” (£300)."]);
    // Not offered, it takes no place and is added to nothing.
    expect(saving({ ...dated("2027-12-31", "2027-12-31", { kind: "none" }), isActive: false }, [hire, cleaning])).toHaveLength(1);
  });

  it("says where another rate stands beside it on some of its dates only, and where one takes its own place", () => {
    const june = rule({ id: JUNE, name: "June cleaning", amount: "200.00", validFrom: "2027-06-10", validTo: "2027-06-12", replaces: forIt(CLEANING) });
    const gala = rule({ id: "cccccccc-0000-4000-8000-000000000004", name: "Gala hire", amount: "3500.00", validFrom: "2027-06-15", validTo: "2027-06-15", replaces: forIt(HIRE) });
    expect(saving(dated("2027-06-01", "2027-06-30", forIt(HIRE)), [hire, cleaning, june, gala])).toEqual([
      NOW,
      "From 1 Jun 2027 to 30 Jun 2027 it takes the place of “Evening hire” (£2,400), except on the dates below.",
      "On some of its dates “Evening cleaning” (£300) is charged as well.",
      "On Tue 15 Jun 2027 “Gala hire” (£3,500) takes the place of this rate, because it is for fewer dates.",
      "“June cleaning” (£200, 10 Jun 2027 to 12 Jun 2027) is charged as well as this rate: it takes the place of “Evening cleaning”, not of this one.",
      "If it should take the place of this rate, open it and say so.",
    ]);
    // Of one that nobody has said, the added rate gives way too.
    expect(saving(dated("2027-06-01", "2027-06-30", { kind: "none" }), [hire, { ...gala, replaces: null }])).toEqual([
      NOW,
      "It takes no charge's place: it is added on its dates, except on the dates below.",
      "“Evening hire” (£2,400) is charged as well.",
      "On Tue 15 Jun 2027 “Gala hire” (£3,500) takes the place of this rate, because it is for fewer dates.",
    ]);
  });

  it("says on which dates the charge it was made for is not on the list, and what it takes the place of there", () => {
    const old = { ...hire, validTo: "2027-12-31", replaces: { kind: "none" as const } };
    const next = rule({ id: JUNE, name: "Evening hire 2028", amount: "2600.00", validFrom: "2028-01-01", replaces: { kind: "none" } });
    expect(saving(dated("2027-12-30", "2028-01-02", forIt(HIRE)), [old, next, cleaning])).toEqual([
      NOW,
      "From 30 Dec 2027 to 31 Dec 2027 it takes the place of “Evening hire” (£2,400).",
      "From 1 Jan 2028 to 2 Jan 2028 it takes the place of “Evening hire 2028” (£2,600) and “Evening cleaning” (£300), because the charge it was made for is not on the list then.",
      "On some of its dates “Evening cleaning” (£300) is charged as well.",
    ]);
    // Paused counts as not there, as it does where the rates are charged.
    expect(saving(dated("2027-12-30", "2027-12-31", forIt(HIRE)), [{ ...hire, isActive: false }, cleaning])).toEqual([
      NOW, "From 30 Dec 2027 to 31 Dec 2027 it takes the place of “Evening cleaning” (£300), because the charge it was made for is not on the list then.",
    ]);
  });

  it("says of a charge for every date which rates told before it came are charged on top of it", () => {
    const told = (replaces: CreatePricingRuleInput["replaces"], id = JUNE, night = "2027-12-31"): DeskRule =>
      rule({ id, name: `Hire, ${night}`, amount: "4000.00", validFrom: night, validTo: night, replaces });
    const everyDate = (others: readonly DeskRule[]): readonly string[] => saving({ ...dated(null, null, null), name: "Evening hire" }, others).slice(1);
    const NEXT = "If it should take the place of this rate, open it and say so.";
    expect(everyDate([cleaning, told(forIt(CLEANING))])).toEqual([
      "“Hire, 2027-12-31” (£4,000, 31 Dec 2027 only) is charged as well as this rate: it takes the place of “Evening cleaning”, not of this one.", NEXT,
    ]);
    expect(everyDate([cleaning, told({ kind: "none" })])).toEqual([
      "“Hire, 2027-12-31” (£4,000, 31 Dec 2027 only) is charged as well as this rate: it takes no charge's place.", NEXT,
    ]);
    // One that nobody has told is not added to it: it takes this rate's place too, and that is said.
    expect(everyDate([cleaning, told(null)])).toEqual([
      "“Hire, 2027-12-31” (£4,000, 31 Dec 2027 only) takes the place of this rate on its dates: nobody has said which charge it is for.",
      "If this rate should be charged then too, open that one and say which charge it is for.",
    ]);
    // Past, not in use, or of another room.
    expect(everyDate([cleaning, told({ kind: "none" }, JUNE, "2027-02-28")])).toEqual([]);
    expect(everyDate([cleaning, { ...told({ kind: "none" }), isActive: false }])).toEqual([]);
    expect(everyDate([cleaning, { ...told({ kind: "none" }), spaceId: SALOON }])).toEqual([]);
    // Several of which the same is so are one sentence: four of them are named, and how many more there are.
    const nights = (count: number): readonly DeskRule[] => Array.from({ length: count }, (_, index) => told({ kind: "none" }, `night-${String(index)}`, `2027-06-0${String(index + 1)}`));
    const four = [1, 2, 3, 4].map((day) => `“Hire, 2027-06-0${String(day)}” (${String(day)} Jun 2027 only)`);
    const OPEN = "If one of them should take the place of this rate, open that one and say so.";
    expect(everyDate([cleaning, ...nights(4)])).toEqual([`${four.slice(0, 3).join(", ")} and ${four[3] ?? ""} are charged as well as this rate: they take no charge's place.`, OPEN]);
    expect(everyDate([cleaning, ...nights(8)])).toEqual([`${four.join(", ")} and 4 more are charged as well as this rate: they take no charge's place.`, OPEN]);
    // Those made for another charge are a sentence of their own.
    expect(everyDate([cleaning, ...nights(1), told(forIt(CLEANING))])).toEqual([
      "“Hire, 2027-06-01” (£4,000, 1 Jun 2027 only) is charged as well as this rate: it takes no charge's place.",
      "“Hire, 2027-12-31” (£4,000, 31 Dec 2027 only) is charged as well as this rate: it takes the place of “Evening cleaning”, not of this one.", OPEN,
    ]);
    // With this charge on the list for a part of a rate's dates only.
    expect(saving({ ...dated("2027-07-01", null, { kind: "none" }), name: "Evening hire" }, [{ ...told({ kind: "none" }), validFrom: "2027-06-01" }]).slice(2)).toEqual([
      "“Hire, 2027-12-31” (£4,000, 1 Jun 2027 to 31 Dec 2027) is charged as well as this rate on some of its dates: it takes no charge's place.", NEXT,
    ]);
    // Offered again, it is asked the same; while it is not offered it is on no quote.
    expect(saving({ ...dated(null, null, null), isActive: false }, [cleaning, told({ kind: "none" })])).toHaveLength(1);
  });

  it("says what it keeps off besides the charge it names, and that only until somebody has told the rate in the way", () => {
    const year = (name: string, id: string, replaces: CreatePricingRuleInput["replaces"] = null): DeskRule => rule({ id, name, amount: name === "Evening hire 2027" ? "2400.00" : "300.00", validFrom: "2027-01-01", validTo: "2027-12-31", replaces });
    const hire27 = year("Evening hire 2027", JUNE);
    const evening = (others: readonly DeskRule[], replaces = forIt(JUNE)): readonly string[] => saving(dated("2027-12-31", "2027-12-31", replaces), others).slice(1);
    expect(evening([cleaning, hire27])).toEqual([
      "On Fri 31 Dec 2027 it takes the place of “Evening hire 2027” (£2,400).",
      "“Evening hire 2027” keeps “Evening cleaning” (£300) off these dates, and this rate with it.",
      "Say in “Evening hire 2027” which charge it is for.",
    ]);
    expect(evening([cleaning, { ...hire27, replaces: { kind: "none" } }])).toEqual([
      "On Fri 31 Dec 2027 it takes the place of “Evening hire 2027” (£2,400).", "“Evening cleaning” (£300) is charged as well.",
    ]);
    // Beside the charge it names stands another of which nobody has said: it stays, and both of them keep the everyday rate off.
    expect(evening([{ ...hire, amount: "2600.00" }, hire27, year("Evening cleaning 2027", "cccccccc-0000-4000-8000-000000000005")])).toEqual([
      "On Fri 31 Dec 2027 it takes the place of “Evening hire 2027” (£2,400).",
      "“Evening cleaning 2027” (£300) is charged as well.",
      "“Evening hire 2027” keeps “Evening hire” (£2,600) off these dates, and this rate with it.",
      "Say in “Evening hire 2027” which charge it is for.",
    ]);
    // It names the charge whose place the two have.
    expect(evening([hire, hire27, year("Evening cleaning 2027", "cccccccc-0000-4000-8000-000000000005")], forIt(HIRE))).toEqual([
      "On Fri 31 Dec 2027 it takes the place of “Evening hire 2027” (£2,400) and “Evening cleaning 2027” (£300).",
      "This rate keeps “Evening hire 2027” (£2,400) and “Evening cleaning 2027” (£300) off these dates too.",
      "Say in “Evening hire 2027” and “Evening cleaning 2027” which charge each of them is for.",
    ]);
  });

  it("knows the rates made for the one being changed", () => {
    const june = dated("2027-06-01", "2027-06-30", forIt(HIRE));
    const gala = rule({ id: "cccccccc-0000-4000-8000-000000000004", name: "Gala hire", amount: "3500.00", validFrom: "2027-06-15", validTo: "2027-06-15", replaces: forIt(JUNE) });
    expect(saving(june, [hire, cleaning, gala], JUNE)).toEqual([
      NOW,
      "From 1 Jun 2027 to 30 Jun 2027 it takes the place of “Evening hire” (£2,400), except on the dates below.",
      "“Evening cleaning” (£300) is charged as well.",
      "On Tue 15 Jun 2027 “Gala hire” (£3,500) takes the place of this rate, because it is for fewer dates.",
    ]);
  });

  // -------------------------------------------------------------------------
  // The proof, by random price lists of all three kinds. What is charged on a
  // day is worked out here as it was decided, place by place, and not by the
  // shared rule; each sentence is then held against every day it speaks of,
  // and every rate charged beside the new one has to be named.
  // -------------------------------------------------------------------------

  interface Held { readonly id: string; readonly from: number; readonly to: number; readonly replaces: CreatePricingRuleInput["replaces"] }
  const FIRST = Date.UTC(2027, 2, 1);
  const dayAt = (index: number): string => new Date(FIRST + index * 86_400_000).toISOString().slice(0, 10);
  const EVER = 100_000;

  /** Who has a place on the quote, and everybody who had it before, one after the other. */
  interface Holder { readonly id: string; readonly had: ReadonlySet<string> }

  function chargedOn(list: readonly Held[], day: number): ReadonlySet<string> {
    const days = ({ from, to }: Held): number => to - from;
    const there = list.filter(({ from, to }) => from <= day && day <= to).sort((one, other) => days(other) - days(one));
    let places: readonly (readonly Holder[])[] = [];
    for (const span of new Set(there.map(days))) {
      const wider = there.filter((rate) => days(rate) > span);
      const come = there.filter((rate) => days(rate) === span).map(({ id, replaces }) => {
        const said = replaces ?? null;
        const named = said?.kind === "rate" ? wider.find((rate) => rate.id === said.ruleId)?.id : undefined;
        const added = said?.kind === "none" || wider.length === 0;
        const has = places.some((place) => place.some((holder) => holder.id === named));
        const takesFrom = (holder: Holder): boolean => !added && (named === undefined || holder.id === named || (!has && holder.had.has(named)));
        return { id, added, takesFrom };
      });
      places = [
        ...places.map((place) => [
          ...place.filter((holder) => !come.some(({ takesFrom }) => takesFrom(holder))),
          ...come.flatMap(({ id, takesFrom }) => {
            const from = place.filter(takesFrom);
            return from.length === 0 ? [] : [{ id, had: new Set(from.flatMap((holder) => [holder.id, ...holder.had])) }];
          }),
        ]),
        ...come.filter(({ added }) => added).map(({ id }) => [{ id, had: new Set<string>() }]),
      ];
    }
    return new Set(places.flat().map(({ id }) => id));
  }

  it("holds on every day of random price lists", () => {
    let seed = 20_270_301;
    const below = (limit: number): number => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
      return Math.floor((seed / 0x80000000) * limit);
    };
    const DAYS = 40;
    let gone = 0;
    let beside = 0;
    let arrived = 0;
    for (let round = 0; round < 300; round += 1) {
      const held: Held[] = [];
      const others: DeskRule[] = [];
      const say = (days: number): CreatePricingRuleInput["replaces"] => {
        const kind = below(4);
        const wider = held.filter(({ from, to }) => to - from > days);
        const named = wider[below(Math.max(1, wider.length))];
        return kind === 0 ? null : kind === 1 || named === undefined ? { kind: "none" } : forIt(named.id);
      };
      const span = (): { readonly from: number; readonly to: number } => {
        const kind = below(5);
        const start = below(DAYS);
        if (kind === 0) return { from: -EVER, to: EVER };
        if (kind === 1) return { from: -EVER, to: start };
        return { from: start, to: Math.min(DAYS - 1, start + [0, 2, 9, 20][below(4)]!) };
      };
      const asDates = ({ from, to }: { readonly from: number; readonly to: number }) =>
        ({ validFrom: from === -EVER ? null : dayAt(from), validTo: to === EVER ? null : dayAt(to) });
      for (let index = 0; index < 2 + below(5); index += 1) {
        const dates = span();
        const id = `cccccccc-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`;
        const replaces = dates.from === -EVER && dates.to === EVER ? null : say(dates.to - dates.from);
        held.push({ id, ...dates, replaces });
        others.push(rule({ id, name: `Rate ${String(index)}`, ...asDates(dates), replaces }));
      }
      const start = below(DAYS - 12);
      const own = { from: start, to: start + [0, 2, 6, 11][below(4)]! };
      const replaces = say(own.to - own.from) ?? { kind: "none" as const };
      const lines = saving(dated(dayAt(own.from), dayAt(own.to), replaces), others);
      const named = (line: string): readonly string[] => [...line.matchAll(/“([^”]*)”/gu)].map(([, name = ""]) => others.find((rate) => rate.name === name)?.id ?? name);
      const holds = (line: string, day: string): boolean => {
        const dates = [...line.slice(0, line.search(/ it takes| “/u)).matchAll(/(\d+) (\w{3}) (\d{4})/gu)]
          .map(([, date = "", month = "", year = ""]) => new Date(`${date} ${month} ${year} 12:00 UTC`).toISOString().slice(0, 10));
        return (dates[0] ?? "") <= day && day <= (dates[1] ?? dates[0] ?? "");
      };
      const TOLD = / (?:is|are) charged as well as this rate/u;
      /** The rates that lines of this kind speak of; the charge that they were made for comes after them. */
      const besideThis = (all: readonly string[]): readonly string[] => all.filter((line) => TOLD.test(line)).flatMap((line) => named(line.slice(0, line.search(TOLD)))).sort();
      const told = besideThis(lines);
      const takes = lines.filter((line) => / it takes the place of /u.test(line) && !TOLD.test(line));
      const gives = lines.filter((line) => / the place of this rate/u.test(line) && !line.startsWith("If "));
      const always = lines.filter((line) => /^“.* charged as well\.$/u.test(line)).flatMap(named);
      const sometimes = lines.filter((line) => line.startsWith("On some of its dates")).flatMap(named);
      if (lines.some((line) => / more dates or | and \d+ more /u.test(line))) continue;
      const what = `round ${String(round)}: ${lines.join(" / ")}`;
      const seen = new Map<string, number>();
      let charged = 0;
      for (let day = own.from; day <= own.to; day += 1) {
        const date = dayAt(day);
        const now = chargedOn([...held, { id: "own", ...own, replaces }], day);
        const before = chargedOn(held, day);
        const givesWay = gives.filter((line) => holds(line, date)).flatMap(named);
        expect(givesWay.length === 0, `${what}, ${date}`).toBe(now.has("own"));
        for (const id of givesWay) expect(now.has(id), `${what}, ${date}`).toBe(true);
        if (!now.has("own")) continue;
        charged += 1;
        const covering = takes.filter((line) => holds(line, date));
        const placeOf = covering.flatMap(named);
        for (const id of placeOf) expect(now.has(id), `${what}, ${date}: still charged`).toBe(false);
        for (const id of before) if (!now.has(id)) expect(placeOf, `${what}, ${date}: not said`).toContain(id);
        const missing = replaces.kind === "rate" && !held.some(({ id, from, to }) => id === replaces.ruleId && from <= day && day <= to);
        for (const line of covering) expect(line.includes("because the charge it was made for is not on the list then"), `${what}, ${date}`).toBe(missing);
        if (missing && covering.length > 0) gone += 1;
        for (const id of now) if (id !== "own") seen.set(id, (seen.get(id) ?? 0) + 1);
      }
      // Those for fewer dates that were told something else have a line each.
      const toldOf = (days: number): ReadonlySet<string> => new Set(held.filter((rate) => rate.replaces !== null && rate.to - rate.from < days).map(({ id }) => id));
      const apart = toldOf(own.to - own.from);
      expect([...seen.keys()].filter((id) => apart.has(id)).sort(), what).toEqual(told);
      expect([...seen].filter(([id, days]) => days === charged && !apart.has(id)).map(([id]) => id).sort(), what).toEqual([...always].sort());
      expect([...seen].filter(([id, days]) => days < charged && !apart.has(id)).map(([id]) => id).sort(), what).toEqual([...sometimes].sort());
      beside += seen.size;

      // A charge for every date, put on the same list: whatever is charged on top of it from today on is named.
      const ever = { from: -EVER, to: EVER };
      const said = saving(dated(null, null, null), others);
      if (said.some((line) => / and \d+ more /u.test(line))) continue;
      const onTop = new Set<string>();
      for (let day = 0; day <= DAYS; day += 1) {
        const now = chargedOn([...held, { id: "own", ...ever, replaces: null }], day);
        if (now.has("own")) for (const id of now) if (toldOf(ever.to - ever.from).has(id)) onTop.add(id);
      }
      expect(besideThis(said), `round ${String(round)}, for every date: ${said.join(" / ")}`).toEqual([...onTop].sort());
      arrived += onTop.size;
    }
    // The lists are worth asking about.
    expect(gone).toBeGreaterThan(30);
    expect(beside).toBeGreaterThan(200);
    expect(arrived).toBeGreaterThan(200);
  });

  it("goes with a change only when it was changed, and is known again as this person's own", () => {
    const said = rule({ validFrom: "2027-12-31", validTo: "2027-12-31", replaces: forIt(HIRE) });
    const original = draftOf(said);
    expect(original.replaces).toBe(HIRE);
    const change = (patch: Partial<typeof original>) => {
      const draft = { ...original, ...patch };
      const reading = readDraft(draft);
      if (!reading.ok) throw new Error(reading.problem);
      return changeOf(original, reading.body, draft);
    };
    expect(change({ amount: "4100" })).toEqual({ amount: 4100 });
    expect(change({ replaces: CLEANING })).toEqual({ replaces: forIt(CLEANING) });
    expect(change({ replaces: "none" })).toEqual({ replaces: { kind: "none" } });
    expect(change({ replaces: "" })).toEqual({ replaces: null });
    // A rate of which nobody has said, and one from a server that cannot be told, send nothing of it.
    for (const replaces of [null, undefined]) {
      const reading = readDraft(draftOf(rule({ replaces })));
      expect(reading.ok && "replaces" in reading.body).toBe(false);
    }
    // What was in front of the person goes with it, and their own earlier press is no colleague's.
    expect(seenOf(said, { replaces: { kind: "none" } })).toMatchObject({ replaces: forIt(HIRE) });
    expect(putThereByOwn(said, ["replaces"], [{ replaces: forIt(HIRE) }])).toBe(true);
    expect(putThereByOwn(said, ["replaces"], [{ replaces: forIt(CLEANING) }, { amount: 4000 }])).toBe(false);
    expect(putThereByOwn(rule({ replaces: null }), ["replaces"], [{ replaces: null }])).toBe(true);
  });

  it("is said of a suggestion's rate from the first: the rate it was made from", () => {
    expect(draftFromAdvice(item(), rule({ replaces: null })).draft.replaces).toBe(rule().id);
    // A server from before cannot be told, and a change to the rate itself says nothing new.
    expect(draftFromAdvice(item(), rule()).draft.replaces).toBe("");
    expect(draftFromAdvice(item({ accept: "edit" }), rule({ replaces: { kind: "none" } })).draft.replaces).toBe("none");
  });

  it("says before a charge is retired which rates were made for it", () => {
    const words = "“Evening hire” leaves the price list. Quotes made from now cannot use it; quotes already made keep it. You can bring it back from Retired.";
    expect(retireWords(hire, [{ name: "Hogmanay" }])).toBe(`${words} “Hogmanay” was made for it: the list will ask which charge that one is for now.`);
    expect(retireWords(hire, [{ name: "Hogmanay" }, { name: "Burns Night" }, { name: "Gala" }]))
      .toBe(`${words} “Hogmanay”, “Burns Night” and “Gala” were made for it: the list will ask which charge they are for now.`);
    // And what goes with the charge until then, by name and price.
    const cleaning = rule({ id: CLEANING, name: "Evening cleaning", amount: "300.00" });
    expect(retireWords(hire, [{ name: "Hogmanay" }], [cleaning])).toContain("for now. Until somebody says, it keeps “Evening cleaning” (£300) off its dates.");
    expect(retireWords(hire, [{ name: "Hogmanay" }, { name: "Gala" }], [cleaning])).toContain("for now. Until somebody says, they keep “Evening cleaning” (£300) off their dates.");
  });
});

describe("suggestions", () => {
  it("read as a revenue manager would say them", () => {
    expect(adviceHeadline(item())).toBe("Raise to about £3,150");
    expect(adviceHeadline(item({ kind: "lower", suggestedMinor: 250_000 }))).toBe("Lower to about £2,500");
    expect(adviceHeadline(item({ kind: "too_little_history", suggestedMinor: null, lowMinor: null, highMinor: null }))).toBe("Too little history to suggest a change");
    expect(rangeWords(item())).toBe("£3,000–£3,350");
    expect(rangeWords(item({ lowMinor: null }))).toBeNull();
    expect(recordsWords(10)).toBe("Rests on 10 records from the venue's own book.");
    expect(leadWords(238)).toBe("in 8 months");
    expect(leadWords(20)).toBe("in 3 weeks");
    expect(leadWords(1)).toBe("tomorrow");
  });

  it("open a rate for that date, filled in for a person to check and save", () => {
    const opened = draftFromAdvice(item(), rule());
    expect(opened.mode).toBe("create");
    expect(opened.draft).toMatchObject({ name: "Grand Hall — Evening, 12 Jun 2027", amount: "3150", validFrom: "2027-06-12", validTo: "2027-06-12", from: "19:00", until: "00:30", spaceId: HALL });
    const own = draftFromAdvice(item({ accept: "edit" }), rule({ validFrom: "2027-06-12", validTo: "2027-06-12" }));
    expect(own).toMatchObject({ mode: "edit", draft: { amount: "3150", validFrom: "2027-06-12" } });
  });

  it("keep the day and month adjustments of the rate a dated rate is based on, so a raise is not a cut", () => {
    // Saturdays already cost 20% more on the everyday rate. A rate for one
    // Saturday that dropped that adjustment would charge £3,150 where the
    // venue charges £3,360 today, the opposite of the suggestion.
    const everyday = rule({ dayOfWeekModifiers: { saturday: 1.2 }, seasonalModifiers: { december: 1.1, june: 1 } });
    expect(adjustmentWords(everyday)).toBe("Saturdays 20% more, December 10% more");
    expect(adjustmentWords(rule())).toBeNull();

    const opened = draftFromAdvice(item(), everyday);
    const reading = readDraft(opened.draft);
    if (!reading.ok) throw new Error(reading.problem);
    expect(reading.body).toMatchObject({ amount: 3150, dayOfWeekModifiers: { saturday: 1.2 }, seasonalModifiers: { december: 1.1, june: 1 } });
    expect(consequenceWords({ mode: "create", original: null, body: reading.body, currency: "GBP", today: TODAY, others: [everyday] })).toEqual([
      "Quotes made from now, and enquiry estimates, can use this rate. Quotes already made are unchanged.",
      "On Sat 12 Jun 2027 it takes the place of “Grand Hall — Evening” (£2,800).",
      "It keeps the same adjustments: Saturdays 20% more, December 10% more.",
    ]);

    // A dated rate typed in by hand carries none, and says so.
    const typed = readDraft({ ...EMPTY_DRAFT, name: "Grand Hall, 12 Jun", amount: "3150", spaceId: HALL, from: "19:00", until: "00:30", validFrom: "2027-06-12", validTo: "2027-06-12" });
    if (!typed.ok) throw new Error(typed.problem);
    expect(typed.body).not.toHaveProperty("dayOfWeekModifiers");
    expect(consequenceWords({ mode: "create", original: null, body: typed.body, currency: "GBP", today: TODAY, others: [everyday] }))
      .toContain("This rate does not carry “Grand Hall — Evening”'s adjustments (Saturdays 20% more, December 10% more).");

    // A change never re-sends them, and two drafts of one rate are the same.
    expect(draftChanged(draftOf(everyday), draftOf(everyday))).toBe(false);
    const edit = draftFromAdvice(item({ accept: "edit" }), everyday);
    const editReading = readDraft(edit.draft);
    if (!editReading.ok) throw new Error(editReading.problem);
    expect(changeOf(draftOf(everyday), editReading.body, edit.draft)).toEqual({ amount: 3150 });
  });

  it("say what the list held of what a change is to, and of nothing else", () => {
    const everyday = rule({ type: "per_hour", amount: "250.00", minHours: 4, minGuests: 20 });
    expect(seenOf(everyday, { amount: 275 })).toEqual({ type: "per_hour", amount: 250 });
    // The minimum the form does not show for this way of charging is said as it is held.
    expect(seenOf(everyday, { minGuests: null })).toEqual({ type: "per_hour", minGuests: 20 });
    expect(seenOf(rule({ validTo: "2027-05-31" }), { validFrom: "2027-05-01" })).toEqual({ validFrom: null, validTo: "2027-05-31" });
    expect(seenOf(everyday, { adviceKey: "a" })).toEqual({});
  });

  it("tell this person's own earlier save from a colleague's, field by field", () => {
    const everyday = rule({ type: "per_hour", amount: "250.00", minHours: null, appliesFrom: "09:00:00", appliesUntil: "17:00:00" });
    // The price, a time and a least number taken out, each as it was sent and as PostgreSQL gives it back.
    expect(putThereByOwn(everyday, ["amount", "appliesFrom", "minHours"], [{ amount: 250, appliesFrom: "09:00", minHours: null }])).toBe(true);
    // Sent in two presses, neither answered.
    expect(putThereByOwn(everyday, ["amount", "appliesUntil"], [{ amount: 250 }, { appliesUntil: "17:00" }])).toBe(true);
    // One field of the two is somebody else's; a field never sent is never this person's; and nothing sent is nothing.
    expect(putThereByOwn(everyday, ["amount", "appliesFrom"], [{ amount: 250, appliesFrom: "09:30" }])).toBe(false);
    expect(putThereByOwn(everyday, ["amount", "minHours"], [{ amount: 250 }])).toBe(false);
    expect(putThereByOwn(everyday, ["amount"], [])).toBe(false);
    expect(putThereByOwn(everyday, [], [{ amount: 250 }])).toBe(false);
  });

  it("say what the record holds, and that competitors' prices are not used", () => {
    const advice: PricingAdvice = {
      computedAt: "2026-10-17T12:00:00.000Z", timezone: ZONE, from: "2026-10-18", through: "2028-04-17", recordsBegin: "2025-06-07",
      basis: { bookings: 124, enquiries: 1, acceptedQuoteLines: 9 }, conversion: null, checked: 100, rateHolds: 90,
      tooLittleHistory: 7, dismissed: 0, total: 3, items: [],
    };
    expect(basisWords(advice)).toBe("Worked out from 124 bookings, 1 enquiry and 9 accepted quote lines in the venue's own record, which begins on 7 Jun 2025. Competitors' prices are not used.");
    expect(basisWords({ ...advice, recordsBegin: null })).toContain("no history to suggest from");
    // Lines whose prices stand otherwise with VAT than the list's are not set beside it, and it says so.
    const leftOut = (linesOtherVat: number): string => basisWords({ ...advice, basis: { ...advice.basis, linesOtherVat } }).split("Competitors' prices are not used.")[1] ?? "";
    expect([0, 1, 4].map(leftOut)).toEqual([
      "",
      " 1 accepted quote line is left out: its price stands otherwise with VAT than the list's, or does not say how.",
      " 4 accepted quote lines are left out: their prices stand otherwise with VAT than the list's, or do not say how.",
    ]);
  });

  it("group by month, soonest first", () => {
    const groups = groupAdvice([item(), item({ key: "x:2027-06-19:raise", date: "2027-06-19" }), item({ key: "y:2027-07-03:raise", date: "2027-07-03" })]);
    expect(groups.map((group) => [group.heading, group.items.length])).toEqual([["June 2027", 2], ["July 2027", 1]]);
  });
});
