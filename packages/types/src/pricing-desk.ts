import { z } from "zod";

// ---------------------------------------------------------------------------
// The Pricing desk (Blake, 17 October 2026): a venue's own admins and managers
// keep its price list from the venue workspace, and are offered suggestions
// worked out from the venue's own record. Three contracts live here because
// the API and the web both read them:
//
//   1. who may set a price (PRICING_WRITE_ROLES);
//   2. which rate stands on a date when a rate for particular dates sits
//      beside the everyday rate, and what each was made for (standingRates);
//   3. the shape of a suggestion and of its dismissal.
//
// A suggestion is advice. Nothing in this module, or anything that reads it,
// changes a price: a person accepts one by saving a rate in the ordinary form.
// ---------------------------------------------------------------------------

/**
 * Who may set a price: create, change, retire or bring back a pricing rule.
 * docs/operations/people-matrix.md: "A price change: admin; manager if Blake
 * says so". Whether manager stays is Blake's call, so it is this one line,
 * read by the API's gate (utils/query.ts) and the web's controls alike.
 */
export const PRICING_WRITE_ROLES = ["admin", "manager"] as const;
export type PricingWriteRole = (typeof PRICING_WRITE_ROLES)[number];

// ---------------------------------------------------------------------------
// 2. Rates for particular dates
//
// Rules stack: every rule that applies to a booking adds a line. A rate for
// particular dates ("Grand Hall — Evening, 13 June 2027") is not meant to be
// charged on top of the everyday "Grand Hall — Evening"; it takes its place
// on those dates. An evening may be several charges, a hire and a cleaning,
// so the rate says which one it was made for (T-947), in one of three ways:
//
//   - a charge by its id: it takes the place of that charge, and of no other;
//   - none: it takes no charge's place, and is added on its dates;
//   - nothing, where nobody has said: it takes the place of every rate for
//     more dates of its room, its time of day and its way of charging.
//
// The places on the quote are given out from the rates for the most dates to
// those for the fewest. Whoever holds one is charged. Where the charge that a
// rate names holds several, it takes them all, and whoever holds one with that
// charge keeps it. Where that charge has lost its place, the rate takes it from
// whoever holds it now. Rates for as many dates as each other take from the
// same ones, and are charged beside each other, as every rule was before.
//
// A charge that is not there on a date (retired, not in use, its period over,
// or moved to another room or time) can be nobody's: a rate that names it goes
// on that date as if nobody had said. So it is never charged on top of the
// everyday rate that came after, and never loses its own line.
// ---------------------------------------------------------------------------

/** What a rate for particular dates takes the place of. Null, or left out by
 *  an API from before it could be said: nobody has said. */
export const RateReplacesSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rate"), ruleId: z.uuid() }).strict(),
  z.object({ kind: z.literal("none") }).strict(),
]);
export type RateReplaces = z.infer<typeof RateReplacesSchema>;

/** Whether two rates, or a rate and what was seen of it, say the same. */
export function sameReplaces(one: RateReplaces | null, other: RateReplaces | null): boolean {
  if (one?.kind === "rate" && other?.kind === "rate") return one.ruleId.toLowerCase() === other.ruleId.toLowerCase();
  return one?.kind === other?.kind;
}

export interface RateSpecificityFields {
  /** Needed only for another rate to say that it was made for this one. */
  readonly id?: string;
  readonly replaces?: RateReplaces | null;
  readonly spaceId: string | null;
  readonly type: string;
  readonly appliesFrom: string | null;
  readonly appliesUntil: string | null;
  readonly validFrom: string | null;
  readonly validTo: string | null;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/u;
/** Before and after any date a rule can name. */
const OPEN_START = -1_000_000_000;
const OPEN_END = 1_000_000_000;

/** Days since 1970-01-01 for a "YYYY-MM-DD", or null for anything else. */
export function dayNumber(date: string): number | null {
  const match = DATE_ONLY.exec(date);
  if (match === null) return null;
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(ms) ? Math.round(ms / 86_400_000) : null;
}

/** "19:00:00" as Postgres sends a time, or "19:00": the clock face. */
function clockFace(time: string | null): string {
  if (time === null) return "";
  return /^\d{2}:\d{2}/u.test(time) ? time.slice(0, 5) : time;
}

/** How many days the rule names; an open end names every day on that side. */
function datedSpan(rule: RateSpecificityFields): number {
  const from = rule.validFrom === null ? OPEN_START : dayNumber(rule.validFrom) ?? OPEN_START;
  const to = rule.validTo === null ? OPEN_END : dayNumber(rule.validTo) ?? OPEN_END;
  return to - from;
}

function alternativesKey(rule: RateSpecificityFields): string {
  return [rule.spaceId ?? "*", clockFace(rule.appliesFrom), clockFace(rule.appliesUntil), rule.type].join("|");
}

/** Why a rate cannot be made for another: the first thing that stands in the way. */
export type RateReplacesRefusal = "itself" | "room" | "time" | "charging" | "dates" | "never_together";

/**
 * Whether a rate may say that it takes the place of another: one of its room,
 * its time of day and its way of charging that is for more dates than it, and
 * for one of its own at least. Null when it may. As each is for more dates than
 * the one before, no rates can name each other in a circle.
 */
export function whyRateCannotReplace(rate: RateSpecificityFields, named: RateSpecificityFields): RateReplacesRefusal | null {
  if (rate.id !== undefined && rate.id.toLowerCase() === named.id?.toLowerCase()) return "itself";
  if (rate.spaceId !== named.spaceId) return "room";
  if (clockFace(rate.appliesFrom) !== clockFace(named.appliesFrom) || clockFace(rate.appliesUntil) !== clockFace(named.appliesUntil)) return "time";
  if (rate.type !== named.type) return "charging";
  if (datedSpan(named) <= datedSpan(rate)) return "dates";
  // Dates are written so that the later one is the greater text.
  const apart = (rate.validTo !== null && named.validFrom !== null && rate.validTo < named.validFrom)
    || (rate.validFrom !== null && named.validTo !== null && rate.validFrom > named.validTo);
  return apart ? "never_together" : null;
}

/** A charge's place on the quote, on one date. */
export interface ChargePlace<T> {
  /** The rate whose own place it was. */
  readonly charge: T;
  /** Those who hold it: they are charged. */
  readonly holders: ReadonlySet<T>;
  /** Those who have lost it, each with the rates that took it from them. */
  readonly lostTo: ReadonlyMap<T, readonly T[]>;
}

/** Who holds the place that a rate once held: itself, or whoever took it, followed step by step. */
export function holdersFrom<T>(place: ChargePlace<T>, rate: T): readonly T[] {
  if (place.holders.has(rate)) return [rate];
  return [...new Set((place.lostTo.get(rate) ?? []).flatMap((taker) => holdersFrom(place, taker)))];
}

interface Taken<T> { readonly place: ChargePlace<T>; readonly from: T; readonly to: T }

/** Whose places a rate takes, as the rates for more dates hold them. Nobody's
 *  where it is made for none, or there is none to take: then it has its own. */
function takenBy<T extends RateSpecificityFields>(rate: T, wider: readonly T[], places: readonly ChargePlace<T>[]): readonly Taken<T>[] {
  const said = rate.replaces ?? null;
  if (said?.kind === "none") return [];
  const named = said?.kind === "rate" ? wider.find(({ id }) => id?.toLowerCase() === said.ruleId.toLowerCase()) : undefined;
  if (named === undefined) return places.flatMap((place) => [...place.holders].map((from) => ({ place, from, to: rate })));
  const held = places.filter(({ holders }) => holders.has(named));
  return (held.length > 0 ? held : places).flatMap((place) => holdersFrom(place, named).map((from) => ({ place, from, to: rate })));
}

/**
 * The places on the quote, among rules that are all valid on one date, and who
 * holds each: a rate that names a charge takes the place of that charge, and
 * of no other. Worked out in each group of one room, time of day and way of
 * charging, from the rates for the most dates to those for the fewest.
 */
export function chargePlaces<T extends RateSpecificityFields>(rules: readonly T[]): readonly ChargePlace<T>[] {
  const groups = new Map<string, T[]>();
  for (const rule of rules) groups.set(alternativesKey(rule), [...groups.get(alternativesKey(rule)) ?? [], rule]);
  return [...groups.values()].flatMap((group) => {
    let places: readonly ChargePlace<T>[] = [];
    for (const span of [...new Set(group.map(datedSpan))].sort((one, other) => other - one)) {
      const wider = group.filter((rule) => datedSpan(rule) > span);
      const next = group.filter((rule) => datedSpan(rule) === span);
      // Those for as many dates as each other all take from the places as they were.
      const taken = next.flatMap((rate) => takenBy(rate, wider, places));
      const own = next.filter((rate) => !taken.some(({ to }) => to === rate));
      places = [
        ...places.map((place) => {
          const here = taken.filter((one) => one.place === place);
          const lostTo = new Map(place.lostTo);
          for (const { from, to } of here) lostTo.set(from, [...lostTo.get(from) ?? [], to]);
          const holders = [...place.holders, ...here.map(({ to }) => to)].filter((rate) => !lostTo.has(rate));
          return { charge: place.charge, holders: new Set(holders), lostTo };
        }),
        ...own.map((charge) => ({ charge, holders: new Set([charge]), lostTo: new Map<T, readonly T[]>() })),
      ];
    }
    return places;
  });
}

/** The charges whose place each rule holds or has held: its own, or those it was made for. */
export function chargesOf<T extends RateSpecificityFields>(rules: readonly T[]): Map<T, readonly T[]> {
  const places = chargePlaces(rules);
  const theirs = (rule: T): readonly T[] => places.filter(({ holders, lostTo }) => holders.has(rule) || lostTo.has(rule)).map(({ charge }) => charge);
  return new Map(rules.map((rule) => [rule, rules.filter((other) => theirs(rule).includes(other))]));
}

/**
 * Which rules each set-aside rule gives way to, among rules that are all
 * valid on one date: those who hold at the end what it held, in their order.
 * A rule absent from the map stands.
 */
export function rateReplacements<T extends RateSpecificityFields>(rules: readonly T[]): Map<T, readonly T[]> {
  const places = chargePlaces(rules);
  const standing = new Set(places.flatMap(({ holders }) => [...holders]));
  return new Map(rules.filter((rule) => !standing.has(rule)).map((rule) => {
    const now = new Set(places.flatMap((place) => holdersFrom(place, rule)));
    return [rule, rules.filter((other) => now.has(other))];
  }));
}

/** The rules that stand on a date, among rules all valid on it, in their order. */
export function standingRates<T extends RateSpecificityFields>(rules: readonly T[]): T[] {
  const standing = new Set(chargePlaces(rules).flatMap(({ holders }) => [...holders]));
  return rules.filter((rule) => standing.has(rule));
}

// ---------------------------------------------------------------------------
// 3. Suggestions
// ---------------------------------------------------------------------------

const DateOnlySchema = z.string().regex(DATE_ONLY);

/** raise and lower carry a range; too_little_history carries the facts only. */
export const PRICING_ADVICE_KINDS = ["raise", "lower", "too_little_history"] as const;
export const PricingAdviceKindSchema = z.enum(PRICING_ADVICE_KINDS);
export type PricingAdviceKind = z.infer<typeof PricingAdviceKindSchema>;

export const PRICING_ADVICE_DIRECTIONS = ["up", "down", "none"] as const;

/** One reason, in the venue's words, with the records it rests on. */
export const PricingAdviceReasonSchema = z.object({
  text: z.string().min(1).max(400),
  direction: z.enum(PRICING_ADVICE_DIRECTIONS),
  records: z.number().int().nonnegative(),
});
export type PricingAdviceReason = z.infer<typeof PricingAdviceReasonSchema>;

/** A suggestion's key: the rate, the date and what is suggested. Dismissing
 *  it holds while the suggestion says the same; a change of kind shows again. */
export const PRICING_ADVICE_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:\d{4}-\d{2}-\d{2}:(raise|lower|too_little_history)$/u;
export const PricingAdviceKeySchema = z.string().regex(PRICING_ADVICE_KEY);

export function pricingAdviceKey(ruleId: string, date: string, kind: PricingAdviceKind): string {
  return `${ruleId.toLowerCase()}:${date}:${kind}`;
}

export const PricingAdviceItemSchema = z.object({
  key: PricingAdviceKeySchema,
  kind: PricingAdviceKindSchema,
  /** The rate that prices this room, date and time now. */
  ruleId: z.uuid(),
  ruleName: z.string(),
  spaceId: z.uuid(),
  roomName: z.string(),
  date: DateOnlySchema,
  /** "Evening, 19:00–00:30", "Any time". */
  dayPart: z.string(),
  per: z.enum(["booking", "hour", "head"]),
  currency: z.string().length(3),
  currentMinor: z.number().int().nonnegative(),
  /** The suggested range and its middle, in pence; null when there is too
   *  little history to suggest a figure. */
  lowMinor: z.number().int().nonnegative().nullable(),
  highMinor: z.number().int().nonnegative().nullable(),
  suggestedMinor: z.number().int().nonnegative().nullable(),
  reasons: z.array(PricingAdviceReasonSchema),
  /** Every record the suggestion rests on: bookings, enquiries, accepted
   *  quote lines. */
  records: z.number().int().nonnegative(),
  leadDays: z.number().int().nonnegative(),
  /** Accepting edits the rate itself when it is already this date's own
   *  rate; otherwise a rate for this date is added beside the everyday one. */
  accept: z.enum(["edit", "add_dated"]),
});
export type PricingAdviceItem = z.infer<typeof PricingAdviceItemSchema>;

export const PricingAdviceSchema = z.object({
  computedAt: z.iso.datetime({ offset: true }),
  timezone: z.string(),
  from: DateOnlySchema,
  through: DateOnlySchema,
  /** The first date the venue's own book holds anything; null for none. */
  recordsBegin: DateOnlySchema.nullable(),
  basis: z.object({
    bookings: z.number().int().nonnegative(),
    enquiries: z.number().int().nonnegative(),
    acceptedQuoteLines: z.number().int().nonnegative(),
    /** Accepted lines not counted, because their prices are written the other
     *  way with VAT than the list's, or nobody can tell. An API from before
     *  quotes had VAT leaves it out. */
    linesOtherVat: z.number().int().nonnegative().optional(),
  }),
  /** Provisional holds that went on to be confirmed, of those decided. */
  conversion: z.object({ confirmed: z.number().int().nonnegative(), decided: z.number().int().nonnegative() }).nullable(),
  /** Room, date and time combinations looked at. */
  checked: z.number().int().nonnegative(),
  /** Of those, how many the current rate suits. */
  rateHolds: z.number().int().nonnegative(),
  /** Of those, how many the venue's record is too thin to judge. */
  tooLittleHistory: z.number().int().nonnegative(),
  dismissed: z.number().int().nonnegative(),
  /** Suggestions found, before the list is cut to its first page. */
  total: z.number().int().nonnegative(),
  items: z.array(PricingAdviceItemSchema),
});
export type PricingAdvice = z.infer<typeof PricingAdviceSchema>;

export const PricingAdviceDismissalSchema = z.object({ key: PricingAdviceKeySchema }).strict();
export type PricingAdviceDismissal = z.infer<typeof PricingAdviceDismissalSchema>;
