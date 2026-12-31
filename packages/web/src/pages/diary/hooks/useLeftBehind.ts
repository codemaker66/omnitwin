import { useCallback, useEffect, useRef, useState } from "react";
import {
  coversDay, heldDays, isLeftOn, sameDays, type BringAlongInput, type BroughtAlong, type DayLeftBehind, type HeldDays,
} from "@omnitwin/types";
import { bringDatesAlong, movedAgain } from "../../../api/diary.js";
import { BROUGHT_UNHEARD, broughtWords, movedAgainWords, notBroughtWords, standsWords, stillOnWords } from "../../../components/dashboard/moved-date-words.js";
import { leavesUnknown } from "../../../lib/may-have-landed.js";
import { BOARD_COPY } from "../board-copy.js";
import { VENUE_TIME_ZONE } from "../lib/board-time.js";
import type { UndoEntry } from "../lib/undo-stack.js";

// ---------------------------------------------------------------------------
// What the moved bookings of this board left behind (T-948): one notice for
// each booking whose enquiry, deal or sent proposal still says a day it has
// left. It stands until the person closes it, everything has come along, or
// the booking is put back. The latest is shown; the ones before it wait under
// it, so a second move never takes away what the first one offered.
//
// A record keeps the place it had in the booking when it was first left
// (types/moved-date.ts), however often the booking is moved after that.
// ---------------------------------------------------------------------------

export interface LeftBehindNotice {
  readonly bookingId: string;
  readonly title: string;
  /** The days the booking stands on, null once it holds none, and whether it was put back on them. */
  readonly held: HeldDays | null;
  readonly back: boolean;
  /** Null once nothing says a day it has left, while something is still to be read. */
  readonly left: DayLeftBehind | null;
  /** The move that Undo takes back, while it is this board's last. */
  readonly undo: UndoEntry | null;
  /** The press on its way. */
  readonly working: BringAlongInput | null;
  /** A press nobody answered: the next one may find it done. */
  readonly unheard: boolean;
  /** What the last press did, and why it did not. */
  readonly said: readonly string[];
  readonly failure: string | null;
}

interface Move {
  readonly bookingId: string;
  readonly title: string;
  /** Where it stands now. */
  readonly startsAt: string;
  readonly endsAt: string;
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
  readonly bring: (asked: BringAlongInput) => void;
  readonly close: () => void;
  readonly clear: () => void;
}

const orNothing = (left: DayLeftBehind): DayLeftBehind | null =>
  left.enquiries.length + left.deals.length + left.proposals.length === 0 ? null : left;

/** What an earlier move left, by where the booking stands now: a record that is on its day again, and a proposal for a day
 *  the hall is held on, is left behind no more. */
function carried(left: DayLeftBehind | null, held: HeldDays): DayLeftBehind | null {
  if (left === null) return null;
  const still = <Row extends { readonly day: string; readonly place: DayLeftBehind["deals"][number]["place"] }>(rows: readonly Row[]): Row[] =>
    rows.filter(({ day, place }) => isLeftOn(day, place, held));
  return orNothing({
    ...left, held, enquiries: still(left.enquiries), deals: still(left.deals),
    proposals: left.proposals.filter(({ madeFor }) => !coversDay(held, madeFor)).map((proposal) => ({ ...proposal, heldOn: [held] })),
  });
}

/** What the answer to a further move names, with what is still left of the moves before it. A record that both name goes by
 *  its first place, unless its date has been changed since. */
function joined(before: DayLeftBehind | null, told: DayLeftBehind | null, held: HeldDays): DayLeftBehind | null {
  if (before === null) return told;
  type Row = { readonly id: string; readonly day: string };
  const rows = <One extends Row>(earlier: readonly One[], now: readonly One[]): One[] => {
    const kept = earlier.filter(({ id, day }) => !now.some((other) => other.id === id && other.day !== day));
    return [...kept, ...now.filter(({ id }) => !kept.some((one) => one.id === id))];
  };
  const showing = told?.showing ?? [];
  return orNothing({
    held,
    enquiries: rows(before.enquiries, told?.enquiries ?? []),
    deals: rows(before.deals, told?.deals ?? []),
    // Every proposal that is out of date is in the answer to each move.
    proposals: told?.proposals ?? [],
    showing: [...showing, ...before.showing.filter(({ proposalId }) => !showing.some((one) => one.proposalId === proposalId))],
  });
}

/** What is left once a press has been answered. */
function without(left: DayLeftBehind | null, answer: BroughtAlong): DayLeftBehind | null {
  if (left === null) return null;
  const { brought } = answer;
  const came = (record: "enquiry" | "deal", id: string): boolean => (record === "deal" ? brought.dealIds : brought.enquiryIds).includes(id);
  const why = (record: "enquiry" | "deal", id: string) => answer.left.find((one) => one.record === record && one.id === id)?.why;
  const still = <Row extends { readonly id: string; readonly mayBring: boolean }>(record: "enquiry" | "deal", rows: readonly Row[]): Row[] =>
    rows.filter(({ id }) => !came(record, id) && why(record, id) !== "changed" && why(record, id) !== "not_open")
      .map((row) => why(record, row.id) === "not_allowed" ? { ...row, mayBring: false } : row);
  // The client of one that shows its record's date reads the new day now.
  const right = left.showing.filter(({ record, recordId }) => came(record, recordId)).map(({ proposalId }) => proposalId);
  return orNothing({
    ...left,
    enquiries: still("enquiry", left.enquiries), deals: still("deal", left.deals),
    proposals: left.proposals.filter(({ id }) => !right.includes(id)), showing: left.showing.filter(({ proposalId }) => !right.includes(proposalId)),
  });
}

/** What is left where the press was refused because the booking stands elsewhere, or another one of the event stands on the day it asked about. */
function afterRefusal(left: DayLeftBehind | null, held: HeldDays | null, asked: BringAlongInput): DayLeftBehind | null {
  if (left === null || held === null) return null;
  if (!sameDays(held, asked.held)) return carried(left, held);
  return orNothing({
    ...left, enquiries: left.enquiries.filter(({ day }) => day !== asked.from), deals: left.deals.filter(({ day }) => day !== asked.from),
    proposals: left.proposals.filter(({ madeFor }) => madeFor !== asked.from),
  });
}

/** @param onDone Everything of a booking came along: its notice has gone, and these are its last words, with the move
 *    that Undo still takes back.
 *  @param onMovedAgain The booking stands somewhere else than this board shows. */
export function useLeftBehind(onDone: (bookingId: string, words: string, undo: UndoEntry | null) => void, onMovedAgain: () => void): LeftBehind {
  const [notices, setNotices] = useState<readonly LeftBehindNotice[]>([]);
  // What stands now, also between two answers that come before the page is drawn again.
  const noticesRef = useRef(notices);
  const write = useCallback((next: readonly LeftBehindNotice[]) => {
    noticesRef.current = next;
    setNotices(next);
  }, []);
  // The press on its way, by booking. An answer to one that has been moved
  // since, or whose notice was closed, is no longer waited for.
  const pressesRef = useRef(new Map<string, object>());
  useEffect(() => () => { pressesRef.current.clear(); }, []);

  const landed = useCallback(({ bookingId, title, startsAt, endsAt, undo = null, back = false }: Move, told: DayLeftBehind | null | undefined): boolean => {
    const before = noticesRef.current;
    const others = before.filter((notice) => notice.bookingId !== bookingId);
    const stood = before.find((notice) => notice.bookingId === bookingId);
    // Most saves leave nothing behind, and nothing is looked at for them.
    if (stood === undefined && (told === null || told === undefined)) return false;
    const held = told?.held ?? heldDays({ startsAt, endsAt }, VENUE_TIME_ZONE);
    pressesRef.current.delete(bookingId);
    // Something else of it was saved: the notice goes on saying what it said.
    if (stood !== undefined && stood.held !== null && sameDays(stood.held, held) && (told === null || told === undefined)) {
      write([...others, { ...stood, working: null }]);
      return false;
    }
    const earlier = carried(stood?.left ?? null, held);
    const left = told === undefined ? earlier : joined(earlier, told, held);
    write(left === null ? others : [...others, { bookingId, title, held, back, left, undo, working: null, unheard: false, said: [], failure: null }]);
    return left !== null;
  }, [write]);

  const change = useCallback((bookingId: string, to: (notice: LeftBehindNotice) => LeftBehindNotice | null) => {
    write(noticesRef.current.flatMap((notice) => {
      if (notice.bookingId !== bookingId) return [notice];
      const next = to(notice);
      return next === null ? [] : [next];
    }));
  }, [write]);

  const bring = useCallback((asked: BringAlongInput) => {
    const notice = noticesRef.current.at(-1);
    if (notice === undefined || pressesRef.current.has(notice.bookingId)) return;
    const { bookingId, unheard } = notice;
    const press = {};
    pressesRef.current.set(bookingId, press);
    const mine = (): boolean => pressesRef.current.get(bookingId) === press;
    change(bookingId, (was) => ({ ...was, working: asked, said: [], failure: null }));
    bringDatesAlong(bookingId, asked).then((answer) => {
      if (!mine()) return;
      pressesRef.current.delete(bookingId);
      const words = broughtWords(answer, asked, notice.left);
      const left = without(notice.left, answer);
      if (left === null && answer.left.length === 0) {
        change(bookingId, () => null);
        onDone(bookingId, words.join(" "), notice.undo);
        return;
      }
      change(bookingId, (was) => ({ ...was, left, working: null, unheard: false, said: words }));
    }, (caught: unknown) => {
      if (!mine()) return;
      pressesRef.current.delete(bookingId);
      const now = movedAgain(caught);
      if (now !== null) {
        onMovedAgain();
        change(bookingId, (was) => ({
          ...was, held: now.held, back: false, left: afterRefusal(notice.left, now.held, asked), undo: null, working: null, unheard: false,
          failure: movedAgainWords(now.held, asked),
        }));
        return;
      }
      const unknown = leavesUnknown(caught, unheard);
      change(bookingId, (was) => ({ ...was, working: null, unheard: unknown, failure: unknown ? BROUGHT_UNHEARD : notBroughtWords(caught) }));
    });
  }, [change, onDone, onMovedAgain]);

  const close = useCallback(() => {
    const notice = noticesRef.current.at(-1);
    if (notice === undefined) return;
    pressesRef.current.delete(notice.bookingId);
    change(notice.bookingId, () => null);
  }, [change]);

  const clear = useCallback(() => {
    pressesRef.current.clear();
    if (noticesRef.current.length > 0) write([]);
  }, [write]);

  return { notice: notices.at(-1) ?? null, waiting: Math.max(0, notices.length - 1), landed, bring, close, clear };
}

/** "Now on Friday 12 March", or back, or held no more. */
export function noticeHeading({ held, back, left }: LeftBehindNotice): string {
  const beside = left === null ? [] : [...left.enquiries, ...left.deals].map(({ day }) => day).concat(left.proposals.map(({ madeFor }) => madeFor));
  return BOARD_COPY.leftBehind.heading(held === null ? null : standsWords(held, beside), back);
}

/** What a screen reader hears of the notice: once, whole, each time it says something new, and never its buttons. */
export function noticeSpoken(notice: LeftBehindNotice | null): string {
  if (notice === null || notice.working !== null) return "";
  if (notice.failure !== null) return notice.failure;
  if (notice.said.length > 0) return notice.said.join(" ");
  const said = `${BOARD_COPY.leftBehind.about(notice.title)}. ${noticeHeading(notice)}.`;
  return notice.left === null ? said : `${said} ${stillOnWords(notice.left)}`;
}
