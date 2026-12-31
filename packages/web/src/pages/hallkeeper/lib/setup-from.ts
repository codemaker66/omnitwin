import { hireDoors, type CalendarBookingEntry, type CalendarPhaseEntry } from "@omnitwin/types";

const MIN_MS = 60_000;
/** How long before a booking a phase of its own still says when its set-up begins. */
const LEAD_MS = 24 * 60 * MIN_MS;

/**
 * Whether a phase clears the visit before a booking: a clear-down that begins
 * before it, as the sheet reads one. No set-up opens with it. Its kind says so
 * and never its name, so one renamed is still a clear-down; a phase from an
 * older server, which gives no kind, is read as it was before.
 */
export function clearsVisitBefore(phase: CalendarPhaseEntry, startsAtMs: number): boolean {
  return phase.templateKey === "breakdown" && Date.parse(phase.startsAt) < startsAtMs;
}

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
 * A clear-down that begins before the booking is left out throughout: where one
 * event has two visits in a room, it clears the first and opens no set-up of
 * the second (clearsVisitBefore).
 *
 * One difference is meant. The sheet does not ask what kind of booking it is;
 * the board promises no set-up for a show-round, nor for a room the house has
 * taken out of use.
 *
 * One is not. The sheet looks no further back than the end of the booking
 * before, which on a day board may be yesterday's and is then not read here: a
 * phase of that visit other than its clear-down, running past midnight, is
 * still taken for today's set-up.
 */
export function setupFrom(
  booking: { readonly kind: CalendarBookingEntry["kind"]; readonly startsAt: string; readonly endsAt: string },
  ownPhases: readonly CalendarPhaseEntry[],
  ruleMinutes: number | null,
): number | null {
  if (booking.kind === "viewing" || booking.kind === "internal_block") return null;
  const startsAtMs = Date.parse(booking.startsAt);
  const phases = ownPhases.filter((phase) => !clearsVisitBefore(phase, startsAtMs));
  const doors = hireDoors({ startsAt: booking.startsAt, endsAt: booking.endsAt }, phases);
  if (doors !== null) return Date.parse(doors.setupFrom);
  const before = phases
    .map((phase) => Date.parse(phase.startsAt))
    .filter((phaseMs) => phaseMs < startsAtMs && phaseMs >= startsAtMs - LEAD_MS);
  if (before.length > 0) return Math.min(...before);
  return ruleMinutes === null ? null : startsAtMs - ruleMinutes * MIN_MS;
}
