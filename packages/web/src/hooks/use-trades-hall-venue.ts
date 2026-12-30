import { useEffect, useState } from "react";
import { getVenue } from "../api/spaces.js";
import { isTradesHallVenueSlug } from "../lib/trades-hall-slugs.js";

// ---------------------------------------------------------------------------
// Whether a venue is Trades Hall, read once per venue per page.
//
// Trades Hall's own surveyed rooms (the Grand Hall's photographed model) must
// never be drawn for another venue's room of the same name. The building has
// two spellings: the twin/asset slug and the seeded database slug
// (lib/trades-hall-slugs.ts, which has no dependencies so that the planner's
// arrival can ask it early).
// ---------------------------------------------------------------------------

export { isTradesHallVenueSlug };

const reads = new Map<string, Promise<boolean>>();
const slugReads = new Map<string, Promise<string>>();

/** The venue's database slug, read once per venue; both reads share it. */
function readVenueSlug(venueId: string): Promise<string> {
  const existing = slugReads.get(venueId);
  if (existing !== undefined) return existing;
  const read = getVenue(venueId).then((venue) => venue.slug);
  slugReads.set(venueId, read);
  // A failed read may be retried by the next caller.
  void read.catch(() => { slugReads.delete(venueId); });
  return read;
}

/** Whether a venue is Trades Hall, for code outside a component: the read that useTradesHallVenue answers from. */
export function readTradesHall(venueId: string): Promise<boolean> {
  const existing = reads.get(venueId);
  if (existing !== undefined) return existing;
  const read = readVenueSlug(venueId).then(isTradesHallVenueSlug);
  reads.set(venueId, read);
  // A failed read may be retried by the next caller.
  void read.catch(() => { reads.delete(venueId); });
  return read;
}

/**
 * Answers for a venue without reading it: for a fixture with no API behind it
 * (the planner lab's made-up rooms), whose venue no read could tell.
 */
export function rememberTradesHallVenue(venueId: string, tradesHall: boolean): void {
  reads.set(venueId, Promise.resolve(tradesHall));
}

/** Answers both reads for a venue from its database slug, without reading it; for tests. */
export function rememberVenueSlug(venueId: string, slug: string): void {
  slugReads.set(venueId, Promise.resolve(slug));
  reads.set(venueId, Promise.resolve(isTradesHallVenueSlug(slug)));
}

/** Forgets every read; for tests. */
export function resetTradesHallVenueReads(): void {
  reads.clear();
  slugReads.clear();
}

/** A venue's database slug as far as it is known: still being read, read, or not readable (or no venue). */
export type VenueSlugRead =
  | { readonly status: "reading" }
  | { readonly status: "read"; readonly slug: string }
  | { readonly status: "unknown" };

/**
 * The venue's database slug, for a rule keyed by it exactly as the API keys
 * it (one spelling, unlike {@link isTradesHallVenueSlug}'s two).
 */
export function useVenueSlug(venueId: string | null): VenueSlugRead {
  const [result, setResult] = useState<{ readonly venueId: string; readonly read: VenueSlugRead } | null>(null);
  useEffect(() => {
    if (venueId === null) return undefined;
    let current = true;
    void readVenueSlug(venueId).then(
      (slug) => { if (current) setResult({ venueId, read: { status: "read", slug } }); },
      () => { if (current) setResult({ venueId, read: { status: "unknown" } }); },
    );
    return () => { current = false; };
  }, [venueId]);
  if (venueId === null) return { status: "unknown" };
  return result?.venueId === venueId ? result.read : { status: "reading" };
}

/**
 * True or false once the venue has been read; null while it is being read,
 * when it cannot be, or when there is no venue.
 */
export function useTradesHallVenue(venueId: string | null): boolean | null {
  const [result, setResult] = useState<{ readonly venueId: string; readonly tradesHall: boolean } | null>(null);
  useEffect(() => {
    if (venueId === null) return undefined;
    let current = true;
    void readTradesHall(venueId).then(
      (tradesHall) => { if (current) setResult({ venueId, tradesHall }); },
      () => { if (current) setResult(null); },
    );
    return () => { current = false; };
  }, [venueId]);
  return venueId !== null && result?.venueId === venueId ? result.tradesHall : null;
}

export type TradesHallVenueStatus = "reading" | "trades-hall" | "other" | "unknown";

/**
 * The same read as {@link useTradesHallVenue}, with "still reading" told apart
 * from "could not be read" and "no venue", so a surface can show honest work
 * while the read is in flight and stop waiting when it failed.
 */
export function useTradesHallVenueStatus(venueId: string | null): TradesHallVenueStatus {
  const [result, setResult] = useState<{
    readonly venueId: string;
    readonly status: Exclude<TradesHallVenueStatus, "reading">;
  } | null>(null);
  useEffect(() => {
    if (venueId === null) return undefined;
    let current = true;
    void readTradesHall(venueId).then(
      (tradesHall) => { if (current) setResult({ venueId, status: tradesHall ? "trades-hall" : "other" }); },
      () => { if (current) setResult({ venueId, status: "unknown" }); },
    );
    return () => { current = false; };
  }, [venueId]);
  if (venueId === null) return "unknown";
  return result?.venueId === venueId ? result.status : "reading";
}
