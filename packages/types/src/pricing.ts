import { z } from "zod";
import { VenueIdSchema } from "./venue.js";
import { SpaceIdSchema } from "./space.js";
import { RateReplacesSchema, sameReplaces, type RateReplaces } from "./pricing-desk.js";

// ---------------------------------------------------------------------------
// Pricing Rule ID — UUID v4
// ---------------------------------------------------------------------------

export const PricingRuleIdSchema = z.uuid();

export type PricingRuleId = z.infer<typeof PricingRuleIdSchema>;

// ---------------------------------------------------------------------------
// Currency — ISO 4217 currency code (GBP for V1, extensible)
// ---------------------------------------------------------------------------

export const SUPPORTED_CURRENCIES = ["GBP"] as const;

export const CurrencySchema = z.enum(SUPPORTED_CURRENCIES);

export type Currency = z.infer<typeof CurrencySchema>;

// ---------------------------------------------------------------------------
// Pricing Type — how the amount is interpreted
// ---------------------------------------------------------------------------

export const PRICING_TYPES = ["flat_rate", "per_hour", "per_head", "tiered"] as const;

export const PricingTypeSchema = z.enum(PRICING_TYPES);

export type PricingType = z.infer<typeof PricingTypeSchema>;

// ---------------------------------------------------------------------------
// Tier — for tiered pricing (up to N guests = X amount)
// ---------------------------------------------------------------------------

export const TierSchema = z.object({
  upTo: z.number().positive("Tier threshold must be positive"),
  amount: z.number().nonnegative("Tier amount must not be negative"),
});

export type Tier = z.infer<typeof TierSchema>;

// ---------------------------------------------------------------------------
// Pricing Rule — venue-specific pricing configuration
//
// Each rule defines a single charge type. Multiple rules per space/venue are
// stacked as line items during price calculation. Rules can be scoped to a
// specific space (spaceId) or apply venue-wide (spaceId: null).
// ---------------------------------------------------------------------------

const MAX_PRICE = 1_000_000;
const MAX_HOURS = 168; // one week
const MAX_GUESTS = 10_000;

// What a refused rule is told. The Pricing desk shows a refusal's words as
// they come, so each is plain and says the limit.
const countWords = new Intl.NumberFormat("en-GB");
const PRICE_TOO_HIGH = `A price can be at most £${countWords.format(MAX_PRICE)}.`;
const LEAST_HOURS_TOO_HIGH = `The least hours a rate charges for can be at most ${countWords.format(MAX_HOURS)}, one week.`;
const LEAST_GUESTS_TOO_HIGH = `The least guests a rate charges for can be at most ${countWords.format(MAX_GUESTS)}.`;
const POUNDS_ONLY = "Prices are in pounds (GBP). No other currency can be saved.";
const WHOLE_PENCE = "A price is in pounds and pence: at most two figures after the point.";

/** Whether an amount is whole pence. The amount column keeps two places
 *  after the point, so £1.125 would be kept as £1.13, a price nobody set. */
function isWholePence(amount: number): boolean {
  return Number(amount.toFixed(2)) === amount;
}

/** A price as a rule is saved with it, the rule's own amount or a tier's:
 *  whole pence, and no more than the most a price can be. */
export const SavedPriceSchema = z.number().nonnegative().max(MAX_PRICE, PRICE_TOO_HIGH).refine(isWholePence, WHOLE_PENCE);

/** Date string in YYYY-MM-DD format. */
const DateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD");

export const PricingRuleSchema = z.object({
  id: PricingRuleIdSchema,
  venueId: VenueIdSchema,
  spaceId: SpaceIdSchema.nullable(),
  name: z.string().min(1, "Name must not be empty").max(200, "Name must be at most 200 characters"),
  type: PricingTypeSchema,
  amount: z.number().nonnegative("Amount must not be negative").max(MAX_PRICE, `Amount must be at most ${String(MAX_PRICE)}`),
  currency: CurrencySchema,
  minHours: z.number().int().positive().max(MAX_HOURS).nullable(),
  minGuests: z.number().int().positive().max(MAX_GUESTS).nullable(),
  tiers: z.array(TierSchema).nullable(),
  dayOfWeekModifiers: z.record(z.string(), z.number().positive()).nullable(),
  seasonalModifiers: z.record(z.string(), z.number().positive()).nullable(),
  validFrom: DateStringSchema.nullable(),
  validTo: DateStringSchema.nullable(),
  isActive: z.boolean(),
  createdAt: z.iso.datetime({ message: "createdAt must be an ISO 8601 datetime string" }),
  updatedAt: z.iso.datetime({ message: "updatedAt must be an ISO 8601 datetime string" }),
});

export type PricingRule = z.infer<typeof PricingRuleSchema>;

// ---------------------------------------------------------------------------
// Create Pricing Rule — input for POST /venues/:venueId/pricing
//
// What a rule may be saved with. The API's rule routes are built on this
// schema (routes/pricing-rules.ts), so these are the limits enforced: an
// amount, least hours and least guests no greater than their columns hold
// (numeric(10,2) and integer; the price list reads an amount of up to seven
// digits of pounds) and in whole pence, a tier's price held to the same, and
// pounds only, as every estimate and quote is.
// ---------------------------------------------------------------------------

export const CreatePricingRuleSchema = z.object({
  spaceId: z.uuid().nullable().optional(),
  name: z.string().trim().min(1).max(200),
  type: PricingTypeSchema,
  amount: SavedPriceSchema,
  currency: z.enum(SUPPORTED_CURRENCIES, { error: POUNDS_ONLY }).default("GBP"),
  minHours: z.number().int().positive().max(MAX_HOURS, LEAST_HOURS_TOO_HIGH).nullable().optional(),
  minGuests: z.number().int().positive().max(MAX_GUESTS, LEAST_GUESTS_TOO_HIGH).nullable().optional(),
  tiers: z.array(TierSchema.extend({ amount: SavedPriceSchema })).nullable().optional(),
  dayOfWeekModifiers: z.record(z.string(), z.number().positive()).nullable().optional(),
  seasonalModifiers: z.record(z.string(), z.number().positive()).nullable().optional(),
  validFrom: DateStringSchema.nullable().optional(),
  validTo: DateStringSchema.nullable().optional(),
  /** What it takes the place of on its dates. Left out by a page from before
   *  it could be said: nothing on a new rule, and no change on one that is. */
  replaces: RateReplacesSchema.nullable().optional(),
  isActive: z.boolean().default(true),
});

export type CreatePricingRule = z.infer<typeof CreatePricingRuleSchema>;

// ---------------------------------------------------------------------------
// A change to a rule, held to what was seen of it
//
// The price list is read, then changed some minutes later. A change says what
// the person had in front of them, so a price a colleague has saved since is
// refused and shown, never written over by somebody who has not seen it.
// ---------------------------------------------------------------------------

export const PRICING_RULE_SEEN_FIELDS = [
  "name", "type", "amount", "spaceId", "isActive",
  "replaces",
  "appliesFrom", "appliesUntil", "validFrom", "validTo", "minHours", "minGuests",
] as const;
export type PricingRuleSeenField = (typeof PRICING_RULE_SEEN_FIELDS)[number];
type PricingRuleSeenValue = string | number | boolean | RateReplaces | null;

/** What each field is read with, and is said with: £45 means one thing a head
 *  and another for the booking, and one end of a time or of a period is
 *  judged with the other. */
const READ_WITH: Readonly<Partial<Record<PricingRuleSeenField, PricingRuleSeenField>>> = {
  type: "amount", amount: "type", minHours: "type", minGuests: "type",
  appliesFrom: "appliesUntil", appliesUntil: "appliesFrom", validFrom: "validTo", validTo: "validFrom",
};

/** The fields a change says it saw: those it changes, and what each is read with. */
export function pricingRuleFieldsToSay(changed: readonly PricingRuleSeenField[]): PricingRuleSeenField[] {
  const said = new Set(changed.flatMap((field) => [field, READ_WITH[field] ?? field]));
  return PRICING_RULE_SEEN_FIELDS.filter((field) => said.has(field));
}

/** What the person saw, field by field, as the price list gave it: the amount
 *  in pounds, a time of day with its seconds or without. */
export const PricingRuleSeenSchema = z.object({
  name: z.string(),
  type: PricingTypeSchema,
  amount: z.number(),
  spaceId: z.string().nullable(),
  isActive: z.boolean(),
  replaces: RateReplacesSchema.nullable(),
  appliesFrom: z.string().nullable(),
  appliesUntil: z.string().nullable(),
  validFrom: z.string().nullable(),
  validTo: z.string().nullable(),
  minHours: z.number().nullable(),
  minGuests: z.number().nullable(),
}).partial().strict();
export type PricingRuleSeen = z.infer<typeof PricingRuleSeenSchema>;

/** What a rule takes the place of is a value of two parts; every other is one. */
function sameSeenValue(one: PricingRuleSeenValue, other: PricingRuleSeenValue): boolean {
  if (typeof one !== "object" || typeof other !== "object") return one === other;
  return sameReplaces(one, other);
}

/** The fields named in `seen` whose value in `stored` is neither what the
 *  person saw nor what `setting` gives them: someone else has changed them
 *  since. */
export function pricingRuleFieldsChangedSinceSeen(
  stored: Readonly<Record<PricingRuleSeenField, PricingRuleSeenValue>>,
  seen: PricingRuleSeen,
  setting: Readonly<Partial<Record<PricingRuleSeenField, PricingRuleSeenValue>>>,
): PricingRuleSeenField[] {
  return PRICING_RULE_SEEN_FIELDS.filter((field) => {
    const saw = seen[field];
    if (saw === undefined) return false;
    const now = stored[field];
    if (sameSeenValue(now, saw)) return false;
    const set = setting[field];
    return set === undefined || !sameSeenValue(now, set);
  });
}

/** The refusal's code. Its details are the fields, and the rule as it stands. */
export const PRICING_RULE_CHANGED_SINCE_SEEN = "PRICING_RULE_CHANGED_SINCE_SEEN";

// ---------------------------------------------------------------------------
// Price Estimate Request — input for POST /venues/:venueId/pricing/estimate
// ---------------------------------------------------------------------------

/** Time string in HH:MM format. */
const TimeStringSchema = z.string().regex(/^\d{2}:\d{2}$/, "Time must be HH:MM");

export const PriceEstimateRequestSchema = z.object({
  spaceId: SpaceIdSchema,
  eventDate: DateStringSchema,
  startTime: TimeStringSchema,
  endTime: TimeStringSchema,
  guestCount: z.number().int("Guest count must be an integer").min(1, "Guest count must be at least 1").max(MAX_GUESTS, `Guest count must be at most ${String(MAX_GUESTS)}`),
});

export type PriceEstimateRequest = z.infer<typeof PriceEstimateRequestSchema>;

// ---------------------------------------------------------------------------
// Price Estimate Response — breakdown returned by the calculator
// ---------------------------------------------------------------------------

export const LineItemSchema = z.object({
  ruleName: z.string().min(1),
  description: z.string(),
  amount: z.number().nonnegative(),
});

export type LineItem = z.infer<typeof LineItemSchema>;

export const ModifierSchema = z.object({
  name: z.string().min(1),
  multiplier: z.number().positive(),
});

export type Modifier = z.infer<typeof ModifierSchema>;

/** A rate that holds for the booking and is not in the figure, because it is
 *  held in another currency: unlike currencies are never added together. */
export const OtherCurrencyRateSchema = z.object({
  ruleName: z.string().min(1),
  currency: z.string().length(3),
});

export type OtherCurrencyRate = z.infer<typeof OtherCurrencyRateSchema>;

export const PriceEstimateResponseSchema = z.object({
  lineItems: z.array(LineItemSchema),
  subtotal: z.number().nonnegative(),
  modifiers: z.array(ModifierSchema),
  total: z.number().nonnegative(),
  /** The one currency of every line, the subtotal and the total. */
  currency: CurrencySchema,
  /** The rates left out of the figure for being held in another currency.
   *  An answer from before this field was sent has none. */
  otherCurrencyRates: z.array(OtherCurrencyRateSchema).optional(),
});

export type PriceEstimateResponse = z.infer<typeof PriceEstimateResponseSchema>;
