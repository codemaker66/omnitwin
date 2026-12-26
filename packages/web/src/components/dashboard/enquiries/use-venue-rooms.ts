import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getVenue } from "../../../api/spaces.js";
import { isTradesHallVenueSlug } from "../../../hooks/use-trades-hall-venue.js";
import { roomPhoto, type RoomPhoto } from "./enquiry-room-photo.js";

export interface VenueRoom {
  readonly name: string;
  /** Null where the venue's own photographs are not held. */
  readonly photo: RoomPhoto | null;
}

/** The room an enquiry asks for; undefined while its venue is being read,
 *  null when the guest chose none, the venue could not be read or the room is
 *  not among its rooms. */
export type RoomLookup = (enquiry: {
  readonly venueId: string;
  readonly spaceId: string;
  readonly roomChosen?: boolean | undefined;
}) => VenueRoom | null | undefined;

/** A venue's rooms as the Enquiries desk's Diary fact reads them. */
export interface VenueDirectory {
  /** The venue's name, as its letters are signed with it. */
  readonly name: string;
  /** Each room's name and slug, by id. */
  readonly rooms: ReadonlyMap<string, { readonly name: string; readonly slug: string }>;
  /** The rooms have published figures: Trades Hall's, under either of its
   *  slugs. Another venue's "Saloon" never borrows them. */
  readonly published: boolean;
}

export interface VenueRooms {
  readonly roomOf: RoomLookup;
  /** A venue's rooms; undefined for the first moments of reading it, null
   *  while it could not be read. */
  readonly venueOf: (venueId: string) => VenueDirectory | null | undefined;
}

/** How long a venue may take to answer before its rooms are said to be unread,
 *  and before the question may be let go for a new one. */
export const VENUE_WAIT_MS = 5_000;
/** How often a desk in view asks again for a venue it has not read. */
export const VENUE_RETRY_MS = 30_000;

interface Question {
  readonly askedAtMs: number;
  readonly controller: AbortController;
}

interface ReadVenue {
  readonly rooms: ReadonlyMap<string, VenueRoom>;
  readonly directory: VenueDirectory;
}

/**
 * The rooms of the venues on the desk, from one read of each venue. One that
 * could not be read, or is long in coming, counts as unread, and its enquiries
 * name no room rather than a guessed one. It is asked for again while the desk
 * is in view: a desk has one venue as a rule, so nothing else would ask again.
 * A question that is still out by then may be on a line that has died, where
 * no answer comes any more: it is let go, and asked anew.
 */
export function useVenueRooms(venueIds: readonly string[]): VenueRooms {
  const [venues, setVenues] = useState<ReadonlyMap<string, ReadVenue | null>>(() => new Map());
  /** The question that is out for a venue, or "read" once one was answered. */
  const asked = useRef(new Map<string, Question | "read">());
  const mounted = useRef(true);
  const key = [...new Set(venueIds)].sort().join("\n");

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const ask = useCallback((venueId: string): void => {
    const out = asked.current.get(venueId);
    if (out === "read") return;
    if (out !== undefined) {
      if (Date.now() - out.askedAtMs < VENUE_WAIT_MS) return;
      out.controller.abort();
    }
    const question: Question = { askedAtMs: Date.now(), controller: new AbortController() };
    asked.current.set(venueId, question);
    const unread = (): void => {
      if (mounted.current) setVenues((previous) => previous.has(venueId) ? previous : new Map(previous).set(venueId, null));
    };
    const wait = window.setTimeout(unread, VENUE_WAIT_MS);
    void getVenue(venueId, question.controller.signal)
      .then((venue) => {
        if (asked.current.get(venueId) !== question) return;
        asked.current.set(venueId, "read");
        if (!mounted.current) return;
        const rooms = new Map(venue.spaces.map((space) => [space.id, { name: space.name, photo: roomPhoto(venue.slug, space.slug) }]));
        const directory: VenueDirectory = {
          name: venue.name,
          rooms: new Map(venue.spaces.map((space) => [space.id, { name: space.name, slug: space.slug }])),
          published: isTradesHallVenueSlug(venue.slug),
        };
        setVenues((previous) => new Map(previous).set(venueId, { rooms, directory }));
      })
      .catch(() => {
        if (asked.current.get(venueId) !== question) return;
        asked.current.delete(venueId);
        unread();
      })
      .finally(() => { window.clearTimeout(wait); });
  }, []);

  useEffect(() => {
    for (const venueId of key === "" ? [] : key.split("\n")) ask(venueId);
  }, [key, ask]);

  const unreadKey = key.split("\n").filter((venueId) => venues.get(venueId) === null).join("\n");
  useEffect(() => {
    if (unreadKey === "") return undefined;
    const askInView = (): void => {
      if (document.visibilityState === "hidden") return;
      for (const venueId of unreadKey.split("\n")) ask(venueId);
    };
    const again = window.setInterval(askInView, VENUE_RETRY_MS);
    window.addEventListener("online", askInView);
    document.addEventListener("visibilitychange", askInView);
    return () => {
      window.clearInterval(again);
      window.removeEventListener("online", askInView);
      document.removeEventListener("visibilitychange", askInView);
    };
  }, [unreadKey, ask]);

  const roomOf = useCallback<RoomLookup>((enquiry) => {
    // An enquiry that named no room is filed under the venue's first room,
    // which is not the guest's choice: it is neither named nor pictured.
    if (enquiry.roomChosen === false) return null;
    const read = venues.get(enquiry.venueId);
    return read === undefined ? undefined : read?.rooms.get(enquiry.spaceId) ?? null;
  }, [venues]);
  const venueOf = useCallback((venueId: string): VenueDirectory | null | undefined => {
    const read = venues.get(venueId);
    return read === undefined ? undefined : read?.directory ?? null;
  }, [venues]);
  return useMemo(() => ({ roomOf, venueOf }), [roomOf, venueOf]);
}
