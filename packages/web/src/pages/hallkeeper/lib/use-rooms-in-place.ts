import { useEffect, useLayoutEffect, useReducer, useRef, useState, type RefObject } from "react";

// ---------------------------------------------------------------------------
// The rooms keep their place under the hand (T-1117).
//
// The board asks for the day and for the venue's open requests in the same
// moment, and the requests stand above the rooms: in the day's sentence, in
// the next action with its Take it, in the list. Drawn as each arrives, the
// rooms slid down just as somebody reached for a slot, and the press fell on
// something else. So:
//
//   THE FIRST DRAWING waits for the first answer about the requests as well
//   as for the day (useRoomsWait), and no longer than two seconds once the
//   day is there.
//   AN ANSWER THAT COMES LATER finds a place kept for it above the rooms, and
//   takes no more of it than it needs: the rest stays empty (useKeptPlace).
//   THE NIGHT'S LINE (T-1087) stands above the rooms as well, and which night
//   it is waits for the venue's hours: the rooms do not wait for it, and find
//   its place kept from the start.
//   THE GANGWAYS THAT WAIT for the reader's decision stand there too. They are
//   asked for in the same moment as the requests, waited for with them, and
//   have a place kept for them in the same way.
//   A REQUEST THAT COMES IN LIVE is news and may move the rooms, but not
//   between a press and its release (useNotUnderAPress). So is a gangway that
//   somebody has decided, or a layout that a planner has just sent.
// ---------------------------------------------------------------------------

/** The longest the rooms wait for the first answers about the requests and the gangways, once the day is there. */
export const REQUESTS_WAIT_MS = 2_000;

/** A phone sends a tap's click a moment after the finger is up. */
export const PRESS_OVER_MS = 150;

/** Whether the rooms wait to be drawn: the day is there and the first answers
 *  about what stands above them are not, for two seconds at the most. */
export function useRoomsWait(dayHere: boolean, answered: boolean): boolean {
  const [waited, setWaited] = useState(false);
  const waits = dayHere && !answered && !waited;
  useEffect(() => {
    if (!waits) return;
    const timer = window.setTimeout(() => { setWaited(true); }, REQUESTS_WAIT_MS);
    return () => { window.clearTimeout(timer); };
  }, [waits]);
  return waits;
}

/** `news` as it stood when a press on the board began, for as long as that
 *  press lasts, and otherwise as it is. The caller keeps `news` the same value
 *  while nothing in it has changed. */
export function useNotUnderAPress<T>(boardRef: RefObject<HTMLElement | null>, news: T): T {
  const pressed = useRef(false);
  const latest = useRef(news);
  const drawn = useRef(news);
  latest.current = news;
  if (!pressed.current) drawn.current = news;
  const [, drawAgain] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    let over: number | null = null;
    const stopWaiting = (): void => {
      if (over !== null) window.clearTimeout(over);
      over = null;
    };
    const onDown = (event: PointerEvent): void => {
      // Another button opens a menu, and its release may never be told.
      if (event.button !== 0 || !(event.target instanceof Node) || boardRef.current?.contains(event.target) !== true) return;
      stopWaiting();
      pressed.current = true;
    };
    const onUp = (): void => {
      if (!pressed.current) return;
      stopWaiting();
      over = window.setTimeout(() => {
        over = null;
        pressed.current = false;
        if (drawn.current !== latest.current) drawAgain();
      }, PRESS_OVER_MS);
    };
    // A press ends in one of these: a finger that scrolls or drags is
    // cancelled, and the release of one that left the window is not told.
    const ends = ["pointerup", "pointercancel", "contextmenu", "blur"] as const;
    window.addEventListener("pointerdown", onDown, true);
    for (const end of ends) window.addEventListener(end, onUp, true);
    return () => {
      stopWaiting();
      window.removeEventListener("pointerdown", onDown, true);
      for (const end of ends) window.removeEventListener(end, onUp, true);
    };
  }, [boardRef]);
  return drawn.current;
}

/** Where the first room stands on the page, or null while none is drawn. */
function roomsTop(board: HTMLElement | null): number | null {
  const rooms = board?.querySelector(".dayboard-rooms") ?? null;
  return rooms === null ? null : rooms.getBoundingClientRect().top + window.scrollY;
}

/** Whether the browser keeps what is on screen in its place by itself when
 *  something above it grows. It does so only on a page that has been scrolled. */
function keepsItsPlace(): boolean {
  return window.scrollY > 0 && typeof CSS !== "undefined" && CSS.supports("overflow-anchor", "auto");
}

/** What the rooms may be drawn without: the requests, the gangways that wait,
 *  the night's line, and what that line says once the night has been read. */
export type ToCome = "requests" | "gangways" | "night" | "nightWords";

export interface KeptPlace {
  /** What the rooms were drawn without and is still to come. */
  readonly toCome: readonly ToCome[];
  /** The day and the arrangement on screen: another one has no use for the place. */
  readonly view: string;
  readonly boardRef: RefObject<HTMLElement | null>;
}

/** What is left of the places, the requests', the gangways' and the night's, in
 *  pixels; null where the stylesheet has the say, or nothing is left. */
export interface PlacesLeft {
  readonly requests: number | null;
  readonly gangways: number | null;
  readonly night: number | null;
}
const NOTHING_LEFT: PlacesLeft = { requests: null, gangways: null, night: null };

/**
 * What is left of the places kept above the rooms once a late answer has taken
 * its own. While an answer is awaited, the stylesheet gives its place the
 * height, and this measures where the rooms stand. When the answer is drawn,
 * before anybody sees it, what it did not use is given back, so that the rooms
 * stand where they stood. An answer that needs more than was kept moves the
 * page by the difference instead.
 *
 * What is left goes with the day on screen, or once nobody is looking.
 */
export function useKeptPlace({ toCome, view, boardRef }: KeptPlace): PlacesLeft {
  const [left, setLeft] = useState<(PlacesLeft & { readonly view: string }) | null>(null);
  const stood = useRef<{ readonly view: string; readonly top: number; readonly toCome: readonly ToCome[] } | null>(null);

  // Before the rooms are measured afresh: something that was awaited has come.
  useLayoutEffect(() => {
    const before = stood.current;
    const came = before?.toCome.find((one) => !toCome.includes(one));
    if (before === null || came === undefined) return;
    stood.current = null;
    const board = boardRef.current;
    const top = roomsTop(board);
    if (before.view !== view || top === null) return;
    // The night's place stays while its words are awaited, and is measured with what stands in it.
    const place = came === "requests" || came === "gangways" ? came : "night";
    const stands = place !== "night" ? 0 : board?.querySelector(".night-lines-place")?.getBoundingClientRect().height ?? 0;
    const unused = stands + before.top - top;
    if (unused > 0 || stands > 0) setLeft((current) => ({ ...(current?.view === view ? current : NOTHING_LEFT), view, [place]: Math.max(0, unused) }));
    if (unused < 0 && !keepsItsPlace()) window.scrollBy({ top: -unused, behavior: "instant" });
  });

  useLayoutEffect(() => {
    const board = boardRef.current;
    if (toCome.length === 0 || board === null) return;
    const measure = (): void => {
      const top = roomsTop(board);
      stood.current = top === null ? null : { view, top, toCome };
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    // A section somebody opens meanwhile moves the rooms too, and that is theirs.
    const observer = new ResizeObserver(measure);
    observer.observe(board);
    return () => { observer.disconnect(); };
  });

  useEffect(() => {
    if (left === null) return;
    const onAway = (): void => { if (document.visibilityState === "hidden") setLeft(null); };
    document.addEventListener("visibilitychange", onAway);
    return () => { document.removeEventListener("visibilitychange", onAway); };
  }, [left]);

  return left !== null && left.view === view ? left : NOTHING_LEFT;
}
