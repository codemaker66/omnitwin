import { describe, expect, it } from "vitest";
import {
  PRICING_WRITE_ROLES,
  PricingAdviceDismissalSchema,
  PricingAdviceKeySchema,
  RateReplacesSchema,
  chargesOf,
  dayNumber,
  pricingAdviceKey,
  rateReplacements,
  sameReplaces,
  standingRates,
  whyRateCannotReplace,
  type RateReplaces,
  type RateSpecificityFields,
} from "../pricing-desk.js";

const ROOM = "11111111-1111-4111-8111-111111111111";
const OTHER_ROOM = "22222222-2222-4222-8222-222222222222";

function rate(overrides: Partial<RateSpecificityFields> & { readonly name: string }): RateSpecificityFields & { readonly name: string } {
  return {
    spaceId: ROOM, type: "flat_rate", appliesFrom: "19:00:00", appliesUntil: "00:30:00",
    validFrom: null, validTo: null, ...overrides,
  };
}

describe("who sets a price", () => {
  it("is the venue's admins and managers", () => {
    expect([...PRICING_WRITE_ROLES]).toEqual(["admin", "manager"]);
  });
});

describe("a rate for particular dates", () => {
  it("takes the place of the everyday rate for the same room, time and way of charging", () => {
    const everyday = rate({ name: "Grand Hall — Evening" });
    const saturday = rate({ name: "Grand Hall — Evening, 13 Jun", validFrom: "2027-06-13", validTo: "2027-06-13", appliesFrom: "19:00" });
    expect(standingRates([everyday, saturday]).map((r) => r.name)).toEqual(["Grand Hall — Evening, 13 Jun"]);
    expect(rateReplacements([everyday, saturday]).get(everyday)).toEqual([saturday]);
  });

  it("names every rate that stands in an everyday one's place, whichever comes first", () => {
    const day = { validFrom: "2027-06-13", validTo: "2027-06-13" };
    const everyday = rate({ name: "Everyday" });
    const hire = rate({ name: "Gala hire", ...day });
    const crew = rate({ name: "Gala crew", ...day });
    expect(rateReplacements([everyday, hire, crew]).get(everyday)).toEqual([hire, crew]);
    expect(rateReplacements([crew, everyday, hire]).get(everyday)).toEqual([crew, hire]);
    expect(rateReplacements([everyday, hire, crew]).has(hire)).toBe(false);
  });

  it("lets the rate naming fewer dates stand over a wider dated rate", () => {
    const june = rate({ name: "June", validFrom: "2027-06-01", validTo: "2027-06-30" });
    const day = rate({ name: "One day", validFrom: "2027-06-13", validTo: "2027-06-13" });
    const everyday = rate({ name: "Everyday" });
    expect(standingRates([everyday, june, day]).map((r) => r.name)).toEqual(["One day"]);
  });

  it("treats a later start as naming fewer dates than an earlier one", () => {
    const old = rate({ name: "From 2026", validFrom: "2026-01-01" });
    const next = rate({ name: "From 2027", validFrom: "2027-01-01" });
    expect(standingRates([old, next]).map((r) => r.name)).toEqual(["From 2027"]);
  });

  it("keeps stacking rules that name the same dates, as before", () => {
    const a = rate({ name: "A" });
    const b = rate({ name: "B" });
    expect(standingRates([a, b])).toHaveLength(2);
  });

  it("never sets aside another room's rate, another time's or another way of charging", () => {
    const everyday = rate({ name: "Evening" });
    const others = [
      rate({ name: "Other room", spaceId: OTHER_ROOM, validFrom: "2027-06-13", validTo: "2027-06-13" }),
      rate({ name: "Morning", appliesFrom: "09:00", appliesUntil: "13:00", validFrom: "2027-06-13", validTo: "2027-06-13" }),
      rate({ name: "Per head", type: "per_head", validFrom: "2027-06-13", validTo: "2027-06-13" }),
      rate({ name: "Venue-wide", spaceId: null, validFrom: "2027-06-13", validTo: "2027-06-13" }),
    ];
    expect(standingRates([everyday, ...others])).toHaveLength(5);
  });
});

// ---------------------------------------------------------------------------
// What a dated rate was made for. The example is made up: a hall whose evening
// is two charges, and a price of its own for the evening of 31 December.
// ---------------------------------------------------------------------------

const HIRE_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const CLEANING_ID = "aaaaaaaa-0000-4000-8000-000000000002";
const HOGMANAY_ID = "aaaaaaaa-0000-4000-8000-000000000003";
const JUNE_ID = "aaaaaaaa-0000-4000-8000-000000000004";
const DAY_ID = "aaaaaaaa-0000-4000-8000-000000000005";
const forRate = (ruleId: string): RateReplaces => ({ kind: "rate", ruleId });
const ADDED: RateReplaces = { kind: "none" };
const oneDay = (date: string): { readonly validFrom: string; readonly validTo: string } => ({ validFrom: date, validTo: date });

describe("what a dated rate was made for", () => {
  const hire = rate({ id: HIRE_ID, name: "Evening hire" });
  const cleaning = rate({ id: CLEANING_ID, name: "Evening cleaning" });
  const hogmanay = (replaces?: RateReplaces | null) =>
    rate({ id: HOGMANAY_ID, name: "Evening hire, Hogmanay", ...oneDay("2027-12-31"), ...(replaces === undefined ? {} : { replaces }) });
  const names = (rules: readonly { readonly name: string }[]): readonly string[] => rules.map(({ name }) => name);

  it("replaces that charge alone, and the other one is still charged", () => {
    const own = hogmanay(forRate(HIRE_ID));
    expect(names(standingRates([hire, cleaning, own]))).toEqual(["Evening cleaning", "Evening hire, Hogmanay"]);
    expect([...rateReplacements([hire, cleaning, own])]).toEqual([[hire, [own]]]);
    // An id is the same id in capitals.
    expect(names(standingRates([hire, cleaning, hogmanay(forRate(HIRE_ID.toUpperCase()))]))).toEqual(["Evening cleaning", "Evening hire, Hogmanay"]);
  });

  it("is added beside every charge when it was made for none", () => {
    expect(names(standingRates([hire, cleaning, hogmanay(ADDED)]))).toEqual(["Evening hire", "Evening cleaning", "Evening hire, Hogmanay"]);
  });

  it("takes the place of every wider one, as before, while nobody has said, or the answer does not", () => {
    for (const own of [hogmanay(null), hogmanay()]) expect(names(standingRates([hire, cleaning, own]))).toEqual(["Evening hire, Hogmanay"]);
  });

  it("belongs to a charge through another rate that was made for it", () => {
    const june = rate({ id: JUNE_ID, name: "June evenings", validFrom: "2027-06-01", validTo: "2027-06-30", replaces: forRate(HIRE_ID) });
    const day = rate({ id: DAY_ID, name: "13 June", ...oneDay("2027-06-13"), replaces: forRate(JUNE_ID) });
    expect(names(standingRates([hire, cleaning, june, day]))).toEqual(["Evening cleaning", "13 June"]);
    expect(rateReplacements([hire, cleaning, june, day])).toEqual(new Map([[hire, [day]], [june, [day]]]));
    // Through one of which nobody has said, it has everything that one had: 13 June costs what it did.
    expect(names(standingRates([hire, cleaning, { ...june, replaces: null }, day]))).toEqual(["13 June"]);
  });

  it("gives way to the one for fewer dates, and stands beside one for as many", () => {
    const week = rate({ id: JUNE_ID, name: "Christmas week", validFrom: "2027-12-25", validTo: "2027-12-31", replaces: forRate(HIRE_ID) });
    expect(names(standingRates([hire, cleaning, week, hogmanay(forRate(HIRE_ID))]))).toEqual(["Evening cleaning", "Evening hire, Hogmanay"]);
    const fireworks = rate({ id: DAY_ID, name: "Fireworks", ...oneDay("2027-12-31"), replaces: forRate(HIRE_ID) });
    expect(names(standingRates([hire, cleaning, hogmanay(forRate(HIRE_ID)), fireworks]))).toEqual(["Evening cleaning", "Evening hire, Hogmanay", "Fireworks"]);
    // One of which nobody has said takes the place of a charge that is added, too, as it did of every wider one.
    const surcharge = { ...week, name: "Christmas surcharge", replaces: ADDED };
    expect(names(standingRates([hire, surcharge, hogmanay(null)]))).toEqual(["Evening hire, Hogmanay"]);
  });

  it("names every rate that stands in the place of a charge set aside by two", () => {
    const month = rate({ id: JUNE_ID, name: "December evenings", validFrom: "2027-12-01", validTo: "2027-12-31" });
    const own = hogmanay(forRate(HIRE_ID));
    // Nobody has said what December's is for: it has the hire's place and the cleaning's, and gives way for the hire alone.
    expect(names(standingRates([hire, cleaning, month, own]))).toEqual(["December evenings", "Evening hire, Hogmanay"]);
    expect(rateReplacements([hire, cleaning, month, own])).toEqual(new Map([[hire, [own]], [cleaning, [month]]]));
  });

  it("goes by the rule of before where the charge it names is not there, or no longer fits", () => {
    const next = rate({ id: DAY_ID, name: "Evening hire 2028" });
    // Not on the list on the date: never on top of the new everyday rate, and never without its own line.
    expect(names(standingRates([next, hogmanay(forRate(HIRE_ID))]))).toEqual(["Evening hire, Hogmanay"]);
    // Moved to another room, another time, another way of charging, or to no more dates than its own.
    const moved: readonly Partial<RateSpecificityFields>[] = [{ spaceId: OTHER_ROOM }, { appliesFrom: "18:00" }, { type: "per_head" }];
    for (const change of moved) {
      expect(names(standingRates([{ ...hire, ...change }, cleaning, hogmanay(forRate(HIRE_ID))]))).toEqual(["Evening hire", "Evening hire, Hogmanay"]);
    }
    expect(names(standingRates([{ ...hire, ...oneDay("2027-12-31") }, cleaning, hogmanay(forRate(HIRE_ID))]))).toEqual(["Evening hire", "Evening hire, Hogmanay"]);
    // Itself, or two that name each other, which nothing can save: neither is lost, and nothing waits for ever.
    expect(names(standingRates([hire, hogmanay(forRate(HOGMANAY_ID))]))).toEqual(["Evening hire, Hogmanay"]);
    expect(names(standingRates([{ ...hire, replaces: forRate(HOGMANAY_ID) }, hogmanay(forRate(HIRE_ID))]))).toEqual(["Evening hire, Hogmanay"]);
  });

  it("says which charges each rate belongs to", () => {
    const month = rate({ id: JUNE_ID, name: "December evenings", validFrom: "2027-12-01", validTo: "2027-12-31" });
    const own = hogmanay(forRate(HIRE_ID));
    const surcharge = rate({ id: DAY_ID, name: "Surcharge", ...oneDay("2027-12-31"), replaces: ADDED });
    expect(chargesOf([hire, cleaning, month, own, surcharge])).toEqual(new Map([
      [hire, [hire]], [cleaning, [cleaning]], [month, [hire, cleaning]], [own, [hire]], [surcharge, [surcharge]],
    ]));
  });

  // A rate that names a charge takes the place of that one alone, though others stood in for the same.
  const year = (id: string, name: string, replaces: RateReplaces | null = null) =>
    rate({ id, name, validFrom: "2027-01-01", validTo: "2027-12-31", replaces });
  const YEAR_HIRE_ID = "aaaaaaaa-0000-4000-8000-000000000006";
  const YEAR_CLEANING_ID = "aaaaaaaa-0000-4000-8000-000000000007";
  const yearHire = year(YEAR_HIRE_ID, "Evening hire 2027");
  const yearCleaning = year(YEAR_CLEANING_ID, "Evening cleaning 2027");

  it("leaves alone a charge that only shares an everyday rate's place with the one it names", () => {
    // Nobody has said of either of the year's rates, so both stand in for the everyday hire.
    const own = hogmanay(forRate(YEAR_HIRE_ID));
    for (const everyday of [[hire], [hire, cleaning]]) {
      const rules = [yearHire, yearCleaning, own, ...everyday];
      expect(names(standingRates(rules))).toEqual(["Evening cleaning 2027", "Evening hire, Hogmanay"]);
      expect(rateReplacements(rules)).toEqual(new Map([[yearHire, [own]], ...everyday.map((one) => [one, [yearCleaning, own]] as const)]));
    }
  });

  it("takes a charge's place from the rate that has it now, and from nobody else", () => {
    const june = rate({ id: JUNE_ID, name: "Evening cleaning, June", validFrom: "2027-06-01", validTo: "2027-06-30", replaces: forRate(YEAR_CLEANING_ID) });
    expect(names(standingRates([yearHire, yearCleaning, june, hire]))).toEqual(["Evening hire 2027", "Evening cleaning, June"]);
    // Through two others: the cleaning's place went to the year's, then to June's, and now to this one.
    const day = rate({ id: DAY_ID, name: "Deep clean, 13 June", ...oneDay("2027-06-13"), replaces: forRate(YEAR_CLEANING_ID) });
    expect(names(standingRates([yearHire, yearCleaning, june, hire, day]))).toEqual(["Evening hire 2027", "Deep clean, 13 June"]);
    expect(rateReplacements([yearHire, yearCleaning, june, hire, day]).get(yearCleaning)).toEqual([day]);
  });

  it("takes one of two rates' places that stand in for the same charge, and the other stands", () => {
    const december = (id: string, name: string) => rate({ id, name, validFrom: "2027-12-01", validTo: "2027-12-31", replaces: forRate(HIRE_ID) });
    const music = december(YEAR_HIRE_ID, "December evenings");
    const lights = december(YEAR_CLEANING_ID, "December lights");
    expect(names(standingRates([hire, music, lights, hogmanay(forRate(YEAR_HIRE_ID))]))).toEqual(["December lights", "Evening hire, Hogmanay"]);
    // One made for the hire itself takes it from both of them.
    expect(names(standingRates([hire, music, lights, hogmanay(forRate(HIRE_ID))]))).toEqual(["Evening hire, Hogmanay"]);
  });

  it("has every place that the rate it names has, and no longer those that one lost", () => {
    // Nobody has said of the year's hire, so it keeps the cleaning off every evening of the year, this one too.
    const own = hogmanay(forRate(YEAR_HIRE_ID));
    expect(names(standingRates([cleaning, yearHire, own]))).toEqual(["Evening hire, Hogmanay"]);
    expect(rateReplacements([cleaning, yearHire, own])).toEqual(new Map([[cleaning, [own]], [yearHire, [own]]]));
    // December's cleaning took the one place from it: the day's hire takes the other, and no more.
    const december = rate({ id: JUNE_ID, name: "Evening cleaning, December", validFrom: "2027-12-01", validTo: "2027-12-31", replaces: forRate(CLEANING_ID) });
    expect(names(standingRates([hire, cleaning, yearHire, december, own]))).toEqual(["Evening cleaning, December", "Evening hire, Hogmanay"]);
  });

  // The decided rule once more, read out as it is written and nothing like how
  // the module works it out: no state, only who takes a charge's place from whom.
  type Named = RateSpecificityFields & { readonly name: string };
  function byTheBook(rules: readonly Named[]): readonly Named[] {
    const group = (one: Named): string => JSON.stringify([one.spaceId, one.appliesFrom?.slice(0, 5), one.appliesUntil?.slice(0, 5), one.type]);
    const dates = (one: Named): number => (one.validTo === null ? 1e9 : dayNumber(one.validTo) ?? 0) - (one.validFrom === null ? -1e9 : dayNumber(one.validFrom) ?? 0);
    const wider = (one: Named): readonly Named[] => rules.filter((other) => group(other) === group(one) && dates(other) > dates(one));
    const madeFor = (one: Named): Named | undefined => {
      const said = one.replaces;
      return said?.kind === "rate" ? wider(one).find((other) => other.id === said.ruleId) : undefined;
    };
    const ownPlace = (one: Named): boolean => one.replaces?.kind === "none" || wider(one).length === 0;
    const places = rules.filter(ownPlace);
    /** From whom a rate takes a place, as it was for the rates for more dates than it. */
    const said = new Map<string, readonly Named[]>();
    const takes = (one: Named, place: Named): readonly Named[] => {
      const key = `${String(rules.indexOf(one))} ${String(rules.indexOf(place))}`;
      const answer = said.get(key) ?? takesFrom(one, place);
      said.set(key, answer);
      return answer;
    };
    const takesFrom = (one: Named, place: Named): readonly Named[] => {
      if (ownPlace(one)) return [];
      const named = madeFor(one);
      if (named === undefined) return wider(one).filter((other) => has(other, place, one));
      if (places.some((any) => has(named, any, one))) return has(named, place, one) ? [named] : [];
      return now(named, place, one);
    };
    /** Whether a rate has a place, as it was for the rates for more dates than another. */
    const has = (one: Named, place: Named, before: Named | null): boolean =>
      (one === place || takes(one, place).length > 0) && tookFrom(one, place, before).length === 0;
    const tookFrom = (one: Named, place: Named, before: Named | null): readonly Named[] =>
      rules.filter((other) => dates(other) < dates(one) && (before === null || dates(other) > dates(before)) && takes(other, place).includes(one));
    /** Who has the place that a rate once had: itself, or those who took it from it, and so on. */
    const now = (one: Named, place: Named, before: Named | null): readonly Named[] =>
      has(one, place, before) ? [one] : tookFrom(one, place, before).flatMap((other) => now(other, place, before));
    return rules.filter((one) => places.some((place) => has(one, place, null)));
  }

  /** The rule as it was before a rate could say what it is for. */
  function asBefore(rules: readonly Named[]): readonly Named[] {
    const key = (one: Named): string => JSON.stringify([one.spaceId, one.appliesFrom?.slice(0, 5), one.appliesUntil?.slice(0, 5), one.type]);
    const dates = (one: Named): number => (one.validTo === null ? 1e9 : dayNumber(one.validTo) ?? 0) - (one.validFrom === null ? -1e9 : dayNumber(one.validFrom) ?? 0);
    return rules.filter((one) => rules.every((other) => key(other) !== key(one) || dates(other) >= dates(one)));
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
  const PERIODS: readonly (readonly [string | null, string | null])[] = [
    [null, null], [null, null], ["2027-01-01", null], [null, "2028-06-30"], ["2027-12-01", "2027-12-31"], ["2027-12-24", "2028-01-02"],
    ["2027-12-31", "2027-12-31"], ["2027-12-31", "2027-12-31"],
  ];
  /** Up to eight rates, all valid on 31 December 2027, mostly of one room, time and way of charging. */
  function priceList(seed: number, says: boolean): readonly Named[] {
    const below = numbers(seed);
    const id = (index: number): string => `bbbbbbbb-0000-4000-8000-00000000000${String(index)}`;
    const count = 2 + below(7);
    return Array.from({ length: count }, (_, index) => {
      const [validFrom, validTo] = PERIODS[below(PERIODS.length)] ?? [null, null];
      const kind = says ? below(4) : 0;
      return rate({
        id: id(index), name: `Rate ${String(index)}`, validFrom, validTo, type: below(7) === 0 ? "per_head" : "flat_rate", appliesFrom: below(2) === 0 ? "19:00" : "19:00:00",
        // The last number names a rate that is on no list.
        replaces: kind === 0 ? null : kind === 1 ? ADDED : forRate(id(below(count + 1))),
      });
    });
  }

  it("agrees with the rule read out word for word, whatever the rates say and whichever is listed first", () => {
    const seen = { rate: 0, none: 0, several: 0 };
    for (let seed = 1; seed <= 3000; seed += 1) {
      const rules = priceList(seed, true);
      const right = byTheBook(rules);
      expect(standingRates(rules), `list ${String(seed)}`).toEqual(right);
      expect(new Set(standingRates([...rules].reverse())), `list ${String(seed)}, turned round`).toEqual(new Set(right));
      // Every rate stands, or gives way to some that do: none is lost without a word.
      const replaced = rateReplacements(rules);
      for (const one of rules) {
        const by = replaced.get(one);
        expect(by === undefined ? right.includes(one) : by.length > 0 && by.every((other) => right.includes(other)), `list ${String(seed)}: ${one.name}`).toBe(true);
      }
      if (right.some((one) => one.replaces?.kind === "rate")) seen.rate += 1;
      if (right.some((one) => one.replaces?.kind === "none")) seen.none += 1;
      if (right.length > 2) seen.several += 1;
    }
    // The lists are worth asking about.
    expect(Math.min(seen.rate, seen.none, seen.several)).toBeGreaterThan(300);
  });

  it("gives what it gave before to every price list on which nobody has said", () => {
    for (let seed = 1; seed <= 2000; seed += 1) {
      const rules = priceList(seed, false);
      expect(standingRates(rules), `list ${String(seed)}`).toEqual(asBefore(rules));
      expect(standingRates(rules.map(({ replaces: _said, id: _id, ...one }) => one)).map(({ name }) => name), `list ${String(seed)}, from a server that says nothing`)
        .toEqual(names(asBefore(rules)));
    }
  });
});

describe("what a rate may be made for", () => {
  const hire = rate({ id: HIRE_ID, name: "Evening hire" });
  const june = rate({ id: JUNE_ID, name: "June evenings", validFrom: "2027-06-01", validTo: "2027-06-30" });
  const day = rate({ id: DAY_ID, name: "13 June", ...oneDay("2027-06-13") });

  it("is a charge of its room, time and way of charging that is for more dates and shares one with it", () => {
    expect(whyRateCannotReplace(day, hire)).toBeNull();
    expect(whyRateCannotReplace(day, june)).toBeNull();
    expect(whyRateCannotReplace({ ...day, appliesFrom: "19:00", appliesUntil: "00:30" }, hire)).toBeNull();
    // It need not be there on every one of its dates.
    expect(whyRateCannotReplace({ ...day, validFrom: "2027-06-29", validTo: "2027-07-02" }, june)).toBeNull();
    expect(whyRateCannotReplace({ ...day, validFrom: "2027-06-30", validTo: "2027-07-02" }, june)).toBeNull();
    expect(whyRateCannotReplace({ ...day, validFrom: "2027-05-30", validTo: "2027-06-01" }, june)).toBeNull();
  });

  it("says which of those it is not", () => {
    expect(whyRateCannotReplace(day, { ...day, id: DAY_ID.toUpperCase() })).toBe("itself");
    expect(whyRateCannotReplace(day, { ...hire, spaceId: OTHER_ROOM })).toBe("room");
    expect(whyRateCannotReplace({ ...day, spaceId: null }, hire)).toBe("room");
    expect(whyRateCannotReplace(day, { ...hire, appliesUntil: "23:00" })).toBe("time");
    expect(whyRateCannotReplace(day, { ...hire, type: "per_head" })).toBe("charging");
    expect(whyRateCannotReplace(june, day)).toBe("dates");
    expect(whyRateCannotReplace(day, { ...june, ...oneDay("2027-06-13") })).toBe("dates");
    expect(whyRateCannotReplace(hire, rate({ id: CLEANING_ID, name: "Evening cleaning" }))).toBe("dates");
    expect(whyRateCannotReplace({ ...day, ...oneDay("2027-07-01") }, june)).toBe("never_together");
    expect(whyRateCannotReplace({ ...day, ...oneDay("2027-05-31") }, june)).toBe("never_together");
  });

  it("is said in one of three ways, and in no other", () => {
    const read = (value: unknown): boolean => RateReplacesSchema.safeParse(value).success;
    expect([forRate(HIRE_ID), ADDED].map(read)).toEqual([true, true]);
    expect([{ kind: "rate" }, { kind: "rate", ruleId: "hire" }, { kind: "none", ruleId: HIRE_ID }, { kind: "all" }, "none", {}].map(read)).toEqual([false, false, false, false, false, false]);
  });

  it("is the same thing said, with its id in capitals too", () => {
    expect(sameReplaces(null, null)).toBe(true);
    expect(sameReplaces(ADDED, { kind: "none" })).toBe(true);
    expect(sameReplaces(forRate(HIRE_ID), forRate(HIRE_ID.toUpperCase()))).toBe(true);
    expect(sameReplaces(forRate(HIRE_ID), forRate(JUNE_ID))).toBe(false);
    expect(sameReplaces(forRate(HIRE_ID), ADDED)).toBe(false);
    expect(sameReplaces(ADDED, null)).toBe(false);
  });
});

describe("suggestion keys", () => {
  it("name the rate, the date and the kind", () => {
    const key = pricingAdviceKey("AAAAAAAA-1111-4111-8111-111111111111", "2027-06-13", "raise");
    expect(key).toBe("aaaaaaaa-1111-4111-8111-111111111111:2027-06-13:raise");
    expect(PricingAdviceKeySchema.safeParse(key).success).toBe(true);
  });

  it("refuse anything else as a dismissal", () => {
    expect(PricingAdviceDismissalSchema.safeParse({ key: "drop table" }).success).toBe(false);
    expect(PricingAdviceDismissalSchema.safeParse({ key: `${ROOM}:2027-06-13:raise`, extra: 1 }).success).toBe(false);
    expect(PricingAdviceDismissalSchema.safeParse({ key: `${ROOM}:2027-06-13:raise` }).success).toBe(true);
  });

  it("count days the same way on both sides of the year", () => {
    expect(dayNumber("1970-01-02")).toBe(1);
    expect(dayNumber("2027-06-13")).toBe((dayNumber("2027-06-12") ?? 0) + 1);
    expect(dayNumber("13/06/2027")).toBeNull();
  });
});
