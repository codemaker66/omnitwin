import { useId, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import type { BoardSignal, BoardTask } from "./lib/day-board-signals.js";
import {
  AlertTriangle, Bell, Check, Clock, DoorOpen, Hourglass, Link2, Radio, RotateCcw, Truck, UserCheck, Users, WifiOff, Wrench,
} from "lucide-react";
import { Link } from "react-router-dom";
import { observationMeansOver, type OpenUrgentIssue } from "@omnitwin/types";
import { formatMinutes, type DayBoardIcon, type DayBoardSlot } from "./lib/day-board-state.js";
import { thenLine, type RoomDay } from "./lib/day-board-rooms.js";
import type { RoomUse } from "./lib/loose-phases.js";
import { dayBoardRoomPhoto, dayBoardRoomView } from "./lib/day-board-photo.js";
import { crewWords, type TurnRoundCrew } from "./lib/turn-round-crew.js";
import { useBreathPhase } from "./lib/use-board-clock.js";
import { SiteImage } from "../../components/shared/SiteImage.js";
import { cardWords } from "./lib/urgent-issues.js";
import { changeWhen } from "./DayBoardChanges.js";

// ---------------------------------------------------------------------------
// The rooms of the Day Board (the sentence first, T-753): one card per room,
// in the venue's order, two to a row on the office sheet. Each card has the
// room pictured empty and its name; then the room as it is now, the lead
// slab: the now line (the state's dot and its words) over the function, its
// time and guests; why the room is at risk; what comes then; and All of
// today, every other slot of the room one tap away. A room wanted by a phase
// of an event booked elsewhere (tomorrow's set-up tonight) says that in a line
// of its own, which opens nothing. Every slot is one
// element, a "slab", whose verb carries its state in words beside an icon
// and a tone (D3); a tap on it opens the slot. On the wall nothing opens
// (D11): a slab there is a group, not a button, and nothing folds.
// ---------------------------------------------------------------------------

const ICONS: Readonly<Record<DayBoardIcon, typeof Clock>> = {
  clock: Clock,
  wrench: Wrench,
  users: Users,
  "door-open": DoorOpen,
  radio: Radio,
  "rotate-ccw": RotateCcw,
  check: Check,
  "alert-triangle": AlertTriangle,
  bell: Bell,
  "user-check": UserCheck,
  "wifi-off": WifiOff,
};

export function StateIcon({ icon, size = 14 }: { readonly icon: DayBoardIcon; readonly size?: number }): ReactElement {
  const Icon = ICONS[icon];
  return <Icon size={size} aria-hidden="true" />;
}

/** The id a room's card answers to, so the day's sentence can link to it. */
export function roomAnchor(roomId: string): string {
  return `dayboard-room-${roomId}`;
}

const DUTY_ICONS: Readonly<Record<BoardTask["tone"], typeof Clock>> = {
  finish: Hourglass,
  supplier: Truck,
  staffing: Users,
  phase: Clock,
};

/** What the booking asks of the floor next, in its own colour and icon
 *  whatever stronger thing has the edge. */
function Duty({ task, wall }: { readonly task: BoardTask; readonly wall: boolean }): ReactElement {
  const Icon = DUTY_ICONS[task.tone];
  const words = task.otherwise === undefined ? task.words : <span className="dayboard-duty-words" data-otherwise={task.otherwise}>{task.words}</span>;
  return <span className="dayboard-duty" data-duty={task.tone}><Icon size={wall ? 17 : 13} aria-hidden="true" />{words}</span>;
}

/** The edge a booking wears, under its words. A new number for `pulse` starts
 *  its pulse afresh. */
function Edge({ bookingId, pulse, onPulseEnd }: {
  readonly bookingId: string;
  readonly pulse: number | undefined;
  readonly onPulseEnd: ((bookingId: string) => void) | undefined;
}): ReactElement {
  return (
    <span
      key={pulse ?? 0}
      className="dayboard-signal"
      data-pulse={pulse === undefined ? undefined : "true"}
      onAnimationEnd={() => { onPulseEnd?.(bookingId); }}
      aria-hidden="true"
    />
  );
}

/** A change nobody on the floor has acknowledged: a word in copper, never a
 *  tint on the title. */
function ChangedMark({ words, hidden = false }: { readonly words: string; readonly hidden?: boolean }): ReactElement {
  return (
    <span className="dayboard-slab-changed" aria-hidden={hidden ? "true" : undefined}>
      <span className="dayboard-slab-changed-dot" />{words}
    </span>
  );
}

/** A function at risk whose reason the card does not give, in words. */
function RiskMark({ words }: { readonly words: string }): ReactElement {
  return <span className="dayboard-risk-mark"><AlertTriangle size={12} aria-hidden="true" />{words}</span>;
}

function changedWord(count: number): string {
  return count === 1 ? "Changed" : `${String(count)} changes`;
}

/** The lead is what the room is doing now, or will do first; a line is a
 *  slot named under All of today. */
export type SlabVariant = "lead" | "line";

/** What the room was last seen doing (S5), beside the schedule; not once the
 *  fact is a done or a cleaned, which the verb already says. */
function seenLine(slot: DayBoardSlot): string | null {
  return slot.observed !== null && !observationMeansOver(slot.observed.kind) ? slot.observed.line : null;
}

/** "14:30 – 16:30 · 200 guests · Provisional · 1st option" */
function slotFacts(slot: DayBoardSlot): string {
  const guests = slot.guestCount === null ? "" : ` · ${String(slot.guestCount)} guests`;
  const kind = slot.kind === "ink" ? "" : ` · ${slot.bookingLabel}`;
  return `${slot.timeRange}${guests}${kind}`;
}

/** The turn-round before a slot whose setup is still ahead: the time the
 *  room has between functions, what the rule needs when that is short, and
 *  who is on setup for it when the rota plans setup. Once setup is due it
 *  has been spent; a changeover at risk says why in its own words. */
export function turnRound(slot: DayBoardSlot, nowMs: number, crew: TurnRoundCrew | null = null): string | null {
  const gap = slot.gapBefore;
  if (gap === null || nowMs >= slot.setupStartsAtMs || slot.exception !== null) return null;
  const time = gap.short && gap.neededMinutes !== null
    ? `Turn-round ${formatMinutes(gap.minutes)} · needs ${formatMinutes(gap.neededMinutes)}`
    : `Turn-round ${formatMinutes(gap.minutes)}`;
  return crew === null ? time : `${time} · ${crewWords(crew)}`;
}

/** One slot on its room. The lead: the now line (the state's dot, icon and
 *  verb), the title, its facts and what it asks of the floor next, what was
 *  seen and why it is at risk. A line: the title, its verb, and only what
 *  that slot alone must say, with its facts on paper. A request on the slot is
 *  not drawn here: the panel and the next action carry it. */
export function Slab({ slot, variant, nowMs, selected, onOpen, wall, frozen, changed = 0, crew = null, above = null, signal, pulse, onPulseEnd }: {
  readonly slot: DayBoardSlot;
  /** What the booking asks of the floor now: its edge and its words. */
  readonly signal?: BoardSignal | undefined;
  /** The pulse its edge owes, while it owes one: a new number starts it afresh. */
  readonly pulse?: number | undefined;
  readonly onPulseEnd?: ((bookingId: string) => void) | undefined;
  readonly variant: SlabVariant;
  readonly nowMs: number;
  readonly selected: boolean;
  readonly onOpen: (bookingId: string) => void;
  readonly wall: boolean;
  readonly frozen: boolean;
  /** Changes on the slot's event nobody on the floor has acknowledged yet. */
  readonly changed?: number;
  /** Who is on setup for the turn-round before it, when the rota plans setup. */
  readonly crew?: TurnRoundCrew | null;
  /** A reason the room already shows above this line, which a line does not
   *  print again. */
  readonly above?: string | null;
}): ReactElement {
  // The breath samples its phase the moment it begins: a new motion, or a
  // freeze lifting, starts a new animation and a new sample (D3 law 1).
  const phase = useBreathPhase(`${slot.motion}|${frozen ? "frozen" : "live"}`);
  const task = signal?.task ?? null;
  const duty = task === null ? null : <Duty task={task} wall={wall} />;
  const seen = seenLine(slot);
  // Spoken with the mark's own word in it ("Changed", "2 changes"), so the
  // name a voice user reads off the slab opens it (WCAG 2.5.3).
  const changedWords = changed === 0 ? null : changed === 1 ? "changed, a change to read" : `${String(changed)} changes to read`;
  const linked = slot.linkedRooms.length > 0 ? `also ${slot.linkedRooms.join(", ")}` : null;
  const why = slot.exceptionDetail ?? slot.turnaroundWarning;
  // The wall reads room, title, state and time (D11): no turn-round, no
  // facts seen, no other rooms named. A slot named in passing (All of
  // today) says its turn-round only when that is short, so a short
  // changeover is always said in words.
  const shortGap = slot.gapBefore?.short === true;
  const gap = wall || (variant === "line" && !shortGap) ? null : turnRound(slot, nowMs, crew);
  // On a line it says why only when it is at risk. A turnaround warning is
  // the Diary's advice on a pair, copied to both of its bookings and kept
  // after they end, so on a line it would speak of the wrong changeover, or
  // one already over; the opened slot gives it in full.
  const shownWhy = variant === "line" ? slot.exceptionDetail : why;
  // Both slots of a pair held at risk carry its one reason, so a line whose
  // reason the room already shows above it does not print it again.
  const repeated = variant === "line" && shownWhy !== null && shownWhy === above;
  // A screen reader hears the slot by its label, which stands in for
  // everything inside it, so the label says every word the slot shows, and
  // why it is at risk even where the room has said it above on screen: it
  // is heard one slot at a time.
  const spokenLinked = linked !== null && !wall ? `, ${linked}` : "";
  const label = `${slot.title}, ${slotFacts(slot)}${spokenLinked}, ${slot.countdown}${changedWords === null ? "" : `, ${changedWords}`}${gap === null ? "" : `, ${gap}`}${shownWhy === null ? "" : `, ${shownWhy}`}${seen === null || wall ? "" : `, ${seen}`}${task === null ? "" : `, ${task.words}`}`;
  const shownSeen = wall ? null : seen;
  const shared = {
    className: `dayboard-slab is-${variant} dayboard-tone-${slot.tone}${selected ? " is-selected" : ""}`,
    "data-state": slot.state,
    "data-signal": signal?.tone,
    "data-tone": slot.tone,
    "data-motion": slot.motion,
    // What the board knows of the slot's requests, for whoever reads the
    // page's structure; nothing is drawn for it on the card.
    "data-attention": slot.attention?.level ?? "none",
    "data-booking": slot.bookingId,
    style: { "--lt-epoch-phase-ms": String(phase) } as CSSProperties,
  };
  const edge = signal === undefined ? null : <Edge bookingId={slot.bookingId} pulse={pulse} onPulseEnd={onPulseEnd} />;
  const verb = (
    <span className="dayboard-verb">
      <span className="dayboard-dot" aria-hidden="true" />
      <StateIcon icon={slot.icon} size={wall ? 18 : 14} />
      <span className="dayboard-verb-words">{slot.countdown}</span>
    </span>
  );
  const notes = gap !== null || shownSeen !== null
    ? (
      <span className="dayboard-slab-notes">
        {gap !== null && <span className={`dayboard-gap-words${shortGap ? " is-short" : ""}`}>{gap}</span>}
        {shownSeen !== null && <span className="dayboard-slab-seen">{shownSeen}</span>}
      </span>
    )
    : null;
  // Its words are in the label.
  const mark = changed === 0 ? null : <ChangedMark words={changedWord(changed)} hidden />;
  const face = variant === "line"
    ? (
      <>
        <span className="dayboard-slab-title">{slot.title}</span>
        {/* Its hours, guests and kind, which the screen leaves to the opened
            slot and the label: on paper there is nothing to open. */}
        <span className="dayboard-slab-paper">{slotFacts(slot)}</span>
        {mark}
        {verb}
        {duty}
        {shownSeen !== null && <span className="dayboard-slab-seen">{shownSeen}</span>}
        {gap !== null && <span className="dayboard-gap-words is-short">{gap}</span>}
        {shownWhy !== null && !repeated && <span className="dayboard-slab-why">{shownWhy}</span>}
      </>
    )
    : (
      <>
        {verb}
        <span className="dayboard-slab-head">
          <span className="dayboard-slab-title">{slot.title}</span>
          {mark}
        </span>
        <span className="dayboard-slab-time"><span>{slotFacts(slot)}</span>{duty}</span>
        {linked !== null && !wall && <span className="dayboard-linked"><Link2 size={12} aria-hidden="true" />{linked}</span>}
        {notes}
        {shownWhy !== null && <span className="dayboard-slab-why">{shownWhy}</span>}
      </>
    );
  if (wall) return <div {...shared} role="group" aria-label={label}>{edge}{face}</div>;
  return (
    <button {...shared} type="button" aria-pressed={selected} aria-label={label} onClick={() => { onOpen(slot.bookingId); }}>
      {edge}
      {face}
    </button>
  );
}

/** What comes then, on the card's foot: "then 18:30 · Wedding dinner", with
 *  what that function asks of the floor already, its change to read, and its
 *  turn-round when that is short or has a crew. The wall says no turn-round. */
function ThenLine({ words, slot, wall, atRisk, gap, changed, signal, pulse, onPulseEnd }: {
  readonly words: string;
  /** It is at risk, and the card gives another function's reason. */
  readonly atRisk: boolean;
  readonly slot: DayBoardSlot;
  readonly wall: boolean;
  readonly gap: string | null;
  readonly changed: number;
  readonly signal: BoardSignal | undefined;
  readonly pulse: number | undefined;
  readonly onPulseEnd: ((bookingId: string) => void) | undefined;
}): ReactElement {
  const task = signal?.task ?? null;
  // Its state is not said here, so an edge for its state alone would be a
  // colour with no words.
  const edged = signal !== undefined && (task !== null || signal.tone === "changed" || signal.tone === "risk");
  return (
    <p className="dayboard-then" data-booking={slot.bookingId} data-signal={edged ? signal.tone : undefined}>
      {edged && <Edge bookingId={slot.bookingId} pulse={pulse} onPulseEnd={onPulseEnd} />}
      <span>{words}</span>
      {atRisk && <RiskMark words="At risk" />}
      {changed > 0 && <ChangedMark words={changedWord(changed)} />}
      {task !== null && <Duty task={task} wall={wall} />}
      {gap !== null && <span className={`dayboard-gap-words${slot.gapBefore?.short === true ? " is-short" : ""}`}>{gap}</span>}
    </p>
  );
}

/** The newest urgent issue still open, first of what the room's card says needs
 *  somebody, and how many more there are. It opens the issue on its event's page. */
function UrgentLine({ issues, nowMs, timeZone }: { readonly issues: readonly OpenUrgentIssue[]; readonly nowMs: number; readonly timeZone: string }): ReactElement | null {
  const newest = issues[0];
  if (newest === undefined) return null;
  const more = issues.length - 1;
  return (
    <Link className="dayboard-urgent" to={`/ops/events/${newest.eventId}#issue-${newest.id}`}>
      <span>Urgent: {cardWords(newest.words)}, {changeWhen(Date.parse(newest.loggedAt), nowMs, timeZone)}{more === 0 ? "" : ` and ${String(more)} more`}</span>
    </Link>
  );
}

/** What the fold hides, said on it in a few words and in full to a screen
 *  reader. */
interface FoldMark {
  readonly key: string;
  readonly face: ReactElement;
  readonly spoken: string;
}

const NO_USES: readonly RoomUse[] = [];

/** What a room with no slot under way or to come says of itself, or null when
 *  the lines of what it is wanted for say it: it is neither done nor free
 *  while one of them is not over. "Done" is what a person presses, so a
 *  booking whose time has passed is not said to be that. */
function quietLine(day: RoomDay, uses: readonly RoomUse[]): string | null {
  if (uses.some((use) => use.state !== "over")) return null;
  return day.slots.length > 0 || uses.length > 0 ? "Nothing more booked." : "Nothing scheduled.";
}

/** One room's card: its photograph, its name, the room as it is now, why it
 *  is at risk, what comes then and All of today. `children` is the open
 *  slot, when it unfolds under its own room (the narrow desk and the
 *  phone). */
export function RoomCard({ day, nowMs, timeZone, venueSlug, today, selectedId, onOpen, wall, tall = false, frozen, changed, crew, signals, pulses, onPulseEnd, uses = NO_USES, urgent, hidden = false, children }: {
  readonly day: RoomDay;
  /** Off the screen, which was narrowed to other rooms, and still on paper. */
  readonly hidden?: boolean;
  /** What phases of events with no booking in this room want it for. */
  readonly uses?: readonly RoomUse[];
  /** The urgent issues still open that concern this room, newest first. */
  readonly urgent?: readonly OpenUrgentIssue[] | undefined;
  /** What each booking asks of the floor now, by booking. */
  readonly signals?: ReadonlyMap<string, BoardSignal> | undefined;
  /** The pulses owed, by booking (useCuePulses). */
  readonly pulses?: ReadonlyMap<string, number> | undefined;
  readonly onPulseEnd?: ((bookingId: string) => void) | undefined;
  /** Changes to read, by booking. */
  readonly changed?: ReadonlyMap<string, number>;
  /** Who is on setup for each turn-round, by the booking it leads to. */
  readonly crew?: ReadonlyMap<string, TurnRoundCrew>;
  readonly nowMs: number;
  readonly timeZone: string;
  readonly venueSlug: string | null;
  /** The board shows today, so the fold says "All of today". */
  readonly today: boolean;
  readonly selectedId: string | null;
  readonly onOpen: (bookingId: string) => void;
  readonly wall: boolean;
  /** The wall's one row of cards, its photographs as tall as the screen allows. */
  readonly tall?: boolean;
  readonly frozen: boolean;
  readonly children?: ReactNode;
}): ReactElement {
  const [unfolded, setUnfolded] = useState(false);
  const listId = useId();
  const photo = venueSlug === null
    ? null
    : (tall ? dayBoardRoomView(venueSlug, day.room.slug) : null) ?? dayBoardRoomPhoto(venueSlug, day.room.slug);
  const slab = (slot: DayBoardSlot, variant: SlabVariant, above: string | null = null): ReactElement => (
    <Slab
      key={slot.bookingId}
      slot={slot}
      variant={variant}
      nowMs={nowMs}
      selected={slot.bookingId === selectedId}
      onOpen={onOpen}
      wall={wall}
      frozen={frozen}
      changed={changed?.get(slot.bookingId) ?? 0}
      signal={signals?.get(slot.bookingId)}
      pulse={pulses?.get(slot.bookingId)}
      onPulseEnd={onPulseEnd}
      crew={crew?.get(slot.bookingId) ?? null}
      above={above}
    />
  );
  const then = thenLine(day, timeZone);
  // Why the room is at risk, when what is at risk is not what it is doing
  // now (the lead says its own why).
  const risk = day.atRisk !== null && day.atRisk !== day.lead ? day.atRisk.exceptionDetail : null;
  const folds = !wall && day.others.length > 0;
  // A pair held at risk carries one reason on both of its slots, so a line
  // under All of today does not print a reason the card already shows: the
  // lead's own, the room's risk line, or a line's before it. Its label
  // still says it, heard one slot at a time.
  const leadWhy = day.lead === null ? null : day.lead.exceptionDetail ?? day.lead.turnaroundWarning;
  const saidAbove = (index: number): string | null => {
    const reason = day.others[index]?.exceptionDetail ?? null;
    if (reason === null) return null;
    const said = [leadWhy, risk, ...day.others.slice(0, index).map((slot) => slot.exceptionDetail)];
    return said.includes(reason) ? reason : null;
  };
  const quiet = day.lead === null ? quietLine(day, uses) : null;
  const next = day.next;
  // The card's foot says the next function's turn-round when it is short or
  // the rota has planned setup, as the wall never does.
  const nextCrew = next === null ? null : crew?.get(next.bookingId) ?? null;
  const nextGap = next === null || wall || (nextCrew === null && next.gapBefore?.short !== true) ? null : turnRound(next, nowMs, nextCrew);
  // What a slot folded under All of today would say marks the fold, so the
  // card never hides it; unfolded, the slabs say it themselves. What the next
  // function would say is on the line beside the fold, and one function's
  // reason for being at risk is on the card already.
  // They count functions, not changes: two slots of one event share its changes.
  const folded = folds ? day.others.filter((slot) => slot !== next) : [];
  const foldedRisk = folded.filter((slot) => slot.state === "exception" && slot !== day.atRisk).length;
  const foldedChanged = folded.filter((slot) => (changed?.get(slot.bookingId) ?? 0) > 0).length;
  const foldedTask = folded.map((slot) => signals?.get(slot.bookingId)?.task ?? null).find((task) => task !== null) ?? null;
  const foldWords = today ? "All of today" : "All of the day";
  const marks: FoldMark[] = [];
  if (!unfolded && foldedRisk > 0) {
    const words = `${String(foldedRisk)} at risk`;
    marks.push({ key: "risk", face: <RiskMark words={words} />, spoken: words });
  }
  if (!unfolded && foldedChanged > 0) {
    const words = `${String(foldedChanged)} changed`;
    marks.push({ key: "changed", face: <ChangedMark words={words} />, spoken: `${words}, ${foldedChanged === 1 ? "a function with a change to read" : "functions with changes to read"}` });
  }
  if (!unfolded && foldedTask !== null) marks.push({ key: "task", face: <Duty task={foldedTask} wall={false} />, spoken: foldedTask.words });
  return (
    <li className="dayboard-room-item" id={roomAnchor(day.room.id)} hidden={hidden}>
      {/* Out of the tab order but focusable, so a room the day's sentence
          links to takes the keyboard and a screen reader there, not only
          the eye. */}
      <section className="dayboard-room" aria-label={day.room.name} data-room={day.room.id} data-tone={day.tone} tabIndex={wall ? undefined : -1}>
        {photo === null
          ? <span className="dayboard-room-photo is-blank" aria-hidden="true">{day.room.name.slice(0, 1)}</span>
          : (
            <SiteImage
              className="dayboard-room-photo"
              src={photo.src}
              srcSet={photo.srcSet}
              sizes={tall ? "105vh" : wall ? "(min-width: 1600px) 420px, 26vw" : "(max-width: 760px) 64px, 116px"}
              alt=""
              loading="lazy"
              decoding="async"
              style={{ objectPosition: photo.objectPosition }}
            />
          )}
        <div className="dayboard-room-main">
          <h2 className="dayboard-room-name">{day.room.name}</h2>
          {urgent !== undefined && <UrgentLine issues={urgent} nowMs={nowMs} timeZone={timeZone} />}
          {day.lead !== null && slab(day.lead, "lead")}
          {quiet !== null && <p className="dayboard-now-free">{quiet}</p>}
          {risk !== null && <p className="dayboard-room-why">{risk}</p>}
          {/* Not buttons: no booking stands behind them to open. */}
          {uses.map((use) => <p key={use.id} className="dayboard-now-free" data-use={use.id}>{wall ? use.wallWords : use.words}</p>)}
          {(then !== null || folds) && (
            <div className="dayboard-room-foot">
              {then !== null && next !== null && (
                <ThenLine
                  words={then}
                  slot={next}
                  wall={wall}
                  atRisk={next.state === "exception" && next !== day.atRisk}
                  gap={nextGap}
                  changed={changed?.get(next.bookingId) ?? 0}
                  signal={signals?.get(next.bookingId)}
                  pulse={pulses?.get(next.bookingId)}
                  onPulseEnd={onPulseEnd}
                />
              )}
              {folds && (
                <button
                  type="button"
                  className="dayboard-today-toggle"
                  aria-expanded={unfolded}
                  aria-controls={listId}
                  aria-label={marks.length > 0 ? [foldWords, ...marks.map((one) => one.spoken)].join(", ") : undefined}
                  onClick={() => { setUnfolded((open) => !open); }}
                >
                  {foldWords}
                  {marks.map((one) => <span key={one.key} className="dayboard-fold-mark" aria-hidden="true">{one.face}</span>)}
                </button>
              )}
            </div>
          )}
          {/* Every other slot of the room, in time order; on paper it prints
              whether or not it is unfolded. */}
          {folds && (
            <ul className="dayboard-today-list" id={listId} hidden={!unfolded}>
              {day.others.map((slot, index) => <li key={slot.bookingId}>{slab(slot, "line", saidAbove(index))}</li>)}
            </ul>
          )}
        </div>
      </section>
      {children}
    </li>
  );
}
