import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { Check, X } from "lucide-react";
import {
  describeObservationKind,
  nextObservationKinds,
  occasionLabel,
  type EventAwaitingAcknowledgement,
  type SupplierArrival,
  type HallkeeperSheetSummary,
  type ObservationKind,
} from "@omnitwin/types";
import { getSheetSummary } from "../../api/hallkeeper-summary.js";
import { onSheetChecksMoved } from "../../lib/sheet-tick-sender.js";
import { formatWallTime } from "../diary/lib/board-time.js";
import { ActivityIndicator, ActivityStatus } from "../../components/shared/Activity.js";
import { NotesOn } from "../../components/dashboard/notes/NotesOn.js";
import { dayBoardRoomPhoto } from "./lib/day-board-photo.js";
import { isQueuedObservation, mintTapKey, whereTapStands, type RecordOutcome, type SlotObservationsApi } from "./lib/use-slot-observations.js";
import { sheetProgressLine, type SlotSheetChoice } from "./lib/day-board-sheet.js";
import { useSlotSheet, type SlotSheetResult } from "./lib/use-slot-sheet.js";
import type { DayBoardSlot } from "./lib/day-board-state.js";
import type { SlotRequestsComponent } from "./lib/slot-requests-contract.js";
import type { CrewOnPanel } from "./lib/turn-round-crew.js";
import { AsReadHeading } from "./DayBoardAsRead.js";
import { KeptFacts } from "./DayBoardKeptFacts.js";
import { StateIcon } from "./DayBoardRooms.js";
import { ChangeoverSection } from "./DayBoardChangeover.js";
import { SuppliersSection, type SupplierForms, type SupplierTaps } from "./DayBoardSuppliers.js";
import type { SupplierArrivalsApi } from "./lib/use-supplier-arrivals.js";
import type { DayBoundary } from "./lib/board-day.js";
import { ChangeList, MORE_WAITING, MORE_WAITING_ELSEWHERE, changeWhen, gotItLabel } from "./DayBoardChanges.js";
import { SiteImage } from "../../components/shared/SiteImage.js";

// ---------------------------------------------------------------------------
// The open slot, on the forest decision panel the desks use: the room's
// photograph, the function, where it stands, what changed since the floor
// last looked (with one "Got it"), what the room was seen doing and the next
// fact to record (the first offered as the panel's one primary button, unless
// a change waits to be read), the setup sheet and how far it has got, the
// event, its phases and the requests made against it. The requests surface is Lane 9's and was
// drawn for paper, so it sits on an ivory slip laid on the forest.
// ---------------------------------------------------------------------------

const SUMMARY_REFRESH_MS = 60_000;
/** How long a sheet's read may go unanswered before it counts as failed: a half-open connection never answers. */
const SUMMARY_READ_TIMEOUT_MS = 25_000;

interface SheetSummaryRead {
  readonly key: string;
  readonly value: HallkeeperSheetSummary;
  /** When it was asked for (device clock). */
  readonly askedAtMs: number;
  /** A later read has failed: the value is as it was at that time. */
  readonly unread: boolean;
}

/**
 * A sheet's ready-by time and rows checked, read now, each minute while the
 * slot is open, and as soon as checks that waited on this device have landed on
 * it. A read that fails, or that nobody answers for 25 seconds,
 * keeps the last line and marks it unread since; a read called off is no
 * failure. Before any read lands there is no line at all, rather than a guess.
 */
function useSheetSummary(configId: string | null, eventId: string | null): SheetSummaryRead | null {
  const key = `${configId ?? ""}:${eventId ?? ""}`;
  const [summary, setSummary] = useState<SheetSummaryRead | null>(null);
  useEffect(() => {
    if (configId === null) return;
    let reading: AbortController | null = null;
    let unanswered: number | undefined;
    const failed = (): void => {
      setSummary((current) => (current?.key === key ? { ...current, unread: true } : current));
    };
    const read = (): void => {
      if (typeof document !== "undefined" && document.hidden) return;
      reading?.abort();
      window.clearTimeout(unanswered);
      const current = new AbortController();
      reading = current;
      const askedAtMs = Date.now();
      // Unanswered, it has failed, but is not called off: a late answer that
      // nothing has overtaken still lands.
      unanswered = window.setTimeout(failed, SUMMARY_READ_TIMEOUT_MS);
      void getSheetSummary(configId, eventId, current.signal)
        .then((value) => {
          if (current.signal.aborted) return;
          window.clearTimeout(unanswered);
          setSummary({ key, value, askedAtMs, unread: false });
        })
        .catch(() => {
          if (current.signal.aborted) return;
          window.clearTimeout(unanswered);
          // Keep the last line, and say from when it is; the next minute reads again.
          failed();
        });
    };
    read();
    const timer = window.setInterval(read, SUMMARY_REFRESH_MS);
    const stopHearing = onSheetChecksMoved((moved) => { if (moved === configId) read(); });
    return () => {
      stopHearing();
      window.clearInterval(timer);
      window.clearTimeout(unanswered);
      reading?.abort();
    };
  }, [configId, eventId, key]);
  return summary?.key === key ? summary : null;
}

/** When a sheet's line was read (device clock), if the sheet could not be read since. */
function sheetReadAtMs(read: SheetSummaryRead | null): number | null {
  return read?.unread === true ? read.askedAtMs : null;
}

/** Under the sheet's door: "Ready by 16:00 · 12 of 43 checked", with a thin
 *  bar that turns sage when every row is checked. */
function SheetProgress({ read, timeZone }: {
  readonly read: SheetSummaryRead | null;
  readonly timeZone: string;
}): ReactElement | null {
  if (read === null) return null;
  const summary = read.value;
  const complete = summary.total > 0 && summary.checked === summary.total;
  return (
    <p className={`dayboard-slot-progress${complete ? " is-complete" : ""}`}>
      <span className="dayboard-slot-progress-words">
        {complete && <Check size={14} aria-hidden="true" />}
        {sheetProgressLine(summary, timeZone)}
      </span>
      {summary.total > 0 && (
        <span className="dayboard-slot-progress-bar" aria-hidden="true">
          <span style={{ width: `${String(Math.round(summary.checked / summary.total * 100))}%` }} />
        </span>
      )}
    </p>
  );
}

/** One layout of several: its own door, its own line, and from when that is. */
function SheetChoice({ choice, eventId, timeZone }: {
  readonly choice: SlotSheetChoice;
  readonly eventId: string | null;
  readonly timeZone: string;
}): ReactElement {
  const read = useSheetSummary(choice.configurationId, eventId);
  return (
    <li>
      <AsReadHeading readAtMs={sheetReadAtMs(read)} timeZone={timeZone}>
        <Link className="dayboard-open-sheet" to={choice.href}>{choice.name}</Link>
      </AsReadHeading>
      <SheetProgress read={read} timeZone={timeZone} />
    </li>
  );
}

function SlotSheetLink({ result, read, roomName, timeZone }: {
  /** The slot's layouts, read by the panel and again each minute while it is open. */
  readonly result: SlotSheetResult;
  /** What the sheet of its one layout says; the heading above says from when. */
  readonly read: SheetSummaryRead | null;
  readonly roomName: string;
  readonly timeZone: string;
}): ReactElement {
  // Every state below is this one box, so Try again, which leaves the page
  // while the link is checked again, hands focus here rather than to the page.
  const box = useRef<HTMLDivElement>(null);
  const retry = (): void => {
    box.current?.focus();
    result.retry();
  };

  if (result.status === "loading") {
    return (
      <div className="dayboard-slot-sheet" ref={box} tabIndex={-1}>
        <ActivityStatus>Finding this room’s setup sheet…</ActivityStatus>
      </div>
    );
  }

  if (result.status === "error" || result.state === null) {
    return (
      <div className="dayboard-slot-sheet" ref={box} tabIndex={-1}>
        <p className="dayboard-slot-sheet-note">{result.error ?? "The setup sheet link could not be checked."}</p>
        <button type="button" className="dayboard-seen-button" onClick={retry} aria-label="Try again to check the setup sheet link">Try again</button>
      </div>
    );
  }

  const state = result.state;
  return (
    <div className="dayboard-slot-sheet" ref={box} tabIndex={-1}>
      {state.kind === "one" && (
        <>
          <Link className="dayboard-open-sheet" to={state.href}>
            {state.label}<span className="dayboard-slot-sheet-layout">{state.layoutName}</span>
          </Link>
          <SheetProgress read={read} timeZone={timeZone} />
        </>
      )}
      {state.kind === "many" && (
        <>
          <p className="dayboard-slot-sheet-note">{roomName} has more than one linked layout.</p>
          <ul className="dayboard-sheet-choices">
            {state.choices.map((choice) => (
              <SheetChoice key={choice.configurationId} choice={choice} eventId={state.eventId} timeZone={timeZone} />
            ))}
          </ul>
        </>
      )}
      {(state.kind === "no-event" || state.kind === "no-layout") && (
        <>
          <p className="dayboard-slot-sheet-note">{state.message}</p>
          {state.kind === "no-layout"
            ? <Link className="dayboard-open-event" to={`/ops/events/${state.eventId}`}>{state.nextAction}</Link>
            : <Link className="dayboard-open-event" to="/diary">{state.nextAction}</Link>}
        </>
      )}
    </div>
  );
}

/** What the hallkeeper is told after a tap: the fact and where it stands.
 *  "refused" is a queued tap that was sent since and not accepted. */
function seenStatus(kind: ObservationKind, outcome: RecordOutcome | "sending" | "refused" | Error): string {
  const what = describeObservationKind(kind);
  if (outcome === "sending") return `${what} · sending…`;
  if (outcome === "sent") return `${what} · recorded`;
  if (outcome === "queued") return `${what} · queued, sends when the connection is back`;
  if (outcome === "refused") return `${what} · not recorded: it is named above, to copy or discard`;
  return `Couldn’t record ${what.toLowerCase()}: ${outcome.message}`;
}

/** Who last acknowledged a change here, while it is still today's news. */
const SEEN_BY_FOR_MS = 12 * 60 * 60 * 1000;

/**
 * What changed on the slot since the floor last looked: each change with its
 * words before and after, and one "Got it" for all of them, which puts them in
 * hand for the whole floor. With nothing waiting, who last acknowledged a
 * change to the event, said of the event: the change may have been another
 * room's. The line that says what a Got it came to stays in place whether or
 * not a change waits here, so it is always heard where Got it was pressed.
 */
function WhatChanged({ changes, timeZone, nowMs, onAcknowledge, sending, note, readAtMs, focusAfter }: {
  readonly changes: EventAwaitingAcknowledgement;
  /** When they were read (device clock), if what changed could not be read since. */
  readonly readAtMs: number | null;
  readonly timeZone: string;
  readonly nowMs: number;
  /** Null where nothing may be acknowledged (the wall, a role that only reads). */
  readonly onAcknowledge: (() => void) | null;
  readonly sending: boolean;
  /** What the last Got it here came to, when that needs saying. */
  readonly note: string | null;
  /** Where the keyboard goes when the changes leave and nobody is named as
   *  having them: the panel's next step. */
  readonly focusAfter: () => void;
}): ReactElement {
  const waiting = changes.changes;
  const seenRef = useRef<HTMLParagraphElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const focusInside = useRef(false);
  const hadWaiting = useRef(waiting.length > 0);
  // When the changes leave with the keyboard among them, whatever took them
  // (this Got it, another device's, a quick Undo, a fold), the keyboard's place
  // goes to the line that says who has them, or to the panel's next step,
  // never to the document. In the same commit that takes the section away, so
  // no frame is painted, and nothing reads the page, with the keyboard's place
  // on the document.
  useLayoutEffect(() => {
    const left = hadWaiting.current && waiting.length === 0;
    hadWaiting.current = waiting.length > 0;
    // Only with the keyboard still among them when they leave: one that left
    // during this device's own send is not pulled back when the send lands.
    const handOver = left && focusInside.current;
    if (!handOver) return;
    focusInside.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) {
      if (seenRef.current !== null) seenRef.current.focus();
      else focusAfter();
    }
  }, [waiting.length, focusAfter]);
  // Second in both arrangements below, so it stays the one element, and the
  // one live region, as changes come and go.
  const status = <p className="dayboard-changes-status" aria-live="polite">{note ?? ""}</p>;
  // A slot that lists none of the event's changes says where they are.
  const more = changes.truncated === true
    ? <p className="dayboard-changes-more">{waiting.length === 0 ? MORE_WAITING_ELSEWHERE : MORE_WAITING}</p>
    : null;
  if (waiting.length === 0) {
    const last = changes.lastAcknowledgement;
    const seenBy = last === null || nowMs - Date.parse(last.at) > SEEN_BY_FOR_MS ? null : (
      <p ref={seenRef} className="dayboard-changes-seen" tabIndex={-1}>
        {last.by} last acknowledged a change to this event, {changeWhen(Date.parse(last.at), nowMs, timeZone)}.
      </p>
    );
    return <>{seenBy}{status}{more}</>;
  }
  return (
    <>
      <section
        ref={sectionRef}
        className="dayboard-changes dayboard-detail-section"
        aria-label="What changed"
        onFocus={() => { focusInside.current = true; }}
        // Gone to another element: inside or not. Gone to nowhere: taken off with
        // its section, or the window itself losing focus, it is still inside (and
        // comes back with the window); still on the page in a focused window (a tap
        // on the page), it left.
        onBlur={(event) => { focusInside.current = event.relatedTarget !== null ? sectionRef.current?.contains(event.relatedTarget) === true : !event.target.isConnected || !document.hasFocus(); }}
      >
        <AsReadHeading readAtMs={readAtMs} timeZone={timeZone}><h3 className="dayboard-detail-heading">What changed</h3></AsReadHeading>
        <ChangeList changes={waiting} timeZone={timeZone} nowMs={nowMs} />
        {more}
        {onAcknowledge !== null && (
          // Never disabled: a disabled button drops the keyboard's place to the
          // page, and on a failed send nothing would bring it back.
          <button
            type="button"
            className="dayboard-seen-button is-primary dayboard-changes-ack"
            aria-busy={sending}
            aria-disabled={sending}
            onClick={() => { if (!sending) onAcknowledge(); }}
          >
            {sending && <ActivityIndicator size={14} />}
            {gotItLabel(waiting.length)}
          </button>
        )}
      </section>
      {status}
    </>
  );
}

/** The open slot: its sheet, its event, its phases and its requests. */
export function SlotDetail({ slot, room, venueSlug, timeZone, slotRequests: SlotRequests, observations, notesVenueId = null, onClose, closeLabel, changes = null, nowMs = Date.now(), onAcknowledge = null, acknowledging = false, acknowledgeNote = null, changesReadAtMs = null, previous = null, crew = null, crewReadAtMs = null, suppliers = null, requestsReadAtMs = null }: {
  readonly slot: DayBoardSlot;
  readonly room: { readonly id: string; readonly name: string; readonly slug: string };
  readonly venueSlug: string | null;
  readonly timeZone: string;
  readonly slotRequests: SlotRequestsComponent | null;
  /** Null where nothing may be recorded (the wall, a visitor). */
  readonly observations: SlotObservationsApi | null;
  /** The venue whose calls and notes on this booking are shown here; null on the wall, which everybody reads. */
  readonly notesVenueId?: string | null;
  readonly onClose: () => void;
  /** What closing does, in words: back to the requests, or back to the room. */
  readonly closeLabel: string;
  /** What changed on the slot since the floor last looked, and who last
   *  acknowledged a change to its event. */
  readonly changes?: EventAwaitingAcknowledgement | null;
  readonly nowMs?: number;
  /** Acknowledge the waiting changes for the floor; null where none may. */
  readonly onAcknowledge?: (() => void) | null;
  /** This slot's Got it is being sent. */
  readonly acknowledging?: boolean;
  /** What this slot's last Got it came to, when that needs saying. */
  readonly acknowledgeNote?: string | null;
  /** When what changed was read (device clock), if it could not be read since. */
  readonly changesReadAtMs?: number | null;
  /** The booking this one's turn-round runs from, when there is one. */
  readonly previous?: DayBoardSlot | null;
  /** Who is on setup for that turn-round, when the rota plans setup; or that the rota is being read, or could not be. */
  readonly crew?: CrewOnPanel | null;
  /** When the crew was read (device clock), if the rota could not be read since. */
  readonly crewReadAtMs?: number | null;
  /** When the requests were read (device clock), once the board says that they are old. */
  readonly requestsReadAtMs?: number | null;
  /** Who comes to the building for this booking; null on the wall. */
  readonly suppliers?: {
    readonly arrivals: readonly SupplierArrival[];
    /** The board's day (YYYY-MM-DD) and the hour it runs to on the next date. */
    readonly boardDate: string;
    readonly dayBoundaryHour: number;
    /** Whether that hour is read yet: no supplier's times are saved until it is. */
    readonly boundary: DayBoundary["state"];
    /** The board shows today. */
    readonly today: boolean;
    readonly canPlan: boolean;
    /** The floor marks the door, on today's board only. */
    readonly canMark: boolean;
    readonly actions: SupplierArrivalsApi;
    /** The office's open forms, kept above the panel for each board day and booking. */
    readonly forms: SupplierForms;
    /** Who the floor tapped on each board day, or whose change was refused as stale, kept above the panel. */
    readonly taps: SupplierTaps;
    /** The day's bookings are being read again. */
    readonly dayReading?: boolean;
  } | null;
}): ReactElement {
  const occasion = occasionLabel(slot.eventType);
  // The slot's layouts, one read for both: the sheet link and the changeover share it.
  const sheet = useSlotSheet(slot.eventId, room.slug, room.name, slot.kind);
  const oneSheet = sheet.status !== "error" && sheet.state?.kind === "one" ? sheet.state : null;
  const sheetRead = useSheetSummary(oneSheet?.configurationId ?? null, oneSheet?.eventId ?? null);
  const photo = venueSlug === null ? null : dayBoardRoomPhoto(venueSlug, room.slug);
  // One tap at a time; the words say what happened to it (S5, D10).
  const [busy, setBusy] = useState<ObservationKind | null>(null);
  const [seen, setSeen] = useState<{ readonly kind: ObservationKind; readonly key: string; readonly outcome: RecordOutcome | "sending" | Error } | null>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const seenRef = useRef<HTMLElement>(null);
  const settledRef = useRef(false);
  const tap = useCallback((kind: ObservationKind): void => {
    if (observations === null || busy !== null) return;
    const key = mintTapKey();
    setBusy(kind);
    setSeen({ kind, key, outcome: "sending" });
    observations.record(slot.bookingId, kind, key)
      .then((outcome) => { setSeen({ kind, key, outcome }); })
      .catch((err: unknown) => { setSeen({ kind, key, outcome: err instanceof Error ? err : new Error("the server refused it") }); })
      .finally(() => { settledRef.current = true; setBusy(null); });
  }, [observations, slot.bookingId, busy]);
  // The panel's next step for the keyboard: the next fact to record, or the
  // section when there is none left.
  const focusNextStep = useCallback((): void => {
    const next = actionsRef.current?.querySelector("button");
    if (next instanceof HTMLButtonElement) next.focus();
    else seenRef.current?.focus();
  }, []);
  // The tapped button leaves with its fact; if that dropped the keyboard's
  // place to the document, it is kept on the next step. A place moved
  // elsewhere meanwhile stays.
  useEffect(() => {
    if (busy !== null || !settledRef.current) return;
    settledRef.current = false;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    focusNextStep();
  }, [busy, focusNextStep]);
  const nextKinds = nextObservationKinds(slot.observed?.kind ?? null);
  // A change waiting to be read takes the panel's one cream button.
  const changeFirst = onAcknowledge !== null && (changes?.changes.length ?? 0) > 0;
  const waitingHere = observations?.pendingByBooking.get(slot.bookingId) ?? 0;
  // A queued tap has a later end than the press: the line under the buttons
  // says where that very tap stands now, and nothing once it was discarded.
  const standsNow = seen?.outcome === "queued" && observations !== null ? whereTapStands(observations, seen.key) : seen?.outcome ?? null;
  const seenLine = seen === null || standsNow === null ? "" : seenStatus(seen.kind, standsNow);
  // The latest fact stands as this device's own until the server lists it.
  const latestWaiting = slot.observed !== null && observations !== null
    && observations.observations.some((fact) => fact.bookingId === slot.bookingId && isQueuedObservation(fact) && Date.parse(fact.observedAt) === slot.observed?.atMs);
  const latest: ReactElement | string = slot.observed !== null
    ? `${slot.observed.line}${slot.observed.actorName === null ? "" : ` · ${slot.observed.actorName}`}${latestWaiting ? " · waiting to send" : ""}`
    : observations?.status === "loading"
      ? <ActivityStatus>Reading what the room was seen doing…</ActivityStatus>
      : observations?.status === "failed"
        ? "What the room was seen doing could not be read."
        : "Nothing recorded for this room yet.";
  return (
    <section
      className={`dayboard-detail dayboard-tone-${slot.tone}`}
      // Out of the tab order but focusable: a request that opens the slot
      // takes the keyboard and a screen reader here (useOpenedPlace).
      tabIndex={-1}
      aria-label={`${room.name}: ${slot.title}`}
      data-state={slot.state}
      data-register="forest"
    >
      <div className="dayboard-detail-bar">
        <p className="dayboard-detail-room">{room.name} · {slot.timeRange}</p>
        <button type="button" className="dayboard-detail-close" onClick={onClose} aria-label={closeLabel}>
          <X size={16} aria-hidden="true" />Close
        </button>
      </div>
      {photo !== null && (
        <div className="dayboard-detail-photo">
          <SiteImage src={photo.src} srcSet={photo.srcSet} sizes="(max-width: 760px) 100vw, 540px" alt="" decoding="async" style={{ objectPosition: photo.objectPosition }} />
        </div>
      )}
      <h2 className="dayboard-detail-title">{slot.title}</h2>
      <p className="dayboard-detail-status">
        <span className="dayboard-detail-verb" data-tone={slot.tone}>
          <span className="dayboard-dot" aria-hidden="true" />
          <StateIcon icon={slot.icon} size={14} />
          {slot.countdown}
        </span>
      </p>
      {/* The state is on the tag above; the line says what the booking is. */}
      <p className="dayboard-slot-meta">
        {slot.bookingLabel}{occasion === null ? "" : ` · ${occasion}`}{slot.guestCount === null ? "" : ` · ${String(slot.guestCount)} guests`}
      </p>
      {slot.exceptionDetail !== null ? (
        <p className="dayboard-slot-alert" role="alert">{slot.exceptionDetail}</p>
      ) : null}
      {slot.turnaroundWarning !== null ? (
        <p className="dayboard-slot-warning">{slot.turnaroundWarning}</p>
      ) : null}
      {changes !== null ? (
        <WhatChanged
          changes={changes}
          timeZone={timeZone}
          nowMs={nowMs}
          onAcknowledge={onAcknowledge}
          sending={acknowledging}
          note={acknowledgeNote}
          readAtMs={changesReadAtMs}
          focusAfter={focusNextStep}
        />
      ) : null}
      {/* What moves from the booking before to this one, in this room. */}
      {previous !== null && <ChangeoverSection previous={previous} slot={slot} room={room} after={sheet} crew={crew} crewReadAtMs={crewReadAtMs} timeZone={timeZone} />}
      {/* Who comes to the building for this booking, and the door. */}
      {suppliers !== null && (
        <SuppliersSection
          // One panel per board day: a form typed for one day's night never
          // stands on another's, and is there again on its own day.
          key={suppliers.boardDate}
          slot={slot}
          arrivals={suppliers.arrivals}
          boardDate={suppliers.boardDate}
          dayBoundaryHour={suppliers.dayBoundaryHour}
          boundary={suppliers.boundary}
          timeZone={timeZone}
          nowMs={nowMs}
          today={suppliers.today}
          canPlan={suppliers.canPlan}
          canMark={suppliers.canMark}
          actions={suppliers.actions}
          forms={suppliers.forms}
          taps={suppliers.taps}
          dayReading={suppliers.dayReading}
        />
      )}
      {/* What the room was seen doing (S5): the latest fact, and the next
          facts a hallkeeper may record from here. Facts never move a time. */}
      <section ref={seenRef} className="dayboard-seen dayboard-detail-section" aria-label="What the room is doing" tabIndex={-1}>
        <AsReadHeading readAtMs={observations?.asReadAtMs ?? null} timeZone={timeZone}>
          <h3 className="dayboard-detail-heading">What the room is doing</h3>
        </AsReadHeading>
        <p className="dayboard-seen-latest">{latest}</p>
        {observations !== null && nextKinds.length > 0 && (
          <div ref={actionsRef} className="dayboard-seen-actions" role="group" aria-label="Record what the room is doing">
            {nextKinds.map((kind, index) => (
              <button
                key={kind}
                type="button"
                className={`dayboard-seen-button${index === 0 && !changeFirst ? " is-primary" : ""}`}
                aria-busy={busy === kind}
                disabled={busy !== null && busy !== kind}
                onClick={() => { tap(kind); }}
              >
                {busy === kind && <ActivityIndicator size={14} />}
                {describeObservationKind(kind)}
              </button>
            ))}
          </div>
        )}
        {waitingHere > 0 && (
          <p className="dayboard-seen-pending">
            {waitingHere === 1 ? "One tap for this room waiting to send." : `${String(waitingHere)} taps for this room waiting to send.`}
          </p>
        )}
        {observations !== null && <KeptFacts observations={observations} concerns={(bookingId) => bookingId === slot.bookingId} nowMs={nowMs} timeZone={timeZone} />}
        <p className="dayboard-seen-status" aria-live="polite">{seenLine}</p>
      </section>
      <div className="dayboard-detail-section">
        <AsReadHeading readAtMs={sheetReadAtMs(sheetRead)} timeZone={timeZone}><h3 className="dayboard-detail-heading">Setup</h3></AsReadHeading>
        <SlotSheetLink result={sheet} read={sheetRead} roomName={room.name} timeZone={timeZone} />
        {slot.eventId !== null && <Link className="dayboard-open-event" to={`/ops/events/${slot.eventId}`}>Open event &amp; working documents →</Link>}
        {slot.phases.length > 0 && <ol className="dayboard-phases" aria-label="Planned event phases">
          {slot.phases.map((phase, index) => <li key={phase.id} data-colour={index % 6}>
            <strong>{phase.name}</strong><span>{formatWallTime(Date.parse(phase.startsAt), timeZone)} – {formatWallTime(Date.parse(phase.endsAt), timeZone)}</span>
          </li>)}
        </ol>}
      </div>
      {notesVenueId !== null && (
        <NotesOn venueId={notesVenueId} thing={{ kind: "booking", id: slot.bookingId }} className="dayboard-detail-section" headingClass="dayboard-detail-heading" />
      )}
      {/* Lane 9's mount point. Reserved region, props only; the board never
          reads or writes request state. Its cards were drawn for paper, so
          they sit on an ivory slip. */}
      <div className="dayboard-slot-requests" data-register="ivory" data-slot-requests={slot.bookingId}>
        {SlotRequests !== null && (
          <SlotRequests
            bookingId={slot.bookingId}
            eventId={slot.eventId}
            roomId={room.id}
            roomName={room.name}
            startsAtMs={slot.startsAtMs}
            endsAtMs={slot.endsAtMs}
            asReadAtMs={requestsReadAtMs}
            timeZone={timeZone}
          />
        )}
      </div>
    </section>
  );
}
