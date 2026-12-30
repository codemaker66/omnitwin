import { z } from "zod";
import { BookingSchema } from "./booking.js";
import { BookingReadinessSchema } from "./confirm-rule.js";

// ---------------------------------------------------------------------------
// The booking the first screen offers to confirm (T-1116): the soonest whose
// venue's rule is met, with what it rests on. Only whoever may confirm one is
// sent it.
// ---------------------------------------------------------------------------

export const ReadyBookingSchema = z.object({
  booking: BookingSchema,
  roomName: z.string(),
  /** Who it is for, where its event or its enquiry names somebody. */
  clientName: z.string().nullable(),
  readiness: BookingReadinessSchema,
});
export type ReadyBooking = z.infer<typeof ReadyBookingSchema>;

export const ReadyToConfirmSchema = z.object({
  /** The one that begins soonest; null when none is ready or the venue has no rule. */
  first: ReadyBookingSchema.nullable(),
  /** How many more are ready. */
  others: z.number().int().min(0),
  /** The venue's clock, for the day and the hours. */
  timeZone: z.string(),
});
export type ReadyToConfirm = z.infer<typeof ReadyToConfirmSchema>;
