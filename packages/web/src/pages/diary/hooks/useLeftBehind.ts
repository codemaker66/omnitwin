import { useCallback, useEffect, useRef, useState } from "react";
import type { BringAlongInput, BroughtAlong, DayLeftBehind } from "@omnitwin/types";
import { bringDatesAlong, movedAgain } from "../../../api/diary.js";
import { venueCalendarDate } from "../../../components/dashboard/enquiries/enquiry-desk-format.js";
import { BROUGHT_UNHEARD, broughtWords, dayWords, movedAgainWords, notBroughtWords, offerOf, stillOnWords } from "../../../components/dashboard/moved-date-words.js";
import { leavesUnknown } from "../../../lib/may-have-landed.js";
import { BOARD_COPY } from "../board-copy.js";
import type { UndoEntry } from "../lib/undo-stack.js";

// ---------------------------------------------------------------------------
// What the moved bookings of this board left behind (T-948): one notice for
// each booking whose enquiry, deal or sent proposal still says the day it
// left. It stands until the person closes it, everything has come along, or
// the booking is put back. The latest is shown; the ones before it wait under
// it, so a second move never takes away what the first one offered.
// ---------------------------------------------------------------------------

export interface LeftBehindNotice {
  readonly bookingId: string;
  readonly title: string;
  /** The day the booking stands on, null once it holds none, and whether it is back on the day it left. */
  readonly day: string | null;
  readonly back: boolean;
  /** Null once nothing carries the old day, while something is still to be read. */
  readonly left: DayLeftBehind | null;
  /** The move that Undo takes back, while it is this board's last. */
  readonly undo: UndoEntry | null;
  readonly working: boolean;
  /** A press nobody answered: the next one may find it done. */
  readonly unheard: boolean;
  /** What the last press did, and why it did not. */
  readonly said: readonly string[];
  readonly failure: string | null;
}

interface Move {
  readonly bookingId: string;
  readonly title: string;
  /** When it starts now. */
  readonly startsAt: string;
  readonly undo?: UndoEntry | null;
  readonly back?: boolean;
}

export interface LeftBehind {
  readonly notice: LeftBehindNotice | null;
  /** How many more stand under it. */
  readonly waiting: number;
  /** A move landed: what it left behind, or null or undefined for nothing told. True when a notice says where it stands. */
  readonly landed: (move: Move, left: DayLeftBehind | null | undefined) => boolean;
  /** Brings along what the notice shown offers. */
  readonly bring: () => void;
  readonly close: () => void;
  readonly clear: () => void;
}

/** What is left once these came along, where the answer could not say it itself. */
function without(left: DayLeftBehind | null, { brought }: Pick<BroughtAlong, "brought">): DayLeftBehind | null {
  if (left === null) return null;
  const enquiries = left.enquiries.filter(({ id }) => !brought.enquiryIds.includes(id));
  const deals = left.deals.filter(({ id }) => !brought.dealIds.includes(id));
  return enquiries.length + deals.length + left.proposals.length === 0 ? null : { ...left, enquiries, deals };
}

/**
 * A booking moved once more, of which nothing new is told: what it left on the
 * day of the first move is there still, so the notice stays and goes by where
 * the booking stands now. It goes once the booking is back on that day.
 */
function movedOn(notice: LeftBehindNotice, day: string | null): readonly LeftBehindNotice[] {
  if (notice.left === null || day === null || day === notice.left.from) return [];
  return [day === notice.day ? { ...notice, working: false }
    : { ...notice, day, back: false, left: { ...notice.left, to: day }, undo: null, working: false, unheard: false, said: [], failure: null }];
}

/** @param onDone Everything of a booking came along: its notice has gone, and these are its last words, with the move
 *    that Undo still takes back.
 *  @param onMovedAgain The booking stands somewhere else than this board shows. */
export function useLeftBehind(onDone: (bookingId: string, words: string, undo: UndoEntry | null) => void, onMovedAgain: () => void): LeftBehind {
  const [notices, setNotices] = useState<readonly LeftBehindNotice[]>([]);
  const shown = notices[notices.length - 1] ?? null;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  // The press on its way, by booking. An answer to one that has been moved
  // since, or whose notice was closed, is no longer waited for.
  const pressesRef = useRef(new Map<string, object>());
  useEffect(() => () => { pressesRef.current.clear(); }, []);

  const landed = useCallback(({ bookingId, title, startsAt, undo = null, back = false }: Move, left: DayLeftBehind | null | undefined): boolean => {
    pressesRef.current.delete(bookingId);
    const day = venueCalendarDate(startsAt);
    const next = (before: readonly LeftBehindNotice[]): readonly LeftBehindNotice[] => {
      const others = before.filter((notice) => notice.bookingId !== bookingId);
      if (left !== null && left !== undefined) {
        return [...others, { bookingId, title, day: left.to, back, left, undo, working: false, unheard: false, said: [], failure: null }];
      }
      const stood = before.find((notice) => notice.bookingId === bookingId);
      return stood === undefined ? before : [...others, ...movedOn(stood, day)];
    };
    setNotices(next);
    return left !== null && left !== undefined;
  }, []);

  const change = useCallback((bookingId: string, to: (notice: LeftBehindNotice) => LeftBehindNotice | null) => {
    setNotices((before) => before.flatMap((notice) => {
      if (notice.bookingId !== bookingId) return [notice];
      const next = to(notice);
      return next === null ? [] : [next];
    }));
  }, []);

  const bring = useCallback(() => {
    const notice = shownRef.current;
    const offer: BringAlongInput | null = notice === null || notice.left === null ? null : offerOf(notice.left);
    if (notice === null || offer === null || pressesRef.current.has(notice.bookingId)) return;
    const { bookingId, unheard } = notice;
    const press = {};
    pressesRef.current.set(bookingId, press);
    const mine = (): boolean => pressesRef.current.get(bookingId) === press;
    change(bookingId, (was) => ({ ...was, working: true, said: [], failure: null }));
    bringDatesAlong(bookingId, offer).then((answer) => {
      if (!mine()) return;
      pressesRef.current.delete(bookingId);
      const words = broughtWords(answer, offer, notice.left);
      const left = answer.leftBehind === undefined ? without(notice.left, answer) : answer.leftBehind;
      if (left === null && answer.left.length === 0) {
        change(bookingId, () => null);
        onDone(bookingId, words.join(" "), notice.undo);
        return;
      }
      change(bookingId, (was) => ({ ...was, left, working: false, unheard: false, said: words }));
    }, (caught: unknown) => {
      if (!mine()) return;
      pressesRef.current.delete(bookingId);
      const now = movedAgain(caught);
      if (now !== null) {
        onMovedAgain();
        change(bookingId, (was) => ({
          ...was, day: now.day, back: now.day === offer.from, left: now.leftBehind, undo: null, working: false, unheard: false,
          failure: movedAgainWords(now.day, offer),
        }));
        return;
      }
      const unknown = leavesUnknown(caught, unheard);
      change(bookingId, (was) => ({ ...was, working: false, unheard: unknown, failure: unknown ? BROUGHT_UNHEARD : notBroughtWords(caught) }));
    });
  }, [change, onDone, onMovedAgain]);

  const close = useCallback(() => {
    const notice = shownRef.current;
    if (notice === null) return;
    pressesRef.current.delete(notice.bookingId);
    change(notice.bookingId, () => null);
  }, [change]);

  const clear = useCallback(() => {
    pressesRef.current.clear();
    setNotices((before) => before.length === 0 ? before : []);
  }, []);

  return { notice: shown, waiting: Math.max(0, notices.length - 1), landed, bring, close, clear };
}

/** "Moved to Friday 12 March", or back, or held no more. */
export function noticeHeading({ day, back, left }: LeftBehindNotice): string {
  return BOARD_COPY.leftBehind.heading(day === null ? null : dayWords(day, left === null ? [] : [left.from]), back);
}

/** What a screen reader hears of the notice: once, whole, each time it says something new, and never its buttons. */
export function noticeSpoken(notice: LeftBehindNotice | null): string {
  if (notice === null || notice.working) return "";
  if (notice.failure !== null) return notice.failure;
  if (notice.said.length > 0) return notice.said.join(" ");
  const said = `${BOARD_COPY.leftBehind.about(notice.title)}. ${noticeHeading(notice)}.`;
  return notice.left === null ? said : `${said} ${stillOnWords(notice.left)}`;
}
