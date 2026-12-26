import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { readNightRows, type NightRow } from "../../../lib/night-kept.js";
import { loadAhead } from "../../../route-error-boundary.js";
import type { NightsApi } from "./use-nights.js";

// ---------------------------------------------------------------------------
// What this device holds of any night, for as long as the board is open
//
// The board reads the rows by themselves, which costs it next to nothing.
// The outbox that sends them comes only where there are some, or once a
// night is opened: then they go as soon as they can, with the panel open or
// not, and each night an answer brings is shown.
// ---------------------------------------------------------------------------

/** How long after the outbox itself would not load it is asked for again. */
export const OUTBOX_RETRY_MS = 30_000;

const NOTHING: readonly NightRow[] = [];

/** `opened`: a night stands open on the board, so what is pressed on it will have to go. */
export function useKeptNights(venueId: string | null, nights: NightsApi, enabled: boolean, opened: boolean): readonly NightRow[] {
  const active = enabled && venueId !== null;
  const [rows, setRows] = useState<readonly NightRow[]>(NOTHING);
  const [found, setFound] = useState(false);
  const shown = useRef(nights);
  shown.current = nights;

  useEffect(() => {
    if (!active) return;
    let over = false;
    readNightRows().then(
      (kept) => {
        if (over || kept.length === 0) return;
        setRows((known) => (known.length === 0 ? kept : known));
        setFound(true);
      },
      // A device that cannot say what it holds: the outbox says so once a night is opened.
      () => undefined,
    );
    return () => { over = true; };
  }, [active]);

  // Once it is here it stays for as long as the board does: a night put away still has presses to send.
  const [asked, setAsked] = useState(false);
  const wanted = active && (found || opened || asked);
  useEffect(() => {
    if (!wanted) return;
    setAsked(true);
    let over = false;
    let end: (() => void) | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const start = (): void => {
      loadAhead(() => import("../../../lib/night-outbox.js")).then(
        ({ nightOutbox }) => {
          if (over) return;
          const outbox = nightOutbox();
          const heard = [
            outbox.subscribe(() => { setRows(outbox.state().rows); }),
            outbox.onNight((ref, night) => {
              if (ref.venueId !== venueId) return;
              // Drawn before the press goes from the page's rows, which it does next: the night never steps back in between.
              if (night !== null) flushSync(() => { shown.current.put(ref.day, night); });
              shown.current.refresh(ref.day);
            }),
            outbox.watch(),
          ];
          end = () => { for (const stop of heard) stop(); };
          if (outbox.state().rows.length > 0) setRows(outbox.state().rows);
        },
        () => { if (!over) retry = setTimeout(start, OUTBOX_RETRY_MS); },
      );
    };
    start();
    return () => {
      over = true;
      clearTimeout(retry);
      end?.();
    };
  }, [wanted, venueId]);

  return active ? rows : NOTHING;
}

/**
 * Whether something that this person pressed on a night of this venue is still
 * here though they are not on its floor: a role that was changed meanwhile. No
 * night has a line for them that would say so, and nothing is sent.
 */
export function useNightWorkLeft(venueId: string | null, personId: string | null, offFloor: boolean): boolean {
  const [left, setLeft] = useState(false);
  useEffect(() => {
    if (!offFloor || venueId === null || personId === null) return;
    let over = false;
    readNightRows().then(
      (rows) => { if (!over) setLeft(rows.some((row) => row.venueId === venueId && row.authorUserId === personId)); },
      () => undefined,
    );
    return () => {
      over = true;
      setLeft(false);
    };
  }, [venueId, personId, offFloor]);
  return left;
}
