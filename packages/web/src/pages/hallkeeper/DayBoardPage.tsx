import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Bell, Clock, WifiOff } from "lucide-react";
import { useAuthStore } from "../../stores/auth-store.js";
import { formatWallDay, formatWallTime, msToWallInput, shiftRange, wallInputToMs, type BoardRange } from "../diary/lib/board-time.js";
import { ActivityIndicator, ActivityStatus } from "../../components/shared/Activity.js";
import { CALENDAR_REUSE_MS, useCalendar } from "../diary/hooks/useCalendar.js";
import { useDiaryLive } from "../diary/hooks/useDiaryLive.js";
import { DashboardLayout } from "../../components/dashboard/DashboardLayout.js";
import { VenueNotConnected } from "../../components/dashboard/VenueNotConnected.js";
import { deskGreeting } from "../../components/dashboard/enquiries/enquiry-desk-format.js";
import { VENUE_FLOOR_ROLES, administersVenue, awaitsVenue, gangwaysVenueOf, hasRole } from "../../lib/role-capabilities.js";
import { clockIsCorrected, correctedNowMs, subscribeClock } from "../../lib/clock-offset.js";
import {
  SLOT_REQUESTS_UNAVAILABLE,
  mayTakeRequest,
  projectRequest,
  stepWords,
  useSlotRequests,
  type ReplayNotice,
  type SlotRequestsApi,
} from "../../components/requests/requests-context.js";
import { NotSent, RequestCard } from "../../components/requests/SlotRequests.js";
import { listensForFloorRequests } from "../../lib/requests-live.js";
import { answeredWithin } from "../../lib/device-answer.js";
import { useSlotObservations } from "./lib/use-slot-observations.js";
import { useSheetTickSending } from "./lib/use-sheet-tick-sending.js";
import { changesForDay, floorChangesBySlot, movedOffDay, seenWith, useFloorChanges, type SeenOnDay } from "./lib/use-floor-changes.js";
import { LeftTheDay, LeftTheDayList, leftWords } from "./DayBoardChanges.js";
import { anyTurnRound, crewBySlot, crewOnPanel, turnRoundFrom, unstaffedTurnRounds, UNSTAFFED_HORIZON_MS } from "./lib/turn-round-crew.js";
import { useRotaDay } from "./lib/use-rota-day.js";
import { arrivalNotices, arrivalParts } from "./lib/supplier-notices.js";
import { boardSignals } from "./lib/day-board-signals.js";
import { useCuePulses } from "./lib/use-cue-pulses.js";
import { useSupplierArrivals } from "./lib/use-supplier-arrivals.js";
import {
  DAY_BOARD_REQUEST_PARAM,
  SUPPLIER_ARRIVAL_STAY_MS,
  buildingTickDays,
  hasUnheardWords,
  isOpenRequest,
  isUnownedRequest,
  requestInAddress,
  summariseRequest,
  type CalendarPhaseEntry,
  type CalendarRoom,
  type GangwaysWaitingLayout,
  type VenueRequest,
} from "@omnitwin/types";
import { buildingDay } from "./lib/building-day.js";
import { useBuildingChecks } from "./lib/use-building-checks.js";
import { BuildingSection } from "./DayBoardBuilding.js";
import { ChimeToggle } from "../../components/requests/ChimeToggle.js";
import { ShiftHandover } from "../../components/requests/ShiftHandover.js";
import { PushAlertsToggle } from "../../components/requests/PushAlertsToggle.js";
import {
  DAY_BOARD_LEGEND,
  DAY_BOARD_RING_LEGEND,
  REQUEST_PULSE_WINDOW_MS,
  deriveDayBoard,
  type DayBoardLane,
  type NextAction,
  type UnownedRequest,
} from "./lib/day-board-state.js";
import {
  boardSummary,
  dayCounts,
  nothingBooked,
  roomDay,
  roomInFocus,
  showingLine,
  type BoardFocus,
  type DayCount,
  type SummaryPart,
} from "./lib/day-board-rooms.js";
import { roomUses } from "./lib/loose-phases.js";
import { boardFreshness, useBoardClock, useBreathPhase, useConnectionState } from "./lib/use-board-clock.js";
import { useVenueClock } from "./lib/use-venue-timezone.js";
import { deviceZone, zoneNote } from "../../components/hallkeeper/sheet-facts.js";
import { boardDayAnchorMs, boardDayRange, boardDayStands, useDayBoundary } from "./lib/board-day.js";
import { useOpenedPlace } from "./lib/use-opened-place.js";
import { useUrgentByRoom } from "./lib/urgent-issues.js";
import { useGangwaysWaiting } from "./lib/gangways-waiting.js";
import { GangwaysWaitingLine } from "./DayBoardGangways.js";
import { tomorrowWords, useTomorrow } from "./lib/tomorrow.js";
import { useKeptPlace, useNotUnderAPress, useRoomsWait, type ToCome } from "./lib/use-rooms-in-place.js";
import { useRequestInAddress } from "./lib/use-request-in-address.js";
import { NightLines } from "./night/NightLine.js";
import { NightPanel } from "./night/NightPanel.js";
import { useBoardNights } from "./night/use-board-nights.js";
import { useWakeLock } from "./lib/use-wake-lock.js";
import { driftOffset } from "./lib/burn-in-drift.js";
import { RoomCard, StateIcon, roomAnchor } from "./DayBoardRooms.js";
import { dayBoardRoomView } from "./lib/day-board-photo.js";
import { picturedRoom } from "./lib/pictured-room.js";
import type { RoomPhoto } from "../../components/dashboard/enquiries/enquiry-room-photo.js";
import { KeptFacts } from "./DayBoardKeptFacts.js";
import { SlotDetail } from "./DayBoardSlotDetail.js";
import { DayBoardDayPdf } from "./DayBoardDayPdf.js";
import { FormLeftTheDay, formsOffTheDay, hasFormOpen, leavesAFormUnsaved, useSupplierForms, useSupplierTaps, type FormOffTheDay } from "./DayBoardSuppliers.js";
import {
  DayBoardSlotRequestsContext,
  type SlotRequestsComponent,
  type SlotRequestsProps,
} from "./lib/slot-requests-contract.js";
import { SiteImage } from "../../components/shared/SiteImage.js";
import "../../styles/hallkeeper-register.css";
import "./day-board.css";

/** When the display dies, the day prints (S8 item 13): the paper register's
 *  one print control and the line the printed page carries. */
export const BOARD_PRINT_COPY = {
  print: "Print today",
  printDay: "Print this day",
  note: "Printed from the Day Board; the screen is the record.",
  readAt: (clock: string): string => `Read at ${clock}.`,
} as const;

/** The wall's burn-in drift as custom properties on the board's root (S8). */
interface DriftStyle extends CSSProperties {
  readonly "--lt-drift-x": string;
  readonly "--lt-drift-y": string;
}

// ---------------------------------------------------------------------------
// The Day Board (goal 19 S3; D1, D3, D9, D10, D11) — the hallkeeper's live
// view of today, the sentence first (direction A, chosen 22 November 2026,
// T-753). A pure projection of GET /calendar and the venue's open requests
// through deriveDayBoard, on one corrected clock; live updates arrive over
// /ws/diary (any committed change refetches: the snapshot doctrine, never
// trusted deltas).
//
// The composition, in the desks' register: on the ivory sheet an overline
// with the day and the venue's time, the day controls and how fresh the day
// is beside it; the day's sentence as the headline; this hallkeeper's next
// action with Take it when it is a request they may take; one quiet line of
// counts, each a filter on the rooms; then a card per room, in the venue's
// order, two to a row, each with the room pictured empty, what it is doing
// now, the function, why it is at risk, what comes then, and All of today
// for every other slot. The forest panel beside the sheet holds the requests
// nobody has, or the slot a tap opened. A request with no slot on today's
// board opens in that list, on the card a slot shows for it. Narrower screens
// put the requests above the rooms and unfold an opened slot under its own
// room. The wall (`?register=wall`) frames the cards on forest, says the
// counts and the next action in words, and opens nothing (D11).
//
// Motion is the attention system (D3): a breath on the dot as the room's
// moment approaches, live's ink ring breathing as the room's heartbeat and
// the proof the display is alive, and a copper halo round the next action
// while it is a request nobody owns. All of it is CSS on opacity and
// transform. Each breath samples its own epoch phase the moment it begins
// (useBreathPhase), so every screen breathes on the venue's minute grid, and
// every breath stops the instant the connection drops. State ticks are
// boundary-exact (useBoardClock); nothing polls.
// ---------------------------------------------------------------------------

/** Focus a keyboard gave, not the focus a tap or click gives on the way to
 *  pressing; a browser that cannot tell counts it. */
function keyboardFocus(target: EventTarget): boolean {
  if (!(target instanceof Element)) return false;
  try {
    return target.matches(":focus-visible");
  } catch {
    return true;
  }
}

/** No days read ahead: nobody has shown they may step. */
const NO_DAYS: readonly BoardRange[] = [];
/** The board before its day has landed: no lanes, one stable value. */
const NO_LANES: readonly DayBoardLane[] = [];
const NO_PHASES: readonly CalendarPhaseEntry[] = [];
/** Nothing is awaited above the rooms. */
const NOTHING_TO_COME: readonly ToCome[] = [];
const NO_GANGWAYS: readonly GangwaysWaitingLayout[] = [];
const DAY_MS = 86_400_000;
/** The phone: the rooms in one column, everything a thumb's width. */
const PHONE_QUERY = "(max-width: 760px)";
/** Wide enough for the sheet and the forest panel side by side, as the
 *  Enquiries desk decides it. */
const DESK_QUERY = "(min-width: 1180px)";
/** How many requests the panel lists before "Show all". */
const RAIL_PREVIEW = 4;
/** How many free rooms are pictured side by side. */
const RESTING_ROOMS = 4;
/** A tall crop of a three-by-two photograph is as wide as its height asks: the
 *  screen's, less the header and the words above it. */
const VIEW_SIZES = "calc(150vh - 300px)";

/** A calendar day on either side of `date` (YYYY-MM-DD), as the same form. */
function stepDay(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Keys that move the day are the board's own only when no field holds focus. */
function typingInto(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName));
}

/** Whether the screen matches a media query, read live. */
function useMatches(query: string): boolean {
  const subscribe = useCallback((listener: () => void): (() => void) => {
    if (typeof window.matchMedia !== "function") return () => undefined;
    const media = window.matchMedia(query);
    media.addEventListener("change", listener);
    return () => { media.removeEventListener("change", listener); };
  }, [query]);
  const read = useCallback((): boolean => typeof window.matchMedia === "function" && window.matchMedia(query).matches, [query]);
  return useSyncExternalStore(subscribe, read, () => false);
}

// The <SlotRequests> mount point: its contract lives in
// ./lib/slot-requests-contract.ts and is re-exported here, where Lane 9's
// documented import points.
export { DayBoardSlotRequestsContext };
export type { SlotRequestsComponent, SlotRequestsProps };

const NEVER_CORRECTED = (): boolean => false;

/**
 * A slot that moves on its room's card (the next function becoming what the
 * room is doing) is drawn afresh in its new place, and a keyboard's place on
 * it would fall to the page. It is put back; on a slot that ended and went
 * under a closed All of today, it goes to the button that shows it. A move
 * the person made fires focusout and lets the place go; a slot redrawn fires
 * none.
 */
function useKeptSlabFocus(boardRef: RefObject<HTMLDivElement | null>): void {
  const kept = useRef<{ readonly booking: string; readonly room: string } | null>(null);
  useEffect(() => {
    const board = boardRef.current;
    if (board === null) return;
    const onIn = (event: FocusEvent): void => {
      const slab = event.target instanceof Element ? event.target.closest<HTMLElement>(".dayboard-slab[data-booking]") : null;
      const booking = slab?.dataset.booking;
      const room = slab?.closest<HTMLElement>(".dayboard-room")?.dataset.room;
      kept.current = booking === undefined || room === undefined ? null : { booking, room };
    };
    // Chrome says that focus left while a focused slab is being removed, in
    // the middle of the render that removes it: the place is still wanted
    // then. A person's own move has nothing else running, so it is forgotten
    // at once.
    const onOut = (): void => {
      const left = kept.current;
      queueMicrotask(() => { if (kept.current === left) kept.current = null; });
    };
    board.addEventListener("focusin", onIn);
    board.addEventListener("focusout", onOut);
    return () => {
      board.removeEventListener("focusin", onIn);
      board.removeEventListener("focusout", onOut);
    };
  }, [boardRef]);
  useLayoutEffect(() => {
    const board = boardRef.current;
    if (kept.current === null || board === null) return;
    const { booking, room } = kept.current;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    // A slot that moved under a closed All of today is in the page but takes
    // no focus: the button that shows it does.
    const slab = [...board.querySelectorAll<HTMLElement>(".dayboard-slab[data-booking]")]
      .find((one) => one.dataset.booking === booking && one.closest("[hidden]") === null);
    const card = [...board.querySelectorAll<HTMLElement>(".dayboard-room")].find((one) => one.dataset.room === room);
    (slab ?? card?.querySelector<HTMLElement>(".dayboard-today-toggle") ?? card)?.focus({ preventScroll: true });
  });
}

/** Whether the corrected clock disagrees with the device by a minute or more. */
function useClockCorrected(): boolean {
  return useSyncExternalStore(subscribeClock, clockIsCorrected, NEVER_CORRECTED);
}

/** A request's line on the panel; an urgent one says so in words, not only
 *  in its colour. */
function railWords(item: UnownedRequest): ReactElement {
  return (
    <span className="dayboard-rail-words">
      {item.urgency === "now" && <><strong className="dayboard-rail-flag">Urgent</strong>{" "}</>}
      <span>{item.line}</span>
    </span>
  );
}

/** What the board knows of the venue's requests, for the words above them:
 *  as the provider last read them ("ready"), being read for the first time,
 *  not read when last asked for, or none of this person's business. */
interface RequestsReading {
  readonly status: SlotRequestsApi["status"] | "not theirs";
  /** While they could not be read again, or nobody has been able to say for a
   *  minute whether they changed: when those listed were read, as a wall
   *  time; null when none ever were. */
  readonly readAt: string | null;
}

/** How many wait, and no more than the board knows: that nobody waits is said
 *  only of a list that was read, and of an old one only of that list. What
 *  this person has taken since is off it, so it says nothing of who waited. */
function waitingWords(waiting: number, { status, readAt }: RequestsReading): string {
  if (status === "error" && readAt === null) return "Could not be read.";
  if (waiting > 0) return `${String(waiting)} waiting`;
  return readAt === null ? "Nobody is waiting." : `Nobody is left waiting on the list read at ${readAt}.`;
}

/** Where a request with no slot on today's board belongs. */
function whereWords(request: Pick<VenueRequest, "bookingId" | "roomName">): string {
  const words = request.bookingId === null ? "no booking" : "its booking is not on today’s board";
  return request.roomName === null || request.roomName === ""
    ? `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`
    : `${request.roomName} · ${words}`;
}

/** A request open on the panel itself, on the card its booking's slot would
 *  show for it, drawn for paper and so on the slot's ivory slip. */
function OpenRequest({ request, nowMs, sectionRef, onClose }: {
  readonly request: VenueRequest;
  readonly nowMs: number;
  readonly sectionRef: RefObject<HTMLElement>;
  readonly onClose: () => void;
}): ReactElement {
  return (
    <section className="dayboard-rail-open" ref={sectionRef} tabIndex={-1} aria-label={`Request: ${summariseRequest(request)}`}>
      <p className="dayboard-rail-note">{whereWords(request)}</p>
      <div className="dayboard-slot-requests" data-register="ivory">
        <ul className="vv-request-list"><RequestCard key={request.id} request={request} nowMs={nowMs} /></ul>
      </div>
      <button type="button" className="dayboard-rail-more" onClick={onClose}>Close, back to the requests</button>
    </section>
  );
}

/** What is left of the place kept above the rooms, for the stylesheet. */
function keptPlace(px: number | null): CSSProperties | undefined {
  return px === null ? undefined : { "--db-kept": `${String(px)}px` } as CSSProperties;
}

/** The requests nobody has, today's whichever day is on screen: urgent
 *  first, then the longest wait, as the note under the heading says. The one
 *  the next action already names is not listed again. The first few show,
 *  then the rest on a press. What has no slot on today's board is said here
 *  in full: the request that is open, and what the reader has taken, which
 *  would else be nowhere. So is what could not be sent, for as long as neither
 *  the slot it was about nor its request is open: a closed one says nothing.
 *  The wall shows none of it: its band names the first. */
function Rail({ unowned, reading, excludeId, today, all, onAll, opened, openedRef, yours, notices, nowMs, noSlotToday, keptPx = null, awaited = false, onOpen, onClose, onDismiss }: {
  readonly unowned: readonly UnownedRequest[];
  readonly reading: RequestsReading;
  /** The request the next action names, or null. */
  readonly excludeId: string | null;
  readonly today: boolean;
  /** Every one is listed, not the first few: kept by the page, so the list
   *  comes back as it was left once a slot opened in its place has closed. */
  readonly all: boolean;
  readonly onAll: () => void;
  /** The request that is open here, or null. */
  readonly opened: VenueRequest | null;
  readonly openedRef: RefObject<HTMLElement>;
  /** What the reader has taken and no slot of today shows. */
  readonly yours: readonly VenueRequest[];
  /** What could not be sent and nothing that is open says. */
  readonly notices: readonly ReplayNotice[];
  /** The clock the request's card reads. */
  readonly nowMs: number;
  /** Whether a booking has no slot on today's board: its request opens here. */
  readonly noSlotToday: (bookingId: string | null) => boolean;
  /** Above the rooms: the list keeps room for an answer still to come, and
   *  then what is left of that room, so that the rooms stay where they are. */
  readonly awaited?: boolean;
  readonly keptPx?: number | null;
  readonly onOpen: (id: string, bookingId: string | null, line: HTMLElement) => void;
  readonly onClose: () => void;
  readonly onDismiss: (noticeId: string) => void;
}): ReactElement {
  const listed = excludeId === null ? unowned : unowned.filter((item) => item.id !== excludeId);
  const shown = all ? listed : listed.slice(0, RAIL_PREVIEW);
  const urgent = unowned.filter((item) => item.urgency === "now").length;
  const order = listed.some((item) => item.urgency === "now") ? "urgent first, then the longest wait" : "longest wait first";
  // The heading counts every one, so the note says where the one not listed is.
  const above = listed.length < unowned.length;
  // One a colleague was handed is named at the top without being this reader's
  // to take, and what a client wrote is there to be read.
  const named = unowned.find((item) => item.id === excludeId);
  const lead = named?.forReader === false || (named?.wrote ?? null) !== null ? "the one named at the top" : "the one to take now";
  const note = listed.length === 0 ? `It is ${lead}.` : above ? `After ${lead}: ${order}` : order;
  return (
    <aside
      className="dayboard-rail"
      aria-label="Unclaimed requests"
      data-count={unowned.length}
      data-kept={awaited || keptPx !== null ? "true" : undefined}
      style={keptPlace(keptPx)}
    >
      <h2 className="dayboard-rail-title" tabIndex={-1}>Unclaimed requests</h2>
      {reading.status === "not theirs"
        ? <p className="dayboard-rail-note">Requests are for the venue’s floor team.</p>
        : (
          <>
            {reading.status === "loading"
              ? <ActivityStatus>Loading requests…</ActivityStatus>
              : (
                <p className="dayboard-rail-count">
                  <span>{waitingWords(unowned.length, reading)}</span>
                  {urgent > 0 && <span className="dayboard-rail-urgent">{urgent === 1 ? "1 urgent" : `${String(urgent)} urgent`}</span>}
                </p>
              )}
            {reading.readAt !== null && unowned.length > 0 && (
              <p className="dayboard-rail-note">As read at {reading.readAt}.</p>
            )}
            {unowned.length > 0 && <p className="dayboard-rail-note">{note}</p>}
            {!today && <p className="dayboard-rail-note">Today’s requests.</p>}
          </>
        )}
      {notices.length > 0 && (
        <div className="dayboard-slot-requests" data-register="ivory">
          <NotSent notices={notices} onDismiss={onDismiss} />
        </div>
      )}
      {opened !== null && <OpenRequest request={opened} nowMs={nowMs} sectionRef={openedRef} onClose={onClose} />}
      {shown.length > 0 && (
        <ul className="dayboard-rail-list">
          {shown.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="dayboard-rail-item"
                data-request={item.id}
                data-urgency={item.urgency}
                aria-expanded={noSlotToday(item.bookingId) ? item.id === opened?.id : undefined}
                onClick={(event) => { onOpen(item.id, item.bookingId, event.currentTarget); }}
              >
                <Bell size={14} aria-hidden="true" />
                {railWords(item)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {listed.length > RAIL_PREVIEW && (
        <button type="button" className="dayboard-rail-more" aria-expanded={all} onClick={onAll}>
          {all ? "Show fewer" : `Show ${String(listed.length - RAIL_PREVIEW)} more`}
        </button>
      )}
      {yours.length > 0 && (
        <>
          <p className="dayboard-rail-note">Yours, with no booking on today’s board:</p>
          <ul className="dayboard-rail-list">
            {yours.map((request) => (
              <li key={request.id}>
                <button
                  type="button"
                  className="dayboard-rail-item"
                  data-request={request.id}
                  aria-expanded={request.id === opened?.id}
                  onClick={(event) => { onOpen(request.id, request.bookingId, event.currentTarget); }}
                >
                  <Bell size={14} aria-hidden="true" />
                  <span className="dayboard-rail-words">{summariseRequest(request)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}

/** A room pictured empty, with its name and, on the panel, when it is wanted. */
function RoomPicture({ name, words = null, photo, className }: {
  readonly name: string;
  readonly words?: string | null;
  readonly photo: RoomPhoto;
  readonly className: string;
}): ReactElement {
  return (
    <figure className={className}>
      {/* Lazy, so a panel with no space for the photograph never loads it. */}
      <SiteImage src={photo.src} srcSet={photo.srcSet} sizes={VIEW_SIZES} alt="" loading="lazy" decoding="async" style={{ objectPosition: photo.objectPosition }} />
      <figcaption>
        <span className="dayboard-picture-room">{name}</span>
        {words !== null && <span className="dayboard-picture-words">{words}</span>}
      </figcaption>
    </figure>
  );
}

/** What Take it can do for the request the next action names. */
interface TakeOffer {
  /** This person may take it now: the ladder allows it, and a handover in
   *  flight is theirs. The server decides again. */
  readonly can: boolean;
  /** The lane is moving it. */
  readonly busy: boolean;
  /** This person's press waits in the offline queue. */
  readonly waiting: boolean;
  /** Why the last press on it could not be done, or null. */
  readonly failed: string | null;
  readonly take: () => void;
}

/** This hallkeeper's next action, one line at the top, always (D7): a
 *  label ("URGENT" for an urgent request, "Take now" for any other, "Not
 *  taken yet" for one that waits for the colleague it was handed to, "A client
 *  wrote" for words nobody has opened), the
 *  words, and Take it when this person may take the request; otherwise the
 *  words open the slot. The words of a request with no slot on today's board
 *  open the request itself, also beside Take it. The visible line is not a
 *  live region, because its minutes tick; a hidden region says each NEW action
 *  once, assertively only when it is urgent. A request nobody has keeps the
 *  attention system's halo on the line's mark. On the wall it is words only:
 *  nothing opens there. */
function NextActionLine({ action, offer, request = null, opened = false, arrived, frozen, onOpen, wall }: {
  readonly action: NextAction;
  /** The card of the request it names is open: on a phone it then scrolls away
   *  with the page, or it would lie over what was asked. */
  readonly opened?: boolean;
  readonly offer: TakeOffer | null;
  /** For a request with no slot on today's board: whether it is open on the
   *  panel, and the press that opens it or puts it away. */
  readonly request?: { readonly open: boolean; readonly press: (line: HTMLElement) => void } | null;
  readonly arrived: boolean;
  readonly frozen: boolean;
  readonly onOpen: (bookingId: string | null) => void;
  readonly wall: boolean;
}): ReactElement {
  const identity = `${action.kind}:${action.requestId ?? action.bookingId ?? ""}`;
  // The wall is read by whoever passes: it quotes no client.
  const words = wall ? action.onWall ?? action.words : action.words;
  const line = action.label === null || words === action.words ? action.line : `${action.label}: ${words}`;
  const lineRef = useRef(line);
  lineRef.current = line;
  const [spoken, setSpoken] = useState("");
  useEffect(() => { setSpoken(lineRef.current); }, [identity]);
  const wordsId = useId();
  const level = action.kind !== "request" ? "none" : action.urgent ? "urgent" : "attention";
  // The halo's breath samples its phase the moment it begins (D3 law 1).
  const phase = useBreathPhase(`${level}|${frozen ? "frozen" : "live"}`);
  const takes = !wall && offer !== null && offer.can && !offer.busy;
  const busy = !wall && offer !== null && offer.busy;
  const opens = !wall && action.bookingId !== null && !takes && !busy;
  return (
    <>
      <div
        className={`dayboard-next dayboard-next-${action.kind}`}
        data-urgent={action.urgent ? "true" : "false"}
        data-opened={opened ? "true" : undefined}
      >
        {/* Keyed to the request, so a new one remounts the mark and its one
            arrival stamp plays once. */}
        <span
          key={action.requestId ?? "steady"}
          className="dayboard-next-mark"
          data-level={level}
          data-arrived={arrived ? "true" : "false"}
          style={{ "--lt-epoch-phase-ms": String(phase) } as CSSProperties}
        >
          {action.kind === "request" ? <Bell size={18} aria-hidden="true" /> : <Clock size={18} aria-hidden="true" />}
        </span>
        {action.label !== null && <strong className="dayboard-next-label">{action.label}</strong>}
        {request !== null && !wall && !busy
          ? <button type="button" className="dayboard-next-line" id={wordsId} aria-expanded={request.open} onClick={(event) => { request.press(event.currentTarget); }}>{words}</button>
          : opens
            ? <button type="button" className="dayboard-next-line" onClick={() => { onOpen(action.bookingId); }}>{words}</button>
            : <span className="dayboard-next-line" id={wordsId}>{words}</span>}
        {takes && (
          <button type="button" className="dayboard-take" aria-describedby={wordsId} onClick={offer.take}>Take it</button>
        )}
        {busy && <ActivityStatus className="dayboard-next-working">Taking it…</ActivityStatus>}
        {!wall && offer !== null && offer.waiting && !offer.busy && (
          <span className="dayboard-next-waiting">{`Waiting to send: ${stepWords({ to: "accepted" })}`}</span>
        )}
        {!wall && offer !== null && offer.failed !== null && !offer.busy && (
          <p className="dayboard-next-error" role="alert">{offer.failed}</p>
        )}
      </div>
      <span className="dayboard-announcer" role="status" aria-live={action.urgent ? "assertive" : "polite"}>{spoken}</span>
    </>
  );
}

/** The day's sentence, the headline: its counts in strong type. On a phone
 *  each room it names takes the reader to that room's card; on the office sheet it is where the keyboard goes when a notice it was in leaves. */
function Summary({ parts, onRoom = null, focusRef }: {
  readonly parts: readonly SummaryPart[];
  /** Takes the reader to a room's card; null where the sentence links none. */
  readonly onRoom?: ((roomId: string) => void) | null;
  readonly focusRef?: RefObject<HTMLParagraphElement>;
}): ReactElement {
  const named = (text: string, roomId: string | undefined, key: number): ReactNode => {
    if (onRoom === null || roomId === undefined) return text;
    return (
      <a
        key={key}
        className="dayboard-summary-room"
        href={`#${roomAnchor(roomId)}`}
        onClick={(event) => { event.preventDefault(); onRoom(roomId); }}
      >
        {text}
      </a>
    );
  };
  return (
    <p className="dayboard-summary" ref={focusRef} tabIndex={-1}>
      {/* A fixed sentence built afresh each render: its order is its identity. */}
      {parts.map((part, index) => {
        if (typeof part === "string") return part;
        if ("room" in part) return named(part.room, part.roomId, index);
        return <strong key={index} data-tone={part.tone}>{named(part.strong, part.roomId, index)}</strong>;
      })}
    </p>
  );
}

/** The day in one quiet line of counts: "2 at risk · 3 live · 1 setting up ·
 *  7 still to come". A count shows when there is something to count, or
 *  while it narrows the rooms, so it can be let go. On paper each count is a
 *  filter on the rooms; on the wall nothing is pressed. */
function Counts({ stages, focus, wall, onChoose }: {
  readonly stages: readonly DayCount[];
  readonly focus: BoardFocus;
  readonly wall: boolean;
  readonly onChoose: (focus: BoardFocus) => void;
}): ReactElement | null {
  const shown = stages.filter((stage) => stage.count > 0 || (!wall && focus === stage.focus));
  if (shown.length === 0) return null;
  return (
    <div className="dayboard-counts" role="group" aria-label="The day in numbers">
      {shown.map((stage, index) => {
        const number = String(stage.count);
        const face = (
          <>
            <i className="dayboard-count-dot" data-focus={stage.focus} aria-hidden="true" />
            <b>{number}</b>{stage.words.slice(number.length)}
          </>
        );
        return (
          <Fragment key={stage.focus}>
            {index > 0 && <span className="dayboard-count-sep" aria-hidden="true">·</span>}
            {wall
              ? <span className="dayboard-count" data-focus={stage.focus}>{face}</span>
              : (
                <button
                  type="button"
                  className="dayboard-count"
                  data-focus={stage.focus}
                  data-alert={stage.focus === "risk" && stage.count > 0 ? "true" : undefined}
                  aria-pressed={focus === stage.focus}
                  onClick={() => { onChoose(stage.focus); }}
                >
                  {face}
                </button>
              )}
          </Fragment>
        );
      })}
    </div>
  );
}

/** What the colours mean, built from the states the board draws, in the
 *  words a slot uses; then the second channel, the request and the band. At
 *  the foot of the office board, folded until asked for; along the wall's
 *  foot, always shown, since nothing opens there. */
function Legend({ wall }: { readonly wall: boolean }): ReactElement {
  const [open, setOpen] = useState(false);
  const id = useId();
  const footer = (
    <footer className="dayboard-legend" id={id} aria-label="What the colours mean" hidden={!wall && !open}>
      {DAY_BOARD_LEGEND.map((entry) => (
        <span key={entry.tone} className={`dayboard-chip dayboard-chip-${entry.tone}`}>
          <span className="dayboard-chip-dot" aria-hidden="true" />
          <StateIcon icon={entry.icon} size={12} />
          {entry.label}
        </span>
      ))}
      {DAY_BOARD_RING_LEGEND.map((entry) => (
        <span key={entry.key} className={`dayboard-chip dayboard-chip-ring dayboard-chip-ring-${entry.key}`}>
          <StateIcon icon={entry.icon} size={12} />
          {entry.label}
        </span>
      ))}
    </footer>
  );
  if (wall) return footer;
  return (
    <div className="dayboard-legend-fold">
      <button
        type="button"
        className="dayboard-legend-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => { setOpen((shown) => !shown); }}
      >
        What the colours mean
      </button>
      {footer}
    </div>
  );
}

export interface DayBoardPageProps {
  /** Lane 9's slot request surface. Overrides the context value. */
  readonly slotRequests?: SlotRequestsComponent;
}

/** The day stays on screen when a refresh does not land; it says from when
 *  once that is a different minute (the Diary's words, for the day). */
function dayRefreshFailed(at: string, readAt: string | null): string {
  return readAt === null || readAt === at
    ? `Couldn't refresh at ${at}.`
    : `Couldn't refresh at ${at}. Showing the day as it was at ${readAt}.`;
}

/** The longest a press on the requests' Try again shows that they are being
 *  asked for: after that it can be pressed again, whatever became of it. */
const REQUESTS_ASKED_MS = 25_000;

/** The rota or the requests could not be read: said above the rooms, with a
 *  Try again named for what it reads, which shows the read while it runs.
 *  When a read lands and the notice goes with the keyboard in it, the keyboard
 *  goes to the day, not to the document. */
function NotReadNotice({ shown, words, retryName, reading, onRetry, focusAfter }: {
  readonly shown: boolean;
  readonly words: string;
  readonly retryName: string;
  readonly reading: boolean;
  readonly onRetry: () => void;
  /** Where the keyboard goes once the notice it was in has gone. */
  readonly focusAfter: () => void;
}): ReactElement | null {
  const noticeRef = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);
  useEffect(() => {
    if (shown) return;
    // The notice holding the keyboard has gone: focus fell to the document.
    if (hadFocus.current && (document.activeElement === null || document.activeElement === document.body)) focusAfter();
    hadFocus.current = false;
  }, [shown, focusAfter]);
  if (!shown) return null;
  return (
    <div
      ref={noticeRef}
      className="dayboard-notice"
      role="status"
      onFocus={() => { hadFocus.current = true; }}
      onBlur={(event) => { hadFocus.current = noticeRef.current?.contains(event.relatedTarget) === true; }}
    >
      <p>{words}</p>
      {/* Never disabled: a disabled button drops the keyboard's place to the page. */}
      <button
        type="button"
        className="dayboard-button dayboard-read-again"
        aria-label={retryName}
        aria-busy={reading}
        aria-disabled={reading}
        onClick={() => { if (!reading) onRetry(); }}
      >
        {reading && <ActivityIndicator size={14} />}
        Try again
      </button>
    </div>
  );
}

export function DayBoardPage({ slotRequests }: DayBoardPageProps = {}): ReactElement {
  const user = useAuthStore((state) => state.user);
  const venueId = user?.venueId ?? null;
  const venue = useVenueClock(venueId);
  const timeZone = venue.timeZone;
  const contextSlotRequests = useContext(DayBoardSlotRequestsContext);
  const slotRequestsComponent = slotRequests ?? contextSlotRequests;
  const [searchParams, setSearchParams] = useSearchParams();
  const wall = searchParams.get("register") === "wall";
  const phone = useMatches(PHONE_QUERY);
  const wide = useMatches(DESK_QUERY);
  // The forest panel stands beside the sheet on a wide desk; elsewhere the
  // requests come before the rooms and an open slot unfolds under its room.
  const beside = wide && !wall;

  // One corrected clock (D9), ticking at the next state boundary the board
  // derives from it; the boundary and the clock meet through state, so a
  // tick is one render at the exact instant something changes.
  const [boundaryMs, setBoundaryMs] = useState<number | null>(null);
  // The venue's day boundary hour (S8). The clock already ticks on every
  // whole minute, and a rollover falls on one, so it needs no boundary of its own.
  // The hour the board's day runs to, and whether it is read yet: a supplier's
  // time after midnight is placed on the board's night only once it is.
  const boundary = useDayBoundary(venueId);
  const dayBoundaryHour = boundary.hour;
  const nowMs = useBoardClock(boundaryMs);
  const corrected = useClockCorrected();

  const [chosenDate, setSelectedDate] = useState<string | null>(null);
  const [roomId, setRoomIdState] = useState("");
  const [focus, setFocusState] = useState<BoardFocus>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // The request whose line was pressed: its booking's slot opens when it has
  // one today, and the request itself otherwise. Null for a slot opened from
  // its own room.
  const [openRequestId, setOpenRequestId] = useState<string | null>(null);
  // Whether the list of requests shows every one ("Show 3 more").
  const [allRequests, setAllRequests] = useState(false);
  // The requests were asked for again by a press, and have not answered yet.
  const [requestsAsked, setRequestsAsked] = useState(false);
  // The office's open supplier forms, kept above the slot's panel and past the
  // board itself: a panel drawn afresh, when the day is read again once the
  // venue's night hours arrive or the board is come back to, opens its form as
  // it was left.
  const supplierForms = useSupplierForms(venueId);
  // Who the floor tapped on each board day (or whose change the office was
  // refused as stale there), kept above the slot's panel too:
  // a supplier from another day keeps their row, and its Undo, in a panel
  // drawn afresh that day.
  const supplierTaps = useSupplierTaps();
  // The wall shows today, whatever day this screen had stepped to before it
  // became the wall: it has no day controls to come back with.
  const selectedDate = wall ? null : chosenDate;
  const browsingToday = selectedDate === null;
  // A count and a room from the list are two ways to narrow the rooms;
  // choosing one lets the other go, so the list never comes up empty for a
  // reason the screen does not show.
  const chooseRoom = useCallback((id: string): void => { setRoomIdState(id); setFocusState("all"); }, []);
  const chooseFocus = useCallback((next: BoardFocus): void => {
    setFocusState((current) => (current === next ? "all" : next));
    setRoomIdState("");
  }, []);
  // The day's sentence names a room whatever a count or the list has narrowed
  // the rooms to, so a room they hide has its card shown before it is reached:
  // one hidden for paper is in the page, and takes neither the eye nor focus.
  const reachRoom = useCallback((id: string): void => {
    const anchor = roomAnchor(id);
    const drawn = document.getElementById(anchor);
    if (drawn === null || drawn.hidden) flushSync(() => { chooseRoom(""); });
    const card = document.getElementById(anchor);
    card?.scrollIntoView({ block: "start" });
    // The reader goes where the link points: the keyboard and a screen
    // reader land on the room's card, not only the eye.
    card?.querySelector<HTMLElement>(".dayboard-room")?.focus({ preventScroll: true });
  }, [chooseRoom]);

  // Today, venue-local, ending at the venue's own boundary hour (04:00 by
  // default; midnight for a venue without settings): an event running to
  // 02:00 is still today's, and an always-on wall tablet rolls once, then.
  const selectedMs = selectedDate === null ? boardDayAnchorMs(nowMs, dayBoundaryHour, timeZone) : wallInputToMs(`${selectedDate}T12:00`, timeZone) ?? nowMs;
  // The day runs to the next boundary hour, so the hours after midnight are
  // read and a late function is on the board it belongs to.
  const range = useMemo(() => boardDayRange(selectedMs, dayBoundaryHour, timeZone), [selectedMs, dayBoundaryHour, timeZone]);
  // The days either side are read once this one is on screen, but only once
  // someone shows they may step (a mouse over or keyboard focus on the day
  // controls, or a step itself); the wish lapses after the reuse window, so
  // a wall left on today reads one day per Diary change.
  const [stepWishedAtMs, setStepWishedAtMs] = useState<number | null>(null);
  const wishToStep = useCallback((): void => { setStepWishedAtMs(Date.now()); }, []);
  const readingAhead = stepWishedAtMs !== null && Date.now() - stepWishedAtMs < CALENDAR_REUSE_MS;
  const neighbours = useMemo(
    () => (readingAhead ? [shiftRange(range, 1, timeZone), shiftRange(range, -1, timeZone)] : NO_DAYS),
    [readingAhead, range, timeZone],
  );
  const { data, status, error, refetch, refetchAndWait, isRefreshing, refreshFailedAtMs, readAtMs } = useCalendar(venueId, range, neighbours, boundary.placesTheDay);
  // The office reads which screens are on (S7): the wall says so; a narrow
  // screen is a phone in a pocket; anything else is a desk. The wall is read
  // live, so a screen made a wall display after loading says so at once and
  // its alerts stop carrying a reply's words (D11).
  const [handheld] = useState<"phone" | "desk">(() =>
    typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches ? "phone" : "desk");
  const device: "wall" | "phone" | "desk" = wall ? "wall" : handheld;
  // The wall never sleeps (S8 item 14); phones and desks keep the system's own rule.
  useWakeLock(wall);
  // Nothing burns in: the wall sits a few pixels off centre and moves every
  // ten minutes (S8 item 14); nowMs ticks at least once a minute.
  const drift = wall ? driftOffset(nowMs) : null;
  const driftStyle: DriftStyle | undefined = drift === null ? undefined : { "--lt-drift-x": `${String(drift.x)}px`, "--lt-drift-y": `${String(drift.y)}px` };
  // Whatever was committed before this screen's line was up is read again on
  // every hello, and the line counts as up once that read has ended.
  const live = useDiaryLive(venueId !== null, refetchAndWait, { device });
  // The calendar stamps its reads with the device clock; the board compares
  // and prints them on the corrected one (D9).
  const readAtCorrectedMs = readAtMs === null ? null : correctedNowMs(readAtMs);
  const refreshFailedCorrectedMs = refreshFailedAtMs === null ? null : correctedNowMs(refreshFailedAtMs);
  // The venue's open requests, from the one provider snapshot. A VenueRequest
  // carries every field the derivation reads.
  const requestsApi = useSlotRequests();
  // The board draws them as they stood when a press on it began, until that
  // press is over: one that comes in stands above what is being pressed.
  const boardRef = useRef<HTMLDivElement>(null);
  const { requests: apiRequests, status: apiStatus, asReadAtMs: apiAsReadAtMs = null, lineDown: apiLineDown = false } = requestsApi;
  const requestsDrawn = useNotUnderAPress(boardRef, useMemo(
    () => ({ requests: apiRequests, status: apiStatus, asReadAtMs: apiAsReadAtMs, lineDown: apiLineDown }),
    [apiRequests, apiStatus, apiAsReadAtMs, apiLineDown],
  ));
  const openRequests = requestsDrawn.requests;
  // The rooms are drawn once the first answer about them is there too: they
  // stand above the rooms, and would move them. The wall, where nothing is
  // pressed, does not wait, nor does a board with no requests to read.
  const requestsAnswered = requestsApi === SLOT_REQUESTS_UNAVAILABLE || requestsDrawn.status !== "loading";
  // So does the line of the gangways that wait for this person's decision. The
  // wall asks for none: nothing is decided there.
  const gangwaysVenue = wall ? null : gangwaysVenueOf(user);
  const gangwaysRead = useNotUnderAPress(boardRef, useGangwaysWaiting(gangwaysVenue === null ? null : `${user?.id ?? ""} ${gangwaysVenue}`, data));
  const roomsWait = useRoomsWait(!wall && data !== null, requestsAnswered && gangwaysRead.answered);
  // What the rooms were seen doing (S5): read by everyone who reads the
  // board, recorded from the slot by the floor; the wall stays inert.
  const observationsApi = useSlotObservations(venueId, range, listensForFloorRequests(user), user?.name ?? "");
  // Checks made on a setup sheet with no connection go from here too.
  useSheetTickSending();
  const shownDate = msToWallInput(selectedMs, timeZone).slice(0, 10);
  // "Today" is the board's day, so between midnight and the boundary the
  // calendar day that has just begun is one step ahead and can be opened.
  const today = msToWallInput(boardDayAnchorMs(nowMs, dayBoundaryHour, timeZone), timeZone).slice(0, 10);

  // The wall is read by whoever passes: nothing on it is handed "to you".
  const readerId = wall ? null : user?.id ?? null;
  const board = useMemo(
    () => (data === null || roomsWait
      ? null
      : deriveDayBoard(data, nowMs, timeZone, openRequests, observationsApi.observations, dayBoundaryHour, readerId)),
    [data, roomsWait, nowMs, timeZone, openRequests, observationsApi.observations, dayBoundaryHour, readerId],
  );
  const lanes = board?.lanes ?? NO_LANES;
  // What changed since the floor last looked, on the day's events: read by
  // everyone who reads the board, acknowledged from the slot by the floor.
  // The events, bookings and phases seen on this day, kept while the board is
  // open: a function moved off the day is still told here, not only where it
  // went, and a change to the same event on another day stays that day's.
  const seenDays = useRef(new Map<string, SeenOnDay>());
  const dayKey = data?.range.from ?? "";
  const seenToday = useMemo(() => {
    const seen = seenWith(seenDays.current.get(dayKey), lanes);
    seenDays.current.set(dayKey, seen);
    return seen;
  }, [lanes, dayKey]);
  const eventIds = useMemo(() => [...seenToday.events.keys()], [seenToday]);
  // Read for the board's own day: another day's changes are that day's.
  const floor = useFloorChanges(eventIds, venueId !== null, range);
  // A move reaches the board through the live calendar; its change is read
  // with it, not at the next minute.
  const refreshFloor = floor.refresh;
  useEffect(() => { if (data !== null) refreshFloor(); }, [data, refreshFloor]);
  const onBoard = useMemo(() => new Set(lanes.flatMap((lane) => lane.slots.flatMap((slot) => (slot.eventId === null ? [] : [slot.eventId])))), [lanes]);
  // A function seen on this day that has left it, with what concerns the day
  // still waiting; said as a move only when a Diary move put it elsewhere.
  const leftTheDay = useMemo(() => [...seenToday.events].flatMap(([eventId, title]) => {
    if (onBoard.has(eventId)) return [];
    const changes = changesForDay(eventId, floor.byEvent.get(eventId), seenToday);
    if (changes.length === 0) return [];
    const movedOff = changes.some((change) => seenToday.sources.has(change.sourceId) && movedOffDay(change, range));
    const truncated = floor.byEvent.get(eventId)?.truncated === true;
    return [{ eventId, title, changes, movedOff, truncated, surface: `left:${eventId}` }];
  }), [seenToday, onBoard, floor.byEvent, range]);
  // A supplier form kept for a booking that has left the day closed with the
  // booking's slot, whose panel can no longer say the change was not saved:
  // once the day's read stands, the page says it among the left-the-day
  // notices, until put away, and lets the form go. Not before the venue's night
  // hours are read: until then the day may end at another hour, and a booking
  // that begins after it has not left.
  const [formsLeft, setFormsLeft] = useState<readonly (FormOffTheDay & { readonly id: number })[]>([]);
  const formsLeftCount = useRef(0);
  useEffect(() => {
    if (wall || board === null || data === null || boundary.state !== "known") return;
    const onTheDay = new Set(board.lanes.flatMap((lane) => lane.slots.map((slot) => slot.bookingId)));
    const left = formsOffTheDay(supplierForms, shownDate, onTheDay);
    if (left.length === 0) return;
    const stamped = left.map((entry) => {
      formsLeftCount.current += 1;
      return { ...entry, id: formsLeftCount.current };
    });
    setFormsLeft((current) => [...current, ...stamped]);
  }, [wall, board, data, shownDate, supplierForms, boundary.state]);
  const formsLeftHere = formsLeft.filter((entry) => entry.boardDate === shownDate);
  // Where the keyboard goes when a notice it was in leaves the page: the
  // day's sentence, or the board's title on a day with none.
  const sentenceRef = useRef<HTMLParagraphElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focusTheDay = useCallback((): void => { (sentenceRef.current ?? titleRef.current)?.focus(); }, []);
  const changesBySlot = useMemo(() => floorChangesBySlot(lanes, floor.byEvent, seenToday), [lanes, floor.byEvent, seenToday]);
  // The copper mark, on slots still to come or under way: a function that
  // has ended keeps its changes in its panel, but no longer calls for them.
  const changedBySlot = useMemo(() => {
    const ended = new Set(lanes.flatMap((lane) => lane.slots.filter((slot) => slot.state === "done").map((slot) => slot.bookingId)));
    return new Map([...changesBySlot]
      .filter(([bookingId, changes]) => changes.length > 0 && !ended.has(bookingId))
      .map(([bookingId, changes]) => [bookingId, changes.length] as const));
  }, [lanes, changesBySlot]);
  // Who is on setup for each turn-round, from the published rota: read with
  // the day, and again as the board refreshes, at most every five minutes.
  // The wall shows no crew, so it reads no rota.
  const rota = useRotaDay(venueId, range, timeZone, venueId !== null && !wall);
  const refreshRota = rota.refresh;
  useEffect(() => { if (data !== null) refreshRota(); }, [data, refreshRota]);
  // Refresh reads the day now: the bookings, and with them the rota, what was
  // recorded in the rooms and what people in them have asked for.
  const refreshObservations = observationsApi.refresh;
  const retryRequests = requestsApi.retry;
  const refreshDay = useCallback(
    () => { refetch(); refreshRota(true); void refreshObservations(); void retryRequests(); },
    [refetch, refreshRota, refreshObservations, retryRequests],
  );
  const askForRequests = useCallback((): void => {
    setRequestsAsked(true);
    void answeredWithin(retryRequests(), REQUESTS_ASKED_MS).finally(() => { setRequestsAsked(false); });
  }, [retryRequests]);
  const rotaShifts = rota.shifts;
  const rotaPeople = rota.people;
  const crew = useMemo(
    () => crewBySlot(lanes, { shifts: rotaShifts, people: rotaPeople }, range, nowMs),
    [lanes, rotaShifts, rotaPeople, range, nowMs],
  );
  // Who comes to the building for each booking: the office plans them, the
  // floor marks the door. The wall shows no contacts, so it reads none.
  // The look-back reads who was marked in before the day began and is not out yet.
  // The open booking's are read by its id too, so its panel names any due on a
  // day it does not cover: while its slot is open on the day shown.
  const openBookingId = useMemo(
    () => (wall || selectedId === null || board === null
      || !board.lanes.some((lane) => lane.slots.some((slot) => slot.bookingId === selectedId)) ? null : selectedId),
    [wall, selectedId, board],
  );
  const suppliers = useSupplierArrivals(venueId, range, venueId !== null && !wall, { lookBackMs: SUPPLIER_ARRIVAL_STAY_MS, bookingId: openBookingId });
  const refreshSuppliers = suppliers.refresh;
  const suppliersFailed = suppliers.status === "failed";
  // Read again when the day is. A day's first read set out together with
  // theirs, so that one asks for them only where theirs has failed.
  const suppliersWith = useRef<typeof data>(null);
  useEffect(() => {
    if (data === null || suppliersWith.current === data) return;
    const again = suppliersFailed || suppliersWith.current?.range.from === data.range.from;
    suppliersWith.current = data;
    if (again) refreshSuppliers();
  }, [data, suppliersFailed, refreshSuppliers]);
  const plansSuppliers = !wall && administersVenue(user, venueId);
  // The door is marked as it happens: on today's board, never another day's.
  const marksDoor = browsingToday && !wall && user !== null && venueId !== null && user.venueId === venueId && hasRole(VENUE_FLOOR_ROLES, user.role);
  // The building: when it must be open, when it can be locked up, and the
  // venue's own checks for each, on the shown day. The wall ticks nothing.
  const checks = useBuildingChecks(venueId, shownDate, venueId !== null && !wall);
  // Ticks are for the venue's own board day, and last night's for a few hours
  // after the board rolls: a lock-up may run past the boundary hour. While
  // last night may still be ticked, today's board reads its lock-up too.
  const tickDays = buildingTickDays(nowMs, dayBoundaryHour, timeZone);
  const onFloor = !wall && user !== null && venueId !== null && user.venueId === venueId && hasRole(VENUE_FLOOR_ROLES, user.role);
  const lastNightDate = browsingToday && tickDays.length > 1 ? tickDays[0] ?? "" : "";
  const lastNightChecks = useBuildingChecks(venueId, lastNightDate, venueId !== null && !wall && lastNightDate !== "");
  // Closing the night: tonight's line on the sheet, last night's while it may
  // still be written, and the one that is open, by its own date.
  const nightClock = useMemo(() => ({ timeZone, dayBoundaryHour }), [timeZone, dayBoundaryHour]);
  const nightPerson = useMemo(() => (user === null || wall ? null : { id: user.id, name: user.name }), [user, wall]);
  const nights = useBoardNights({
    venueId,
    person: nightPerson,
    onFloor,
    // Before the venue's night hours are known, the hours after midnight would be taken for a new night.
    placed: boardDayStands(venueId, boundary, nowMs, timeZone),
    hoursUnread: boundary.state === "retrying",
    boardRead: status !== "loading",
    office: administersVenue(user, venueId),
    shownDate, today, openDays: tickDays, lastNightDate, clock: nightClock, nowMs, lanes,
    observations: observationsApi, checks, lastNightChecks, suppliers,
  });
  const closeNight = nights.close;
  const dayArrivals = suppliers.arrivals;
  const earlierArrivals = suppliers.earlier;
  // The day's read holds every phase that falls on the day, whichever day its
  // booking is: tomorrow's setup tonight keeps the building open tonight.
  const dayPhases = useMemo(
    () => (data === null ? NO_PHASES : data.entries.filter((entry): entry is CalendarPhaseEntry => entry.entryType === "phase")),
    [data],
  );
  const building = useMemo(
    () => buildingDay(lanes, [...earlierArrivals, ...dayArrivals], { date: shownDate, dayBoundaryHour, timeZone }, dayPhases),
    [lanes, earlierArrivals, dayArrivals, shownDate, dayBoundaryHour, timeZone, dayPhases],
  );
  // As the API takes it: from anybody who works the venue's floor.
  const acknowledgesChanges = !wall && user !== null && hasRole(VENUE_FLOOR_ROLES, user.role);

  // Live, offline or stale (D10); and every breath stops the instant the
  // socket drops after it has been up (D3 law 6), a minute before the band.
  // The day and the requests are each heard on a line of their own, and the
  // board is live only while both are up.
  const lineUp = live.connected && requestsApi.lineDown !== true;
  const connection = useConnectionState(lineUp);
  const freshness = boardFreshness(nowMs, readAtCorrectedMs, connection.droppedAtMs, refreshFailedAtMs !== null);
  const frozen = freshness.kind !== "live" || (connection.everConnected && !lineUp);

  useKeptSlabFocus(boardRef);

  // An opened slot comes into view; a slot that left the day closes itself.
  // Nothing opens on the wall (D11).
  const detailRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const selected = useMemo(() => {
    if (wall || selectedId === null || board === null) return null;
    for (const lane of board.lanes) {
      const slot = lane.slots.find((candidate) => candidate.bookingId === selectedId);
      if (slot !== undefined) return { slot, room: lane.room };
    }
    return null;
  }, [wall, selectedId, board]);
  // The bookings with a slot on the day on screen.
  const slotsHere = useMemo(() => new Set(lanes.flatMap((lane) => lane.slots.map((slot) => slot.bookingId))), [lanes]);
  // Whether a request's booking is known to have no slot today: only today's
  // own board can tell that of a booking.
  const noSlotToday = useCallback(
    (bookingId: string | null): boolean => bookingId === null || (browsingToday && board !== null && !slotsHere.has(bookingId)),
    [browsingToday, board, slotsHere],
  );
  // The request open on the panel itself. From the venue's whole list, not
  // from those nobody has: it stays open for whoever has just taken it, and
  // goes when it leaves the list.
  const requestShown = wall || !browsingToday || board === null || openRequestId === null
    ? null
    : openRequests.find((request) => request.id === openRequestId && noSlotToday(request.bookingId)) ?? null;
  // A settled one is let go: reopened later, it waits on its line like any
  // other, and does not open by itself under whoever is reading. Nor does its
  // booking, if that has no slot on the day shown and comes onto it later.
  const requestSettled = openRequestId !== null && requestsDrawn.status === "ready"
    && !openRequests.some((request) => request.id === openRequestId);
  const settledWithNoSlot = requestSettled && board !== null && selected === null;
  useEffect(() => {
    if (requestSettled) setOpenRequestId(null);
    if (settledWithNoSlot) setSelectedId(null);
  }, [requestSettled, settledWithNoSlot]);
  // Beside the sheet the panel is always in view: it starts what opened from
  // its top. Elsewhere a slot under its room, or a request in the list above
  // the rooms, is brought into view once.
  const requestRef = useRef<HTMLElement>(null);
  const nightRef = useRef<HTMLDivElement>(null);
  const openedKey = selected !== null ? `slot:${selected.slot.bookingId}`
    : requestShown !== null ? `request:${requestShown.id}`
      : nights.open !== null ? `night:${nights.open.day}` : null;
  useEffect(() => {
    if (openedKey === null) return;
    if (beside) {
      const body = panelRef.current;
      if (body !== null && typeof body.scrollTo === "function") body.scrollTo({ top: 0 });
      return;
    }
    const opened = detailRef.current ?? requestRef.current ?? nightRef.current;
    if (opened !== null && typeof opened.scrollIntoView === "function") opened.scrollIntoView({ block: "nearest" });
  }, [openedKey, beside]);
  // A request's line gives the keyboard to what it opened, and has it back.
  const { follow: followOpened, stop: stopFollowing, close: closePlace } = useOpenedPlace(
    boardRef,
    { slot: selected?.slot.bookingId ?? null, request: requestShown?.id ?? null, openedBy: openRequestId },
    {
      todayShown: browsingToday && board !== null,
      focusTheDay,
      formHasIt: (bookingId) => (board === null
        ? hasFormOpen(supplierForms, shownDate, bookingId)
        : boundary.state === "known" && !slotsHere.has(bookingId) && leavesAFormUnsaved(supplierForms, shownDate, bookingId)),
    },
  );
  const closeOpened = useCallback((): void => {
    closePlace();
    setSelectedId(null);
    setOpenRequestId(null);
    closeNight();
  }, [closePlace, closeNight]);
  // A day somebody turns to is where they are now: the keyboard does not wait
  // there for what they had asked to open.
  const showDay = useCallback((date: string | null): void => {
    stopFollowing();
    setSelectedDate(date);
  }, [stopFollowing]);

  // The address may name one request (T-1117): its day opens, and its slot.
  // The booking may have begun on an earlier day and be on the one shown.
  const openAsked = useCallback((request: VenueRequest): void => {
    stopFollowing();
    closeNight();
    const startsAt = request.bookingStartsAt ?? null;
    if (request.bookingId === null || !slotsHere.has(request.bookingId)) {
      const date = startsAt === null ? today : msToWallInput(boardDayAnchorMs(Date.parse(startsAt), dayBoundaryHour, timeZone), timeZone).slice(0, 10);
      setSelectedDate(date === today ? null : date);
    }
    setSelectedId(request.bookingId);
    setOpenRequestId(isOpenRequest(request) || hasUnheardWords(request) ? request.id : null);
  }, [stopFollowing, closeNight, slotsHere, today, dayBoundaryHour, timeZone]);
  const forgetAsked = useCallback((): void => {
    setSearchParams((current) => {
      const kept = new URLSearchParams(current);
      kept.delete(DAY_BOARD_REQUEST_PARAM);
      return kept;
    }, { replace: true });
  }, [setSearchParams]);
  const requestsRead = requestsDrawn.status === "ready" || requestsDrawn.asReadAtMs !== null;
  const askedFor = useRequestInAddress({
    // Nothing opens on the wall (D11).
    asked: wall ? null : requestInAddress(searchParams.get(DAY_BOARD_REQUEST_PARAM)),
    forget: forgetAsked,
    venueId,
    first: board === null || !requestsRead ? undefined : board.unowned.find((request) => request.forReader)?.id ?? null,
    boardRead: board !== null && boundary.state !== "reading",
    requests: openRequests,
    readAgain: requestsApi.retry,
    open: openAsked,
    boardRef,
  });

  // ← Today → (roadmap N4): tomorrow's rooms are a key away, not a picker.
  // The keys are the board's while focus rests on it or on nothing.
  const moveDay = useCallback((days: number): void => {
    wishToStep();
    const next = stepDay(shownDate, days);
    showDay(next === today ? null : next);
  }, [shownDate, today, wishToStep, showDay]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.altKey || event.ctrlKey || event.metaKey || typingInto(event.target)) return;
      const onBoard = event.target === document.body || (event.target instanceof Node && boardRef.current?.contains(event.target) === true);
      if (!onBoard) return;
      if (event.key === "ArrowLeft") moveDay(-1);
      else if (event.key === "ArrowRight") moveDay(1);
      else if (event.key === "t") showDay(null);
      else if (event.key === "Escape") closeOpened();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); };
  }, [moveDay, showDay, closeOpened]);

  const openSlot = useCallback((bookingId: string | null): void => {
    if (wall) return;
    stopFollowing();
    setOpenRequestId(null);
    if (bookingId !== null) closeNight();
    setSelectedId((current) => (bookingId === null ? current : bookingId === current ? null : bookingId));
  }, [wall, stopFollowing, closeNight]);
  // A request on the panel belongs to today: reach it from whichever day is
  // on screen.
  const openRequest = useCallback((id: string, bookingId: string | null, line: HTMLElement): void => {
    if (wall) return;
    followOpened(line);
    closeNight();
    setSelectedDate(null);
    setSelectedId(bookingId);
    setOpenRequestId(id);
  }, [wall, followOpened, closeNight]);
  // A press on a request's line opens it; on the one open on the panel, it
  // puts it away.
  const pressRequest = (id: string, bookingId: string | null, line: HTMLElement): void => {
    if (requestShown?.id === id) closeOpened();
    else openRequest(id, bookingId, line);
  };

  // One thing is open at a time: a night takes the place of a booking or a
  // request. On a wide desk it stands away from its line, and the keyboard
  // goes to it; elsewhere it unfolds under the line, and stays there.
  const nightTakesFocus = useRef(false);
  const nightPanelId = useId();
  const pressNight = (day: string): void => {
    stopFollowing();
    setSelectedId(null);
    setOpenRequestId(null);
    nightTakesFocus.current = beside && nights.open?.day !== day;
    nights.press(day);
  };

  const zone = useMemo(() => zoneNote(timeZone, deviceZone()), [timeZone]);
  const days = useMemo(() => lanes.map(roomDay), [lanes]);
  // A phase of an event with no booking in its room today (tomorrow's setup
  // tonight, drinks in a second room) wants the room too: it is in use, as
  // the building is, and never free. It is no booking, so whatever counts or
  // narrows the bookings goes on asking busyLanes.
  const uses = useMemo(() => roomUses(lanes.flatMap((lane) => lane.slots), dayPhases, nowMs, timeZone), [lanes, dayPhases, nowMs, timeZone]);
  // The urgent issues still open, on their rooms' cards. The wall tells a
  // passer-by nothing that staff wrote to each other, so it asks for none.
  const urgent = useUrgentByRoom(lanes, dayPhases, venueId !== null && !wall, data);
  const loose = useMemo(() => {
    const wanted = lanes.flatMap((lane) => { const own = uses.get(lane.room.id); return own === undefined ? [] : [own]; });
    return { rooms: wanted.length, open: wanted.filter((own) => own.some((use) => use.state !== "over")).length };
  }, [lanes, uses]);
  const inUse = new Set(lanes.filter((lane) => lane.slots.length > 0 || uses.has(lane.room.id)).map((lane) => lane.room.id));
  const busyLanes = lanes.filter((lane) => lane.slots.length > 0).length;
  // Tomorrow's line, on the eve: from midday of the board's day, and at any
  // hour of a day with nothing booked. The wall has none: nothing opens there.
  const nextDay = useMemo(() => boardDayRange(shiftRange(range, 1, timeZone).fromMs, dayBoundaryHour, timeZone), [range, dayBoundaryHour, timeZone]);
  const eve = !wall && browsingToday && board !== null && boardDayStands(venueId, boundary, nowMs, timeZone) && (nowMs >= selectedMs || busyLanes === 0);
  const tomorrow = useTomorrow(venueId, eve ? nextDay : null, readAtMs);
  // The wall shows every room in use, whatever this screen was narrowed to
  // before it became the wall: it says nothing of a filter and offers no way
  // out of one, so a filter carried onto it would hide rooms from the
  // corridor with nothing on screen to say so. (In the app the switch also
  // remounts the board under the staff shell, which drops the filter; the
  // wall does not rely on that.)
  // A day with nothing booked has no menu to widen the rooms again either, so
  // a choice made on another day waits until there is something to narrow.
  const narrowed = !wall && busyLanes > 0;
  const shownRoomId = narrowed ? roomId : "";
  const shownFocus: BoardFocus = narrowed ? focus : "all";
  // A room with nothing on is one name in a line, not a card to scroll past;
  // a room chosen from the list keeps its card either way, and a count shows
  // only the rooms it names. The room of an open slot stays whatever the
  // filter says, so the slot never closes under a hand that is using it (a
  // Done that takes a function out of "live").
  const focusDays = days.filter((day) => {
    if (shownRoomId !== "") return day.room.id === shownRoomId;
    return shownFocus === "all" ? inUse.has(day.room.id) : roomInFocus(day, shownFocus);
  });
  const shownDays = days.filter((day) => focusDays.includes(day) || day.room.id === selected?.room.id);
  // Narrowing is for the screen alone. Every room in use is drawn, and those
  // the screen leaves out are hidden there and printed: whoever prints the day
  // gets the day, and nothing has to be drawn again as printing begins.
  const chosen = shownRoomId !== "" || shownFocus !== "all";
  const drawnDays = days.filter((day) => inUse.has(day.room.id) || shownDays.includes(day));
  const undrawnRooms = days.filter((day) => !drawnDays.includes(day)).map((day) => day.room);
  const freeRooms = chosen ? [] : undrawnRooms;
  const readAt = readAtCorrectedMs === null ? null : formatWallTime(readAtCorrectedMs, timeZone);
  const others = live.presence.filter((person) => person.userId !== user?.id).map((person) => person.name);
  const stages = useMemo(() => dayCounts(lanes), [lanes]);
  // The rooms whose slots carry the mark, in the board's order, once each,
  // with how many changes they hold between them.
  const changedRooms = useMemo(() => lanes.flatMap((lane) => {
    const ids = new Set(lane.slots
      .filter((slot) => changedBySlot.has(slot.bookingId))
      .flatMap((slot) => (changesBySlot.get(slot.bookingId) ?? []).map((change) => change.id)));
    return ids.size === 0 ? [] : [{ room: lane.room.name, count: ids.size }];
  }), [lanes, changedBySlot, changesBySlot]);
  // The turn-rounds the rota puts nobody on setup for: today, those under
  // way or due within two hours; another day, all of them.
  const unstaffed = useMemo(
    () => unstaffedTurnRounds(lanes, crew, nowMs, browsingToday ? UNSTAFFED_HORIZON_MS : Number.POSITIVE_INFINITY),
    [lanes, crew, nowMs, browsingToday],
  );
  // Today's suppliers: who is late at the door, who is due within the hour.
  // Only from a read that stands: a failed one names nobody as late.
  const supplierArrivals = suppliers.arrivals;
  const suppliersRead = suppliers.status === "ready";
  // What each booking asks of the floor now. The crew is the one the slots
  // and the sentence speak of: as last read, once the rota has been read.
  // A frozen board keeps every word and edge, and only stops moving.
  const readCrew = rota.readAtMs === null ? undefined : crew;
  const readSuppliers = suppliersRead ? suppliers.byBooking : undefined;
  const signals = useMemo(() => browsingToday
    ? boardSignals(lanes, nowMs, changedBySlot, wall ? null : { crew: readCrew, suppliers: readSuppliers })
    : null, [browsingToday, lanes, nowMs, changedBySlot, wall, readCrew, readSuppliers]);
  const cues = useCuePulses(signals, frozen);
  const nextBoundaryMs = Math.min(board?.nextBoundaryMs ?? Infinity, signals?.next ?? Infinity);
  useEffect(() => { setBoundaryMs(Number.isFinite(nextBoundaryMs) ? nextBoundaryMs : null); }, [nextBoundaryMs]);
  const arrivals = useMemo(() => {
    if (!browsingToday || !suppliersRead) return undefined;
    const onBoard = new Set(lanes.flatMap((lane) => lane.slots.map((slot) => slot.bookingId)));
    return arrivalParts(arrivalNotices(supplierArrivals, onBoard, nowMs), timeZone);
  }, [browsingToday, suppliersRead, lanes, supplierArrivals, nowMs, timeZone]);
  // The requests could not be read when last asked for: those shown, if any,
  // are as they were read before, which each place that speaks of them says.
  const requestsUnread = requestsDrawn.status === "error";
  // So are those whose line has been down long enough for the board to say
  // that it is behind; a shorter drop is said on the status line alone.
  const requestsAsReadAtMs = requestsUnread || (freshness.kind !== "live" && requestsDrawn.lineDown) ? requestsDrawn.asReadAtMs : null;
  const requestsReading: RequestsReading = {
    status: requestsApi === SLOT_REQUESTS_UNAVAILABLE ? "not theirs" : requestsDrawn.status,
    readAt: requestsAsReadAtMs === null ? null : formatWallTime(correctedNowMs(requestsAsReadAtMs), timeZone),
  };
  const summary = useMemo(
    () => (board === null ? null : boardSummary({ lanes: board.lanes, unowned: board.unowned, today: browsingToday, nowMs, changed: changedRooms, unstaffed, arrivals, loose, requestsUnread })),
    [board, browsingToday, nowMs, changedRooms, unstaffed, arrivals, loose, requestsUnread],
  );
  // A day with nothing booked says so in the sentence's own place.
  const headline: readonly SummaryPart[] | null = summary
    ?? (status !== "error" && board !== null && busyLanes === 0 ? [nothingBooked(selectedDate === null, loose)] : null);

  // The rooms were drawn before the requests were read, or before the night's
  // line was: each comes into a place kept for it, and leaves of it what it
  // does not need.
  const awaitsRequests = !wall && board !== null && !requestsAnswered;
  const awaitsGangways = board !== null && !gangwaysRead.answered;
  const nightToCome = board === null ? null : nights.toCome;
  const toCome = awaitsRequests || awaitsGangways || nightToCome !== null
    ? [...(awaitsRequests ? ["requests" as const] : []), ...(awaitsGangways ? ["gangways" as const] : []), ...(nightToCome === null ? [] : [nightToCome])]
    : NOTHING_TO_COME;
  const { requests: keptPx, gangways: gangwaysKeptPx, night: nightKeptPx } = useKeptPlace({ toCome, view: `${shownDate} ${beside ? "beside" : phone ? "phone" : "narrow"}`, boardRef });

  // A venue's own account not connected to one yet is told so, as on every
  // dashboard view, rather than shown a day that can never fill.
  if (awaitsVenue(user)) {
    return (
      <DashboardLayout mainLabel="The Day Board" surface="rota">
        <VenueNotConnected title="The Day Board" consequence="there are no bookings to show" />
      </DashboardLayout>
    );
  }

  const nextAction = board !== null && browsingToday && board.nextAction.kind !== "quiet" ? board.nextAction : null;
  // The request the next action names, from the lane's own snapshot: Take it
  // moves it there, as "I’ll do it" does on the slot.
  const nextRequest = nextAction?.kind === "request"
    ? openRequests.find((request) => request.id === nextAction.requestId) ?? null
    : null;
  const meId = user?.id ?? null;
  let offer: TakeOffer | null = null;
  if (nextRequest !== null) {
    const steps = requestsApi.waitingSteps(nextRequest.id);
    const projected = projectRequest(nextRequest, steps, meId);
    const failure = requestsApi.failure;
    offer = {
      can: mayTakeRequest(nextRequest, projected.state, meId, user?.platformRole === "admin"),
      busy: requestsApi.busyIds.has(nextRequest.id),
      waiting: steps.some((step) => step.authorUserId === meId),
      failed: failure?.requestId === nextRequest.id ? failure.message : null,
      take: () => { requestsApi.move(nextRequest, { to: "accepted" }); },
    };
  }
  const nextWaitingSinceMs = nextAction?.kind === "request"
    ? board?.unowned.find((request) => request.id === nextAction.requestId)?.waitingSinceMs ?? null
    : null;
  const nextArrived = nextWaitingSinceMs !== null && nowMs - nextWaitingSinceMs >= 0 && nowMs - nextWaitingSinceMs < REQUEST_PULSE_WINDOW_MS;
  const nextOpens = nextRequest === null || !noSlotToday(nextRequest.bookingId) ? null : {
    open: requestShown?.id === nextRequest.id,
    press: (line: HTMLElement) => { pressRequest(nextRequest.id, nextRequest.bookingId, line); },
  };
  const nextIsOpen = nextRequest !== null
    && (requestShown?.id === nextRequest.id || (selected !== null && selected.slot.bookingId === nextRequest.bookingId));
  const nextLine = nextAction === null ? null : (
    <NextActionLine
      action={nextAction}
      offer={offer}
      request={nextOpens}
      opened={nextIsOpen}
      arrived={nextArrived}
      frozen={frozen}
      onOpen={openSlot}
      wall={wall}
    />
  );
  // The shown day by name: "Saturday 14 November", the overline's capitals the stylesheet's.
  const dayName = deskGreeting(selectedMs, null, timeZone).date;
  // The booking the open slot's turn-round runs from (past any viewing, or a
  // talk inside an exhibition): the changeover runs from its layout to this
  // one's. A viewing sets nothing, so it has no changeover of its own.
  // (Plain arithmetic, not a hook: this sits after the board's early return.)
  const previousId = selected === null || selected.slot.kind === "viewing" ? null : selected.slot.previousBookingId;
  const previousSlot = selected === null || previousId === null
    ? null
    : lanes.find((candidate) => candidate.room.id === selected.room.id)?.slots
      .find((candidate) => candidate.bookingId === previousId) ?? null;
  // A crew kept from an earlier read says when it was read.
  const rotaReadAt = rota.readAtMs === null ? null : formatWallTime(correctedNowMs(rota.readAtMs), timeZone);
  const crewNote = rota.status === "error" && rotaReadAt !== null
    ? `As read at ${rotaReadAt}; the rota could not be read since.`
    : null;
  // The open function's panel: who is on setup for its turn-round, or, before
  // the rota's first read lands, that it is being read or could not be.
  const selectedLane = selected === null ? undefined : lanes.find((lane) => lane.room.id === selected.room.id);
  const panelCrew = selected === null || selectedLane === undefined || turnRoundFrom(selectedLane, selected.slot) === null
    ? null
    : crewOnPanel(crew.get(selected.slot.bookingId), rota);
  // A rota that could not be read is said above the rooms, as what changed
  // is, on a day with a turn-round: the crew the slots and the sentence still
  // show is as last read, and before any read they show none.
  const crewNotice = (
    <NotReadNotice
      shown={rota.status === "error" && anyTurnRound(lanes)}
      words={rotaReadAt === null
        ? "The rota could not be read, so who is on setup is not shown. The board tries again each minute."
        : `Who is on setup is as read at ${rotaReadAt}; the rota could not be read since. The board tries again each minute.`}
      retryName="Try again to read the rota"
      reading={rota.reading}
      onRetry={() => { refreshRota(true); }}
      focusAfter={focusTheDay}
    />
  );
  const selectedEventId = selected?.slot.eventId ?? null;
  const selectedEntry = selectedEventId === null ? undefined : floor.byEvent.get(selectedEventId);
  const selectedLast = selectedEntry?.lastAcknowledgement ?? null;
  // A slot's Got it is its own: sent, and answered, on the slot it was pressed on.
  const selectedSurface = selected?.slot.bookingId ?? "";
  const selectedChanges = selected === null || selectedEntry === undefined
    ? null
    : {
      ...selectedEntry,
      changes: [...(changesBySlot.get(selected.slot.bookingId) ?? [])],
      // The viewer's own acknowledgement (this device's before the server
      // answers, or theirs on another) reads as theirs.
      lastAcknowledgement: selectedLast !== null && (selectedLast.byUserId === null || selectedLast.byUserId === user?.id)
        ? { ...selectedLast, by: "You" }
        : selectedLast,
    };
  const detail = selected === null ? null : (
    <div ref={detailRef} className="dayboard-detail-frame">
      <SlotDetail
        key={selected.slot.bookingId}
        slot={selected.slot}
        room={selected.room}
        venueSlug={venue.slug}
        timeZone={timeZone}
        slotRequests={slotRequestsComponent}
        observations={wall ? null : observationsApi}
        notesVenueId={wall ? null : venueId}
        onClose={closeOpened}
        closeLabel={beside ? "Close, back to the requests" : "Close, back to the rooms"}
        gangways={selectedEventId === null ? NO_GANGWAYS : gangwaysRead.waiting?.layouts.filter((layout) => layout.eventId === selectedEventId && layout.roomId === selected.room.id) ?? NO_GANGWAYS}
        changes={selectedChanges}
        nowMs={nowMs}
        onAcknowledge={selectedEventId === null || !acknowledgesChanges || selectedChanges === null
          ? null
          : () => { void floor.acknowledge(selectedSurface, selectedEventId, selectedChanges.changes.map((change) => change.id)); }}
        acknowledging={floor.sending.has(selectedSurface)}
        acknowledgeNote={floor.notes.get(selectedSurface) ?? null}
        changesUnread={floor.failedSinceMs !== null}
        previous={previousSlot}
        crew={panelCrew}
        crewNote={crewNote}
        suppliers={wall ? null : {
          arrivals: suppliers.byBooking.get(selected.slot.bookingId) ?? [],
          boardDate: shownDate,
          dayBoundaryHour,
          boundary: boundary.state,
          today: browsingToday,
          canPlan: plansSuppliers,
          canMark: marksDoor,
          actions: suppliers,
          forms: supplierForms,
          taps: supplierTaps,
          dayReading: isRefreshing,
        }}
      />
    </div>
  );
  const nightPanel = nights.open === null || nights.panel === null ? null : (
    <NightPanel
      key={nights.open.day}
      id={nightPanelId}
      night={nights.panel}
      closed={nights.open.closed}
      closeWaits={nights.open.closeWaits}
      closeLabel={beside ? "Hide, back to the requests" : "Hide, back to the board"}
      takesFocus={nightTakesFocus}
      onClose={closeOpened}
    />
  );
  // The rooms with a photograph large enough to stand on its own.
  const viewOf = (room: CalendarRoom): RoomPhoto | null => (venue.slug === null ? null : dayBoardRoomView(venue.slug, room.slug));
  // What the requests leave of the panel holds the room the next action is
  // about. Where no room has a view the panel is only as tall as its words.
  const nextRoomId = nextRequest?.roomId
    ?? lanes.find((lane) => lane.slots.some((slot) => slot.bookingId === nextAction?.bookingId))?.room.id
    ?? null;
  const pictured = !beside || board === null
    ? null
    : picturedRoom(lanes, nextRoomId, (room) => viewOf(room) !== null, { today: browsingToday, fromMs: range.fromMs }, timeZone, uses);
  const picturedPhoto = pictured === null ? null : viewOf(pictured.room);
  // Free rooms are pictured where the day leaves space for them: on a wall with
  // no room in use, and at the foot of the sheet, less the one on the panel.
  const pictures = (wall ? inUse.size === 0 : beside) ? freeRooms : [];
  const restingRooms = pictures.flatMap((room) => {
    const photo = room.id === pictured?.room.id ? null : viewOf(room);
    return photo === null ? [] : [{ room, photo }];
  }).slice(0, RESTING_ROOMS);
  const resting = restingRooms.length === 0 ? null : (
    <div className="dayboard-rest">
      {restingRooms.map((entry) => <RoomPicture key={entry.room.id} className="dayboard-rest-room" name={entry.room.name} photo={entry.photo} />)}
    </div>
  );
  // A request leaves the list of those nobody has as soon as somebody takes
  // it: the reader's own with no slot today is kept under it.
  const yours = browsingToday && meId !== null
    ? openRequests.filter((request) => request.ownerUserId === meId && isOpenRequest(request) && !isUnownedRequest(request) && noSlotToday(request.bookingId))
    : [];
  // What could not be sent, an answer or a step pressed offline, is said on its
  // booking's slot, or its request's card in the list, while that is open. A
  // closed one gives no sign of it, so until then the list says it, or the page
  // while a slot stands in its place.
  const notSent = (requestsApi.notices ?? []).filter((notice) => (
    notice.requestId !== requestShown?.id && (notice.bookingId === null || notice.bookingId !== selected?.slot.bookingId)
  ));
  const rail = board === null ? null : (
    <Rail
      unowned={board.unowned}
      reading={requestsReading}
      excludeId={nextAction?.requestId ?? null}
      today={browsingToday}
      all={allRequests}
      onAll={() => { setAllRequests((open) => !open); }}
      opened={requestShown}
      openedRef={requestRef}
      yours={yours}
      notices={notSent}
      nowMs={requestsApi.nowMs}
      noSlotToday={noSlotToday}
      awaited={!beside && awaitsRequests}
      keptPx={beside ? null : keptPx}
      onOpen={pressRequest}
      onClose={closeOpened}
      onDismiss={requestsApi.dismissNotice}
    />
  );

  // Honest about how fresh the day is: the socket reconnects by itself, and
  // Refresh reads the day now. With no venue there is no socket to
  // reconnect, so nothing is said of one. Live is said only of a day that was
  // read and whose last read landed: a line that is up beside a day that could
  // not be read again says from when the day is, and beside no day at all it
  // says nothing, since the page already says what happened and what to press.
  // What is being read again is said in the same line, in the place of those
  // words: a line of its own would push the rooms down and let them up again
  // at every change a colleague makes.
  const saysLive = lineUp && readAt !== null && refreshFailedAtMs === null;
  const readingAgain = askedFor.reading ? "Opening the request…" : isRefreshing ? "Refreshing the day’s bookings…" : null;
  const freshWords = readingAgain === null ? undefined : "dayboard-sr";
  const statusLine = venueId === null ? null : (
    <div className="dayboard-status" data-reading={readingAgain === null ? undefined : "true"}>
      <span className={`dayboard-live-dot${saysLive ? " is-connected" : ""}`} aria-hidden="true" />
      {readingAgain !== null && <ActivityStatus>{readingAgain}</ActivityStatus>}
      <div className="dayboard-status-said" role="status">
        {lineUp
          ? readAt !== null && <span className={freshWords}>{saysLive ? `Live · updated ${readAt}` : `Updated ${readAt}`}</span>
          : <>
            <span className={freshWords}>{readAt === null ? "Reconnecting…" : `Updated ${readAt} · reconnecting…`}</span>
            <button type="button" className="dayboard-refresh" onClick={refreshDay}>Refresh</button>
          </>}
        {corrected && <span className="dayboard-corrected">Clock corrected</span>}
        {others.length > 0 && <span className="dayboard-presence" title={others.join(", ")}>Also watching: {others.join(", ")}</span>}
      </div>
    </div>
  );

  // The stale band (D3, D10): the one thing that outranks every state.
  // Every breath on the board has already stopped (data-frozen).
  const staleBand = freshness.kind === "live" ? null : (
    <div className="dayboard-stale" role="status">
      <WifiOff size={16} aria-hidden="true" />
      {freshness.kind === "offline"
        ? <span>Offline since {formatWallTime(freshness.sinceMs, timeZone)} · reconnecting. Showing the day as last read; the words still stand.</span>
        : <span>Showing the day as read at {formatWallTime(freshness.readAtMs, timeZone)}.</span>}
      <button type="button" className="dayboard-refresh" onClick={refreshDay}>Refresh</button>
    </div>
  );

  const counts = board === null || busyLanes === 0 ? null : (
    <Counts stages={stages} focus={focus} wall={wall} onChoose={chooseFocus} />
  );

  const notices = (
    <>
      {venueId === null && <p className="dayboard-notice">No venue is linked to this account. Ask your venue administrator to connect your workspace.</p>}
      {venueId !== null && (roomsWait || (data === null && status === "loading")) && (
        <ActivityStatus variant="panel">{data === null ? "Loading the day’s bookings…" : "Loading requests…"}</ActivityStatus>
      )}
      {status === "error" ? (
        <div className="dayboard-notice" role="alert">
          <p>{error ?? "The board could not load."}</p>
          <button type="button" className="dayboard-button" onClick={refreshDay}>
            Try again
          </button>
        </div>
      ) : null}
      {/* A refresh that did not land keeps the day on screen and says from when. */}
      {refreshFailedCorrectedMs !== null ? (
        <div className="dayboard-notice" role="status">
          <p>{dayRefreshFailed(formatWallTime(refreshFailedCorrectedMs, timeZone), readAt)}</p>
          <button type="button" className="dayboard-button" onClick={refreshDay}>
            Try again
          </button>
        </div>
      ) : null}
      {/* What became of the request this page was opened on, when it did not
          simply open. It is for the office: the wall leaves it out, whether
          or not the switch draws the board afresh. */}
      {!wall && askedFor.words !== null ? (
        <div className="dayboard-notice" role="status" ref={askedFor.noticeRef} tabIndex={-1}>
          <p>{askedFor.words}</p>
          {askedFor.again !== null && <button type="button" className="dayboard-button" onClick={() => { focusTheDay(); askedFor.again?.(); }}>Try again</button>}
          <button type="button" className="dayboard-button" onClick={() => { focusTheDay(); askedFor.dismiss(); }}>OK</button>
        </div>
      ) : null}
      {/* What could not be sent, while a slot or a night open beside the rooms
          stands in the place of the list that says it. */}
      {beside && (detail !== null || nightPanel !== null) && notSent.map((notice) => (
        <div key={notice.id} className="dayboard-notice" role="status">
          <p>{notice.message}</p>
          <button type="button" className="dayboard-button" onClick={() => { focusTheDay(); requestsApi.dismissNotice(notice.id); }}>OK</button>
        </div>
      ))}
      {crewNotice}
      {/* What changed could not be read: the marks stand as last read, and say so. */}
      {floor.failedSinceMs !== null ? (
        <div className="dayboard-notice" role="status">
          <p>Couldn’t read what changed since {formatWallTime(correctedNowMs(floor.failedSinceMs), timeZone)}. The board tries again each minute; the marks are as last read.</p>
          <button type="button" className="dayboard-button" onClick={floor.refresh}>Try again</button>
        </div>
      ) : null}
      {/* The rooms stand as last recorded, and say from when once what other
          people recorded could not be read again; it needs no press. */}
      {observationsApi.asReadAtMs !== null && busyLanes > 0 ? (
        <div className="dayboard-notice" role="status">
          <p>What other people recorded in the rooms is as read at {formatWallTime(correctedNowMs(observationsApi.asReadAtMs), timeZone)}; it could not be read since. The board tries again every 30 seconds.</p>
        </div>
      ) : null}
      {/* Facts kept on this device for bookings that are not on the day shown;
          the others are said in their own slots. */}
      {!wall && board !== null && <KeptFacts observations={observationsApi} concerns={(bookingId) => !slotsHere.has(bookingId)} nowMs={nowMs} timeZone={timeZone} />}
      {/* Somebody may wait whom nobody knows about, so it is said for the
          office and for the wall, whatever the day holds. It needs no press,
          and whoever will not wait for the next try asks at once. */}
      <NotReadNotice
        shown={requestsUnread}
        words={requestsReading.readAt === null
          ? "The requests could not be read, so any that wait are not shown. The board tries again every 30 seconds."
          : `The requests are as read at ${requestsReading.readAt}; they could not be read since. The board tries again every 30 seconds.`}
        retryName="Try again to read the requests"
        reading={requestsAsked}
        onRetry={askForRequests}
        focusAfter={focusTheDay}
      />
      {/* A function seen on this day that has left it leaves the rooms; what
          concerns the day stays here until the floor has it. */}
      <LeftTheDayList
        count={leftTheDay.length + formsLeftHere.length}
        focusAfter={focusTheDay}
        spoken={[...leftTheDay.map((entry) => ({ key: entry.eventId, sentence: `${entry.title} ${leftWords(entry.movedOff)}` })), ...formsLeftHere.map((entry) => ({ key: `form:${String(entry.id)}`, sentence: entry.words }))]}
      >
        {[
          ...leftTheDay.map((entry) => (
            <LeftTheDay
              key={entry.eventId}
              title={entry.title}
              movedOff={entry.movedOff}
              changes={entry.changes}
              truncated={entry.truncated}
              timeZone={timeZone}
              nowMs={nowMs}
              onAcknowledge={acknowledgesChanges
                ? () => { void floor.acknowledge(entry.surface, entry.eventId, entry.changes.map((change) => change.id)); }
                : null}
              sending={floor.sending.has(entry.surface)}
              note={floor.notes.get(entry.surface) ?? null}
            />
          )),
          // A supplier form whose booking left the day: said until put away.
          ...formsLeftHere.map((entry) => (
            <FormLeftTheDay
              key={`form:${String(entry.id)}`}
              words={entry.words}
              onDismiss={() => { setFormsLeft((current) => current.filter((item) => item.id !== entry.id)); }}
            />
          )),
        ]}
      </LeftTheDayList>
    </>
  );

  const rooms = board === null || drawnDays.length === 0 ? null : (
    <ol className="dayboard-rooms" data-count={shownDays.length > 6 ? "many" : "few"} hidden={shownDays.length === 0}>
      {drawnDays.map((day) => ({ day, shown: shownDays.includes(day) })).map(({ day, shown }) => (
        <RoomCard
          // Off the screen and back, a room comes as a new card, All of today
          // folded, as when narrowing took it out of the page.
          key={shown ? day.room.id : `${day.room.id}:hidden`}
          day={day}
          hidden={!shown}
          nowMs={nowMs}
          timeZone={timeZone}
          venueSlug={venue.slug}
          today={browsingToday}
          selectedId={wall ? null : selectedId}
          onOpen={openSlot}
          wall={wall}
          tall={wall && shownDays.length <= 2}
          frozen={frozen}
          changed={changedBySlot}
          signals={signals?.byBooking}
          pulses={cues.pulses}
          onPulseEnd={cues.ended}
          crew={crew}
          uses={uses.get(day.room.id)}
          urgent={urgent.get(day.room.id)}
        >
          {!beside && selected !== null && selected.room.id === day.room.id ? detail : null}
        </RoomCard>
      ))}
    </ol>
  );

  // With no room in use every one is free, and none of them "also". A wall
  // that pictures them has no need of the list.
  const freeWhen = selectedDate === null ? "free today:" : "free this day:";
  const freeLine = undrawnRooms.length > 0 && !(wall && resting !== null) ? (
    <p className="dayboard-free" hidden={chosen}>
      <span>{inUse.size > 0 ? `Also ${freeWhen}` : `F${freeWhen.slice(1)}`}</span> {undrawnRooms.map((room) => room.name).join(", ")}.
    </p>
  ) : null;

  // The day and, today, the venue's time: "SATURDAY 14 NOVEMBER · 14:20".
  const overline = (
    <p className="dayboard-overline">
      <span className="dayboard-subtitle">{dayName}</span>
      {browsingToday && (
        <>
          <span aria-hidden="true"> · </span>
          <span className="dayboard-overline-time">{formatWallTime(nowMs, timeZone)}</span>
        </>
      )}
      {zone !== null && <span className="dayboard-zone"> · {zone}</span>}
    </p>
  );

  if (wall) {
    // The wall is the whole screen: the shell draws no header, nav or account
    // menu for a passer-by to touch (D11, S8), only the landmark around the
    // board. The rooms sit on ivory in a forest frame.
    return (
      <DashboardLayout mainLabel="The Day Board, wall display" chrome="none">
        <div className="dayboard-wall" data-register="forest">
          <div
            className="dayboard"
            ref={boardRef}
            style={driftStyle}
            data-register="wall"
            data-layout="wall"
            data-frozen={frozen ? "true" : "false"}
          >
            {staleBand}
            <header className="dayboard-wall-head">
              <div className="dayboard-wall-lead">
                {overline}
                <h1 className="dayboard-title dayboard-sr">The Day Board</h1>
                {headline !== null && <Summary parts={headline} />}
              </div>
              <div className="dayboard-wall-clock">
                <b>{formatWallTime(nowMs, timeZone)}</b>
                <div className="dayboard-wall-status">
                  {statusLine}
                  <p className="dayboard-wall-foot">
                    <button type="button" className="dayboard-refresh" onClick={() => { setSearchParams({}); }}>Office view</button>
                  </p>
                </div>
              </div>
            </header>
            {(counts !== null || nextLine !== null) && (
              <div className="dayboard-wall-band">
                {counts}
                {nextLine}
              </div>
            )}
            {notices}
            {rooms}
            {resting}
            {freeLine}
            {/* The key explains marks, and a day with nothing booked draws none. */}
            {(board === null || busyLanes > 0) && <Legend wall />}
          </div>
        </div>
      </DashboardLayout>
    );
  }

  const body = (
    <div
      className="dayboard"
      ref={boardRef}
      data-register="paper"
      data-layout={beside ? "desk" : phone ? "phone" : "narrow"}
      data-frozen={frozen ? "true" : "false"}
    >
      {staleBand}
      <div className={`dayboard-desk${beside ? "" : " is-single"}`} data-register="ivory">
        <section className="dayboard-sheet" aria-labelledby="dayboard-title">
          <header className="dayboard-head">
            <div className="dayboard-overline-row">
              {overline}
              <div className="dayboard-head-tools">
                <div
                  className="dayboard-days"
                  onPointerEnter={(event) => { if (event.pointerType !== "touch") wishToStep(); }}
                  onFocus={(event) => { if (keyboardFocus(event.target)) wishToStep(); }}
                >
                  <button type="button" aria-label="Previous day" onClick={() => { moveDay(-1); }}><ArrowLeft size={16} aria-hidden="true" /></button>
                  <button type="button" aria-pressed={selectedDate === null} onClick={() => { showDay(null); }}>Today</button>
                  <button type="button" aria-label="Next day" onClick={() => { moveDay(1); }}><ArrowRight size={16} aria-hidden="true" /></button>
                  <label className="dayboard-day-field">
                    <span className="dayboard-sr">Day</span>
                    <input type="date" value={shownDate} onChange={(event) => { if (event.target.value !== "") showDay(event.target.value === today ? null : event.target.value); }} />
                  </label>
                </div>
                {statusLine}
              </div>
            </div>
            <h1 className="dayboard-title dayboard-sr" id="dayboard-title" ref={titleRef} tabIndex={-1}>The Day Board</h1>
            {headline !== null && <Summary parts={headline} onRoom={phone ? reachRoom : null} focusRef={sentenceRef} />}
          </header>

          {nextLine}

          {/* What a planner has sent that this person may decide. It is shown
              before the day is read as well, since it is of any day. */}
          <GangwaysWaitingLine waiting={gangwaysRead.waiting} nowMs={nowMs} timeZone={timeZone} focusAfter={focusTheDay} />
          {(awaitsGangways || gangwaysKeptPx !== null) && <div className="dayboard-gangways-place" style={keptPlace(gangwaysKeptPx)} />}

          {/* Shown only on paper (S8 item 13): the printed day names itself. */}
          <p className="dayboard-print-note">{BOARD_PRINT_COPY.note} {formatWallDay(selectedMs, timeZone)}{readAt === null ? "" : ` ${BOARD_PRINT_COPY.readAt(readAt)}`}</p>

          {counts}
          {!beside && rail}
          {/* Beside the panel the list is not above the rooms, but the day's
              sentence and the next action are. */}
          {beside && (awaitsRequests || keptPx !== null) && (
            <div className="dayboard-requests-place" style={keptPlace(keptPx)}>
              {awaitsRequests && <ActivityStatus>Loading requests…</ActivityStatus>}
            </div>
          )}

          {notices}

          {/* The building's day: open by, lock up after, and its own checks. */}
          {board !== null && (
            <BuildingSection
              building={building}
              api={checks}
              lastNight={lastNightDate === "" ? null : { api: lastNightChecks, canTick: onFloor && tickDays.includes(lastNightDate) }}
              boardDate={shownDate}
              dayBoundaryHour={dayBoundaryHour}
              timeZone={timeZone}
              nowMs={nowMs}
              userId={user?.id ?? null}
              canTick={onFloor && tickDays.includes(shownDate)}
              tickNote={onFloor ? "Checks are ticked on the day itself, and last night’s the morning after." : "Checks are ticked by the venue’s own team."}
              canPlan={plansSuppliers}
              current={shownDate >= today}
              canMark={marksDoor}
              suppliers={suppliers}
            />
          )}

          {/* Closing the night: after the building it is locked up with. */}
          {(board !== null || status === "error" || nightPanel !== null) && (
            <NightLines lines={nights.lines} unplaced={nights.unplaced} left={nights.left} openDay={nights.open?.day ?? null} panelId={nightPanelId} onPress={pressNight} focusTheDay={focusTheDay}>
              {beside || nightPanel === null ? null : <div ref={nightRef} className="dayboard-detail-frame">{nightPanel}</div>}
            </NightLines>
          )}
          {(nightToCome !== null || nightKeptPx !== null) && <div className="night-lines-place" data-for={nightToCome ?? undefined} style={keptPlace(nightKeptPx)} />}

          {/* The rooms, and which of them the counts or the list beside show. */}
          {board !== null && busyLanes > 0 && (
            <div className="dayboard-rooms-head">
              <p className="dayboard-showing" data-narrowed={chosen ? "true" : undefined} aria-live="polite">{roomId === "" ? showingLine(focusDays.map((day) => day.room.name), focus) : "One room, chosen from the list"}</p>
              {chosen && <p className="dayboard-showing-paper">{showingLine(days.filter((day) => inUse.has(day.room.id)).map((day) => day.room.name), "all")}</p>}
              <label className="dayboard-room-field">Room<select value={roomId} onChange={(event) => { chooseRoom(event.target.value); }}><option value="">All rooms</option>{lanes.map((lane) => <option key={lane.room.id} value={lane.room.id}>{lane.room.name}</option>)}</select></label>
            </div>
          )}
          {rooms}
          {freeLine}
          {tomorrow !== null && (
            <button type="button" className="dayboard-tomorrow" onClick={() => { moveDay(1); titleRef.current?.focus(); }}>
              Tomorrow: {tomorrowWords(tomorrow, nextDay, dayBoundaryHour, timeZone)}
            </button>
          )}
          {resting !== null && <div className="dayboard-rest-space">{resting}</div>}

          {/* What the board does besides showing the day: the Diary, the
              room plans, the wall, paper, sound, the shift and alerts. */}
          <div className="dayboard-tools">
            <Link to="/diary">Open Diary</Link>
            <Link to="/hallkeeper/rooms">Room plans</Link>
            <button type="button" onClick={() => { setSearchParams({ register: "wall" }); }}>Wall display</button>
            <button type="button" className="dayboard-print" onClick={() => { window.print(); }}>{selectedDate === null ? BOARD_PRINT_COPY.print : BOARD_PRINT_COPY.printDay}</button>
            <DayBoardDayPdf venueId={venueId} date={shownDate} today={browsingToday} />
            {/* Opt-in, per device (D3 "Sound"): the one control that makes a sound. */}
            {venueId !== null && <ChimeToggle />}
            {venueId !== null && <ShiftHandover venueId={venueId} meId={user?.id ?? null} />}
            {venueId !== null && <PushAlertsToggle venueId={venueId} deviceKind={device} />}
          </div>
          <Legend wall={false} />
        </section>

        {/* A day that could not be read has nothing for the panel to hold. */}
        {beside && (board !== null || status !== "error" || nightPanel !== null) && (
          <div
            className="dayboard-panel"
            data-register="forest"
            data-holds={detail !== null || nightPanel !== null ? "slot" : picturedPhoto !== null ? "picture" : board === null || !venue.settled ? "loading" : "words"}
          >
            <div className="dayboard-panel-body" ref={panelRef}>
              {detail ?? nightPanel ?? rail}
              {detail === null && nightPanel === null && pictured !== null && picturedPhoto !== null && (
                <div className="dayboard-panel-space">
                  <RoomPicture key={pictured.room.id} className="dayboard-panel-picture" name={pictured.room.name} words={pictured.words} photo={picturedPhoto} />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return <DashboardLayout mainLabel="The Day Board" surface="desk">{body}</DashboardLayout>;
}

export default DayBoardPage;
