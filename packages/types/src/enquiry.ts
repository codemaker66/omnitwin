import { z } from "zod";
import { VenueIdSchema } from "./venue.js";
import { SpaceIdSchema } from "./space.js";
import { ConfigurationIdSchema } from "./configuration.js";
import { UserIdSchema } from "./user.js";
import { isCalendarDate } from "./calendar-date.js";
import { PlanSendRequestSchema } from "./plan-send-request.js";
import {
  AcquisitionChannelSchema,
  EnquiryAttributionSchema,
  EnquiryEngagementSchema,
  FirstResponseChannelSchema,
} from "./enquiry-funnel.js";

// ---------------------------------------------------------------------------
// Enquiry ID — UUID v4
// ---------------------------------------------------------------------------

export const EnquiryIdSchema = z.uuid();

export type EnquiryId = z.infer<typeof EnquiryIdSchema>;

// ---------------------------------------------------------------------------
// Enquiry State — matches the runtime state machine in
// packages/api/src/state-machines/enquiry.ts
// ---------------------------------------------------------------------------

export const ENQUIRY_STATUSES = [
  "draft",
  "submitted",
  "under_review",
  "approved",
  "rejected",
  "withdrawn",
  "archived",
] as const;

export const EnquiryStatusSchema = z.enum(ENQUIRY_STATUSES);

/** The stages a date may be held for: every stage still going, never one
 *  declined, withdrawn or closed, nor a draft nobody has sent. The Diary
 *  offers a hold for these, and the API holds a date for no other. */
export const HOLDABLE_ENQUIRY_STATES: readonly string[] = ["submitted", "under_review", "approved"];

export type EnquiryStatus = z.infer<typeof EnquiryStatusSchema>;

// ---------------------------------------------------------------------------
// Valid Enquiry Transitions — mirrors runtime state machine
// ---------------------------------------------------------------------------

export const VALID_ENQUIRY_TRANSITIONS: Readonly<
  Record<EnquiryStatus, readonly EnquiryStatus[]>
> = {
  draft: ["submitted"],
  submitted: ["under_review", "withdrawn"],
  under_review: ["approved", "rejected", "withdrawn"],
  approved: ["archived"],
  rejected: ["archived"],
  withdrawn: [],
  archived: [],
};

/**
 * Returns true if transitioning from `from` to `to` is a legal state change.
 */
export function isValidEnquiryTransition(
  from: EnquiryStatus,
  to: EnquiryStatus,
): boolean {
  return VALID_ENQUIRY_TRANSITIONS[from].includes(to);
}

// ---------------------------------------------------------------------------
// Enquiry source — how an enquiry reached the venue (migration 0079)
//
// The walkthrough (the twin's own enquiry form), the website's enquiry form,
// the planner (a guest who laid out a room), or a telephone call or email the
// staff enter themselves. Migration 0100 adds a listing site's own enquiry
// form ("listing": Hitched or Bridebook passing the lead on) and an AI
// assistant ("assistant": an enquiry an assistant made for the person). This
// is the touchpoint; where the person found the venue before it is the
// acquisition channel (enquiry-funnel.ts). An enquiry whose source is not
// known has none: before 26 September the website's form wrote the
// walkthrough's note too, so older enquiries cannot be told apart and are
// never given a guessed source.
// ---------------------------------------------------------------------------

export const ENQUIRY_SOURCES = ["website", "walkthrough", "planner", "phone", "email", "listing", "assistant"] as const;

export const EnquirySourceSchema = z.enum(ENQUIRY_SOURCES);

export type EnquirySource = z.infer<typeof EnquirySourceSchema>;

// ---------------------------------------------------------------------------
// Enquiry — the full persisted entity (matches DB columns)
// ---------------------------------------------------------------------------

const MAX_GUEST_COUNT = 10000;
const MAX_MESSAGE_LENGTH = 2000;

export const EnquirySchema = z.object({
  id: EnquiryIdSchema,
  venueId: VenueIdSchema,
  spaceId: SpaceIdSchema,
  configurationId: ConfigurationIdSchema.nullable(),
  userId: UserIdSchema.nullable(),
  name: z.string().trim().min(1).max(200),
  /** Null for a caller who gave only a phone number (migration 0120); a
   *  guest's own form always gives one (GuestEnquirySchema). */
  email: z.string().trim().check(z.email()).max(255).nullable(),
  eventType: z.string().trim().max(100).nullable(),
  preferredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  estimatedGuests: z.number().int().nonnegative().max(MAX_GUEST_COUNT).nullable(),
  message: z.string().max(MAX_MESSAGE_LENGTH).nullable(),
  state: EnquiryStatusSchema,
  guestEmail: z.email().nullable(),
  guestPhone: z.string().max(30).nullable(),
  guestName: z.string().max(200).nullable(),
  /** How it reached the venue; null where that is not known. */
  source: EnquirySourceSchema.nullable(),
  /** False when the guest named no room: spaceId is then only where the
   *  enquiry is filed (the venue's first room), never what they asked for. */
  roomChosen: z.boolean(),
  // Migration 0100 (the enquiry funnel). Optional so a reader newer than the
  // API it talks to still parses an older API's enquiries.
  /** The earliest reply Venviewer knows of; all four null until there is one. */
  firstResponseAt: z.iso.datetime().nullable().optional(),
  firstResponseBy: UserIdSchema.nullable().optional(),
  firstResponseChannel: FirstResponseChannelSchema.nullable().optional(),
  firstResponseRecordedAt: z.iso.datetime().nullable().optional(),
  /** Where the person came from; null when nothing was captured. */
  referrerHost: z.string().max(253).nullable().optional(),
  utmSource: z.string().max(100).nullable().optional(),
  utmMedium: z.string().max(100).nullable().optional(),
  utmCampaign: z.string().max(100).nullable().optional(),
  acquisitionChannel: AcquisitionChannelSchema.nullable().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type Enquiry = z.infer<typeof EnquirySchema>;

// ---------------------------------------------------------------------------
// CreateEnquiry — fields submitted via the enquiry form
// ---------------------------------------------------------------------------

export const CreateEnquirySchema = z.object({
  configurationId: ConfigurationIdSchema,
  venueId: VenueIdSchema,
  spaceId: SpaceIdSchema,
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().check(z.email()).max(255),
  eventType: z.string().trim().max(100).nullable().optional(),
  preferredDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  estimatedGuests: z.number().int().nonnegative().max(MAX_GUEST_COUNT).nullable().optional(),
  message: z.string().max(MAX_MESSAGE_LENGTH).nullable().optional(),
});

export type CreateEnquiry = z.infer<typeof CreateEnquirySchema>;

// ---------------------------------------------------------------------------
// GuestEnquiry — fields accepted by the public /public/enquiries endpoint
//
// Differs from CreateEnquiry: guests identify themselves either via the
// configuration they viewed (configurationId — planner path) OR the venue they
// walked (venueSlug — twin path); provide contact details directly (not sourced
// from an auth session); and use `eventDate`/`guestCount` naming rather than
// `preferredDate`/`estimatedGuests`. Exactly one of configurationId / venueSlug
// is required. Keeping the xor in the shared contract prevents API clients and
// server routes from drifting on this security-sensitive anchor choice.
//
// On the venue path a guest may name one of the venue's rooms by its slug
// (`roomSlug`); the API files the enquiry against that room and records it as
// the guest's choice. Without one the enquiry is filed against the venue's
// first room and recorded as naming none. A configuration already names its
// room, so `roomSlug` is refused beside one.
// ---------------------------------------------------------------------------

/**
 * Where a guest enquiry on the venue path was written: the walkthrough (the
 * twin's form) or the website's own form (the front door and /fresh). An
 * enquiry that names no source is the walkthrough's, which predates this
 * field. The API records the enquiry's full source (ENQUIRY_SOURCES).
 */
export const GUEST_ENQUIRY_SOURCES = ["website", "walkthrough"] as const;
export type GuestEnquirySource = (typeof GUEST_ENQUIRY_SOURCES)[number];

/**
 * The most a guest may give in each field the public enquiry forms offer:
 * characters for the name, telephone and message, and the largest guest
 * count. GuestEnquirySchema holds the API to these (zod counts a string's
 * Unicode code points). The forms (the front door's composer, the
 * walkthrough's and the planner's) set the name, telephone and guest count
 * on their fields; a message over its limit is kept whole and held at Send
 * with the reason (packages/web lib/enquiry-message-length.ts). So a form
 * never sends what the API would refuse as "Validation failed".
 */
export const GUEST_ENQUIRY_LIMITS = {
  nameLength: 200,
  phoneLength: 30,
  messageLength: MAX_MESSAGE_LENGTH,
  guestCount: MAX_GUEST_COUNT,
} as const;

/**
 * The last event date GuestEnquirySchema takes, which the three forms set as
 * their date field's max: a date input with no max takes a year of five or
 * six digits ("20277-05-01"), and the schema reads a year of four.
 */
export const GUEST_ENQUIRY_LATEST_EVENT_DATE = "9999-12-31";

/**
 * A guest's email as the public enquiry route takes it. The forms that post
 * there check an address with this as well as their own typo rules
 * (packages/web lib/email-validation.ts), so a guest is asked to correct an
 * address the API would refuse instead of being told only that the enquiry
 * was not sent.
 */
export const GuestEnquiryEmailSchema = z.string().trim().check(z.email()).max(255);

export const GuestEnquirySchema = z
  .object({
    configurationId: ConfigurationIdSchema.optional(),
    venueSlug: z.string().trim().min(1).max(100).optional(),
    email: GuestEnquiryEmailSchema,
    phone: z.string().trim().max(GUEST_ENQUIRY_LIMITS.phoneLength).optional(),
    /** A name that is empty once trimmed is no name: it parses to undefined,
     *  so the enquiry falls back to the email and never stores "" as the name
     *  a hold's title is later built from (booking titles need a character). */
    name: z
      .string()
      .trim()
      .max(GUEST_ENQUIRY_LIMITS.nameLength)
      .transform((name) => (name === "" ? undefined : name))
      .optional(),
    /** A day the calendar has: it is stored in a date column, which refuses
     *  "2027-02-30", "2027-13-01" and year 0000 (audit enquiries-crm-6). */
    eventDate: z.string().refine(isCalendarDate, "Not a calendar date").optional(),
    eventType: z.string().trim().max(100).optional(),
    guestCount: z.number().int().nonnegative().max(GUEST_ENQUIRY_LIMITS.guestCount).optional(),
    message: z.string().max(GUEST_ENQUIRY_LIMITS.messageLength).optional(),
    source: z.enum(GUEST_ENQUIRY_SOURCES).optional(),
    roomSlug: z.string().trim().min(1).max(100).optional(),
    /** Where the person came from (migration 0100). No page sends it until
     *  the privacy notice describes it; see enquiry-funnel.ts. Never costs
     *  the guest their enquiry: attribution that cannot be read is dropped. */
    attribution: EnquiryAttributionSchema.optional().catch(undefined),
    /** What happened before they sent it, e.g. a 30-second walk of the twin
     *  (migration 0100), held under the same rule as `attribution`. */
    engagement: EnquiryEngagementSchema.optional().catch(undefined),
    /** The public forms' hidden trap (Blake, 12 November 2026): what the
     *  field no person sees or reaches holds, and how long the form was open
     *  before Send, in milliseconds. The route judges a hit from them; an
     *  enquiry that sends neither, from a page older than the trap, is judged
     *  as before. A hit is kept, never refused, so the trap takes any text
     *  (the body limit bounds it; it is never stored) and any number. */
    trap: z.string().optional(),
    openMs: z.number().optional(),
    /** The version of `configurationId` that the guest has on screen, from a
     *  planner that keeps a plan as one document: the venue is given exactly
     *  that one, or the enquiry is refused and nothing is kept. Only the
     *  browser that made the plan may send it, and only under a key
     *  (Idempotency-Key). An API from before this field drops it, so a page
     *  sends it only where the plan's load offered it (`can.send`). */
    plan: PlanSendRequestSchema.optional(),
  })
  .refine(
    (value) => (value.configurationId === undefined) !== (value.venueSlug === undefined),
    {
      message: "Provide exactly one of configurationId or venueSlug",
      path: ["configurationId"],
    },
  )
  .refine(
    (value) => value.roomSlug === undefined || value.venueSlug !== undefined,
    {
      message: "A configuration already names its room",
      path: ["roomSlug"],
    },
  )
  .refine(
    (value) => value.plan === undefined || value.configurationId !== undefined,
    {
      message: "A version is sent with the configuration it is of",
      path: ["plan"],
    },
  );

export type GuestEnquiry = z.infer<typeof GuestEnquirySchema>;

// ---------------------------------------------------------------------------
// An enquiry opened as an event (POST /enquiries/:id/event, the venue's
// commercial team). The enquiry's own event when it has one; else the one
// event its dates, deals, proposals or floor plan already reach; else a new
// one. Refused when they reach several (the list of joins to check decides).
// ---------------------------------------------------------------------------

export const EnquiryEventResultSchema = z.object({
  enquiryId: EnquiryIdSchema,
  eventId: z.uuid(),
  /** True only when this request made the event. */
  created: z.boolean(),
});

export type EnquiryEventResult = z.infer<typeof EnquiryEventResultSchema>;

// ---------------------------------------------------------------------------
// Occasions — what an enquiry is for, in words a person reads. They live in
// occasion.ts, which imports nothing, so naming an event (event-name.ts)
// never bundles these schemas; they are offered here under the same names.
// ---------------------------------------------------------------------------

export { ENQUIRY_OCCASION_KEYS, occasionLabel, occasionPhrase } from "./occasion.js";

// ---------------------------------------------------------------------------
// Venue slug namespaces — the enquiry anchor
//
// Trades Hall exists under TWO slugs and they are not interchangeable:
//
//   "trades-hall"          the ASSET namespace — twin bundles, splat paths,
//                          runtime packages, the twin manifest's venueSlug.
//   "trades-hall-glasgow"  the DATABASE namespace — the `venues.slug` row that
//                          `POST /public/enquiries` resolves against.
//
// Sending the asset slug to the enquiry endpoint passes the twin allowlist gate
// and then misses the `venues.slug` lookup, so the request 404s as "Venue not
// found" — a total, silent loss of walkthrough leads. Mocked-network tests
// cannot catch this by construction: they assert on the value the client sends,
// and nothing asserts that value matches a row in `venues`.
//
// This constant is the single source of truth for the DATABASE namespace. Both
// the web client and the API's twin allowlist default import it, so the two
// sides cannot drift apart again without a type error.
// ---------------------------------------------------------------------------

/** The `venues.slug` value the public enquiry endpoint resolves against. */
export const TRADES_HALL_ENQUIRY_VENUE_SLUG = "trades-hall-glasgow";

/** The asset/twin-bundle namespace. NOT valid as an enquiry anchor. */
export const TRADES_HALL_ASSET_SLUG = "trades-hall";

/**
 * The `eventType` a signed-in but uninvited person's "Request access" sends.
 * It rides the public enquiry route so the ask reaches the venue's inbox, but
 * it is a request to be let into the venue's workspace, never a room booking:
 * the API announces it as one and sends no booking acknowledgement.
 */
export const VENUE_ACCESS_ENQUIRY_TYPE = "venue-access";

/**
 * The `eventType` the pricing page's "Talk to us about your venue" sends: a
 * venue asking about Venviewer for its own rooms. Like an access request it
 * rides the public enquiry route, and like one it is not a booking of this
 * venue's rooms, so no booking acknowledgement is sent.
 */
export const VENVIEWER_PRICING_ENQUIRY_TYPE = "venue-enquiry";

/**
 * The `eventType`s that ride the enquiry route without asking to book the
 * venue's rooms. Staff answer them and mark them done; they are never
 * approved or declined, because both decisions email a booking outcome.
 */
export const NON_BOOKING_ENQUIRY_TYPES: readonly string[] = [
  VENUE_ACCESS_ENQUIRY_TYPE,
  VENVIEWER_PRICING_ENQUIRY_TYPE,
];

/** Whether an enquiry asks to book the venue's rooms: any type but the two
 *  requests above, including none at all. */
export function isBookingEnquiry(eventType: string | null | undefined): boolean {
  return eventType === null || eventType === undefined || !NON_BOOKING_ENQUIRY_TYPES.includes(eventType.trim());
}
