import { useEffect, useSyncExternalStore } from "react";
import { listNights } from "../../../api/night-close.js";
import { useAuthStore } from "../../../stores/auth-store.js";

// ---------------------------------------------------------------------------
// How many nights are still to look through, for the menu that leads to them.
//
// The number is asked for when the menu is opened, and not on every page: the
// one last known is shown at once and put right when the answer comes. The
// Nights desk tells it too, as it reads its list. A number that could not be
// read is not known, and then nothing is said.
// ---------------------------------------------------------------------------

const known = new Map<string, number>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function keyOf(person: string, venueId: string): string {
  return `${person}:${venueId}`;
}

/** What is known now, or with null that nothing is. */
export function noteNightsWaiting(person: string, venueId: string, count: number | null): void {
  const key = keyOf(person, venueId);
  if ((known.get(key) ?? null) === count) return;
  if (count === null) known.delete(key);
  else known.set(key, count);
  for (const listener of [...listeners]) listener();
}

/** For tests, which share one page. */
export function forgetNightsWaiting(): void {
  known.clear();
}

/** The number for the person signed in; `asking` while the menu that shows it is open. Null for a venue whose nights they may not read. */
export function useNightsWaiting(venueId: string | null, asking: boolean): number | null {
  const person = useAuthStore((store) => store.user?.id ?? "");
  const count = useSyncExternalStore(subscribe, () => (venueId === null ? null : known.get(keyOf(person, venueId)) ?? null));
  useEffect(() => {
    if (!asking || venueId === null || person === "") return;
    const request = new AbortController();
    listNights(venueId, undefined, request.signal).then(
      (page) => { if (!request.signal.aborted) noteNightsWaiting(person, venueId, page.toLookThrough); },
      () => { if (!request.signal.aborted) noteNightsWaiting(person, venueId, null); },
    );
    return () => { request.abort(); };
  }, [asking, person, venueId]);
  return count;
}
