import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
  FIRST_WAITING_REQUEST,
  describeRequestOutcome,
  hasUnheardWords,
  isOpenRequest,
  summariseRequest,
  type VenueRequest,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { readVenueRequest } from "../../../api/requests.js";

// ---------------------------------------------------------------------------
// The Day Board opened on one request (T-1117): from the first screen's line of
// what waits, from the bell or from an alert on a phone.
//
// The address names the request, or asks for the one to answer first. It is
// read again by itself before anything opens: the notice may be hours old, the
// request may be on another day, and somebody may have answered it. Then its
// day opens, its booking's slot, and the keyboard goes to its answer. One that
// is finished opens its booking all the same, and the board says so, unless
// its client has written under it since: then it has a card, as an open one. The
// address lets go of the request once it has been answered for, so a reload
// later does not open it again under whoever is reading by then.
//
// Nothing here takes the keyboard from a field somebody is typing in.
// ---------------------------------------------------------------------------

export const NOBODY_WAITS = "Nobody is waiting for an answer any more.";
export const REQUEST_NOT_ON_RECORD = "The request you opened is no longer on record.";
export const REQUEST_NOT_YOURS = "The request you opened is not one this account can open.";
export const REQUEST_NOT_READ = "No answer came, so the request could not be opened.";

/** What became of a request that was finished before it was opened. */
export function finishedWords(request: VenueRequest): string {
  const how = request.outcome === null ? "" : `: ${describeRequestOutcome(request.outcome)}`;
  const who = request.ownerName === null ? "" : ` ${request.ownerName} had it.`;
  const note = request.outcomeNote === null || request.outcomeNote === "" ? "" : ` The words sent with it: “${request.outcomeNote}”`;
  return `${summariseRequest(request)} is already finished${how}.${who}${note}`;
}

export interface RequestInAddress {
  /** What is asked for: a request's id, FIRST_WAITING_REQUEST, or null. */
  readonly asked: string | null;
  /** Takes the request out of the address. */
  readonly forget: () => void;
  readonly venueId: string | null;
  /** The request to answer first, as the board orders them: null when nobody
   *  waits, and undefined while that is not known. */
  readonly first: string | null | undefined;
  /** The day on screen has been read, and the venue's day boundary with it. */
  readonly boardRead: boolean;
  /** The requests the board has a card for, as last read. */
  readonly requests: readonly VenueRequest[];
  /** Reads them again. */
  readonly readAgain: () => Promise<void>;
  /** Opens the request's day and its slot, or the request in the list. */
  readonly open: (request: VenueRequest) => void;
  readonly boardRef: RefObject<HTMLDivElement | null>;
}

/** What the board shows of the request it was opened on. */
export interface RequestInAddressShown {
  /** The request is being read, to open it. */
  readonly reading: boolean;
  /** What became of one that did not simply open, or null. */
  readonly words: string | null;
  /** Asks again; null where asking again would change nothing. */
  readonly again: (() => void) | null;
  readonly dismiss: () => void;
  /** The notice that says the words. */
  readonly noticeRef: RefObject<HTMLDivElement>;
}

/** Where the keyboard is to go once it is on the page: the card of the request
 *  that opened, or the notice that says why none did. */
type Arriving =
  | { readonly at: "card"; readonly request: VenueRequest; readonly onItsDay: boolean }
  | { readonly at: "notice" };

/** The board draws a card for it: it is open, or its client wrote under it
 *  since and nobody has opened that. */
function hasCard(request: VenueRequest): boolean {
  return isOpenRequest(request) || hasUnheardWords(request);
}

/** The request's own card, wherever on the board it is drawn. */
function cardOf(board: HTMLElement, requestId: string): HTMLElement | null {
  return [...board.querySelectorAll<HTMLElement>("[data-request-card]")].find((card) => card.dataset.requestCard === requestId) ?? null;
}

function typing(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLElement && (active.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(active.tagName));
}

function show(element: HTMLElement, takesFocus: HTMLElement | null, block: ScrollLogicalPosition = "center"): void {
  if (typeof element.scrollIntoView === "function") element.scrollIntoView({ block });
  takesFocus?.focus({ preventScroll: true });
}

export function useRequestInAddress(
  { asked, forget, venueId, first, boardRead, requests, readAgain, open, boardRef }: RequestInAddress,
): RequestInAddressShown {
  const [said, setSaid] = useState<{ readonly words: string; readonly mayAskAgain: boolean } | null>(null);
  const [reading, setReading] = useState(false);
  const [arriving, setArriving] = useState<Arriving | null>(null);
  // How often it was asked for: asking again reads it again.
  const [tries, setTries] = useState(0);
  // The ask that is over, with an answer or without one. The router lets go of
  // the address a moment after it is asked to, and the day that opened may be
  // read before then: it is asked again by a press alone.
  const over = useRef<string | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const wanted = asked === FIRST_WAITING_REQUEST ? first : asked;
  const latest = useRef({ requests, readAgain, open, forget });
  useEffect(() => { latest.current = { requests, readAgain, open, forget }; }, [requests, readAgain, open, forget]);

  useEffect(() => {
    if (asked === null) { over.current = null; return; }
    const thisAsk = `${asked}:${String(tries)}`;
    if (wanted === undefined || venueId === null || !boardRead || over.current === thisAsk) return;
    const say = (words: string, mayAskAgain = false): void => {
      setSaid({ words, mayAskAgain });
      setArriving({ at: "notice" });
      over.current = thisAsk;
      if (!mayAskAgain) latest.current.forget();
    };
    setSaid(null);
    if (wanted === null) { say(NOBODY_WAITS); return; }
    const controller = new AbortController();
    const gone = (): boolean => controller.signal.aborted;
    const listed = (): VenueRequest | undefined => latest.current.requests.find((request) => request.id === wanted);
    const arrive = (request: VenueRequest): void => {
      latest.current.open(request);
      if (!hasCard(request)) { say(finishedWords(request)); return; }
      over.current = thisAsk;
      latest.current.forget();
      setArriving({ at: "card", request, onItsDay: true });
    };
    setReading(true);
    void readVenueRequest(wanted, controller.signal)
      .then(async (request) => {
        if (gone()) return;
        if (request.venueId !== venueId) { say(REQUEST_NOT_YOURS); return; }
        // Made since the list was read: the board draws its cards from that list.
        if (hasCard(request) && listed() === undefined) await latest.current.readAgain();
        if (!gone()) arrive(request);
      })
      .catch((cause: unknown) => {
        if (gone()) return;
        const status = cause instanceof ApiError ? cause.status : 0;
        if (status === 404) { say(REQUEST_NOT_ON_RECORD); return; }
        if (status === 403) { say(REQUEST_NOT_YOURS); return; }
        say(REQUEST_NOT_READ, true);
      })
      .finally(() => { if (!gone()) setReading(false); });
    return () => {
      controller.abort();
      setReading(false);
    };
  }, [asked, wanted, venueId, boardRead, tries]);

  // Somebody who presses anything while the day is on its way has turned to
  // something else, and the keyboard stays with them.
  useEffect(() => {
    if (arriving === null) return;
    const turnedAway = (): void => { setArriving(null); };
    window.addEventListener("pointerdown", turnedAway);
    window.addEventListener("keydown", turnedAway);
    return () => {
      window.removeEventListener("pointerdown", turnedAway);
      window.removeEventListener("keydown", turnedAway);
    };
  }, [arriving]);

  // Run after every render until its place is there: its day may still be on
  // its way.
  useEffect(() => {
    if (arriving === null || !boardRead) return;
    if (typing()) { setArriving(null); return; }
    if (arriving.at === "notice") {
      const notice = noticeRef.current;
      if (notice === null) return;
      setArriving(null);
      show(notice, notice);
      return;
    }
    const board = boardRef.current;
    const card = board === null ? null : cardOf(board, arriving.request.id);
    if (card !== null) {
      setArriving(null);
      // A phone has it from its top: what was written about it is still being
      // read, and grows down towards the buttons, not past the edge.
      show(card, card.querySelector<HTMLElement>("[data-request-reply]") ?? card.querySelector<HTMLElement>(".vv-request-what"),
        board?.dataset.layout === "phone" ? "start" : "center");
      return;
    }
    // The list has the request and the day has no card for it: its booking has
    // left the day it began on. Today's list still has it, so it opens there.
    if (arriving.onItsDay && requests.some((request) => request.id === arriving.request.id)) {
      setArriving({ ...arriving, onItsDay: false });
      latest.current.open({ ...arriving.request, bookingStartsAt: null });
    }
  });

  const dismiss = useCallback((): void => { setSaid(null); latest.current.forget(); }, []);
  const again = useCallback((): void => { setTries((count) => count + 1); }, []);
  return {
    reading,
    words: said?.words ?? null,
    again: said?.mayAskAgain === true ? again : null,
    dismiss,
    noticeRef,
  };
}
