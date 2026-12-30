import { z } from "zod";
import { VenueIdSchema } from "./venue.js";
import { SpaceIdSchema } from "./space.js";
import { ConfigurationIdSchema } from "./configuration.js";
import { EnquiryIdSchema } from "./enquiry.js";
import { UserIdSchema } from "./user.js";
import { CurrencySchema, PricingRuleIdSchema } from "./pricing.js";
import { ShortCodeSchema } from "./url-identifiers.js";
import { isCalendarDate } from "./calendar-date.js";
import { VAT_BASES, VAT_RATE_WHOLE, VAT_TREATMENTS, carriesVat, type VatBasis } from "./vat.js";
import { MAX_MINOR_UNIT_AMOUNT } from "./minor-units.js";
import { ScheduleSchema, scheduleIsWhole } from "./schedule.js";
import {
  CanonicalJsonValueSchema,
  sha256Hex,
  stableCanonicalJson,
} from "./canonical-layout-snapshot.js";

// ---------------------------------------------------------------------------
// Proposal / Quote v0 — T-427 phase 1 (schema layer only)
//
// First-class commercial domain objects: a Proposal is the client-facing
// document built from an enquiry and (optionally) a planner configuration;
// a Quote is its priced component. Versions are immutable snapshots (the
// configuration_sheet_snapshots pattern); status changes are audited through
// a history table (the enquiry_status_history pattern); money is integer
// minor units only (the services/money.ts engine contract) — no
// floating-point amounts anywhere in this module.
//
// SAFE language: nothing here encodes or permits legal/fire/occupancy
// certainty claims. Client-facing payload text is guarded against
// unsupported claim phrases at the schema boundary.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// IDs — UUID v4
// ---------------------------------------------------------------------------

export const ProposalIdSchema = z.uuid();
export type ProposalId = z.infer<typeof ProposalIdSchema>;

export const ProposalVersionIdSchema = z.uuid();
export type ProposalVersionId = z.infer<typeof ProposalVersionIdSchema>;

export const QuoteIdSchema = z.uuid();
export type QuoteId = z.infer<typeof QuoteIdSchema>;

export const QuoteLineItemIdSchema = z.uuid();
export type QuoteLineItemId = z.infer<typeof QuoteLineItemIdSchema>;

// ---------------------------------------------------------------------------
// Money — integer minor units (pence). Mirrors the API money engine: amounts
// are NEVER floating-point major units. £1,000,000 ceiling matches the
// pricing module's MAX_PRICE at minor-unit scale.
// ---------------------------------------------------------------------------

export { MAX_MINOR_UNIT_AMOUNT };

export const MinorUnitAmountSchema = z
  .number()
  .int("Money must be an integer count of minor units (pence)")
  .nonnegative("Money must not be negative")
  .max(MAX_MINOR_UNIT_AMOUNT, `Amount must be at most ${String(MAX_MINOR_UNIT_AMOUNT)} minor units`);

export type MinorUnitAmount = z.infer<typeof MinorUnitAmountSchema>;

/**
 * A total of many amounts, such as a venue's pipeline or an event's revenue
 * scenarios. Each amount is capped by MinorUnitAmountSchema, but their sum is
 * not: a venue with more than £1,000,000 of quotes must still get a total. It
 * is bounded only by exact integer arithmetic.
 */
export const AggregateMinorUnitAmountSchema = z
  .number()
  .int("Money must be an integer count of minor units (pence)")
  .nonnegative("Money must not be negative")
  .max(Number.MAX_SAFE_INTEGER, "Total exceeds exact integer precision");

// ---------------------------------------------------------------------------
// Proposal status — matches the role-gated lifecycle the phase-2 routes will
// enforce. `changes_requested` mirrors the configuration review vocabulary so
// client feedback loops read the same way across the product.
// ---------------------------------------------------------------------------

export const PROPOSAL_STATUSES = [
  "draft",
  "sent",
  "changes_requested",
  "accepted",
  "declined",
  "expired",
  "withdrawn",
  "archived",
] as const;

export const ProposalStatusSchema = z.enum(PROPOSAL_STATUSES);
export type ProposalStatus = z.infer<typeof ProposalStatusSchema>;

export const VALID_PROPOSAL_TRANSITIONS: Readonly<
  Record<ProposalStatus, readonly ProposalStatus[]>
> = {
  draft: ["sent", "withdrawn"],
  sent: ["accepted", "declined", "changes_requested", "expired", "withdrawn"],
  changes_requested: ["sent", "withdrawn"],
  accepted: ["archived"],
  declined: ["archived"],
  expired: ["archived"],
  withdrawn: ["archived"],
  archived: [],
};

/** Returns true if transitioning from `from` to `to` is a legal state change. */
export function isValidProposalTransition(
  from: ProposalStatus,
  to: ProposalStatus,
): boolean {
  return VALID_PROPOSAL_TRANSITIONS[from].includes(to);
}

/** Statuses in which the proposing team may still edit content. */
export function isProposalEditable(status: ProposalStatus): boolean {
  return status === "draft" || status === "changes_requested";
}

/** Statuses that require `sentAt` to be populated (the row has left draft). */
export const PROPOSAL_STATUSES_REQUIRING_SENT_AT = [
  "sent",
  "changes_requested",
  "accepted",
  "declined",
  "expired",
] as const;

// ---------------------------------------------------------------------------
// Quote status — quotes are superseded (replaced by a sibling), not versioned.
// ---------------------------------------------------------------------------

export const QUOTE_STATUSES = [
  "draft",
  "issued",
  "accepted",
  "declined",
  "superseded",
  "expired",
] as const;

export const QuoteStatusSchema = z.enum(QUOTE_STATUSES);
export type QuoteStatus = z.infer<typeof QuoteStatusSchema>;

export const VALID_QUOTE_TRANSITIONS: Readonly<
  Record<QuoteStatus, readonly QuoteStatus[]>
> = {
  draft: ["issued"],
  issued: ["accepted", "declined", "superseded", "expired"],
  accepted: [],
  declined: [],
  superseded: [],
  expired: [],
};

/** Returns true if transitioning from `from` to `to` is a legal state change. */
export function isValidQuoteTransition(from: QuoteStatus, to: QuoteStatus): boolean {
  return VALID_QUOTE_TRANSITIONS[from].includes(to);
}

// ---------------------------------------------------------------------------
// Claim guard — client-facing proposal text must not carry certainty claims
// the platform cannot support. Mirrors the public-claim-guard house tests at
// the schema boundary so unsupported wording cannot even be persisted.
// ---------------------------------------------------------------------------

export const PROPOSAL_UNSUPPORTED_CLAIM_PHRASES = [
  "fire approved",
  "certified safe",
  "legally compliant",
  "survey-grade",
  "approved for occupancy",
  "guaranteed accessible",
  "production ready",
  "photoreal digital twin",
] as const;

/** Returns the first unsupported claim phrase found in `text`, or null. */
export function findUnsupportedProposalClaim(text: string): string | null {
  const lower = text.toLowerCase();
  for (const phrase of PROPOSAL_UNSUPPORTED_CLAIM_PHRASES) {
    if (lower.includes(phrase)) {
      return phrase;
    }
  }
  return null;
}

const MAX_TITLE_LENGTH = 200;
/** The most a proposal's name holds, for the screen that takes one. */
export const MAX_PROPOSAL_TITLE_LENGTH = MAX_TITLE_LENGTH;
const MAX_NAME_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 500;
/** The longest message to a client a proposal version holds. */
export const MAX_CLIENT_MESSAGE_LENGTH = 4000;
const MAX_CAPACITY_NOTE_LENGTH = 500;
const MAX_NOTES_LENGTH = 2000;

export const MAX_QUOTE_LINE_ITEMS = 200;
export const MAX_LINE_ITEM_QUANTITY = 10_000;
/** The longest name a quote holds. */
export const MAX_QUOTE_NAME_LENGTH = MAX_NAME_LENGTH;
/** The longest description a quote line holds. */
export const MAX_QUOTE_LINE_DESCRIPTION_LENGTH = MAX_DESCRIPTION_LENGTH;

/** A real calendar date written YYYY-MM-DD: 30 February has the shape, but no
 *  database column takes it. */
const DateStringSchema = z.string().refine(isCalendarDate, "Use a real date, written YYYY-MM-DD.");

/** Lowercase 64-hex SHA-256, matching the sheet-snapshot source_hash contract. */
const Sha256HexSchema = z.string().regex(/^[a-f0-9]{64}$/, "Hash must be 64 lowercase hex characters");

// ---------------------------------------------------------------------------
// Quote line item — quantity is an integer so unit × quantity is EXACT in
// minor units; `lineTotalMinor` must equal that product (no hidden rounding).
// ---------------------------------------------------------------------------

const QuoteLineItemBaseSchema = z.object({
  id: QuoteLineItemIdSchema,
  quoteId: QuoteIdSchema,
  pricingRuleId: PricingRuleIdSchema.nullable(),
  description: z.string().trim().min(1).max(MAX_DESCRIPTION_LENGTH),
  quantity: z.number().int().min(1).max(MAX_LINE_ITEM_QUANTITY),
  unitAmountMinor: MinorUnitAmountSchema,
  lineTotalMinor: MinorUnitAmountSchema,
  sortOrder: z.number().int().nonnegative(),
});

function lineTotalIsExact(
  item: { quantity: number; unitAmountMinor: number; lineTotalMinor: number },
  ctx: z.RefinementCtx,
): void {
  if (item.lineTotalMinor !== item.unitAmountMinor * item.quantity) {
    ctx.addIssue({
      code: "custom",
      path: ["lineTotalMinor"],
      message: "lineTotalMinor must equal unitAmountMinor × quantity exactly",
    });
  }
}

export const QuoteLineItemSchema = QuoteLineItemBaseSchema.superRefine(lineTotalIsExact);
export type QuoteLineItem = z.infer<typeof QuoteLineItemSchema>;

// ---------------------------------------------------------------------------
// Quote — venue-scoped, soft-deleted, minor-unit totals. A replaced quote is
// marked `superseded` and points at its successor.
// ---------------------------------------------------------------------------

export const QuoteSchema = z.object({
  id: QuoteIdSchema,
  venueId: VenueIdSchema,
  opportunityId: z.uuid().nullable(),
  proposalId: ProposalIdSchema.nullable(),
  enquiryId: EnquiryIdSchema.nullable(),
  spaceId: SpaceIdSchema.nullable(),
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  status: QuoteStatusSchema,
  currency: CurrencySchema,
  subtotalMinor: MinorUnitAmountSchema,
  totalMinor: MinorUnitAmountSchema,
  validUntil: DateStringSchema.nullable(),
  supersededByQuoteId: QuoteIdSchema.nullable(),
  notes: z.string().max(MAX_NOTES_LENGTH).nullable(),
  createdBy: UserIdSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  deletedAt: z.iso.datetime().nullable(),
});

export type Quote = z.infer<typeof QuoteSchema>;

/** Quote with its line items; subtotal must be the EXACT sum of line totals. */
export const QuoteWithLineItemsSchema = QuoteSchema.extend({
  lineItems: z.array(QuoteLineItemSchema).max(MAX_QUOTE_LINE_ITEMS),
}).superRefine((quote, ctx) => {
  let sum = 0;
  for (const item of quote.lineItems) {
    sum += item.lineTotalMinor;
  }
  if (quote.subtotalMinor !== sum) {
    ctx.addIssue({
      code: "custom",
      path: ["subtotalMinor"],
      message: "subtotalMinor must equal the exact sum of line item totals",
    });
  }
});

export type QuoteWithLineItems = z.infer<typeof QuoteWithLineItemsSchema>;

// ---------------------------------------------------------------------------
// Create inputs — totals are NOT accepted from clients; the API computes them
// with the exact minor-unit engine in phase 2.
// ---------------------------------------------------------------------------

export const CreateQuoteLineItemSchema = z.object({
  pricingRuleId: PricingRuleIdSchema.nullable().optional(),
  description: z.string().trim().min(1).max(MAX_DESCRIPTION_LENGTH),
  quantity: z.number().int().min(1).max(MAX_LINE_ITEM_QUANTITY),
  unitAmountMinor: MinorUnitAmountSchema,
  /** How the line stands with VAT, where the venue is registered. Its rate and its pence are the API's to work out. */
  vatTreatment: z.enum(VAT_TREATMENTS).optional(),
});

export type CreateQuoteLineItem = z.infer<typeof CreateQuoteLineItemSchema>;

export const CreateQuoteSchema = z.object({
  venueId: VenueIdSchema,
  opportunityId: z.uuid().nullable().optional(),
  proposalId: ProposalIdSchema.nullable().optional(),
  enquiryId: EnquiryIdSchema.nullable().optional(),
  spaceId: SpaceIdSchema.nullable().optional(),
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  currency: CurrencySchema.default("GBP"),
  validUntil: DateStringSchema.nullable().optional(),
  notes: z.string().max(MAX_NOTES_LENGTH).nullable().optional(),
  lineItems: z.array(CreateQuoteLineItemSchema).min(1).max(MAX_QUOTE_LINE_ITEMS),
  /** How the venue's prices stand with VAT and what the quote comes to, as the
   *  person read them. They are held against the API's own, which are what is
   *  saved. A page that says nothing of VAT leaves it out. */
  vat: z.object({
    basis: z.enum(VAT_BASES),
    vatMinor: AggregateMinorUnitAmountSchema,
    totalMinor: AggregateMinorUnitAmountSchema,
  }).optional(),
}).superRefine((quote, ctx) => {
  const stated = quote.vat !== undefined && quote.vat.basis !== "not_registered";
  quote.lineItems.forEach((line, index) => {
    if ((line.vatTreatment !== undefined) === stated) return;
    ctx.addIssue({
      code: "custom", path: ["lineItems", index, "vatTreatment"],
      message: stated ? "Every line of a quote with VAT must say how it stands with VAT." : "A quote that says nothing of VAT has no line that does.",
    });
  });
});

export type CreateQuote = z.infer<typeof CreateQuoteSchema>;

// ---------------------------------------------------------------------------
// Proposal version payload — the immutable client-facing content snapshot.
// Hash policy mirrors canonical layout snapshots: domain-prefixed SHA-256 of
// the stable canonical JSON.
// ---------------------------------------------------------------------------

export const PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION = "venviewer.proposal-version.v1";
export const PROPOSAL_VERSION_DIGEST_DOMAIN_PREFIX = "venviewer.proposal-version.v1:";

/** What a line keeps of its VAT (vat.ts). A treatment without a rate comes to
 *  nothing. How the penny was rounded is not worked out again here: it is
 *  checked where a quote is written, and a version somebody accepted must open
 *  whatever the rule is by then. */
const LineVatSchema = z
  .object({
    treatment: z.enum(VAT_TREATMENTS),
    rateBasisPoints: z.number().int().nonnegative().max(VAT_RATE_WHOLE),
    vatMinor: MinorUnitAmountSchema,
  })
  .superRefine((vat, ctx) => {
    if (carriesVat(vat.treatment)) {
      if (vat.rateBasisPoints === 0) {
        ctx.addIssue({ code: "custom", path: ["rateBasisPoints"], message: `A line at the ${vat.treatment} rate must say its rate` });
      }
      return;
    }
    if (vat.rateBasisPoints !== 0 || vat.vatMinor !== 0) {
      ctx.addIssue({ code: "custom", path: ["vatMinor"], message: `A line that is ${vat.treatment} has no rate and no VAT` });
    }
  });

export const QuoteSnapshotLineItemSchema = z
  .object({
    description: z.string().trim().min(1).max(MAX_DESCRIPTION_LENGTH),
    quantity: z.number().int().min(1).max(MAX_LINE_ITEM_QUANTITY),
    unitAmountMinor: MinorUnitAmountSchema,
    /** The line as it is written: with its VAT in it or before it, as the quote says. */
    lineTotalMinor: MinorUnitAmountSchema,
    /** Left out by a quote that says nothing about VAT, and by every version
     *  saved before one could. */
    vat: LineVatSchema.optional(),
  })
  .superRefine(lineTotalIsExact);

export type QuoteSnapshotLineItem = z.infer<typeof QuoteSnapshotLineItemSchema>;

/** A quote says its VAT whole or not at all: on every line or on none, with
 *  the lines' VAT coming to the quote's, and the total what the client pays. */
function vatIsWhole(
  quote: {
    lineItems: readonly { lineTotalMinor: number; vat?: { vatMinor: number } | undefined }[];
    subtotalMinor: number;
    totalMinor: number;
    vat?: { basis: VatBasis; vatMinor: number } | undefined;
  },
  ctx: z.RefinementCtx,
): void {
  const refuse = (path: (string | number)[], message: string): void => { ctx.addIssue({ code: "custom", path, message }); };
  const basis = quote.vat?.basis ?? null;
  const onEachLine = basis === "included" || basis === "added";
  let vatMinor = 0;
  for (const [index, line] of quote.lineItems.entries()) {
    if ((line.vat !== undefined) !== onEachLine) {
      refuse(["lineItems", index, "vat"], onEachLine ? "Every line of a quote that states its VAT must say its own" : "A line cannot state VAT where its quote states none");
      return;
    }
    // No rate is above 100%, so this holds for VAT inside a line and for VAT on top of one.
    if ((line.vat?.vatMinor ?? 0) > line.lineTotalMinor) refuse(["lineItems", index, "vat"], "A line's VAT cannot be more than the line");
    vatMinor += line.vat?.vatMinor ?? 0;
  }
  if (quote.vat === undefined) return;
  if (quote.vat.vatMinor !== vatMinor) refuse(["vat", "vatMinor"], "A quote's VAT must equal the exact sum of its lines' VAT");
  if (quote.totalMinor !== quote.subtotalMinor + (basis === "added" ? vatMinor : 0)) {
    refuse(["totalMinor"], basis === "added" ? "The total must be the lines and the VAT added to them" : "The total must be the sum of the lines, which the VAT is part of");
  }
}

export const QuoteSnapshotSchema = z
  .object({
    quoteId: QuoteIdSchema.nullable(),
    currency: CurrencySchema,
    lineItems: z.array(QuoteSnapshotLineItemSchema).max(MAX_QUOTE_LINE_ITEMS),
    /** The lines as they are written, added up. */
    subtotalMinor: MinorUnitAmountSchema,
    /** What the client pays, on every version: with VAT, once it is stated. */
    totalMinor: MinorUnitAmountSchema,
    /** What of the total is VAT. Left out while nobody has said: no page then
     *  says anything about it. */
    vat: z.object({ basis: z.enum(VAT_BASES), vatMinor: MinorUnitAmountSchema }).optional(),
  })
  .superRefine((snapshot, ctx) => {
    vatIsWhole(snapshot, ctx);
    let sum = 0;
    for (const item of snapshot.lineItems) {
      sum += item.lineTotalMinor;
    }
    if (snapshot.subtotalMinor !== sum) {
      ctx.addIssue({
        code: "custom",
        path: ["subtotalMinor"],
        message: "subtotalMinor must equal the exact sum of line item totals",
      });
    }
  });

export type QuoteSnapshot = z.infer<typeof QuoteSnapshotSchema>;

// ---------------------------------------------------------------------------
// Proposal layout snapshot — an immutable, client-safe top-down geometry of
// the proposed layout (T-427 phase 7). Captured server-side at version-create
// from the linked configuration's placed objects, so it carries NO internal
// IDs: room dimensions in metres plus furniture footprints positioned
// relative to the room origin. Pure numbers/enums — no free text, so no claim
// guard applies. The page renders it as a read-only SVG.
// ---------------------------------------------------------------------------

export const PROPOSAL_LAYOUT_ITEM_KINDS = ["table", "chair", "stage", "other"] as const;
export const ProposalLayoutItemKindSchema = z.enum(PROPOSAL_LAYOUT_ITEM_KINDS);
export type ProposalLayoutItemKind = z.infer<typeof ProposalLayoutItemKindSchema>;

export const PROPOSAL_LAYOUT_ITEM_SHAPES = ["round", "rect"] as const;
export const ProposalLayoutItemShapeSchema = z.enum(PROPOSAL_LAYOUT_ITEM_SHAPES);
export type ProposalLayoutItemShape = z.infer<typeof ProposalLayoutItemShapeSchema>;

export const MAX_PROPOSAL_LAYOUT_ITEMS = 800;
export const MAX_PROPOSAL_ROOM_OUTLINE_POINTS = 200;

export const ProposalLayoutItemSchema = z.object({
  shape: ProposalLayoutItemShapeSchema,
  kind: ProposalLayoutItemKindSchema,
  /** Footprint centre relative to the room origin (0 ≤ xM ≤ roomWidthM). */
  xM: z.number().nonnegative(),
  /** Footprint centre relative to the room origin (0 ≤ zM ≤ roomLengthM). */
  zM: z.number().nonnegative(),
  widthM: z.number().positive(),
  depthM: z.number().positive(),
  rotationDeg: z.number(),
});
export type ProposalLayoutItem = z.infer<typeof ProposalLayoutItemSchema>;

export const ProposalLayoutSnapshotSchema = z.object({
  roomWidthM: z.number().positive(),
  roomLengthM: z.number().positive(),
  items: z.array(ProposalLayoutItemSchema).max(MAX_PROPOSAL_LAYOUT_ITEMS),
  /** The room's own corners in order, from its floor plan, relative to the
   *  room origin. Absent from a version saved before it was kept, and from a
   *  room with more corners than this holds: its drawing is then the box the
   *  room fits in, and the page says so. */
  outline: z.array(z.object({ xM: z.number().nonnegative(), zM: z.number().nonnegative() })).min(3).max(MAX_PROPOSAL_ROOM_OUTLINE_POINTS).optional(),
  /** How many pieces of the layout are past the most a drawing holds. Set, to
   *  nought or more, on every full drawing; absent from a full drawing saved
   *  before it was counted, which may leave pieces out without saying so. */
  itemsOmitted: z.number().int().nonnegative().optional(),
  /** Set on a version saved for a room whose size no client-facing surface
   *  states (isTradesHallRoomSizeWithheld: the Trades Hall Reception Room,
   *  from 5 December 2026). The drawing keeps its scale; its description gives
   *  no size. Absent from every version saved before, which keep what they say. */
  roomSizeWithheld: z.literal(true).optional(),
});
export type ProposalLayoutSnapshot = z.infer<typeof ProposalLayoutSnapshotSchema>;

/**
 * The event a proposal is for (roadmap X1): its date, how many are coming,
 * the occasion and the room, as the venue held them when the version was
 * saved. Frozen with each version, so a later change to the deal never
 * rewrites what a client was sent or accepted.
 */
export const ProposalFactsSchema = z.object({
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).nullable(),
  /** How many are expected. */
  guestCount: z.number().int().nonnegative().nullable(),
  /** How many the client guarantees, which is what they pay for at least,
   *  whoever comes. Left out while nobody has said, and by every version saved
   *  before it was kept. */
  guestsGuaranteed: z.number().int().positive().optional(),
  occasion: z.string().max(200).nullable(),
  roomName: z.string().max(200).nullable(),
  roomSlug: z.string().max(200).nullable(),
});
export type ProposalFacts = z.infer<typeof ProposalFactsSchema>;

/** The guests a price goes by: those the client guarantees once their event
 *  says so, else those expected. Null while neither is known. Whether a room
 *  holds them is another question, and goes by those expected. */
export function guestsPricedFor(facts: Pick<ProposalFacts, "guestCount" | "guestsGuaranteed">): number | null {
  return facts.guestsGuaranteed ?? facts.guestCount;
}

export const ProposalVersionPayloadSchema = z
  .object({
    schemaVersion: z.literal(PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION),
    title: z.string().trim().min(1).max(MAX_TITLE_LENGTH),
    clientMessage: z.string().max(MAX_CLIENT_MESSAGE_LENGTH).nullable(),
    configurationId: ConfigurationIdSchema.nullable(),
    layoutRevision: z.number().int().positive().nullable(),
    capacityNote: z.string().max(MAX_CAPACITY_NOTE_LENGTH).nullable(),
    quote: QuoteSnapshotSchema.nullable(),
    roomSummary: z.string().max(1000).nullable().optional(),
    layoutSummary: z.string().max(1000).nullable().optional(),
    packageSummary: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
    layoutSnapshot: ProposalLayoutSnapshotSchema.nullable().optional(),
    /** Filled by the server when the version is saved; never by a client. */
    facts: ProposalFactsSchema.nullable().optional(),
    /** When it is to be paid (schedule.ts). Left out, never null, by a version
     *  that agrees no payments, and by every version saved before one could. */
    schedule: ScheduleSchema.optional(),
  })
  .superRefine((payload, ctx) => {
    scheduleIsWhole(payload, ctx);
    const guarded: ReadonlyArray<readonly [string, string | null]> = [
      ["title", payload.title],
      ["clientMessage", payload.clientMessage],
      ["capacityNote", payload.capacityNote],
      ["roomSummary", payload.roomSummary ?? null],
      ["layoutSummary", payload.layoutSummary ?? null],
    ];
    for (const [field, text] of guarded) {
      if (text === null) continue;
      const claim = findUnsupportedProposalClaim(text);
      if (claim !== null) {
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: `Unsupported claim phrase "${claim}" is not allowed in client-facing proposal text`,
        });
      }
    }
  });

export type ProposalVersionPayload = z.infer<typeof ProposalVersionPayloadSchema>;

/** Where a client-facing text the payload does not guard carries an
 *  unsupported claim: a quote line, or a thing listed as included. */
export interface UnguardedClaim {
  readonly path: readonly (string | number)[];
  readonly claim: string;
}

/** The first unsupported claim in a version's quote lines or its list of what
 *  is included, both of which the client reads and the contract copies. */
export function findClaimInQuoteOrIncluded(payload: Pick<ProposalVersionPayload, "quote" | "packageSummary">): UnguardedClaim | null {
  for (const [index, line] of (payload.quote?.lineItems ?? []).entries()) {
    const claim = findUnsupportedProposalClaim(line.description);
    if (claim !== null) return { path: ["quote", "lineItems", index, "description"], claim };
  }
  for (const [index, included] of (payload.packageSummary ?? []).entries()) {
    const claim = findUnsupportedProposalClaim(included);
    if (claim !== null) return { path: ["packageSummary", index], claim };
  }
  return null;
}

/**
 * A version as it is written: every text its client will read is held to the
 * claim guard, the quote's lines and the list of what is included with the
 * rest. Only for writing. The payload's own schema above also reads the
 * versions already stored, some from before these were checked, and a client
 * who accepted one must still be able to open it, sign and pay.
 */
export const ProposalVersionContentSchema = ProposalVersionPayloadSchema.superRefine((payload, ctx) => {
  const found = findClaimInQuoteOrIncluded(payload);
  if (found === null) return;
  ctx.addIssue({
    code: "custom",
    path: [...found.path],
    message: `Unsupported claim phrase "${found.claim}" is not allowed in client-facing proposal text`,
  });
});

/** Domain-prefixed SHA-256 of the payload's stable canonical JSON. */
export function proposalVersionPayloadDigest(payload: ProposalVersionPayload): string {
  const canonical = CanonicalJsonValueSchema.parse(payload);
  return sha256Hex(`${PROPOSAL_VERSION_DIGEST_DOMAIN_PREFIX}${stableCanonicalJson(canonical)}`);
}

// ---------------------------------------------------------------------------
// What the next version would take (roadmap X1, the composer's check). A save
// takes the layout's drawing and the event's facts as they stand, not as the
// version it starts from had them; this says, before the save, whether they
// differ. `basis` names exactly what was checked, and a save sent with it is
// refused if what it would take has changed since. No prices and no ids.
// ---------------------------------------------------------------------------

/** The drawing the next version's page would show, against the one the
 *  version it starts from shows: neither has one, the same drawing, a
 *  different one, one where there was none, or none where there was one. */
export const PROPOSAL_NEXT_LAYOUT_CHANGES = ["none", "same", "changed", "added", "removed"] as const;
export const ProposalNextLayoutChangeSchema = z.enum(PROPOSAL_NEXT_LAYOUT_CHANGES);
export type ProposalNextLayoutChange = z.infer<typeof ProposalNextLayoutChangeSchema>;

export const ProposalNextVersionSchema = z.object({
  /** The version compared against: the proposal's latest when checked, or 0
   *  before it has one, when there is nothing to compare with and the check
   *  holds the first save to the event it was written for. */
  basedOn: z.number().int().nonnegative(),
  layout: ProposalNextLayoutChangeSchema,
  facts: z.object({
    /** As `basedOn` froze them; null for a version from before facts were
     *  kept, whose page reads them as they are now. */
    saved: ProposalFactsSchema.nullable(),
    now: ProposalFactsSchema,
  }).strict(),
  basis: Sha256HexSchema,
}).strict();
export type ProposalNextVersion = z.infer<typeof ProposalNextVersionSchema>;

// ---------------------------------------------------------------------------
// Proposal — venue-scoped, soft-deleted, share-linked via the house nanoid
// shortcode. `currentVersion` is 0 until the first version snapshot exists.
// ---------------------------------------------------------------------------

export const ProposalSchema = z.object({
  id: ProposalIdSchema,
  venueId: VenueIdSchema,
  opportunityId: z.uuid().nullable(),
  enquiryId: EnquiryIdSchema.nullable(),
  configurationId: ConfigurationIdSchema.nullable(),
  title: z.string().trim().min(1).max(MAX_TITLE_LENGTH),
  status: ProposalStatusSchema,
  currentVersion: z.number().int().nonnegative(),
  shareCode: ShortCodeSchema.nullable(),
  sentAt: z.iso.datetime().nullable(),
  createdBy: UserIdSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  deletedAt: z.iso.datetime().nullable(),
});

export type Proposal = z.infer<typeof ProposalSchema>;

export const CreateProposalSchema = z.object({
  venueId: VenueIdSchema,
  opportunityId: z.uuid().nullable().optional(),
  enquiryId: EnquiryIdSchema.nullable().optional(),
  configurationId: ConfigurationIdSchema.nullable().optional(),
  title: z.string().trim().min(1).max(MAX_TITLE_LENGTH),
});

export type CreateProposal = z.infer<typeof CreateProposalSchema>;

// ---------------------------------------------------------------------------
// Proposal version — immutable snapshot row (unique per proposal+version,
// versions start at 1 and are gapless; enforced by the API in phase 2 and by
// DB constraints).
// ---------------------------------------------------------------------------

export const ProposalVersionSchema = z.object({
  id: ProposalVersionIdSchema,
  proposalId: ProposalIdSchema,
  version: z.number().int().positive(),
  payload: ProposalVersionPayloadSchema,
  sourceHash: Sha256HexSchema,
  createdBy: UserIdSchema.nullable(),
  createdAt: z.iso.datetime(),
});

export type ProposalVersion = z.infer<typeof ProposalVersionSchema>;

// ---------------------------------------------------------------------------
// Proposal status history — mirrors enquiry_status_history /
// configuration_review_history so the web timeline component renders all
// three the same way.
// ---------------------------------------------------------------------------

export const ProposalStatusHistoryEntryIdSchema = z.uuid();
export type ProposalStatusHistoryEntryId = z.infer<typeof ProposalStatusHistoryEntryIdSchema>;

export const ProposalStatusHistoryEntrySchema = z.object({
  id: ProposalStatusHistoryEntryIdSchema,
  proposalId: ProposalIdSchema,
  fromStatus: ProposalStatusSchema,
  toStatus: ProposalStatusSchema,
  changedBy: UserIdSchema.nullable(),
  note: z.string().max(MAX_NOTES_LENGTH).nullable(),
  createdAt: z.iso.datetime(),
});

export type ProposalStatusHistoryEntry = z.infer<typeof ProposalStatusHistoryEntrySchema>;
