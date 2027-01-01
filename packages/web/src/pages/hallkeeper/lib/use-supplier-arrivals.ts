import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CreateSupplierArrival, SupplierArrival, SupplierArrivalStep, UpdateSupplierArrival } from "@omnitwin/types";
import { ApiError, reachedButUnread, saysItMayHaveGoneThrough } from "../../../api/client.js";
import { saveMayHaveLanded, settlesNothing } from "../../../lib/may-have-landed.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import {
  createSupplierArrival,
  listBookingSupplierArrivals,
  listSupplierArrivals,
  recordSupplierArrivalStep,
  removeSupplierArrival,
  undoSupplierArrivalStep,
  updateSupplierArrival,
} from "../../../api/supplier-arrivals.js";

// ---------------------------------------------------------------------------
// The day's supplier arrivals, for the board (T-692).
//
// One read for the day shown: again every minute while the board is in view,
// when it is shown again and when the device comes back online, so a tap at
// one door reaches every screen within a minute. A failed read keeps what it
// last knew. The office's changes and the floor's taps answer with the
// arrival as it now stands, which replaces the board's copy at once (or takes
// it off a day it has moved off); a read that set out before a change landed
// is read again rather than painted, so it never puts the change back. A
// change made from an old copy is refused ("stale") and the day is read
// again. Why a change failed is kept against its arrival (or the booking's
// add form), for the day it was made on; when the arrival itself has left the
// board meanwhile (removed by a colleague), why is kept against its booking,
// so it is still there to read once the arrival has gone. So is a change form
// the panel had open on an arrival a read no longer holds (noteUnsaved), and
// a refusal kept against an arrival the panel no longer draws, naming the
// supplier (sayAgainstBooking). When nobody would see it there (the board left
// for another page, another day or another booking), it is said over the page
// as well, to the person whose change it was, until they put it away. A
// look-back also reads the hours before the day, for whoever is still marked
// in from then.
//
// The open booking's arrivals are read as well, by its id, whatever day each
// is due, so its panel can name one due on a day the booking does not cover.
// That read keeps the day's rhythm and its rules: read again with the day, a
// change answered into it at once, a read from before a change never painted,
// and what it last knew kept through a failed read, or while its booking's
// panel is closed and opened again. The answer to each of the floor's taps
// is kept for the day it was made on (answered), so a tap that took its
// supplier off the day still has its row.
// ---------------------------------------------------------------------------

export const SUPPLIER_ARRIVALS_INTERVAL_MS = 60_000;

/** What became of a change: made; refused, as someone changed it first; the
 *  arrival is no longer on the board (said against its booking); no clear
 *  answer, so it may have been made; or not made. */
export type ArrivalOutcome = "saved" | "stale" | "gone" | "unsure" | "failed";

/** What became of the last Save of a form that is let go: none was made, one
 *  whose answer never came, or one that was saved before more was typed. */
export type SaveBefore = "none" | "unanswered" | "saved";

/** The form a Save comes from, for what is said of it when it is not saved. */
export interface TypedIn {
  /** Whether that form, with what is typed in it, is still kept. */
  readonly kept: () => boolean;
  /** An earlier Save of it had no answer, so that one may have gone in. */
  readonly earlierUnanswered: boolean;
}

/** The supplier a change is of, as far as saying so needs. */
export type ChangedArrival = Pick<SupplierArrival, "id" | "bookingId" | "supplierName">;

/** What became of an add, and the supplier as the server keeps them once made:
 *  for a Save sent again after a lost answer, the first one made. */
export interface AddOutcome {
  readonly outcome: ArrivalOutcome;
  readonly arrival: SupplierArrival | null;
}

/** The key a booking's add form keeps its busy state and failure under. */
export function newArrivalKey(bookingId: string): string {
  return `new:${bookingId}`;
}

/** One booking's arrivals, read by its id whatever day each is due, earliest
 *  first, and how that read stands; what it last knew stays while it is read
 *  again or a read fails. */
export interface BookingArrivals {
  readonly bookingId: string;
  readonly status: "loading" | "ready" | "failed";
  readonly arrivals: readonly SupplierArrival[];
  /** The booking's hours as the same read found them; null before a read, or for a booking the venue has not. */
  readonly booking: { readonly startsAtMs: number; readonly endsAtMs: number } | null;
}

export interface SupplierArrivalsApi {
  readonly status: "idle" | "loading" | "ready" | "failed";
  /** When the last read of the day's arrivals that landed was asked for (device clock); null before one has. */
  readonly readAtMs: number | null;
  /** A read of the day is on its way. */
  readonly reading: boolean;
  /** The arrivals due on the day, earliest first. */
  readonly arrivals: readonly SupplierArrival[];
  /** Arrivals due in the look-back before the day, earliest first. */
  readonly earlier: readonly SupplierArrival[];
  /** Each booking's arrivals on the day, earliest first. */
  readonly byBooking: ReadonlyMap<string, readonly SupplierArrival[]>;
  /** The open booking's arrivals, whatever day each is due; null while no booking is open. */
  readonly ofBooking: BookingArrivals | null;
  /** Arrivals (and add forms, by `newArrivalKey`) with a tap or change on its way. */
  readonly busy: ReadonlySet<string>;
  /** Why the last change to an arrival (or add form) could not be made, on this day. */
  readonly failures: ReadonlyMap<string, string>;
  /** The floor's taps answered on this day, as the server answered them: one
   *  that took a supplier off the day (an Arrived taken back applying the move
   *  they held) keeps their row by this for the rest of the day. */
  readonly answered: ReadonlyMap<string, SupplierArrival>;
  readonly refresh: () => void;
  readonly step: (arrival: SupplierArrival, step: SupplierArrivalStep) => Promise<ArrivalOutcome>;
  readonly undo: (arrival: SupplierArrival, step: SupplierArrivalStep) => Promise<ArrivalOutcome>;
  /** An add, with the key that names it: the same key on a second Save never adds twice. */
  readonly add: (body: CreateSupplierArrival, idempotencyKey: string, form: TypedIn) => Promise<AddOutcome>;
  /** A change, from the revision the form was opened on. */
  readonly change: (arrival: ChangedArrival, openedRevision: number, body: Omit<UpdateSupplierArrival, "expectedRevision">, form: TypedIn) => Promise<ArrivalOutcome>;
  readonly remove: (arrival: SupplierArrival) => Promise<ArrivalOutcome>;
  /** Each arrival with a refusal kept against it, and its booking. */
  readonly failedAbout: ReadonlyMap<string, string>;
  /** The panel no longer draws an arrival with a refusal: said beside its booking instead. */
  readonly sayAgainstBooking: (arrivalId: string) => void;
  /** A change form was open on a supplier the day's read no longer holds:
   *  that it was not saved is said against their booking, for this day; or,
   *  when a Save of it had no answer, that nobody can tell. */
  readonly noteUnsaved: (bookingId: string, supplierName: string, before: SaveBefore) => void;
  /** The form has taken in what an arrival's refusal was about. */
  readonly forgetRefusal: (arrivalId: string) => void;
}

/** The boards on the page, to read again: a change made from a board since
 *  left is one that the board now open did not see made. */
const boardsOpen = new Set<() => void>();

const NONE: readonly SupplierArrival[] = [];
const NO_FAILURES: ReadonlyMap<string, string> = new Map();
const NO_ANSWERS: ReadonlyMap<string, SupplierArrival> = new Map();
/** Of a Save the API took, whose form is still kept: saved again, an add is
 *  answered with the one already made, and a change with what stands now. */
const UNREAD_SAVE = "It reached us, but the answer could not be read. Save again to see where it stands: it goes in only once.";

/** A refusal as its booking's line would say it: whose booking, and words naming the supplier. */
interface RefusalAbout {
  readonly bookingId: string;
  readonly words: string;
}
const NO_ABOUT: ReadonlyMap<string, RefusalAbout> = new Map();

/** Refused as made from an older copy than the one that stands. */
function isStale(error: unknown): boolean {
  return error instanceof ApiError && error.code === "STALE_ARRIVAL";
}

/** Refused because the booking itself is not on the Day Board any more. */
const BOOKING_OFF_THE_BOARD: ReadonlySet<string> = new Set(["BOOKING_NOT_ACTIVE", "BOOKING_NOT_FOUND", "BOOKING_INTEREST_ONLY"]);
function isOffTheBoard(error: unknown): boolean {
  return error instanceof ApiError && BOOKING_OFF_THE_BOARD.has(error.code);
}

/** Why it failed, in the board's words, without a closing full stop the sentence adds back.
 *  What changed it first may be one's own earlier Save, whose answer never
 *  came: no colleague is named. */
function reason(error: unknown): string {
  if (isStale(error)) return "it has changed since the board last read it, so it now shows as it stands";
  // What a browser says of an answer cut short is no help to anybody.
  if (!(error instanceof ApiError)) return "no clear answer came back";
  const words = error.message.trim().replace(/[.\s]+$/u, "");
  return words.length > 0 ? words : "the server refused it";
}

/** The server no longer has the arrival on this venue's board: removed, or its booking gone. */
function isGone(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404 && error.code === "ARRIVAL_NOT_FOUND";
}

/** What a change is about: said against its booking if the arrival has gone. */
function aboutOf(arrival: ChangedArrival): { readonly bookingId: string; readonly name: string } {
  return { bookingId: arrival.bookingId, name: arrival.supplierName };
}

function byStart(a: SupplierArrival, b: SupplierArrival): number {
  return Date.parse(a.arrivesAt) - Date.parse(b.arrivesAt) || a.supplierName.localeCompare(b.supplierName);
}

export function useSupplierArrivals(
  venueId: string | null,
  range: { readonly fromMs: number; readonly toMs: number },
  enabled: boolean,
  /** How far before the day to read as well, for whoever is still marked in from then; and the booking whose panel is open, if any, whose arrivals are read too, whatever day each is due. */
  options: { readonly lookBackMs?: number; readonly bookingId?: string | null } = {},
): SupplierArrivalsApi {
  const readFromMs = range.fromMs - (options.lookBackMs ?? 0);
  const key = venueId === null || !enabled ? "" : `${venueId}|${String(readFromMs)}|${String(range.toMs)}`;
  const bookingId = options.bookingId ?? null;
  const bookingKey = key === "" || bookingId === null ? "" : `${venueId ?? ""}|${bookingId}`;
  const [held, setHeld] = useState<{
    readonly key: string;
    readonly status: "loading" | "ready" | "failed";
    readonly arrivals: readonly SupplierArrival[];
    readonly readAtMs: number | null;
    readonly reading: boolean;
  } | null>(null);
  // Kept when the booking's panel closes, so the same booking opened again
  // shows what was last read while it is read again; another booking's waits.
  const [ofBookingHeld, setOfBookingHeld] = useState<(BookingArrivals & { readonly key: string }) | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  // Each arrival's refusal, and the same in words for its booking's line
  // (naming the supplier), for when the panel no longer draws them.
  const [failures, setFailures] = useState<{
    readonly key: string;
    readonly byId: ReadonlyMap<string, string>;
    readonly about: ReadonlyMap<string, RefusalAbout>;
  }>({ key: "", byId: NO_FAILURES, about: NO_ABOUT });
  const [answered, setAnswered] = useState<{ readonly key: string; readonly byId: ReadonlyMap<string, SupplierArrival> }>({ key: "", byId: NO_ANSWERS });
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => { setAttempt((count) => count + 1); }, []);
  /** Counts the changes that have landed, so a read that set out before one is not painted. */
  const landed = useRef(0);
  /** What this board shows, for an answer that comes later: null once it is left. */
  const showing = useRef<{ readonly key: string; readonly bookingId: string | null | undefined } | null>(null);
  const openBooking = options.bookingId;
  useLayoutEffect(() => {
    showing.current = { key, bookingId: openBooking };
    return () => { showing.current = null; };
  }, [key, openBooking]);
  useEffect(() => {
    boardsOpen.add(refresh);
    return () => { boardsOpen.delete(refresh); };
  }, [refresh]);

  useEffect(() => {
    if (venueId === null || key === "") return;
    const reading = new AbortController();
    const landedBefore = landed.current;
    const askedAtMs = Date.now();
    // With nothing held it is loading (below), so a board that opens is not drawn again to say so.
    setHeld((current) => (current?.key === key ? { ...current, reading: true } : null));
    listSupplierArrivals(venueId, readFromMs, range.toMs, reading.signal)
      .then((arrivals) => {
        if (reading.signal.aborted) return;
        // A change landed while this read was out: it may predate the change.
        if (landed.current !== landedBefore) { refresh(); return; }
        setHeld({ key, status: "ready", arrivals: [...arrivals].sort(byStart), readAtMs: askedAtMs, reading: false });
      })
      .catch(() => {
        if (reading.signal.aborted) return;
        setHeld((current) => (current?.key === key ? { ...current, status: "failed", reading: false } : { key, status: "failed", arrivals: NONE, readAtMs: null, reading: false }));
      });
    return () => { reading.abort(); };
  }, [venueId, key, readFromMs, range.toMs, attempt, refresh]);

  // The open booking's own read, beside the day's and at its rhythm.
  useEffect(() => {
    if (venueId === null || bookingId === null || bookingKey === "") return;
    const reading = new AbortController();
    const landedBefore = landed.current;
    setOfBookingHeld((current) => (current?.key === bookingKey ? current : { key: bookingKey, bookingId, status: "loading", arrivals: NONE, booking: null }));
    listBookingSupplierArrivals(venueId, bookingId, reading.signal)
      .then((read) => {
        if (reading.signal.aborted) return;
        if (landed.current !== landedBefore) { refresh(); return; }
        const booking = read.booking === null ? null : { startsAtMs: Date.parse(read.booking.startsAt), endsAtMs: Date.parse(read.booking.endsAt) };
        setOfBookingHeld({ key: bookingKey, bookingId, status: "ready", arrivals: [...read.arrivals].sort(byStart), booking });
      })
      .catch(() => {
        if (reading.signal.aborted) return;
        setOfBookingHeld((current) => (current?.key === bookingKey ? { ...current, status: "failed" } : { key: bookingKey, bookingId, status: "failed", arrivals: NONE, booking: null }));
      });
    return () => { reading.abort(); };
  }, [venueId, bookingId, bookingKey, attempt, refresh]);

  // Every minute in view; at once when shown again or back online.
  useEffect(() => {
    if (key === "") return;
    const timer = window.setInterval(() => { if (document.visibilityState !== "hidden") refresh(); }, SUPPLIER_ARRIVALS_INTERVAL_MS);
    const onVisible = (): void => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", refresh);
    };
  }, [key, refresh]);

  /** Put an arrival as it now stands into the day, or off the day if it is not due on it; and into its booking's read. */
  const settle = useCallback((forKey: string, arrival: SupplierArrival | null, goneId?: string) => {
    setHeld((current) => {
      // Nothing is held until the day's first read lands. A supplier saved before that stands at once all the same.
      const day = current ?? { key: forKey, status: "loading" as const, arrivals: NONE, readAtMs: null, reading: true };
      if (day.key !== forKey) return current;
      const others = day.arrivals.filter((item) => item.id !== (arrival?.id ?? goneId));
      const dueMs = arrival === null ? Number.NaN : Date.parse(arrival.arrivesAt);
      const read = arrival !== null && dueMs >= readFromMs && dueMs < range.toMs;
      return { ...day, arrivals: read ? [...others, arrival].sort(byStart) : others };
    });
    setOfBookingHeld((current) => {
      if (current === null) return current;
      const others = current.arrivals.filter((item) => item.id !== (arrival?.id ?? goneId));
      const mine = arrival !== null && arrival.bookingId === current.bookingId;
      return { ...current, arrivals: mine ? [...others, arrival].sort(byStart) : others };
    });
  }, [readFromMs, range.toMs]);

  /** Keeps why something failed (or, with null, forgets it) against an arrival or a booking's add form, for the day read under `forKey`. */
  const noteFor = useCallback((forKey: string, at: string, words: string | null, aboutWords?: RefusalAbout): void => {
    setFailures((current) => {
      const same = current.key === forKey;
      const byId = new Map(same ? current.byId : NO_FAILURES);
      const about = new Map(same ? current.about : NO_ABOUT);
      if (words === null) byId.delete(at);
      else byId.set(at, words);
      if (aboutWords === undefined) about.delete(at);
      else about.set(at, aboutWords);
      return { key: forKey, byId, about };
    });
  }, []);

  /** Says an arrival's refusal beside its booking instead, naming the supplier. */
  const sayAgainstBooking = useCallback((arrivalId: string): void => {
    setFailures((current) => {
      const moving = current.about.get(arrivalId);
      if (moving === undefined) return current;
      const byId = new Map(current.byId);
      byId.delete(arrivalId);
      byId.set(newArrivalKey(moving.bookingId), moving.words);
      const about = new Map(current.about);
      about.delete(arrivalId);
      return { ...current, byId, about };
    });
  }, []);

  const run = useCallback(async (
    id: string,
    verb: string,
    action: () => Promise<SupplierArrival | null>,
    /** Whom it is about. An add's supplier is not on the board yet, so its line is its form's. */
    about: { readonly bookingId: string; readonly name: string; readonly isNew?: boolean },
    /** A removal's arrival, gone once done; or a door tap, whose answer is kept
     *  for the day; or a form, which keeps what was typed when it is not saved. */
    after: { readonly goneId?: string; readonly keepAnswer?: boolean; readonly typed?: TypedIn } = {},
  ): Promise<ArrivalOutcome> => {
    if (venueId === null) return "failed";
    const forKey = key;
    const person = useAuthStore.getState().user?.id;
    /** Kept beside what it is about; and said over the page, naming the
     *  supplier, when that is not in front of the person any more. */
    const say = (at: string, words: string, named: string, kept = ""): void => {
      const now = showing.current;
      const dayShown = now !== null && now.key === forKey;
      if (dayShown) noteFor(forKey, at, words, at === id && about.isNew !== true ? { bookingId: about.bookingId, words: named } : undefined);
      if (dayShown && (now.bookingId === undefined || now.bookingId === about.bookingId)) return;
      if (person !== undefined) useToastStore.getState().addToast(`${named}${kept}`, "error", { stay: true, person });
    };
    setBusy((current) => new Set([...current, id]));
    noteFor(forKey, id, null);
    try {
      const now = await action();
      landed.current += 1;
      settle(forKey, now, after.goneId);
      if (after.keepAnswer === true && now !== null) {
        setAnswered((current) => ({ key: forKey, byId: new Map(current.key === forKey ? current.byId : NO_ANSWERS).set(now.id, now) }));
      }
      return "saved";
    } catch (error) {
      refresh();
      // Gone from the board meanwhile: said against its booking, which stays.
      if (about.isNew !== true && isGone(error)) {
        const gone = `Couldn’t ${verb}: ${about.name} is no longer on the board.`;
        say(newArrivalKey(about.bookingId), gone, gone);
        return "gone";
      }
      const { typed } = after;
      // Said only while it is so: the form may have been cancelled meanwhile,
      // or let go at Sign Out, or the booking be off the board itself.
      const kept = typed !== undefined && typed.kept() && !isOffTheBoard(error) ? " Anything you typed is kept on the booking, on the Day Board." : "";
      const why = typed !== undefined && isStale(error) ? "it has changed since you opened it" : reason(error);
      // Only a refusal is said not to have been done. Where no clear answer
      // came it may have gone through: the client's words say so where they
      // are its own, and the board read again shows how it stands.
      if (saysItMayHaveGoneThrough(error)) {
        // A form kept with its key and the copy it was opened on finds out by
        // being saved again; a reload would lose what is typed in it.
        const words = kept !== "" && reachedButUnread(error) ? UNREAD_SAVE : error.message;
        say(id, words, `For ${about.name}: ${words}`, kept);
        return "unsure";
      }
      const unsure = saveMayHaveLanded(error);
      const failed = unsure ? "That may not have gone through" : `Couldn’t ${verb}`;
      const added = unsure ? `${about.name} may not have been added` : `Couldn’t add ${about.name}`;
      // Turned away before the supplier was looked at, a Save says nothing of
      // the one before it, whose answer never came.
      const earlier = typed?.earlierUnanswered === true && (settlesNothing(error) || (error instanceof ApiError && error.status === 400))
        ? " This try was not saved; the one before it may have been." : "";
      say(id, `${failed}: ${why}.${earlier}`, `${about.isNew === true ? added : `${failed} for ${about.name}`}: ${why}.${earlier}`, kept);
      if (unsure) return "unsure";
      return error instanceof ApiError && error.status === 409 ? "stale" : "failed";
    } finally {
      setBusy((current) => new Set([...current].filter((item) => item !== id)));
      if (showing.current === null) for (const readAgain of [...boardsOpen]) readAgain();
    }
  }, [venueId, key, settle, refresh, noteFor]);

  const noteUnsaved = useCallback((bookingId: string, supplierName: string, before: SaveBefore): void => {
    const gone = `${supplierName} is no longer on the board`;
    noteFor(key, newArrivalKey(bookingId), before === "saved"
      ? `${gone}. The change was saved, but not what was typed after it.`
      : before === "unanswered"
      ? `${gone}. No answer came to say that the change was saved, so nobody can tell from here whether it was. Look for them on the booking’s other days before you make it again.`
      : `${gone}, so the change was not saved.`);
  }, [key, noteFor]);

  const forgetRefusal = useCallback((arrivalId: string): void => { noteFor(key, arrivalId, null); }, [key, noteFor]);

  const place = venueId ?? "";
  const step = useCallback((arrival: SupplierArrival, which: SupplierArrivalStep) =>
    run(arrival.id, "mark that", () => recordSupplierArrivalStep(place, arrival.id, which), aboutOf(arrival), { keepAnswer: true }), [run, place]);
  const undo = useCallback((arrival: SupplierArrival, which: SupplierArrivalStep) =>
    run(arrival.id, "take that back", () => undoSupplierArrivalStep(place, arrival.id, which), aboutOf(arrival), { keepAnswer: true }), [run, place]);
  const add = useCallback(async (body: CreateSupplierArrival, idempotencyKey: string, form: TypedIn): Promise<AddOutcome> => {
    // What the server answers with, which a Save sent again finds is the first add.
    const made: { arrival: SupplierArrival | null } = { arrival: null };
    const outcome = await run(newArrivalKey(body.bookingId), "add that", async () => {
      made.arrival = await createSupplierArrival(place, body, idempotencyKey);
      return made.arrival;
    }, { bookingId: body.bookingId, name: body.supplierName, isNew: true }, { typed: form });
    return { outcome, arrival: made.arrival };
  }, [run, place]);
  const change = useCallback((arrival: ChangedArrival, openedRevision: number, body: Omit<UpdateSupplierArrival, "expectedRevision">, form: TypedIn) =>
    run(arrival.id, "save that", () => updateSupplierArrival(place, arrival.id, { ...body, expectedRevision: openedRevision }), aboutOf(arrival), { typed: form }), [run, place]);
  const remove = useCallback((arrival: SupplierArrival) =>
    run(arrival.id, "remove that", async () => { await removeSupplierArrival(place, arrival); return null; }, aboutOf(arrival), { goneId: arrival.id }), [run, place]);

  const mine = key !== "" && held?.key === key ? held : null;
  const read = mine?.arrivals ?? NONE;
  const arrivals = useMemo(() => read.filter((arrival) => Date.parse(arrival.arrivesAt) >= range.fromMs), [read, range.fromMs]);
  const earlier = useMemo(() => read.filter((arrival) => Date.parse(arrival.arrivesAt) < range.fromMs), [read, range.fromMs]);
  const byBooking = useMemo(() => {
    const grouped = new Map<string, SupplierArrival[]>();
    for (const arrival of arrivals) grouped.set(arrival.bookingId, [...(grouped.get(arrival.bookingId) ?? []), arrival]);
    return grouped;
  }, [arrivals]);
  const failedAbout = useMemo(
    () => new Map(failures.key === key ? [...failures.about].map(([id, about]) => [id, about.bookingId] as const) : []),
    [failures, key],
  );
  const ofBooking = useMemo((): BookingArrivals | null => {
    if (bookingKey === "" || bookingId === null) return null;
    if (ofBookingHeld?.key !== bookingKey) return { bookingId, status: "loading", arrivals: NONE, booking: null };
    return { bookingId: ofBookingHeld.bookingId, status: ofBookingHeld.status, arrivals: ofBookingHeld.arrivals, booking: ofBookingHeld.booking };
  }, [bookingKey, bookingId, ofBookingHeld]);
  return {
    status: key === "" ? "idle" : mine?.status ?? "loading",
    readAtMs: mine?.readAtMs ?? null,
    reading: mine?.reading ?? key !== "",
    arrivals,
    earlier,
    byBooking,
    ofBooking,
    busy,
    failures: failures.key === key ? failures.byId : NO_FAILURES,
    answered: answered.key === key ? answered.byId : NO_ANSWERS,
    failedAbout,
    sayAgainstBooking,
    refresh,
    step,
    undo,
    add,
    change,
    remove,
    noteUnsaved,
    forgetRefusal,
  };
}
