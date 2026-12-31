import type { Night } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// The night's API for suites of the Day Board that are about something else:
// every night is one on which nothing happened, and nobody writes on it.
// Given to `vi.mock` as it is; what a case is about, it mocks itself.
// ---------------------------------------------------------------------------

/** A night with nothing on it, and what a case says of it. */
export function nightWith(day: string, more: Partial<Night> = {}): Night {
  return {
    day, standing: "open", rooms: [], lockup: { ticked: 0, of: 0 }, suppliersStillIn: 0, lastGuest: null, items: [], close: null, review: null,
    figuresShown: false, currency: "GBP", ...more,
  };
}

export function quietNights(getNight: (venueId: string, day: string) => Promise<Night> = (_venueId, day) => Promise.resolve(nightWith(day))): Record<string, unknown> {
  const written = (): Promise<never> => Promise.reject(new Error("No night is written in this suite."));
  return {
    getNight, NIGHT_PHOTO_NOT_STORED: "NIGHT_PHOTO_NOT_STORED",
    listNights: written, writeNightItem: written, removeNightItem: written, setNightLastGuest: written, closeNight: written, reopenNight: written,
    reviewNight: written, uploadNightPhoto: written,
  };
}
