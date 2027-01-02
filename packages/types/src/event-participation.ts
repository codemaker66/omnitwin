import { z } from "zod";
import { SentEmailSchema } from "./enquiry-reply.js";
import { EventIdSchema } from "./event-phase-graph.js";

// ---------------------------------------------------------------------------
// Who on the client's side may see an event (T-1155).
//
// A colleague at the venue lets somebody in to one event by their address. The
// person takes it up themselves, signed in with an account whose address is
// proven to be that one. Until then the venue is told only that nobody has:
// never whether an account with that address exists.
//
// Staff are let in by their venue and their role, and are not on this list.
// ---------------------------------------------------------------------------

export const EVENT_PARTS = ["client", "planner"] as const;
export const EventPartSchema = z.enum(EVENT_PARTS);
export type EventPart = z.infer<typeof EventPartSchema>;

/** How many people one venue lets in to its events in an hour, each with a letter: far more than any day takes, and an end
 *  to a page that runs away. */
export const LET_IN_AN_HOUR = 60;

/** An address as it is kept: trimmed, in small letters, at most as long as an account's. */
const ParticipantEmailSchema = z.string().trim().toLowerCase().max(255).check(z.email());

/** Letting somebody in. The name is what the venue calls them. Left out, nothing is said of it: an address that is on the
 *  list already keeps the name it has. Null, they have none. */
export const LetInToEventSchema = z.object({
  email: ParticipantEmailSchema,
  name: z.string().trim().min(1).max(200).nullable().optional(),
  part: EventPartSchema.default("client"),
  /** What the letter shown before the press said of the event. Where that has changed since, nobody is let in and
   *  nothing goes. */
  shown: z.object({ eventName: z.string().max(200), day: z.iso.date().nullable() }).strict().optional(),
  /** Whose address this one puts right: they are taken off as this one is let in, or neither happens. */
  insteadOf: z.uuid().optional(),
}).strict();
export type LetInToEvent = z.infer<typeof LetInToEventSchema>;

/** One person let in to an event, as the venue reads it. */
export const EventParticipantSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string().nullable(),
  part: EventPartSchema,
  /** Whether they have taken it up with their own account. Until then the venue knows only that nobody has. */
  takenUp: z.boolean(),
  /** When they did, and when they were let in. Both are null for somebody who saw the event before this list was
   *  kept: neither moment is on record. */
  takenUpAt: z.iso.datetime().nullable(),
  addedAt: z.iso.datetime().nullable(),
  /** Null for the same people, and where the colleague's account is gone. */
  addedByName: z.string().nullable(),
  /** When it stopped; null while they may see the event. */
  removedAt: z.iso.datetime().nullable(),
  removedByName: z.string().nullable(),
  /** What is known of the one letter that tells them. Null for somebody no letter was for: they saw the event before
   *  this list was kept, or were taken off. */
  letter: SentEmailSchema.nullable(),
});
export type EventParticipant = z.infer<typeof EventParticipantSchema>;

// ---------------------------------------------------------------------------
// What the office reads before it lets anybody in
// ---------------------------------------------------------------------------

/** Where the venue has a client's address from, the surest first. */
export const LET_IN_SOURCES = ["accepted_proposal", "proposal", "deal", "enquiry"] as const;
export type LetInSource = (typeof LET_IN_SOURCES)[number];

/** Somebody the venue's own records name for this event, with an address. */
export const LetInCandidateSchema = z.object({
  email: z.string(),
  /** Null where they gave none: a phone number is nobody's name. */
  name: z.string().nullable(),
  from: z.enum(LET_IN_SOURCES),
});
export type LetInCandidate = z.infer<typeof LetInCandidateSchema>;

/** Why no letter goes from here. Somebody can be let in all the same, and is told by the venue itself. */
export const INVITATION_REFUSALS = ["EMAIL_NOT_SET_UP", "NO_SENDER_OF_ITS_OWN"] as const;
export type InvitationRefusal = (typeof INVITATION_REFUSALS)[number];

/** What the letter is made from, but for whom it is to. */
export const InvitationEventSchema = z.object({
  venueName: z.string(),
  eventName: z.string(),
  /** The event's first day on the venue's calendar; null while it has none. */
  day: z.iso.date().nullable(),
  /** The colleague who signs it, as their account names them. */
  signedBy: z.string().nullable(),
});
export type InvitationEvent = z.infer<typeof InvitationEventSchema>;

/** Who can open the event's page, for whoever may let somebody in: those who can first, then those who no longer can. */
export const EventClientsForOfficeSchema = z.object({
  mayChange: z.literal(true),
  eventId: EventIdSchema,
  /** False once the event was cancelled or lost: nobody new is let in, and no letter goes. */
  goingAhead: z.boolean(),
  participants: z.array(EventParticipantSchema),
  candidates: z.array(LetInCandidateSchema),
  letter: InvitationEventSchema,
  /** Where the letter leads: the page's address, for a colleague who tells them in another way. It opens nothing by itself. */
  pageUrl: z.url(),
  sending: z.object({
    refusal: z.enum(INVITATION_REFUSALS).nullable(),
    /** Where an answer to the letter lands. */
    answersTo: z.string(),
    /** A test venue's email goes to its own address, never to the client's. */
    testVenue: z.boolean(),
  }),
});
export type EventClientsForOffice = z.infer<typeof EventClientsForOfficeSchema>;

/** The same for somebody who works at the venue and lets nobody in: who can open the page, and no address. */
export const EventClientsToReadSchema = z.object({
  mayChange: z.literal(false),
  eventId: EventIdSchema,
  people: z.array(z.object({ id: z.uuid(), name: z.string().nullable(), takenUp: z.boolean() })),
});
export type EventClientsToRead = z.infer<typeof EventClientsToReadSchema>;

/** GET /events/:eventId/participants. */
export const EventParticipantsSchema = z.discriminatedUnion("mayChange", [EventClientsForOfficeSchema, EventClientsToReadSchema]);
export type EventParticipants = z.infer<typeof EventParticipantsSchema>;

/** What a person took up on opening their own pages: how many events they had been let in to since. An account that
 *  works for a venue takes up none, and is told so, so that nobody waits for an event that will not come. */
export const TakenUpSchema = z.object({
  takenUp: z.number().int().nonnegative(),
  worksForAVenue: z.boolean(),
});
export type TakenUp = z.infer<typeof TakenUpSchema>;
