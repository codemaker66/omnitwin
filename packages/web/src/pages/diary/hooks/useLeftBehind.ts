import { useCallback, useEffect, useRef, useState } from "react";
import {
  heldDays, inOrder, isOnOneOf, needsNewVersion, sameDays, type BringAlongInput, type BroughtAlong, type DayLeftBehind, type HeldDays,
} from "@omnitwin/types";
import { bringDatesAlong, movedAgain } from "../../../api/diary.js";
import {
  BROUGHT_UNHEARD, broughtWords, movedAgainWords, notBroughtWords, offersOf, standsWords, staysWords, stillOnWords, whichDayWords, type Offer,
} from "../../../components/dashboard/moved-date-words.js";
import { leavesUnknown } from "../../../lib/may-have-landed.js";
import { BOARD_COPY } from "../board-copy.js";
import { VENUE_TIME_ZONE } from "../lib/board-time.js";
import type { UndoEntry } from "../lib/undo-stack.js";

// ---------------------------------------------------------------------------
// What the moved bookings of this board left behind (T-948): one notice for
// each booking whose enquiry, deal or sent proposal still says a day it has
// left. It stands until the person closes it, everything has come along or is
// said to be right, or the booking is put back. The latest is shown; the ones
// before it wait under it, so a second move never takes away what the first
// one offered. Two bookings of one event may name the same record: once that is
// settled in one notice, no other names it.
//
// The API asks about every record of a day that a booking has gone from, and
// cannot know that a move was only taken back. This page can: it keeps where
// each booking stood before it was first moved here, and the day each record
// and each proposal said when it was first named.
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
  /** Where it stands now, and where it stood before, null for a new one. */
  readonly startsAt: string;
  readonly endsAt: string;
  readonly stood: { readonly startsAt: string; readonly endsAt: string } | null;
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
  /** The person's word that what the notice shown offers is on the right day as it is. */
  readonly right: (offer: Offer) => void;
  readonly close: () => void;
  readonly clear: () => void;
}

/** What of it is named still; null once nothing is. */
function only(left: DayLeftBehind, record: (row: { readonly id: string; readonly day: string }) => boolean, proposal: (row: DayLeftBehind["proposals"][number]) => boolean): DayLeftBehind | null {
  const still = { ...left, enquiries: left.enquiries.filter(record), deals: left.deals.filter(record), proposals: left.proposals.filter(proposal) };
  return idsOf(still).length === 0 ? null : still;
}

const idsOf = (left: DayLeftBehind | null): readonly string[] =>
  left === null ? [] : [...left.enquiries, ...left.deals, ...left.proposals].map(({ id }) => id);

const but = (left: DayLeftBehind, ids: readonly string[]): DayLeftBehind | null => only(left, ({ id }) => !ids.includes(id), ({ id }) => !ids.includes(id));

/** What an earlier answer named, with the days as they are now. */
function onDays(left: DayLeftBehind, held: HeldDays, eventDays: HeldDays[]): DayLeftBehind {
  return { ...left, held, eventDays, proposals: left.proposals.map((proposal) => proposal.heldOn.length === 0 ? proposal : { ...proposal, heldOn: eventDays }) };
}

/** What the answer to a further move names, with what was asked before it and has no answer yet. That is asked still while
 *  the event is on its day: what is on any other day, this answer would have named. */
function joined(before: DayLeftBehind | null, told: DayLeftBehind | null | undefined, held: HeldDays): DayLeftBehind | null {
  if (before === null) return told ?? null;
  // Told nothing of the event's days: this booking has left its own, and the others stand where they stood.
  const eventDays = told?.eventDays ?? inOrder([...before.eventDays.filter((days) => !sameDays(days, before.held)), held]);
  const named = idsOf(told ?? null);
  const isAsked = (id: string, day: string): boolean => !named.includes(id) && (told === undefined || isOnOneOf(eventDays, day));
  const rest = only(onDays(before, held, eventDays), ({ id, day }) => isAsked(id, day), ({ id, madeFor }) => isAsked(id, madeFor));
  if (rest === null || told === null || told === undefined) return rest ?? told ?? null;
  return {
    ...told,
    enquiries: [...told.enquiries, ...rest.enquiries], deals: [...told.deals, ...rest.deals], proposals: [...told.proposals, ...rest.proposals],
    showing: [...told.showing, ...rest.showing.filter(({ proposalId }) => !told.showing.some((one) => one.proposalId === proposalId))],
  };
}

/** What is left once a press has been answered: nothing that came along, and no proposal for the day that the person chose. */
function without(left: DayLeftBehind, answer: BroughtAlong, to: string): DayLeftBehind | null {
  const { brought } = answer;
  const came = (record: "enquiry" | "deal", id: string): boolean => (record === "deal" ? brought.dealIds : brought.enquiryIds).includes(id);
  const why = (id: string) => answer.left.find((one) => one.id === id)?.why;
  const may = <Row extends { readonly id: string; readonly mayBring: boolean }>(rows: readonly Row[]): Row[] =>
    rows.map((row) => why(row.id) === "not_allowed" ? { ...row, mayBring: false } : row);
  // The client of one that shows its record's date reads the new day now.
  const right = left.showing.filter(({ record, recordId }) => came(record, recordId)).map(({ proposalId }) => proposalId);
  return only({
    ...left, enquiries: may(left.enquiries), deals: may(left.deals), showing: left.showing.filter(({ proposalId }) => !right.includes(proposalId)),
    proposals: left.proposals.map((proposal) => {
      const from = proposal.takesFrom;
      return from !== null && came(from.record, from.id) ? { ...proposal, takesFrom: { ...from, day: to } } : proposal;
    }),
  }, ({ id }) => ![...brought.enquiryIds, ...brought.dealIds].includes(id) && why(id) !== "changed" && why(id) !== "not_open",
  (proposal) => !right.includes(proposal.id) && (proposal.madeFor !== to || needsNewVersion(proposal)));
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
  /** Where each booking stood before it was first moved here, and the day that each record and proposal said when it was first named. */
  const firstRef = useRef({ held: new Map<string, HeldDays>(), days: new Map<string, string>() });

  /** What is in question still: not the day of an event that is on no other, and nothing that is as it was, once its booking
   *  is back where it stood before it was first moved. */
  const inQuestion = useCallback((bookingId: string, left: DayLeftBehind | null): DayLeftBehind | null => {
    if (left === null) return null;
    const { held, days } = firstRef.current;
    const first = held.get(bookingId);
    const isBack = first !== undefined && sameDays(first, left.held);
    const isAsked = (id: string, day: string): boolean => {
      if (!days.has(id)) days.set(id, day);
      const isAsItWas = isBack && day === days.get(id);
      return !isOnOneOf(left.eventDays, day) || !(isAsItWas || left.eventDays.every(({ from, to }) => from === to && from === day));
    };
    return only(left, ({ id, day }) => isAsked(id, day), ({ id, madeFor }) => isAsked(id, madeFor));
  }, []);

  const landed = useCallback(({ bookingId, title, startsAt, endsAt, stood, undo = null, back = false }: Move, told: DayLeftBehind | null | undefined): boolean => {
    const others = noticesRef.current.filter((notice) => notice.bookingId !== bookingId);
    const earlier = noticesRef.current.find((notice) => notice.bookingId === bookingId);
    const held = told?.held ?? heldDays({ startsAt, endsAt }, VENUE_TIME_ZONE);
    const before = stood === null ? held : heldDays(stood, VENUE_TIME_ZONE);
    if (!sameDays(before, held) && !firstRef.current.held.has(bookingId)) firstRef.current.held.set(bookingId, before);
    // Most saves leave nothing behind, and nothing is looked at for them.
    if (earlier === undefined && (told === null || told === undefined)) return false;
    pressesRef.current.delete(bookingId);
    // Something else of it was saved: the notice goes on saying what it said.
    if (earlier !== undefined && earlier.held !== null && sameDays(earlier.held, held) && (told === null || told === undefined)) {
      write([...others, { ...earlier, working: null }]);
      return false;
    }
    const left = inQuestion(bookingId, joined(earlier?.left ?? null, told, held));
    write(left === null ? others : [...others, { bookingId, title, held, back, left, undo, working: null, unheard: false, said: [], failure: null }]);
    return left !== null;
  }, [inQuestion, write]);

  const change = useCallback((bookingId: string, to: (notice: LeftBehindNotice) => LeftBehindNotice | null) => {
    write(noticesRef.current.flatMap((notice) => {
      if (notice.bookingId !== bookingId) return [notice];
      const next = to(notice);
      return next === null ? [] : [next];
    }));
  }, [write]);

  /** Records are settled, by a press or by the person's word, and every notice that names them goes by it. The one it was
   *  said in says what was done, or has gone (true) where nothing of it is left to read. */
  const settle = useCallback((bookingId: string, to: (left: DayLeftBehind) => DayLeftBehind | null, said: readonly string[], isRead: boolean): boolean => {
    const next = noticesRef.current.flatMap((was) => {
      const left = was.left === null ? null : to(was.left);
      if (was.bookingId === bookingId) return left === null && isRead ? [] : [{ ...was, left, working: null, unheard: false, said, failure: null }];
      return left === null && was.left !== null ? [] : [{ ...was, left }];
    });
    write(next);
    return !next.some((notice) => notice.bookingId === bookingId);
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
      if (settle(bookingId, (left) => without(left, answer, asked.to), words, answer.left.length === 0)) onDone(bookingId, words.join(" "), notice.undo);
    }, (caught: unknown) => {
      if (!mine()) return;
      pressesRef.current.delete(bookingId);
      const now = movedAgain(caught);
      if (now !== null) {
        onMovedAgain();
        const { held, eventDays } = now;
        change(bookingId, (was) => ({
          ...was, held, back: false, undo: null, working: null, unheard: false, failure: movedAgainWords(now, was.held, asked),
          left: held === null || was.left === null ? null : inQuestion(bookingId, onDays(was.left, held, eventDays)),
        }));
        return;
      }
      const unknown = leavesUnknown(caught, unheard);
      change(bookingId, (was) => ({ ...was, working: null, unheard: unknown, failure: unknown ? BROUGHT_UNHEARD : notBroughtWords(caught) }));
    });
  }, [change, inQuestion, onDone, onMovedAgain, settle]);

  const right = useCallback((offer: Offer) => {
    const notice = noticesRef.current.at(-1);
    if (notice === undefined || notice.left === null || pressesRef.current.has(notice.bookingId)) return;
    const words = staysWords(offer);
    // What its client was sent for that day is right with it, unless they need another version all the same.
    const ids = idsOf(only(notice.left, ({ day }) => day === offer.from, (proposal) => proposal.madeFor === offer.from && !needsNewVersion(proposal)));
    if (settle(notice.bookingId, (left) => but(left, ids), [words], true)) onDone(notice.bookingId, words, notice.undo);
  }, [onDone, settle]);

  const close = useCallback(() => {
    const notice = noticesRef.current.at(-1);
    if (notice === undefined) return;
    pressesRef.current.delete(notice.bookingId);
    settle(notice.bookingId, (left) => but(left, idsOf(notice.left)), [], true);
  }, [settle]);

  const clear = useCallback(() => {
    pressesRef.current.clear();
    firstRef.current = { held: new Map(), days: new Map() };
    if (noticesRef.current.length > 0) write([]);
  }, [write]);

  const notice = notices.at(-1) ?? null;
  const read = idsOf(notice?.left ?? null);
  // One that names only what the notice shown names too is settled with that.
  const waiting = notices.slice(0, -1).filter(({ left }) => left === null || idsOf(left).some((id) => !read.includes(id))).length;
  return { notice, waiting, landed, bring, right, close, clear };
}

/** "Now on Friday 12 March", or back, or held no more. */
export function noticeHeading({ held, back, left }: LeftBehindNotice): string {
  const beside = left === null ? [] : [...left.enquiries, ...left.deals].map(({ day }) => day).concat(left.proposals.map(({ madeFor }) => madeFor));
  return BOARD_COPY.leftBehind.heading(held === null ? null : standsWords(held, beside), back);
}

/** What a screen reader hears of the notice: once, whole, each time it says something new, and never its buttons. After a
 *  press that is what it did, and what is left. */
export function noticeSpoken(notice: LeftBehindNotice | null): string {
  if (notice === null || notice.working !== null) return "";
  if (notice.failure !== null) return notice.failure;
  const asked = notice.left === null ? [] : offersOf(notice.left);
  return [
    ...(notice.said.length > 0 ? notice.said : [`${BOARD_COPY.leftBehind.about(notice.title)}. ${noticeHeading(notice)}.`]), ...(notice.left === null ? [] : [stillOnWords(notice.left)]),
    ...asked.filter(({ days }) => days.length > 1).map((offer) => whichDayWords(offer, asked.length === 1)),
  ].join(" ");
}
