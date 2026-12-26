// ---------------------------------------------------------------------------
// The hour each venue's day runs to, as the last press on a Day Board link
// read it (lib/staff-questions-ahead.ts), or, until that press has its answer,
// the hour a venue starts with. It places the board's day, so a board that
// opens with it reads and draws one day; one that does not begins with
// midnight and does both again a moment later.
//
// A start and no more: the board still reads the venue's settings itself and
// goes by them. Let go whenever another person signs in, this one signs out,
// or their venue changes.
// ---------------------------------------------------------------------------

const hours = new Map<string, number>();

export function noteBoundaryHour(venueId: string, hour: number): void {
  hours.set(venueId, hour);
}

/** The venue's hour as last noted, or null. */
export function notedBoundaryHour(venueId: string | null): number | null {
  return venueId === null ? null : hours.get(venueId) ?? null;
}

export function forgetBoundaryHours(): void {
  hours.clear();
}
