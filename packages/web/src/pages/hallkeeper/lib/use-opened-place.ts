import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

// ---------------------------------------------------------------------------
// useOpenedPlace: the keyboard goes where a request opened on the Day Board,
// and comes back when that closes (T-1041).
//
// At a wide desk what opens takes the place of the list it was opened from:
// the line that was pressed leaves the page, and so does the Close button
// later. The browser then drops the focus on the document, and somebody who
// works with a keyboard or a screen reader starts again from the top.
//
// Two things move the keyboard, and nothing else:
//
//   A PRESS ON A REQUEST'S LINE. The page says so with `follow`. The keyboard
//   goes into what opened, or waits on the day's sentence while today is still
//   to be read. It is moved from the line that was pressed, from the document
//   and from where it was left to wait, never from a place that the person has
//   gone to since.
//
//   SOMETHING THAT HELD IT LEFT. What was open has closed with the keyboard
//   inside, or a line of the list went because a colleague took the request.
//   It goes back to the line, to the booking on its room's card, or to the
//   list's heading. Only when the focus was dropped on the document: focus
//   that is anywhere else is somebody's own.
//
// A slot opened from its own room's card moves nothing: the card is still
// there, with the keyboard on it.
//
// Where the board is one column, what opened stands far below the list. Closed
// by the person (`close`), the place they come back to is brought into sight
// with the keyboard. Closed by anything else, the page stays where it is: they
// may be reading there.
//
// In a layout effect, before the paint: the next key may be pressed at once.
// It is the page's own, and runs after those of the cards inside: a card that
// keeps its own keyboard's place (useKeptFocus) has done so by then.
// ---------------------------------------------------------------------------

export interface OpenedOnBoard {
  /** The booking whose slot is open, or null. */
  readonly slot: string | null;
  /** The request that is open in the list itself, or null. */
  readonly request: string | null;
  /** The request whose line opened either; null for a slot opened from its
   *  own room's card. */
  readonly openedBy: string | null;
}

export interface OpenedPlaceBoard {
  /** Today's board is on the screen: its day has been read. */
  readonly todayShown: boolean;
  /** Takes the keyboard to the day's sentence, or to the board's title. */
  readonly focusTheDay: () => void;
  /** The board is the corridor's screen, where nothing opens. */
  readonly wall: boolean;
  /** Whether a form that was open in a booking's slot has the keyboard itself
   *  once it can: drawn again as it was left when the day has been read again,
   *  or said unsaved in a notice when the booking left the day. Neither is on
   *  the page yet as the slot closes. */
  readonly formHasIt: (bookingId: string) => boolean;
}

export interface OpenedPlaceApi {
  /** A request's line was pressed, and what it opens is to have the keyboard. */
  readonly follow: (line: HTMLElement) => void;
  /** The person has turned to something else: nothing is waited for. */
  readonly stop: () => void;
  /** The person closes what is open: nothing is waited for, and the place that
   *  has the keyboard next is to be in sight. */
  readonly close: () => void;
}

/** A press whose answer is not on the page yet. */
interface Pressed {
  readonly line: HTMLElement;
  /** Where the keyboard was left to wait while today is read. */
  waitsOn: Element | null;
}

/** Where the keyboard is, when it is somewhere that can leave the page. */
type Held =
  | { readonly in: "opened" }
  /** The list, on the line of `request` or on something else there. */
  | { readonly in: "list"; readonly request: string | null };

const OPENED = ".dayboard-detail, .dayboard-rail-open";
const LIST = ".dayboard-rail";

function heldAt(target: EventTarget | null): Held | null {
  if (!(target instanceof Element)) return null;
  if (target.closest(OPENED) !== null) return { in: "opened" };
  if (target.closest(LIST) === null) return null;
  return { in: "list", request: target.closest<HTMLElement>("[data-request]")?.dataset.request ?? null };
}

/** A request's line in the list, when it is there. */
function lineOf(board: HTMLElement, request: string | null): HTMLElement | null {
  if (request === null) return null;
  return [...board.querySelectorAll<HTMLElement>(`${LIST} [data-request]`)].find((one) => one.dataset.request === request) ?? null;
}

/** A booking on its room's card; folded away under All of today, it is in the
 *  page but takes no focus, and the button that shows it does. A whole card
 *  that the screen was narrowed to leave out is there for paper alone, and
 *  nothing in it takes focus. */
function slabOf(board: HTMLElement, booking: string | null): HTMLElement | null {
  const slab = [...board.querySelectorAll<HTMLElement>(".dayboard-room-item:not([hidden]) .dayboard-slab[data-booking]")]
    .find((one) => one.dataset.booking === booking);
  if (slab === undefined) return null;
  if (slab.closest("[hidden]") === null) return slab;
  return slab.closest(".dayboard-room")?.querySelector<HTMLElement>(".dayboard-today-toggle") ?? null;
}

export function useOpenedPlace(
  boardRef: RefObject<HTMLDivElement | null>,
  opened: OpenedOnBoard,
  { todayShown, focusTheDay, wall, formHasIt }: OpenedPlaceBoard,
): OpenedPlaceApi {
  const held = useRef<Held | null>(null);
  const pressed = useRef<Pressed | null>(null);
  const before = useRef(opened);
  const closing = useRef(false);
  const [, drawAgain] = useState(0);

  useEffect(() => {
    const board = boardRef.current;
    if (board === null) return;
    const onIn = (event: FocusEvent): void => { held.current = heldAt(event.target); };
    // Chrome says that focus left while a focused element is being removed, in
    // the middle of the render that removes it: the place is still wanted
    // then. A person's own move has nothing else running, so it is forgotten
    // at once; but when it is the window that lost the focus, the element is
    // still the page's own and the person comes back to it.
    const onOut = (event: FocusEvent): void => {
      const left = held.current;
      queueMicrotask(() => {
        if (held.current === left && document.activeElement !== event.target) held.current = null;
      });
    };
    board.addEventListener("focusin", onIn);
    board.addEventListener("focusout", onOut);
    return () => {
      board.removeEventListener("focusin", onIn);
      board.removeEventListener("focusout", onOut);
    };
    // The wall is another element than the office's board.
  }, [boardRef, wall]);

  useLayoutEffect(() => {
    const was = before.current;
    before.current = opened;
    const closedHere = closing.current;
    closing.current = false;
    const board = boardRef.current;
    if (board === null) return;
    const active = document.activeElement;
    const dropped = active === null || active === document.body;
    const isOpen = opened.slot !== null || opened.request !== null;
    const goTo = (place: HTMLElement | null): void => {
      const there = place ?? board.querySelector<HTMLElement>(`${LIST} .dayboard-rail-title`);
      if (there === null) focusTheDay();
      else there.focus({ preventScroll: true });
      if (closedHere && there !== null && typeof there.scrollIntoView === "function") there.scrollIntoView({ block: "nearest" });
    };
    const intoWhatOpened = (): void => { goTo(board.querySelector<HTMLElement>(OPENED)); };

    const press = pressed.current;
    if (press !== null) {
      if (!isOpen && !todayShown) {
        // Today is still to be read, and the list may have left with the day
        // it stood beside.
        if (!dropped && active !== press.line) return;
        focusTheDay();
        press.waitsOn = document.activeElement;
        return;
      }
      pressed.current = null;
      if (!dropped && active !== press.line && active !== press.waitsOn) return;
      // Today is here and nothing opened: the request was settled meanwhile.
      if (isOpen) intoWhatOpened();
      else goTo(null);
      return;
    }

    if (!dropped || held.current === null) return;
    if (held.current.in === "list") {
      goTo(lineOf(board, held.current.request));
      return;
    }
    // Inside what is still open, other code puts the keyboard back after its
    // own presses: only a change of what is open is answered here.
    if (was.slot === opened.slot && was.request === opened.request) return;
    // Nothing was open, so nothing closed: a slot drawn again with its day.
    if (was.slot === null && was.request === null) return;
    if (was.slot !== null && formHasIt(was.slot)) return;
    // The same request, open still: as a slot once its booking came onto today,
    // or in the list once it was moved off.
    if (isOpen && opened.openedBy !== null && opened.openedBy === was.openedBy) intoWhatOpened();
    else goTo(lineOf(board, was.openedBy) ?? slabOf(board, was.slot));
  });

  // Drawn again whatever the press changed: a press on the line of what is
  // open already changes nothing, and is answered all the same.
  const follow = useCallback((line: HTMLElement): void => {
    pressed.current = { line, waitsOn: null };
    drawAgain((count) => count + 1);
  }, []);
  const stop = useCallback((): void => { pressed.current = null; }, []);
  const close = useCallback((): void => {
    pressed.current = null;
    closing.current = before.current.slot !== null || before.current.request !== null;
  }, []);
  return { follow, stop, close };
}
