import { z } from "zod";
import { SIGNED_BY_HAND_WAYS } from "./agreements.js";
import { BOOKING_KINDS, BOOKING_STATES } from "./booking.js";
import { ACTIVITY_TYPES, FOLLOW_UP_TASK_STATUSES, OPPORTUNITY_STAGES } from "./commercial-spine.js";
import { THREAD_AUDIENCES } from "./conversations.js";
import { DEPOSIT_PAYMENT_STATES, DEPOSIT_REQUEST_STATES } from "./deposits.js";
import { ENQUIRY_STATUSES } from "./enquiry.js";
import { EVENT_STATUSES } from "./event-phase-graph.js";
import { PAYMENT_DIRECTIONS } from "./payments.js";
import { PROPOSAL_STATUSES } from "./proposal.js";
import { REQUEST_KINDS, REQUEST_STATES } from "./requests.js";

// ---------------------------------------------------------------------------
// One person's file at a venue (GET /clients/file/:kind/:id): the shape the
// API answers with and the Clients desk reads, and the lists both sides keep
// to, so a kind or a state the API can send is one the desk has words for.
// ---------------------------------------------------------------------------

/** The records that stand for one human at a venue: a People Book person, a
 *  signed-in user, a guest lead. */
export const CLIENT_RECORD_KINDS = ["contact", "user", "lead"] as const;
export const ClientRecordKindSchema = z.enum(CLIENT_RECORD_KINDS);
export type ClientRecordKind = z.infer<typeof ClientRecordKindSchema>;

export const ClientRecordRefSchema = z.object({ kind: ClientRecordKindSchema, id: z.string() });
export type ClientRecordRef = z.infer<typeof ClientRecordRefSchema>;

/** Every kind of line a file can hold. */
export const CLIENT_FILE_ENTRY_KINDS = [
  "enquiry", "deal", "deal-note", "follow-up", "proposal", "proposal-version", "agreement", "signature", "recorded-signature",
  "deposit-request", "deposit-payment", "payment", "booking", "event", "request", "conversation",
] as const;
export type ClientFileEntryKind = (typeof CLIENT_FILE_ENTRY_KINDS)[number];

/** Every state each kind of line can carry (ClientFileFacts.state), from the
 *  records' own lists; none for a line that has no state. */
export const CLIENT_FILE_STATES: Readonly<Record<ClientFileEntryKind, readonly string[]>> = {
  enquiry: ENQUIRY_STATUSES,
  deal: OPPORTUNITY_STAGES,
  "deal-note": [],
  "follow-up": FOLLOW_UP_TASK_STATUSES,
  proposal: PROPOSAL_STATUSES,
  "proposal-version": [],
  agreement: [],
  signature: [],
  /** None while it stands. */
  "recorded-signature": ["taken_back"],
  "deposit-request": DEPOSIT_REQUEST_STATES,
  "deposit-payment": DEPOSIT_PAYMENT_STATES,
  /** None while it stands. */
  payment: ["taken_back"],
  booking: BOOKING_STATES,
  event: EVENT_STATUSES,
  request: REQUEST_STATES,
  conversation: [],
};

/** Every type each kind of line can carry (ClientFileFacts.type). An
 *  enquiry's occasion is free text, so it has no list. */
export const CLIENT_FILE_TYPES: Readonly<Record<ClientFileEntryKind, readonly string[]>> = {
  enquiry: [],
  deal: [],
  "deal-note": ACTIVITY_TYPES,
  "follow-up": [],
  proposal: [],
  "proposal-version": [],
  agreement: [],
  signature: [],
  /** How it was given. */
  "recorded-signature": SIGNED_BY_HAND_WAYS,
  "deposit-request": [],
  "deposit-payment": [],
  payment: PAYMENT_DIRECTIONS,
  booking: BOOKING_KINDS,
  event: [],
  request: REQUEST_KINDS,
  conversation: THREAD_AUDIENCES,
};

/**
 * What a line's record says, as stored, for a reader to word and to place on
 * its own clock. Each is absent where the record holds none. Instants are ISO
 * 8601 with their offset; `day` is a calendar date, which has no clock.
 */
export const ClientFileFactsSchema = z.object({
  /** What the record is called: a deal's, proposal's, booking's or event's
   *  title, a follow-up's task, a conversation's title. */
  title: z.string().optional(),
  /** The first line of what was written: a note's body, a request's detail. */
  text: z.string().optional(),
  /** The stored state (CLIENT_FILE_STATES). */
  state: z.string().optional(),
  /** The stored type (CLIENT_FILE_TYPES), or an enquiry's occasion. */
  type: z.string().optional(),
  /** How a resolved request ended (REQUEST_OUTCOMES). */
  outcome: z.string().optional(),
  /** The date an enquiry or a deal asks for, or the day money moved or an agreement was signed by hand: a calendar date, "2027-06-05". */
  day: z.string().optional(),
  startsAt: z.string().optional(),
  endsAt: z.string().optional(),
  /** When a follow-up is due, and when it was done. */
  dueAt: z.string().optional(),
  doneAt: z.string().optional(),
  /** When the proposal was last sent; `version` is then the version sent. */
  sentAt: z.string().optional(),
  room: z.string().optional(),
  guests: z.number().optional(),
  quantity: z.number().optional(),
  version: z.number().optional(),
  /** How money the venue took itself was paid (PAYMENT_METHODS). */
  method: z.string().optional(),
  /** Money, in the currency's minor units: a deal's worth, a deposit, a payment. */
  amountMinor: z.number().optional(),
  currency: z.string().optional(),
  /** A deal won, or archived after it was won. */
  won: z.boolean().optional(),
  /** A hold's place among the options on its date. */
  rank: z.number().optional(),
  joint: z.boolean().optional(),
  signer: z.string().optional(),
  messages: z.number().optional(),
  /** What a request or a conversation is about. */
  eventId: z.string().optional(),
  bookingId: z.string().optional(),
  /** When a deal came to the stage it stands at, ISO 8601, from the deal's own
   *  timeline. Absent where the timeline does not say, and from an API from
   *  before it said. */
  stateSince: z.string().optional(),
});
export type ClientFileFacts = z.infer<typeof ClientFileFactsSchema>;

/** One line. `kind` is a string when read, so a kind a newer API sends is
 *  shown in plain words and never fails the file. */
export const ClientFileEntrySchema = z.object({
  kind: z.string(),
  id: z.string(),
  /** When the record was made, ISO 8601. */
  at: z.string(),
  summary: z.string(),
  route: z.string(),
  /** Absent from an API from before it said. */
  facts: ClientFileFactsSchema.optional(),
});
export type ClientFileEntry = z.infer<typeof ClientFileEntrySchema>;

/** A layout an account of theirs owns at the venue. */
export const ClientFileLayoutSchema = z.object({
  id: z.string(),
  name: z.string(),
  room: z.string().nullable(),
  pieces: z.number(),
});
export type ClientFileLayout = z.infer<typeof ClientFileLayoutSchema>;

export const LiveClientFileSchema = z.object({
  status: z.literal("live"),
  /** False when the links ran past what one read follows. */
  complete: z.boolean(),
  person: z.object({
    name: z.string().nullable(),
    emails: z.array(z.string()),
    phones: z.array(z.string()),
    /** Kinds as strings, as a line's are. */
    records: z.array(z.object({ kind: z.string(), id: z.string() })),
    /** Both absent from an API from before it said. */
    organisation: z.string().nullable().optional(),
    role: z.string().nullable().optional(),
  }),
  entries: z.array(ClientFileEntrySchema),
  /** How many of the venue's enquiries came from an account or an email
   *  address of theirs and are not in this file: another person uses it too,
   *  or nobody has filed the enquiry yet.
   *  Absent from an API from before it said. */
  enquiriesElsewhere: z.number().optional(),
  layouts: z.array(ClientFileLayoutSchema).optional(),
});
export type LiveClientFile = z.infer<typeof LiveClientFileSchema>;

/** A person merged into another: where their history went. */
export const MergedClientFileSchema = z.object({
  status: z.literal("merged"),
  mergedInto: z.object({ id: z.string(), name: z.string() }),
  mergeId: z.string(),
  mergedAt: z.string(),
});
export type MergedClientFile = z.infer<typeof MergedClientFileSchema>;

export const ClientFileSchema = z.discriminatedUnion("status", [LiveClientFileSchema, MergedClientFileSchema]);
export type ClientFile = z.infer<typeof ClientFileSchema>;
