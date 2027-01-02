import type { DeskRule } from "../../../../api/pricing-desk.js";

// ---------------------------------------------------------------------------
// Changes to a price list, and what has to be said of each before it is saved.
// One table: the Pricing desk's form (DatedRateQuestion.test.tsx) and the one
// under Admin (AdminPanel.test.tsx) are both filled in from it, and have to say
// the same lines.
// ---------------------------------------------------------------------------

export const RATES_HALL = "aaaaaaaa-0000-4000-8000-000000000001";
export const RATES_SALOON = "aaaaaaaa-0000-4000-8000-000000000002";
/** Noon of the day on which the forms are filled in. */
export const RATES_NOW = "2027-03-01T12:00:00Z";
const id = (last: number): string => `bbbbbbbb-0000-4000-8000-${String(last).padStart(12, "0")}`;

function rate(last: number, name: string, pounds: number, overrides: Partial<DeskRule> = {}): DeskRule {
  return {
    id: id(last), venueId: "v1", spaceId: RATES_HALL, name, type: "flat_rate", amount: pounds.toFixed(2), currency: "GBP",
    minHours: null, minGuests: null, tiers: null, dayOfWeekModifiers: null, seasonalModifiers: null, appliesFrom: "19:00:00", appliesUntil: "00:30:00",
    isActive: true, validFrom: null, validTo: null, replaces: null,
    createdAt: `2026-01-05T10:${String(last).padStart(2, "0")}:00.000Z`, updatedAt: "2026-10-17T13:32:00.000Z", deletedAt: null, history: [], ...overrides,
  };
}
const night = (date: string): Partial<DeskRule> => ({ validFrom: date, validTo: date });
const forIt = (charge: DeskRule | number): Partial<DeskRule> => ({ replaces: { kind: "rate", ruleId: typeof charge === "number" ? id(charge) : charge.id } });

const hire = rate(1, "Evening hire", 2400);
const cleaning = rate(2, "Evening cleaning", 300);
const year = rate(3, "Evening hire 2027", 2400, { validFrom: "2027-01-01", validTo: "2027-12-31" });
const dinner = rate(4, "Dinner", 65, { type: "per_head" });
const hogmanay = (overrides: Partial<DeskRule>): DeskRule => rate(9, "Evening hire, Hogmanay", 4000, { ...night("2027-12-31"), ...overrides });

export interface RateChange {
  readonly change: string;
  /** The price list as it stands. */
  readonly rates: readonly DeskRule[];
  /** The rate that is changed; null for a new one. */
  readonly of: DeskRule | null;
  /** What is typed or chosen in the form; the rest stays as the form opens. */
  readonly typed: {
    readonly name?: string; readonly price?: string; readonly charged?: DeskRule["type"]; readonly room?: string; readonly from?: string; readonly until?: string;
  };
  /** Every line about the venue's other rates, in order. */
  readonly lines: readonly string[];
  /** One of them says that a rate has to be told which charge it is for. */
  readonly asks: boolean;
}

const evening = { room: RATES_HALL, from: "19:00", until: "00:30" };

export const RATE_CHANGES: readonly RateChange[] = [
  {
    change: "a new charge beside a year's rate that nobody has told",
    rates: [year], of: null, typed: { name: "Evening cleaning", price: "300", ...evening },
    lines: [
      "“Evening hire 2027” (£2,400, 1 Jan 2027 to 31 Dec 2027) takes the place of this rate on its dates: nobody has said which charge it is for.",
      "If this rate should be charged then too, open that one and say which charge it is for.",
    ], asks: true,
  },
  {
    change: "a new charge beside an evening made for another",
    rates: [cleaning, hogmanay(forIt(cleaning))], of: null, typed: { name: "Evening hire", price: "2400", ...evening },
    lines: [
      "“Evening hire, Hogmanay” (£4,000, 31 Dec 2027 only) is charged as well as this rate: it takes the place of “Evening cleaning”, not of this one.",
      "If it should take the place of this rate, open it and say so.",
    ], asks: true,
  },
  {
    change: "a new charge beside an evening whose own charge has gone",
    rates: [hogmanay(forIt(77))], of: null, typed: { name: "Evening cleaning", price: "300", ...evening },
    lines: [
      "“Evening hire, Hogmanay” (£4,000, 31 Dec 2027 only) takes the place of this rate on its dates: the charge it was made for is not on the list then.",
      "If this rate should be charged then too, open that one and say which charge it is for.",
    ], asks: true,
  },
  {
    change: "a new charge beside six evenings made for another",
    rates: [hire, ...[1, 2, 3, 4, 5, 6].map((month) => rate(10 + month, `Gala ${String(month)}`, 3500, { ...night(`2027-0${String(month + 3)}-14`), ...forIt(hire) }))],
    of: null, typed: { name: "Evening cleaning", price: "300", ...evening },
    lines: [
      "“Gala 1” (14 Apr 2027 only), “Gala 2” (14 May 2027 only), “Gala 3” (14 Jun 2027 only), “Gala 4” (14 Jul 2027 only) and 2 more are charged as well as this rate: they take the place of “Evening hire”, not of this one.",
      "If one of them should take the place of this rate, open that one and say so.",
    ], asks: true,
  },
  {
    change: "a new charge for a time of day that none of the others is for",
    rates: [hire, hogmanay(forIt(hire))], of: null, typed: { name: "Morning hire", price: "900", room: RATES_HALL, from: "09:00", until: "13:00" }, lines: [], asks: false,
  },
  {
    change: "a charge moved to another room, with two evenings made for it",
    rates: [hire, cleaning, hogmanay(forIt(hire)), rate(10, "Burns Night", 3000, { ...night("2028-01-25"), ...forIt(hire) })], of: hire, typed: { room: RATES_SALOON },
    lines: ["“Evening hire, Hogmanay” and “Burns Night” were made for this rate and will not find it on their dates: the list will ask which charge they are for. Until somebody says, they keep “Evening cleaning” (£300) off their dates."], asks: true,
  },
  {
    change: "a charge charged another way, with an evening made for it",
    rates: [hire, cleaning, hogmanay(forIt(hire))], of: hire, typed: { charged: "per_hour" },
    lines: ["“Evening hire, Hogmanay” was made for this rate and will not find it on its dates: the list will ask which charge it is for. Until somebody says, it keeps “Evening cleaning” (£300) off its dates."], asks: true,
  },
  {
    change: "another name for an evening that keeps off a charge nobody said it is for",
    rates: [cleaning, year, dinner, hogmanay(forIt(year))], of: hogmanay(forIt(year)), typed: { name: "Hogmanay ball" },
    lines: [
      "On Fri 31 Dec 2027 it takes the place of “Evening hire 2027” (£2,400).",
      "“Evening hire 2027” keeps “Evening cleaning” (£300) off these dates, and this rate with it.",
      "Say in “Evening hire 2027” which charge it is for.",
      "“Dinner” (£65 a head) is charged as well: it is charged another way.",
    ], asks: true,
  },
  {
    change: "another name for an evening that does what was said of it",
    rates: [hire, cleaning, hogmanay(forIt(hire))], of: hogmanay(forIt(hire)), typed: { name: "Hogmanay ball" },
    lines: ["On Fri 31 Dec 2027 it takes the place of “Evening hire” (£2,400).", "“Evening cleaning” (£300) is charged as well."], asks: false,
  },
  {
    change: "another name for a charge that is not in use",
    rates: [{ ...hire, isActive: false }, hogmanay({ replaces: { kind: "none" } })], of: { ...hire, isActive: false }, typed: { name: "Evening hire, old" }, lines: [], asks: false,
  },
];
