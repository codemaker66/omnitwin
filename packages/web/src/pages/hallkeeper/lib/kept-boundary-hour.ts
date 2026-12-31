// ---------------------------------------------------------------------------
// The hour each venue's day runs to, as this device last read it from the
// venue's settings. A page opened after midnight without a connection then
// still knows that the night which began yesterday is tonight's.
//
// It stands in only until the settings are read (boundary-hours.ts): then the
// board goes by them, and this is written again. Nothing of anybody's is in it.
// ---------------------------------------------------------------------------

const PLACE = "venviewer:board-day-hour:";

export function keepBoundaryHour(venueId: string, hour: number): void {
  try {
    window.localStorage.setItem(`${PLACE}${venueId}`, String(hour));
  } catch {
    // A device that keeps nothing: the next page asks the venue, as this one did.
  }
}

/** The venue's hour as this device last read it, or null. */
export function keptBoundaryHour(venueId: string | null): number | null {
  if (venueId === null) return null;
  try {
    const kept = window.localStorage.getItem(`${PLACE}${venueId}`);
    const hour = kept === null || !/^\d{1,2}$/u.test(kept) ? null : Number(kept);
    return hour === null || hour > 23 ? null : hour;
  } catch {
    return null;
  }
}
