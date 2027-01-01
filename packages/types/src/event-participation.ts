import { z } from "zod";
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

/** An address as it is kept: trimmed, in small letters, at most as long as an account's. */
const ParticipantEmailSchema = z.string().trim().toLowerCase().max(255).check(z.email());

/** Letting somebody in. The name is what the venue calls them, and may be left out. */
export const LetInToEventSchema = z.object({
  email: ParticipantEmailSchema,
  name: z.string().trim().min(1).max(200).nullable().default(null),
  part: EventPartSchema.default("client"),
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
});
export type EventParticipant = z.infer<typeof EventParticipantSchema>;

/** Everybody let in to an event: those who may see it first, then those who no longer may. */
export const EventParticipantsSchema = z.object({
  eventId: EventIdSchema,
  participants: z.array(EventParticipantSchema),
});
export type EventParticipants = z.infer<typeof EventParticipantsSchema>;

/** What a person took up on opening their own pages: how many events they had been let in to since. An account that
 *  works for a venue takes up none, and is told so, so that nobody waits for an event that will not come. */
export const TakenUpSchema = z.object({
  takenUp: z.number().int().nonnegative(),
  worksForAVenue: z.boolean(),
});
export type TakenUp = z.infer<typeof TakenUpSchema>;
