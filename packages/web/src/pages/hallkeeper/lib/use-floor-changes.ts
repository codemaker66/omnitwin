import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import type { EventAwaitingAcknowledgement, FloorChange } from "@omnitwin/types";
import { ApiError, reachedButUnread, saysItMayHaveGoneThrough } from "../../../api/client.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { acknowledgeEventPlanChange } from "../../../api/notifications.js";
import { getAwaitingAcknowledgement, type BoardDayWindow } from "../../../api/plan-changes.js";

// ---------------------------------------------------------------------------
// What changed since the floor last looked, for the board's events.
//
// The event change feed already holds every change that needs a hallkeeper's
// acknowledgement: an event edit (guests, hours, details), a phase moved, a
// booking moved in the Diary. The board reads, for its events on its day, the
// ones nobody has acknowledged, and who last acknowledged one. The floor
// acknowledges as one, as the event-day board does: once anyone has, the
// change is in hand for everyone.
//
// One read for all the board's events, again every minute while the board is
// in view, when it is shown again and when the device comes back online. A
// failed read keeps what the board last knew.
//
// Got it is sent from one surface at a time (a slot, or the notice of a
// function that left the day), and what became of it is told there only. The
// surface keeps what it sent, and its working Got it, until the board has
// read the floor's own answer: a change replaced meanwhile is then replaced in
// place by the change that replaced it, so nothing the hallkeeper is on (the
// button, the line that speaks) is taken away under them.
// ---------------------------------------------------------------------------

export const FLOOR_CHANGES_INTERVAL_MS = 60_000;

/** Said where Got it was pressed when a change it named had been replaced by
 *  a newer one first (a booking moved again): the newer change is shown. */
export const CHANGED_AGAIN = "It changed again before your Got it went through. This is where it stands now.";

export interface FloorChangesApi {
  readonly status: "idle" | "loading" | "ready" | "failed";
  /** Each event's waiting changes and its last acknowledgement. */
  readonly byEvent: ReadonlyMap<string, EventAwaitingAcknowledgement>;
  /** The last read to end failed: so it stays while the next is under way. */
  readonly notRead: boolean;
  /** When what it holds of the day was asked for (device clock); null before any read of it landed. */
  readonly readAtMs: number | null;
  /** A read is under way. */
  readonly reading: boolean;
  /** The surfaces whose Got it is being sent: a slot's booking id, or a notice's key. */
  readonly sending: ReadonlySet<string>;
  /** What the last Got it on a surface came to, when that needs saying. */
  readonly notes: ReadonlyMap<string, string>;
  /** Acknowledge, for the floor, the named changes waiting on the event, from
   *  one surface. */
  readonly acknowledge: (surface: string, eventId: string, changeIds: readonly string[]) => Promise<void>;
  /** Read again now: the day moved, or someone asked. */
  readonly refresh: () => void;
}

interface Note {
  readonly text: string;
  readonly eventId: string;
  /** The changes it speaks of: a failure, those it could not send; a change
   *  replaced, the change that replaced it. It says nothing once any of them
   *  no longer waits. */
  readonly about: readonly string[];
}

/** What a read came to: the answer it put on the board, a failure, or
 *  nothing (the board stopped reading meanwhile). */
type ReadOutcome =
  | { readonly kind: "read"; readonly answer: ReadonlyMap<string, EventAwaitingAcknowledgement> }
  | { readonly kind: "failed" }
  | { readonly kind: "stopped" };

const NOTHING: ReadonlyMap<string, EventAwaitingAcknowledgement> = new Map();

/** The 409's details: the newer change waiting in the replaced one's place,
 *  or null when none does (the move was taken back, or the newer one is in
 *  hand already). */
const ReplacedDetailsSchema = z.object({ supersededBy: z.string().nullable() });

/** Whether a refused Got it means the change is out of the floor's hands
 *  already, and the next change can be sent; for a change replaced, by what. */
function settledElsewhere(error: unknown): { readonly replacedBy: string | null } | null {
  if (!(error instanceof ApiError)) return null;
  if (error.status === 409 && error.code === "CHANGE_SUPERSEDED") {
    const details = ReplacedDetailsSchema.safeParse(error.details);
    return { replacedBy: details.success ? details.data.supersededBy : null };
  }
  if ((error.status === 422 && error.code === "ACKNOWLEDGEMENT_NOT_REQUIRED") || error.status === 404) return { replacedBy: null };
  return null;
}

/** What the panel says when a Got it did not go: the failure in its own words,
 *  then Try again, unless those words already end by asking for it (the
 *  server's own lock conflict says "Please try again", and the client's own
 *  words for a failure with none "Try again in a moment"). One that no clear
 *  answer came to may have gone, and is not told as unsent; trying again is
 *  safe, as the API marks a change as seen once. */
export function unsentWords(error: unknown): string {
  if (saysItMayHaveGoneThrough(error)) return `${error.message} Try again.`;
  const words = error instanceof Error ? error.message.trim().replace(/[.\s]+$/u, "") : "";
  const failure = words !== "" ? words : "the server did not take it";
  const failed = error instanceof ApiError && saveMayHaveLanded(error) ? "That may not have gone through" : "Couldn’t send that";
  return /try again(?: in a moment)?$/iu.test(failure) ? `${failed}: ${failure}.` : `${failed}: ${failure}. Try again.`;
}

export function useFloorChanges(eventIds: readonly string[], enabled: boolean, day: BoardDayWindow | null): FloorChangesApi {
  const key = useMemo(() => [...new Set(eventIds)].sort().join(","), [eventIds]);
  const dayKey = day === null ? "" : `${String(day.fromMs)}-${String(day.toMs)}`;
  const [byEvent, setByEvent] = useState<ReadonlyMap<string, EventAwaitingAcknowledgement>>(NOTHING);
  // With no events to ask about there is nothing to read (as read() says below).
  const [status, setStatus] = useState<FloorChangesApi["status"]>(enabled && key === "" ? "ready" : "idle");
  const [notRead, setNotRead] = useState(false);
  const [lastRead, setLastRead] = useState<{ readonly dayKey: string; readonly atMs: number } | null>(null);
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState<ReadonlySet<string>>(new Set());
  const [kept, setKept] = useState<ReadonlyMap<string, Note>>(new Map());
  const generation = useRef(0);
  const latestRead = useRef<{ readonly generation: number; readonly outcome: Promise<ReadOutcome> } | null>(null);
  const justAsked = useRef(false);
  const keyRef = useRef(key);
  keyRef.current = key;
  const dayRef = useRef(day);
  dayRef.current = day;
  const dayKeyRef = useRef(dayKey);
  dayKeyRef.current = dayKey;
  const byEventRef = useRef(byEvent);
  byEventRef.current = byEvent;

  const read = useCallback((): Promise<ReadOutcome> => {
    const ids = keyRef.current === "" ? [] : keyRef.current.split(",");
    const boardDay = dayRef.current;
    const askedFor = { dayKey: dayKeyRef.current, atMs: Date.now() };
    // A newer read always wins: whatever a read set out with before it is
    // old, and a read overtaken answers with the read that overtook it.
    const mine = ++generation.current;
    const overtaken = (): Promise<ReadOutcome> => {
      const newer = latestRead.current;
      return newer !== null && newer.generation > mine ? newer.outcome : Promise.resolve({ kind: "stopped" });
    };
    const outcome = (async (): Promise<ReadOutcome> => {
      if (ids.length === 0) {
        setByEvent(NOTHING);
        setStatus("ready");
        setNotRead(false);
        setReading(false);
        return { kind: "read", answer: NOTHING };
      }
      setStatus((current) => (current === "ready" ? current : "loading"));
      setReading(true);
      let answer: readonly EventAwaitingAcknowledgement[];
      try {
        answer = await getAwaitingAcknowledgement(ids, boardDay === null ? null : { fromMs: boardDay.fromMs, toMs: boardDay.toMs });
      } catch {
        if (mine !== generation.current) return overtaken();
        setStatus("failed");
        setNotRead(true);
        setReading(false);
        return { kind: "failed" };
      }
      if (mine !== generation.current) return overtaken();
      const next = new Map(answer.map((entry) => [entry.eventId, entry]));
      // A note belongs to the changes it speaks of: once any of them is no
      // longer waiting, it says nothing.
      setKept((current) => {
        if (current.size === 0) return current;
        const still = new Map([...current].filter(([, note]) => {
          const waiting = new Set((next.get(note.eventId)?.changes ?? []).map((change) => change.id));
          return note.about.every((id) => waiting.has(id));
        }));
        return still.size === current.size ? current : still;
      });
      setByEvent(next);
      setStatus("ready");
      setNotRead(false);
      setLastRead(askedFor);
      setReading(false);
      return { kind: "read", answer: next };
    })();
    latestRead.current = { generation: mine, outcome };
    return outcome;
  }, []);

  // The board asks for a refresh with every read of its day. Where that read
  // brought other events, they have been asked about a moment before (below).
  const refresh = useCallback((): void => { if (!justAsked.current) void read(); }, [read]);

  useEffect(() => {
    if (!enabled) {
      generation.current += 1;
      setByEvent(NOTHING);
      setStatus("idle");
      setNotRead(false);
      setLastRead(null);
      setReading(false);
      return;
    }
    void read();
    justAsked.current = true;
    queueMicrotask(() => { justAsked.current = false; });
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void read();
    }, FLOOR_CHANGES_INTERVAL_MS);
    const onVisible = (): void => { if (document.visibilityState === "visible") void read(); };
    const onOnline = (): void => { void read(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [enabled, key, dayKey, read]);

  const acknowledge = useCallback(async (surface: string, eventId: string, changeIds: readonly string[]): Promise<void> => {
    const named = new Set(changeIds);
    const waiting = (byEventRef.current.get(eventId)?.changes ?? []).filter((change) => named.has(change.id));
    if (waiting.length === 0) return;
    setSending((current) => new Set(current).add(surface));
    setKept((current) => {
      if (!current.has(surface)) return current;
      const next = new Map(current);
      next.delete(surface);
      return next;
    });
    const acknowledged = new Set<string>();
    const settled = new Set<string>();
    const replacedBy = new Set<string>();
    let failure: string | null = null;
    // One at a time, oldest first, so a failure part-way leaves the rest
    // waiting rather than an unknown mix.
    for (const change of [...waiting].reverse()) {
      try {
        await acknowledgeEventPlanChange(eventId, { changeId: change.id });
        acknowledged.add(change.id);
      } catch (err) {
        // The API answered 2xx, so the Got it went through, though its answer
        // could not be read: the next change is sent, and the floor's answer
        // below shows what stands now.
        if (reachedButUnread(err)) {
          acknowledged.add(change.id);
          continue;
        }
        const elsewhere = settledElsewhere(err);
        if (elsewhere === null) {
          failure = unsentWords(err);
          break;
        }
        // Replaced by a newer change, no longer needing it, or gone: settled
        // for this change, and the floor's answer below shows what stands now.
        settled.add(change.id);
        if (elsewhere.replacedBy !== null) replacedBy.add(elsewhere.replacedBy);
      }
    }
    // Then the floor's own answer, whatever came of it, which also outdates
    // any read already under way from before. Until it lands the surface keeps
    // what it sent, and its Got it works on.
    const heard = await read();
    const unsent = waiting.map((change) => change.id).filter((id) => !acknowledged.has(id) && !settled.has(id));
    let note: Note | null = null;
    if (heard.kind === "read") {
      const waitingNow = new Set((heard.answer.get(eventId)?.changes ?? []).map((change) => change.id));
      const stillUnsent = unsent.filter((id) => waitingNow.has(id));
      const newer = [...replacedBy].filter((id) => waitingNow.has(id));
      if (failure !== null) {
        if (stillUnsent.length > 0) note = { text: failure, eventId, about: stillUnsent };
      } else if (newer.length > 0) {
        note = { text: CHANGED_AGAIN, eventId, about: newer };
      }
    } else {
      // Not heard back: what the floor's answers settled leaves the board,
      // the rest stands as last read, and a change that replaced another is
      // not claimed, as the board cannot show it.
      const done = new Set([...acknowledged, ...settled]);
      if (done.size > 0) {
        setByEvent((current) => {
          const entry = current.get(eventId);
          if (entry === undefined) return current;
          const next = new Map(current);
          next.set(eventId, {
            ...entry,
            changes: entry.changes.filter((change) => !done.has(change.id)),
            lastAcknowledgement: acknowledged.size > 0 ? { at: new Date().toISOString(), by: "you", byUserId: null } : entry.lastAcknowledgement,
          });
          return next;
        });
      }
      if (failure !== null && unsent.length > 0) note = { text: failure, eventId, about: unsent };
    }
    const said = note;
    if (said !== null) setKept((current) => new Map(current).set(surface, said));
    setSending((current) => {
      const next = new Set(current);
      next.delete(surface);
      return next;
    });
  }, [read]);

  const notes = useMemo(() => new Map([...kept].map(([surface, note]) => [surface, note.text] as const)), [kept]);
  const readAtMs = lastRead?.dayKey === dayKey ? lastRead.atMs : null;
  return { status, byEvent, notRead, readAtMs, reading, sending, notes, acknowledge, refresh };
}

type Lanes = readonly {
  readonly slots: readonly {
    readonly bookingId: string;
    readonly eventId: string | null;
    readonly title: string;
    readonly startsAtMs: number;
    readonly endsAtMs: number;
    readonly phases: readonly { readonly id: string; readonly startsAt: string; readonly endsAt: string }[];
  }[];
}[];

type LanePhase = Lanes[number]["slots"][number]["phases"][number];

/** What a day's board has shown while it has been open: each event with the
 *  title it was seen under, and the bookings and phases seen on the day. */
export interface SeenOnDay {
  readonly events: ReadonlyMap<string, string>;
  readonly sources: ReadonlySet<string>;
}

/** The day's memory with the lanes shown now added to it. */
export function seenWith(seen: SeenOnDay | undefined, lanes: Lanes): SeenOnDay {
  const events = new Map(seen?.events ?? []);
  const sources = new Set(seen?.sources ?? []);
  for (const slot of lanes.flatMap((lane) => lane.slots)) {
    if (slot.eventId === null) continue;
    if (!events.has(slot.eventId)) events.set(slot.eventId, slot.title);
    sources.add(slot.bookingId);
    for (const phase of slot.phases) sources.add(phase.id);
  }
  return { events, sources };
}

/**
 * Whether a change has no place of its own on the board, so it concerns every
 * slot of its event: as the server says (eventWide: an edit to the event, a
 * booking still an enquiry, a phase no slot holds); in an answer from before
 * the server said, an edit to the event itself, as the board read one then.
 */
function hasNoPlace(eventId: string, change: FloorChange): boolean {
  return change.eventWide ?? change.sourceId === eventId;
}

/**
 * The event's waiting changes that concern this day: those with no place of
 * their own, and a change to a booking or phase seen on the day. A change to a
 * booking or phase of the same event on another day is that day's to show.
 */
export function changesForDay(eventId: string, entry: EventAwaitingAcknowledgement | undefined, seen: SeenOnDay): readonly FloorChange[] {
  return (entry?.changes ?? []).filter((change) => hasNoPlace(eventId, change) || seen.sources.has(change.sourceId));
}

/** Whether a Diary move put its booking wholly outside the day shown. */
export function movedOffDay(change: FloorChange, day: { readonly fromMs: number; readonly toMs: number }): boolean {
  return change.movedTo !== null
    && (Date.parse(change.movedTo.endsAt) <= day.fromMs || Date.parse(change.movedTo.startsAt) >= day.toMs);
}

/**
 * The changes that concern each slot, by booking. A change names its source:
 * a booking moved in the Diary concerns that booking's slot, a phase edited
 * concerns the slots of its event in its room whose hours it overlaps (each
 * such slot, when it falls between them), and a change with no place of its
 * own (an edit to the event itself, its guests, hours or details; a booking
 * still an enquiry; a phase no slot holds) concerns every slot of the event on
 * the day. So a wedding across three rooms shows its dinner's move only on
 * the dinner. A booking or phase seen on this day and no longer on it (moved
 * away, or gone) speaks on the event's slots that remain, when the server
 * places its change on this day: a Diary move where the floor last knew its
 * booking, where the move put it, where the booking stands, and on every day a
 * told move of its run put it; a phase only by where it stands now, so a phase moved to another
 * day is told on that day alone (a stated limit). One never seen on this day
 * is left to its own day's board.
 */
export function floorChangesBySlot(
  lanes: Lanes,
  byEvent: ReadonlyMap<string, EventAwaitingAcknowledgement>,
  seen: SeenOnDay,
): ReadonlyMap<string, readonly FloorChange[]> {
  const slots = lanes.flatMap((lane) => lane.slots);
  const owners = new Map<string, Set<string>>();
  for (const slot of slots) {
    if (slot.eventId === null) continue;
    const own = owners.get(slot.eventId) ?? new Set<string>();
    own.add(slot.bookingId);
    for (const phase of slot.phases) own.add(phase.id);
    owners.set(slot.eventId, own);
  }
  // A slot lists its own booking's phases alone, and that is too few here: a
  // lunch and a dinner of one event in one room must each be asked about every
  // phase of it there. So the event's phases are gathered from all its slots
  // in the lane, each once. One lane is one room, and they are never joined
  // across lanes. A phase's change is the slots' whose hours it overlaps; one
  // that overlaps none of them (a setup before, a clear-down after) stays on
  // each, since a guess could hide it from its own.
  const inRoom = new Map<string, readonly LanePhase[]>();
  for (const lane of lanes) {
    for (const slot of lane.slots) {
      if (slot.eventId === null) continue;
      const phases = lane.slots.filter((other) => other.eventId === slot.eventId).flatMap((other) => other.phases);
      inRoom.set(slot.bookingId, [...new Map(phases.map((phase) => [phase.id, phase])).values()]);
    }
  }
  const overlapping = new Map<string, Set<string>>();
  for (const slot of slots) {
    for (const phase of inRoom.get(slot.bookingId) ?? []) {
      if (Date.parse(phase.startsAt) >= slot.endsAtMs || slot.startsAtMs >= Date.parse(phase.endsAt)) continue;
      const held = overlapping.get(phase.id) ?? new Set<string>();
      held.add(slot.bookingId);
      overlapping.set(phase.id, held);
    }
  }
  const result = new Map<string, FloorChange[]>();
  for (const slot of slots) {
    if (slot.eventId === null) continue;
    const eventId = slot.eventId;
    const entry = byEvent.get(eventId);
    if (entry === undefined) continue;
    const day = changesForDay(eventId, entry, seen);
    const named = owners.get(eventId) ?? new Set<string>();
    const mine = new Set([slot.bookingId, ...(inRoom.get(slot.bookingId) ?? [])
      .filter((phase) => overlapping.get(phase.id)?.has(slot.bookingId) ?? true)
      .map((phase) => phase.id)]);
    result.set(slot.bookingId, day.filter((change) => hasNoPlace(eventId, change) || mine.has(change.sourceId) || !named.has(change.sourceId)));
  }
  return result;
}
