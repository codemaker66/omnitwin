import { hireDoors, type CalendarBookingEntry, type CalendarPhaseEntry } from "@omnitwin/types";

const MIN_MS = 60_000;
/** How long before a booking a phase of its own still says when its set-up begins. */
const LEAD_MS = 24 * 60 * MIN_MS;

/**
 * When the set-up of a booking begins, by the setup sheet's own rule, or null when nothing says.
 *
 * The rule is the server's: `bookingTiming` and `deriveSheetTiming` in
 * packages/api/src/services/hallkeeper-sheet-v2-data.ts work out the sheet's
 * "Setup from" with it, and the two must stay the same, or the board and the
 * sheet of one event send the crew at different hours. In order: a booking its
 * guests arrive later inside already holds its set-up, so it begins with the
 * booking or an earlier phase of its own (hireDoors); else the earliest phase
 * of its own in the day before it; else the venue's changeover time before it.
 *
 * One difference is meant. The sheet does not ask what kind of booking it is;
 * the board promises no set-up for a show-round, nor for a room the house has
 * taken out of use.
 *
 * One is not. The sheet leaves out a clear-down that begins before the booking,
 * which clears the visit before it. The calendar's phases do not say which of
 * them is a clear-down, so where one event has two visits in a room, one timed
 * between them is still read here as the later visit's set-up.
 */
export function setupFrom(
  booking: { readonly kind: CalendarBookingEntry["kind"]; readonly startsAt: string; readonly endsAt: string },
  ownPhases: readonly CalendarPhaseEntry[],
  ruleMinutes: number | null,
): number | null {
  if (booking.kind === "viewing" || booking.kind === "internal_block") return null;
  const doors = hireDoors({ startsAt: booking.startsAt, endsAt: booking.endsAt }, ownPhases);
  if (doors !== null) return Date.parse(doors.setupFrom);
  const startsAtMs = Date.parse(booking.startsAt);
  const before = ownPhases
    .map((phase) => Date.parse(phase.startsAt))
    .filter((phaseMs) => phaseMs < startsAtMs && phaseMs >= startsAtMs - LEAD_MS);
  if (before.length > 0) return Math.min(...before);
  return ruleMinutes === null ? null : startsAtMs - ruleMinutes * MIN_MS;
}
