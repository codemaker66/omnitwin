// ---------------------------------------------------------------------------
// Price calculator — pure functions, no DB access
// ---------------------------------------------------------------------------

import {
  SUPPORTED_CURRENCIES,
  standingRates,
  type PricingType,
  type LineItem,
  type Modifier,
  type OtherCurrencyRate,
} from "@omnitwin/types";
import {
  poundsToMinor,
  minorToMajor,
  multiplyMinor,
  scaleMinor,
  sumMinor,
  type Minor,
} from "./money.js";
import { EVENING_OVER_BY_MINUTE } from "./pricing-advice.js";
export type { PricingType, LineItem, Modifier, OtherCurrencyRate };

/** A pricing rule as received from DB (parsed). */
export interface PricingRuleInput {
  readonly name: string;
  readonly type: PricingType;
  /** Base amount in currency units (e.g. 500.00 = £500). */
  readonly amount: number;
  readonly currency: string;
  readonly minHours: number | null;
  readonly minGuests: number | null;
  readonly tiers: readonly { readonly upTo: number; readonly amount: number }[] | null;
  readonly dayOfWeekModifiers: Record<string, number> | null;
  readonly seasonalModifiers: Record<string, number> | null;
  readonly validFrom: string | null;
  readonly validTo: string | null;
  readonly isActive: boolean;
  readonly spaceId: string | null;
  /** The time of day the rule is for, "HH:MM", both or neither (0089). An
   *  until not after its from runs past midnight. Null applies at any time. */
  readonly appliesFrom: string | null;
  readonly appliesUntil: string | null;
}

/** Input for price calculation. */
export interface PriceCalculationInput {
  readonly rules: readonly PricingRuleInput[];
  readonly spaceId: string;
  readonly eventDate: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly guestCount: number;
}

/**
 * The one currency an estimate is worked in and labelled with: the product
 * prices in pounds, as the proposal's price list does. A sum is only ever of
 * amounts in this currency, so its label is true of every part of it.
 */
export const ESTIMATE_CURRENCY: string = SUPPORTED_CURRENCIES[0];

/**
 * Full price calculation result. A day or month uplift belongs to the one
 * rate that carries it, as on the proposal's price list: it raises that
 * rate's line and no other.
 */
export interface PriceResult {
  /** One line for each rate charged, at what it costs on the event's date,
   *  its own uplift included. The lines add up to the total. */
  readonly lineItems: readonly LineItem[];
  /** What the rates come to before any day or month uplift. */
  readonly subtotal: number;
  /** Each uplift applied, named for the one rate it changes
   *  ("Hall hire: saturday surcharge", "Technician: tuesday reduction"). */
  readonly modifiers: readonly Modifier[];
  /** The lines added up. */
  readonly total: number;
  /** Always ESTIMATE_CURRENCY: every line, the subtotal and the total. */
  readonly currency: string;
  /** The rates that hold for the booking and are not in the figure, because
   *  they are held in another currency and unlike currencies are not added. */
  readonly otherCurrencyRates: readonly OtherCurrencyRate[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
] as const;

const DAY_NAMES = [
  "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday",
] as const;

/** The hours from one HH:MM time to another, past midnight where the end is
 *  the next morning's (spanEndMinute); 0 where the two make no event. They are
 *  the clock's hours, as the price list is written in clock times: 19:00 to
 *  03:00 is 8 on the two nights a year when the clocks change as well. */
export function computeHours(startTime: string, endTime: string): number {
  const end = spanEndMinute(startTime, endTime);
  return end === null ? 0 : (end - minutesOfDay(startTime)) / 60;
}

/** Get the lowercase day name for a YYYY-MM-DD date string. */
export function getDayOfWeek(dateStr: string): string {
  const date = new Date(dateStr + "T12:00:00Z");
  return DAY_NAMES[date.getUTCDay()] ?? "";
}

/** Get the lowercase month name for a YYYY-MM-DD date string. */
export function getMonth(dateStr: string): string {
  const parts = dateStr.split("-");
  const monthIdx = parseInt(parts[1] ?? "0", 10) - 1;
  return MONTH_NAMES[monthIdx] ?? "";
}

/** Check if a rule is valid for a given date. */
function isRuleValidForDate(rule: PricingRuleInput, dateStr: string): boolean {
  if (!rule.isActive) return false;
  if (rule.validFrom !== null && dateStr < rule.validFrom) return false;
  if (rule.validTo !== null && dateStr > rule.validTo) return false;
  return true;
}

/** Check if a rule applies to a given space. */
function isRuleForSpace(rule: PricingRuleInput, spaceId: string): boolean {
  return rule.spaceId === null || rule.spaceId === spaceId;
}

// ---------------------------------------------------------------------------
// Windows (goal 19 S6). A rule that states its time of day applies only when
// the requested span lies inside it. Where several windowed rules for the
// SAME room (the same spaceId) and the SAME way of charging (the same type)
// hold the span, they are the price sheet's alternatives for one booking
// ("Half Day" inside "Full Day"), so only the narrowest applies. Rules of
// other rooms, venue-wide rules, rules with no window and rules charged
// another way are not alternatives of it and are judged on their own: a
// drinks package at £10 a head from 19:00 to 21:00 is charged as well as the
// evening's room hire, never instead of it (release audit dash-ops-1). A span
// no window holds earns no slot line: the sheet has no slot for it.
// ---------------------------------------------------------------------------

const MINUTES_PER_DAY = 24 * 60;

function minutesOfDay(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return h * 60 + m;
}

/**
 * When an event ends, in minutes from the midnight that begins the day it
 * starts, or null when the two times make no event. Everything that reads an
 * event's times reads its end here.
 *
 * An end later on the clock is the same day's, 24:00 being the midnight that
 * ends it. An end earlier on the clock, up to and including 06:00, is the next
 * morning's, so 00:00 is the same as 24:00. The same time twice is null: nobody
 * can tell no time at all from a whole day. So is an earlier end after 06:00,
 * far more likely two times the wrong way round than an event of 23 hours.
 */
export function spanEndMinute(startTime: string, endTime: string): number | null {
  const start = minutesOfDay(startTime);
  const end = minutesOfDay(endTime);
  if (end > start) return end;
  if (end === start || end > EVENING_OVER_BY_MINUTE) return null;
  return end + MINUTES_PER_DAY;
}

interface RuleWindow {
  readonly fromMinute: number;
  /** Past 1440 when the window runs past midnight. */
  readonly untilMinute: number;
}

/** The rule's window in minutes of its day, or null when it states none. */
export function ruleWindow(rule: Pick<PricingRuleInput, "appliesFrom" | "appliesUntil">): RuleWindow | null {
  if (rule.appliesFrom === null || rule.appliesUntil === null) return null;
  const fromMinute = minutesOfDay(rule.appliesFrom);
  const until = minutesOfDay(rule.appliesUntil);
  return { fromMinute, untilMinute: until > fromMinute ? until : until + MINUTES_PER_DAY };
}

/** Whether the event [startTime, endTime) lies inside the window. One that
 *  runs past midnight does when it starts no earlier than the window and ends
 *  no later than the window's own end past midnight. A span wholly in the
 *  small hours ("00:00"–"00:30") sits inside a past-midnight window
 *  ("19:00"–"00:30") as that window's second day. */
export function windowHolds(window: RuleWindow, startTime: string, endTime: string): boolean {
  const start = minutesOfDay(startTime);
  const end = spanEndMinute(startTime, endTime);
  if (end === null) return false;
  if (start >= window.fromMinute && end <= window.untilMinute) return true;
  const crossesMidnight = window.untilMinute > MINUTES_PER_DAY;
  return crossesMidnight && start + MINUTES_PER_DAY >= window.fromMinute && end + MINUTES_PER_DAY <= window.untilMinute;
}

/** Which windowed rules are alternatives of one another: one room (or the
 *  whole venue), one way of charging. */
function alternativesKey(rule: Pick<PricingRuleInput, "spaceId" | "type">): string {
  return `${rule.spaceId ?? "*"}|${rule.type}`;
}

/** The rules that apply to the span: every rule without a window, and for
 *  each room and way of charging the narrowest window that holds the span. */
export function applicableRules(
  rules: readonly PricingRuleInput[],
  startTime: string,
  endTime: string,
): readonly PricingRuleInput[] {
  const narrowest = new Map<string, number>();
  for (const rule of rules) {
    const window = ruleWindow(rule);
    if (window === null || !windowHolds(window, startTime, endTime)) continue;
    const span = window.untilMinute - window.fromMinute;
    const key = alternativesKey(rule);
    const best = narrowest.get(key);
    if (best === undefined || span < best) narrowest.set(key, span);
  }
  return rules.filter((rule) => {
    const window = ruleWindow(rule);
    if (window === null) return true;
    if (!windowHolds(window, startTime, endTime)) return false;
    return window.untilMinute - window.fromMinute === narrowest.get(alternativesKey(rule));
  });
}

// ---------------------------------------------------------------------------
// Uplifts. A rate may carry an adjustment for a day of the week or a month.
// It is that rate's own: it changes the rate's unit price, which is rounded
// to the penny before it is multiplied by the guests or the hours. This is
// the arithmetic of the proposal's price list (web proposals/
// price-list-format.ts, adjust), so a rate costs the same on the estimate as
// on the quote line made from it. fixtures/price-parity-cases.json is the
// table both are tested against.
// ---------------------------------------------------------------------------

interface Uplift {
  /** The day's and the month's multipliers multiplied together. */
  readonly factor: number;
  /** Each one applied, named for the rate; none when the rate has none for the date. */
  readonly applied: readonly Modifier[];
}

function upliftOn(rule: PricingRuleInput, dayOfWeek: string, month: string): Uplift {
  const applied: Modifier[] = [];
  let factor = 1;
  const day = rule.dayOfWeekModifiers?.[dayOfWeek];
  if (day !== undefined && day !== 1) {
    factor *= day;
    // A lower price on the day is a reduction, not a surcharge.
    applied.push({ name: `${rule.name}: ${dayOfWeek} ${day > 1 ? "surcharge" : "reduction"}`, multiplier: day });
  }
  const season = rule.seasonalModifiers?.[month];
  if (season !== undefined && season !== 1) {
    factor *= season;
    applied.push({ name: `${rule.name}: ${month} seasonal`, multiplier: season });
  }
  return { factor, applied };
}

/** How one rate charges: its unit price before any uplift, what a unit price
 *  comes to for the event, and the words for the line. */
interface Charge {
  readonly unitMinor: Minor;
  readonly lineOf: (unitMinor: Minor) => Minor;
  readonly words: (unitMinor: Minor) => string;
}

/** The most the proposal's price list reads as a price: seven figures of
 *  pounds and two of pence (web lib/money-input.ts). */
const PRICE_LIST_READS = /^\d{1,7}\.\d{2}$/u;

/** A price in whole pence, read as the price list reads it (to two decimal
 *  places first), so a tier held with a fraction of a penny costs the same
 *  on both. Null for a price the list cannot read (ten million pounds or
 *  more, or below nothing): the list offers no such rate, so the estimate
 *  charges none either. */
function priceListMinor(amount: number): Minor | null {
  const pounds = amount.toFixed(2);
  return PRICE_LIST_READS.test(pounds) ? poundsToMinor(Number(pounds)) : null;
}

function chargeOf(rule: PricingRuleInput, hours: number, guestCount: number): Charge | null {
  if (rule.type === "tiered") return tieredCharge(rule, guestCount);
  const amountMinor = priceListMinor(rule.amount);
  if (amountMinor === null) return null;
  switch (rule.type) {
    case "flat_rate":
      return { unitMinor: amountMinor, lineOf: (unitMinor) => unitMinor, words: () => "Flat rate" };

    case "per_hour": {
      const billableHours = Math.max(hours, rule.minHours ?? 0);
      return {
        unitMinor: amountMinor,
        // Whole hours are exact; a part hour rounds the line once to pence.
        lineOf: (unitMinor) => scaleMinor(unitMinor, billableHours),
        words: (unitMinor) => `${String(billableHours)}h × £${String(minorToMajor(unitMinor))}/h`,
      };
    }

    case "per_head": {
      const billableGuests = Math.max(guestCount, rule.minGuests ?? 0);
      return {
        unitMinor: amountMinor,
        // Integer guest count → exact, no rounding.
        lineOf: (unitMinor) => multiplyMinor(unitMinor, billableGuests),
        words: (unitMinor) => `${String(billableGuests)} guests × £${String(minorToMajor(unitMinor))}/head`,
      };
    }
  }
}

/** A price by guest count: the first tier the guests fit, else the highest. */
function tieredCharge(rule: PricingRuleInput, guestCount: number): Charge | null {
  if (rule.tiers === null || rule.tiers.length === 0) return null;
  const sorted = [...rule.tiers].sort((a, b) => a.upTo - b.upTo);
  const matched = sorted.find((tier) => guestCount <= tier.upTo) ?? sorted[sorted.length - 1];
  if (matched === undefined) return null;
  const unitMinor = priceListMinor(matched.amount);
  if (unitMinor === null) return null;
  return {
    unitMinor,
    lineOf: (minor) => minor,
    words: () => `Tiered (up to ${String(matched.upTo)} guests)`,
  };
}

// ---------------------------------------------------------------------------
// Main calculator
// ---------------------------------------------------------------------------

/**
 * Calculate the price for an event based on pricing rules.
 * Pure function — receives all data as arguments.
 *
 * An evening that ends after midnight is priced on the day it starts, and this
 * is meant: `eventDate` is that day, and it alone decides which dated rates
 * hold and which weekday's and month's adjustments apply, to the end of the
 * evening. Only the hours run on into the next morning.
 */
export function calculatePrice(input: PriceCalculationInput): PriceResult {
  const { rules, spaceId, eventDate, startTime, endTime, guestCount } = input;
  const hours = computeHours(startTime, endTime);
  const dayOfWeek = getDayOfWeek(eventDate);
  const month = getMonth(eventDate);

  const lineItems: LineItem[] = [];
  const modifiers: Modifier[] = [];
  // Amounts are accumulated in exact integer minor units (pence), so the
  // subtotal and total never drift the way a float `+=` over major-unit
  // numbers would. The single major-unit conversion happens at the boundary.
  const beforeUpliftMinors: Minor[] = [];
  const chargedMinors: Minor[] = [];
  const otherCurrencyRates: OtherCurrencyRate[] = [];

  const inScope = rules.filter((rule) => isRuleValidForDate(rule, eventDate) && isRuleForSpace(rule, spaceId));
  // A rate for particular dates takes the place of the everyday rate for the
  // same room, time and way of charging on those dates (@omnitwin/types
  // standingRates), so a dated rate is charged instead of, not as well as.
  for (const rule of standingRates(applicableRules(inScope, startTime, endTime))) {
    // A rate in another currency is left out whole, its day and month
    // adjustments with it, and named. It is judged here, after the windows
    // and the dated rates, so a dated rate still takes the everyday rate's
    // place as it does on the proposal's price list, which then offers
    // neither in pounds.
    if (rule.currency !== ESTIMATE_CURRENCY) {
      otherCurrencyRates.push({ ruleName: rule.name, currency: rule.currency });
      continue;
    }

    const charge = chargeOf(rule, hours, guestCount);
    if (charge === null) continue;
    const beforeUpliftMinor = charge.lineOf(charge.unitMinor);

    // The rate's own uplift, on its unit price, rounded once to the penny:
    // the unit price times (day × month), as the price list works it.
    const uplift = upliftOn(rule, dayOfWeek, month);
    const unitMinor = uplift.applied.length === 0 ? charge.unitMinor : scaleMinor(charge.unitMinor, uplift.factor);
    const chargedMinor = charge.lineOf(unitMinor);
    // A rate that comes to nothing on the date earns no line, and so no
    // uplift. It is judged with its uplift on: 1p an hour for half an hour
    // is nothing, but doubled on a Saturday it is a penny.
    if (chargedMinor <= 0) continue;

    lineItems.push({ ruleName: rule.name, description: charge.words(unitMinor), amount: minorToMajor(chargedMinor) });
    modifiers.push(...uplift.applied);
    beforeUpliftMinors.push(beforeUpliftMinor);
    chargedMinors.push(chargedMinor);
  }

  return {
    lineItems,
    subtotal: minorToMajor(sumMinor(beforeUpliftMinors)),
    modifiers,
    total: minorToMajor(sumMinor(chargedMinors)),
    currency: ESTIMATE_CURRENCY,
    otherCurrencyRates,
  };
}
