import { OPERATING_SETTINGS_DEFAULTS } from "@omnitwin/types";
import { keptBoundaryHour } from "./kept-boundary-hour.js";

// ---------------------------------------------------------------------------
// The hour each venue's day runs to, for a Day Board that opens before the
// venue's settings have said it: as they were last read in this tab, by a board
// or by a press on a link to one (lib/staff-questions-ahead.ts), or else as this
// device last read them (kept-boundary-hour.ts), or the standard hour. It places the board's day, so a board that begins with the
// venue's own hour asks for one day; with any other it asks for two.
//
// A start and no more: the board still reads the venue's settings itself and
// goes by them. staff-questions-ahead.ts lets the hours go with its own answers,
// when somebody else signs in, this one signs out or their venue changes. One
// that is left does no harm: it is kept by venue, and says nothing of anybody.
// ---------------------------------------------------------------------------

const hours = new Map<string, number>();

export function noteBoundaryHour(venueId: string, hour: number): void {
  hours.set(venueId, hour);
}

/** Whether it has been read in this tab: the standard hour is only a guess, and
 *  one that the device keeps from before may have been changed since. */
export function boundaryHourNoted(venueId: string | null): boolean {
  return venueId !== null && hours.has(venueId);
}

/** The hour to begin with. */
export function firstBoundaryHour(venueId: string | null): number {
  return (venueId === null ? undefined : hours.get(venueId)) ?? keptBoundaryHour(venueId) ?? OPERATING_SETTINGS_DEFAULTS.dayBoundaryHour;
}

export function forgetBoundaryHours(): void {
  hours.clear();
}
