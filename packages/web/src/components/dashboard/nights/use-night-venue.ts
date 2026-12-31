import { useEffect, useMemo, useState } from "react";
import { getVenue } from "../../../api/spaces.js";
import { VENUE_TIME_ZONE } from "../../../pages/diary/lib/board-time.js";
import { BOUNDARY_RETRY_MS, useDayBoundary } from "../../../pages/hallkeeper/lib/board-day.js";

// ---------------------------------------------------------------------------
// What a night's sentences need of its venue: the clock on its wall, the hour
// its day turns, and the names of its rooms, for something damaged in one that
// nobody had booked. Until these stand, no time is said, so that a night never
// reads by one clock and then by another.
// ---------------------------------------------------------------------------

export interface NightVenueFacts {
  readonly timeZone: string;
  readonly dayBoundaryHour: number;
  readonly roomNames: ReadonlyMap<string, string>;
  /** Read, or given up on for now and left at the house's own clock. */
  readonly settled: boolean;
  /** Whether the hour at which the day turns is the venue's own. */
  readonly boundaryKnown: boolean;
}

const NO_ROOMS: ReadonlyMap<string, string> = new Map();

export function useNightVenue(venueId: string | null): NightVenueFacts {
  const boundary = useDayBoundary(venueId);
  const [read, setRead] = useState<{ readonly venueId: string; readonly timeZone: string; readonly roomNames: ReadonlyMap<string, string> } | null>(null);
  useEffect(() => {
    if (venueId === null) return;
    let current = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const ask = (): void => {
      getVenue(venueId).then((venue) => {
        if (!current) return;
        setRead({ venueId, timeZone: venue.timezone ?? VENUE_TIME_ZONE, roomNames: new Map(venue.spaces.map((space) => [space.id, space.name])) });
      }, () => {
        if (!current) return;
        setRead((known) => (known?.venueId === venueId ? known : { venueId, timeZone: VENUE_TIME_ZONE, roomNames: NO_ROOMS }));
        again = setTimeout(ask, BOUNDARY_RETRY_MS);
      });
    };
    ask();
    return () => {
      current = false;
      clearTimeout(again);
    };
  }, [venueId]);
  const mine = read !== null && read.venueId === venueId ? read : null;
  const boundaryKnown = boundary.state === "known";
  const settled = mine !== null && boundary.state !== "reading";
  return useMemo(() => ({
    timeZone: mine?.timeZone ?? VENUE_TIME_ZONE, roomNames: mine?.roomNames ?? NO_ROOMS, dayBoundaryHour: boundary.hour, settled, boundaryKnown,
  }), [mine, boundary.hour, settled, boundaryKnown]);
}
