import { z } from "zod";
import {
  LineItemSchema, ModifierSchema, PRICING_RULE_CHANGED_SINCE_SEEN, PRICING_RULE_SEEN_FIELDS, PriceVatSchema, PricingTypeSchema, VAT_BASES, VAT_TREATMENTS,
  type LineItem, type PriceVat, type PricingRuleSeen, type PricingRuleSeenField, type VatTreatment,
} from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// Response schemas — Zod validation at the API boundary.
//
// PricingType, LineItem, and Modifier schemas are reused from @omnitwin/types
// (single source of truth). PricingRule is kept local because the API returns
// `amount` as a string (DB numeric column) while the shared schema uses a
// number. Request types (CreatePricingRuleInput, PriceEstimateInput) stay as
// plain interfaces — they are outbound payloads, not parsed from untrusted
// JSON.
// ---------------------------------------------------------------------------

export type { LineItem };

// A price by guest count, and a day's or month's adjustment (a multiplier),
// as the rule was written. One the API holds in another shape reads as
// undefined, never as none, so nothing is priced without it.
const PricingTiersSchema = z.array(z.object({ upTo: z.number().positive(), amount: z.number().nonnegative() }))
  .nullable().optional().catch(undefined);
const PricingModifiersSchema = z.record(z.string(), z.number().positive()).nullable().optional().catch(undefined);

export const PricingRuleResponseSchema = z.object({
  id: z.string(),
  venueId: z.string(),
  spaceId: z.string().nullable(),
  name: z.string(),
  type: PricingTypeSchema,
  amount: z.string(),
  currency: z.string(),
  minHours: z.number().nullable(),
  minGuests: z.number().nullable(),
  tiers: PricingTiersSchema,
  dayOfWeekModifiers: PricingModifiersSchema,
  seasonalModifiers: PricingModifiersSchema,
  // The time of day the rule is for (0089), "HH:MM:SS" from Postgres or
  // "HH:MM" as sent; both or neither. Older servers send neither.
  appliesFrom: z.string().nullable().optional().catch(undefined),
  appliesUntil: z.string().nullable().optional().catch(undefined),
  isActive: z.boolean(),
  validFrom: z.string().nullable(),
  validTo: z.string().nullable(),
  // Its own VAT; null for the venue's usual. Older servers do not send it.
  vatTreatment: z.enum(VAT_TREATMENTS).nullable().optional().catch(undefined),
  // Said where a quote's prices are picked: its VAT, where that is not the usual.
  otherVat: z.enum(VAT_TREATMENTS).optional().catch(undefined),
});

export type PricingRule = z.infer<typeof PricingRuleResponseSchema>;

const PriceEstimateResponseSchema = z.object({
  lineItems: z.array(LineItemSchema),
  subtotal: z.number(),
  modifiers: z.array(ModifierSchema),
  total: z.number(),
  currency: z.string(),
  /** How the rates it was added up from stand with VAT, once the venue has said. */
  vatBasis: z.enum(VAT_BASES).optional().catch(undefined),
});

export type PriceEstimate = z.infer<typeof PriceEstimateResponseSchema>;

export interface CreatePricingRuleInput {
  readonly name: string;
  readonly type: z.infer<typeof PricingTypeSchema>;
  readonly amount: number;
  readonly currency?: string;
  readonly spaceId?: string | null;
  readonly isActive?: boolean;
  /** The time of day the rule is for, "HH:MM" each, both or neither; both
   *  null (or absent) applies at any time. The API refuses one side alone. */
  readonly appliesFrom?: string | null;
  readonly appliesUntil?: string | null;
  /** The dates the rate is for, "YYYY-MM-DD" each; null is open on that side.
   *  A rate for particular dates takes the place of the everyday rate for the
   *  same room, time and way of charging on those dates. */
  readonly validFrom?: string | null;
  readonly validTo?: string | null;
  readonly minHours?: number | null;
  readonly minGuests?: number | null;
  /** Null for the venue's usual; left out where the form did not ask. */
  readonly vatTreatment?: VatTreatment | null;
  /** Day-of-week and month multipliers ("saturday": 1.2), applied on top of
   *  the price. The Pricing desk only carries them, from the rate a new one
   *  is based on. */
  readonly dayOfWeekModifiers?: Readonly<Record<string, number>> | null;
  readonly seasonalModifiers?: Readonly<Record<string, number>> | null;
  /** The Pricing desk suggestion this rate follows, kept in the change's record. */
  readonly adviceKey?: string | null;
}

/** A change to a rule. Fields left out stay as they are. */
export interface UpdatePricingRuleInput {
  readonly name?: string;
  readonly type?: z.infer<typeof PricingTypeSchema>;
  readonly amount?: number;
  readonly spaceId?: string | null;
  readonly isActive?: boolean;
  readonly appliesFrom?: string | null;
  readonly appliesUntil?: string | null;
  readonly validFrom?: string | null;
  readonly validTo?: string | null;
  readonly minHours?: number | null;
  readonly minGuests?: number | null;
  /** Null for the venue's usual; left out where the form did not ask. */
  readonly vatTreatment?: VatTreatment | null;
  readonly adviceKey?: string | null;
  /** What the person had in front of them of the fields this changes, and of
   *  what each is read with (seenOf, pricing-desk-format.ts). One a colleague
   *  has changed since is refused (rateChangedSinceSeen). An API from before
   *  passes over it and saves as it used to. */
  readonly seen?: PricingRuleSeen;
}

export interface PriceEstimateInput {
  readonly spaceId: string;
  readonly eventDate: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly guestCount: number;
}

// ---------------------------------------------------------------------------
// API functions
// ---------------------------------------------------------------------------

/** The rates, and with them how the list stands with VAT; null while the venue has not said, not there from an API that does not say it. */
export type PriceListRates = readonly PricingRule[] & { readonly vat?: PriceVat | null };

const PriceListSchema = z.object({ data: z.array(PricingRuleResponseSchema), vat: PriceVatSchema.nullable().optional().catch(undefined) });

export async function listPricingRules(venueId: string): Promise<PricingRule[] & PriceListRates> {
  const { data, vat } = await api.getEnvelope(`/venues/${venueId}/pricing`, PriceListSchema);
  return Object.assign(data, { vat });
}

export async function createPricingRule(venueId: string, data: CreatePricingRuleInput): Promise<PricingRule> {
  return api.post(`/venues/${venueId}/pricing`, data, undefined, PricingRuleResponseSchema);
}

export async function updatePricingRule(venueId: string, ruleId: string, data: UpdatePricingRuleInput): Promise<PricingRule> {
  return api.patch(`/venues/${venueId}/pricing/${ruleId}`, data, PricingRuleResponseSchema);
}

/** A change refused because a colleague had changed the rate since it was read. */
export interface RateChangedSinceSeen {
  readonly fields: readonly PricingRuleSeenField[];
  /** The rate as it stands; null when the refusal's details cannot be read. */
  readonly rule: RateAsItStands | null;
}

const RateAsItStandsSchema = PricingRuleResponseSchema.extend({ updatedAt: z.string() });
export type RateAsItStands = z.infer<typeof RateAsItStandsSchema>;

const RateChangedSinceSeenSchema = z.object({ fields: z.array(z.enum(PRICING_RULE_SEEN_FIELDS)), rule: RateAsItStandsSchema });

/** What such a refusal says, or null for any other failure. */
export function rateChangedSinceSeen(caught: unknown): RateChangedSinceSeen | null {
  if (!(caught instanceof ApiError) || caught.code !== PRICING_RULE_CHANGED_SINCE_SEEN) return null;
  const told = RateChangedSinceSeenSchema.safeParse(caught.details);
  return told.success ? told.data : { fields: [], rule: null };
}

export async function deletePricingRule(venueId: string, ruleId: string): Promise<void> {
  await api.delete(`/venues/${venueId}/pricing/${ruleId}`);
}

/** Undo a delete. A delete only marks the rule, so it comes back as it was,
 *  on or off as `isActive` says. */
export async function restorePricingRule(venueId: string, ruleId: string, isActive: boolean): Promise<PricingRule> {
  return api.post(`/venues/${venueId}/pricing/${ruleId}/restore`, { isActive }, undefined, PricingRuleResponseSchema);
}

export async function estimatePrice(venueId: string, data: PriceEstimateInput): Promise<PriceEstimate> {
  return api.post(`/venues/${venueId}/pricing/estimate`, data, undefined, PriceEstimateResponseSchema);
}
