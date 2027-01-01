import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { BOOKING_CHANGED_SINCE_SEEN, HOLD_RULE_ROLES, bookingFromDiarySearch } from "@omnitwin/types";
import type {
  Booking,
  CalendarBookingEntry,
  CalendarConflict,
  CalendarEntry,
  ConflictSeverity,
  DayLeftBehind,
} from "@omnitwin/types";
import { useAuthStore } from "../../stores/auth-store.js";
import { useToastStore } from "../../stores/toast-store.js";
import { leavesUnknown, saveMayHaveLanded } from "../../lib/may-have-landed.js";
import { DIARY_WRITE_ROLES, VENUE_FLOOR_ROLES, administersVenue, awaitsVenue, hasRole } from "../../lib/role-capabilities.js";
import { clockOffsetMs, correctedNowMs, subscribeClock } from "../../lib/clock-offset.js";
import { ApiError } from "../../api/client.js";
import { getBooking, updateBookingAsSeen } from "../../api/diary.js";
import { BOARD_COPY } from "./board-copy.js";
import {
  dayColumns,
  snapMs,
  boardRange,
  formatWallTime,
  rangeTitle,
  shiftRange,
  msToWallInput,
  type BoardView,
} from "./lib/board-time.js";
import { filterBoardEntries, gapAsItStands, layoutLane, needsAction, sameGap, type LaneGap } from "./lib/board-layout.js";
import { NONE_READY } from "./lib/board-overview.js";
import { roomStanding } from "./lib/lifecycle-ending.js";
import { ladderPlace } from "./lib/ladder-place.js";
import { parseGoToDate, saidWeekday } from "./lib/go-to-date.js";
import { dayAnswer } from "./lib/day-answer.js";
import { placeInWords, type CommitPayload, type GhostRect, type InkSpan } from "./lib/board-drag.js";
import {
  afterSavedInDrawer,
  popMove,
  pushMove,
  rollbackOverride,
  withoutBooking,
  withoutHeld,
  type MoveSnapshot,
  type UndoEntry,
} from "./lib/undo-stack.js";
import { entryAsItStands, type DrawerMode } from "./lib/drawer-form.js";
import { markWelcomeSeen, shouldShowWelcome } from "./lib/welcome.js";
import { holdScrollWhileLifted, keepTouchesHoldable, type ScrollHold } from "./lib/touch-scroll.js";
import { useCalendar } from "./hooks/useCalendar.js";
import { laneAt, useBoardDrag } from "./hooks/useBoardDrag.js";
import { useDiaryLive, type DiaryLiveRefresh } from "./hooks/useDiaryLive.js";
import { useHoldRule } from "./hooks/useHoldRule.js";
import { noticeSpoken, useLeftBehind } from "./hooks/useLeftBehind.js";
import { presenceLine } from "./lib/presence-line.js";
import { getOperatingSettings } from "../../api/operating-settings.js";
import { getEnquiry, type Enquiry } from "../../api/enquiries.js";
import { readOpenEnquiries } from "./lib/open-enquiries.js";
import { convertSourceOf, holdRefusal } from "./lib/enquiry-link.js";
import { BoardGrid, type BoardCreate, type OpenGap } from "./components/BoardGrid.js";
import { GapSheet, type GapStanding } from "./components/GapSheet.js";
import { BoardOverview } from "./components/BoardOverview.js";
import { BoardAgenda } from "./components/BoardAgenda.js";
import { useNarrowViewport } from "./hooks/useNarrowViewport.js";
import { ActivityIndicator, ActivityStatus } from "../../components/shared/Activity.js";
import { BookingDrawer } from "./components/BookingDrawer.js";
import { LeftBehindNotice, noticeHoldsFocus } from "./components/LeftBehindNotice.js";
import { WelcomePanel } from "./components/WelcomePanel.js";
import { ViewMenu } from "./components/ViewMenu.js";
import {
  type TrayEnquiry, ConflictRail, ContestedDatesPanel, DecisionsDuePanel, HoldingTray, InkConfirm, ReadyToConfirmPanel, UndoToast } from "./components/BoardPanels.js";
import { findPaletteResults, type PaletteResult } from "./lib/board-palette.js";
import { EnquiryDragGhost } from "./components/EnquiryDragGhost.js";
import { DashboardLayout } from "../../components/dashboard/DashboardLayout.js";
import type { FindSource } from "../../components/dashboard/find/find-model.js";
import { eventDateLong } from "../../components/dashboard/enquiries/enquiry-desk-format.js";
import { VenueNotConnected } from "../../components/dashboard/VenueNotConnected.js";
import "./diary-board.css";

// ---------------------------------------------------------------------------
// The Diary Board (T-493; Canon §8/§9/§12/§18) — the multi-room timeline over
// GET /calendar. Lanes, day/week/fortnight zoom, venue-local now-line, pointer
// + keyboard drag with a live-conflict ghost, ink-move confirmation, undo, the
// venue-wide decisions list, the conflict rail with honest checks, and the
// needs-attention tray.
//
// DIARY_WRITE_ROLES create and move bookings; the hallkeeper reads (the API
// enforces the same split server-side). URL carries ?view=&date= so board
// positions deep-link.
// ---------------------------------------------------------------------------

const PX_PER_HOUR: Record<BoardView, number> = { day: 96, week: 18, "2w": 9 };
// The reference sheet's three zooms — the toolbar's, and now the URL's. The
// month board is retired (T-619).
const VIEWS: readonly BoardView[] = ["day", "week", "2w"];
/** Each zoom's key, printed in its tooltip. */
const VIEW_KEYS: Readonly<Record<BoardView, string>> = { day: "D", week: "W", "2w": "F" };
const TOAST_MS = 7_000;
const NOW_TICK_MS = 60_000;
/** The device's clock found this far from the server's, or moved this far
 *  since it was last used, is put right at once and not at the next tick. */
const CLOCK_MOVED_MS = 30_000;
/** Colleagues' changes that come together are read once, this long after the
 *  first of them. */
const LIVE_READ_WAIT_MS = 400;
/** How long a finger rests on a slip before it lifts rather than scrolls —
 *  the same rule as a block's lift in useBoardDrag. */
const LONG_PRESS_MS = 400;
/** Travel that proves a ripening press was a scroll after all. */
const LONG_PRESS_SLOP_PX = 8;
const SEVERITY_RANK: Record<ConflictSeverity, number> = { blocking: 3, warning: 2, info: 1 };
function isBoardView(value: string | null): value is BoardView {
  return value === "day" || value === "week" || value === "2w";
}

/** True when nothing holds focus, because the element that had it left the
 *  page with a closed drawer or sheet. */
function focusIsLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body;
}

/** The retired month board's deep links (`?view=month`) still sit in
 *  bookmarks and older emails. They land on the week their date falls in —
 *  a real range, not an error and not a URL that disagrees with the board. */
function viewFromParam(value: string | null): BoardView {
  if (isBoardView(value)) return value;
  return "week";
}

function anchorFromParam(dateParam: string | null): number {
  if (dateParam !== null) {
    const parsed = Date.parse(`${dateParam}T12:00:00.000Z`);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return correctedNowMs();
}

/** An enquiry the desk linked here: being read, read and waiting for the
 *  board's rooms, or refused with the reason said in the header. */
type EnquiryLink =
  | { readonly id: string; readonly status: "reading" }
  | { readonly id: string; readonly status: "ready"; readonly enquiry: Enquiry }
  | { readonly id: string; readonly status: "refused"; readonly message: string; readonly retry: boolean };

/** A booking that a notice or the first screen linked here (T-1116): looked for
 *  on the board once its days are read, read by itself where it has moved since,
 *  and looked for again on the day it stands on now; or not opened, with the
 *  reason said in the header. */
type BookingLink =
  | { readonly id: string; readonly status: "board" }
  | { readonly id: string; readonly status: "reading" }
  | { readonly id: string; readonly status: "moved"; readonly startMs: number }
  | { readonly id: string; readonly status: "refused"; readonly message: string; readonly retry: boolean };

interface ToastState {
  readonly key: number;
  readonly message: string;
  readonly showUndo: boolean;
}

interface GoToState {
  readonly open: boolean;
  readonly text: string;
  /** The venue-local date the words named, "YYYY-MM-DD". */
  readonly sought: string | null;
  readonly unread: boolean;
  /** Weekdays as getUTCDay numbers: the one said, and the date's own. */
  readonly otherWeekday: { readonly said: number; readonly actual: number } | null;
}

const GO_TO_CLOSED: GoToState = { open: false, text: "", sought: null, unread: false, otherWeekday: null };
/** No enquiries for Find to offer, one value so it never reads as a change. */
const NO_ENQUIRIES: readonly Enquiry[] = [];

/** A room's row in the overview or its lane in the timeline, where drawn. */
function roomOnBoard(roomId: string): Element | null {
  return document.querySelector(`[data-diary-room="${CSS.escape(roomId)}"], [data-diary-lane="${CSS.escape(roomId)}"]`);
}

export function DiaryBoardPage(): ReactElement {
  const user = useAuthStore((state) => state.user);
  const venueId = user?.venueId ?? null;
  const writable = hasRole(DIARY_WRITE_ROLES, user?.role);
  // Changeover times are the venue's administration (T-637): sales and the
  // hallkeeper read them from a gap, and these roles change them.
  const canEditChangeovers = administersVenue(user, venueId);

  const [searchParams, setSearchParams] = useSearchParams();
  const viewParam = searchParams.get("view");
  const view: BoardView = viewFromParam(viewParam);
  const anchorMs = anchorFromParam(searchParams.get("date"));
  // A range depends only on the anchor's venue-local date. Without ?date=
  // (the nav's plain /diary link) the anchor is the time now, a new instant
  // every render, so the memo keys on that date rather than on anchorMs: one
  // range object — and memoised boards beneath it — until the venue day
  // actually changes.
  const anchorDate = msToWallInput(anchorMs).slice(0, 10);
  const range = useMemo(() => boardRange(anchorMs, view), [anchorDate, view]);

  // Later first: the way a booker usually steps.
  const neighbours = useMemo(() => [shiftRange(range, 1), shiftRange(range, -1)], [range]);
  const { data, frame, ahead, status, error, refused, refetch, refetchAndWait, readsSetOut, isRefreshing, refreshFailedAtMs, readAtMs } = useCalendar(venueId, range, neighbours);
  // What the board stands on: this range's read, or while it is on its way,
  // the venue's rooms, rules and decisions from the last range read. Only
  // `data` speaks for this range's bookings and conflicts.
  const shown = data ?? frame;
  const rangePending = data === null && frame !== null && status === "loading";
  const rangeFailed = data === null && frame !== null && status === "error";
  const [timeline, setTimeline] = useState(false);
  const showingOverview = view !== "day" && !timeline;
  // On a phone the overview reads as an agenda, day by day (roadmap N3).
  const narrow = useNarrowViewport();

  const [showExited, setShowExited] = useState(false);
  // What this page wrote itself stands on the board over what it has read,
  // until a read that set out after the write has landed: a move's place from
  // the moment it is made, a booking saved from the drawer as the API gave it
  // back. A read already on its way when the write landed would otherwise put
  // the old place or words back, and the person's next change, said from it,
  // would be refused as one made elsewhere (or said to be someone else's move).
  const [overrides, setOverrides] = useState<ReadonlyMap<string, MoveSnapshot>>(new Map());
  const [savedCopies, setSavedCopies] = useState<ReadonlyMap<string, Booking>>(new Map());
  // The range on screen, and each read the board has shown, numbered as it
  // first appeared.
  const rangeKey = `${String(range.fromMs)}:${String(range.toMs)}`;
  const rangeKeyRef = useRef(rangeKey);
  rangeKeyRef.current = rangeKey;
  const shownReadsRef = useRef({ count: 0, numbers: new WeakMap<object, number>() });
  // Each of them whose own read has settled (landed or failed): the range on
  // screen when the board asked for that read, the one range whose read from
  // before the write can be shown again, and how many reads the board had
  // shown by then. It stands on that range alone, until a read shown there
  // after that has landed.
  const readSinceRef = useRef(new Map<object, { readonly rangeKey: string; readonly shownBefore: number }>());
  const [readSinceCount, setReadSinceCount] = useState(0);
  const readSince = useCallback((held: object, askedOn: string) => {
    readSinceRef.current.set(held, { rangeKey: askedOn, shownBefore: shownReadsRef.current.count });
    setReadSinceCount((count) => count + 1);
  }, []);
  const [pendingMoves, setPendingMoves] = useState(0);
  const [undoStack, setUndoStack] = useState<readonly UndoEntry[]>([]);
  // This board's moves still on their way, by booking. A move refused while
  // another of its booking's moves from this board was out too may have met
  // that one, the person's own: it is not said to be someone else's.
  const movesOutRef = useRef(new Map<string, Set<{ overlapped: boolean }>>());
  // The booking open in the drawer as the drawer now holds it, after a change
  // refused because someone else changed it since.
  const [drawerAsItStands, setDrawerAsItStands] = useState<CalendarBookingEntry | null>(null);
  const undoStackRef = useRef(undoStack);
  undoStackRef.current = undoStack;
  const [toast, setToast] = useState<ToastState | null>(null);
  // The time now, by the server's clock once the page has heard it (goal 19
  // D9): a computer that is an hour or a day out still shows the right day.
  const [nowMs, setNowMs] = useState(() => correctedNowMs());
  // The nonce keys <BookingDrawer> so retargeting (edit A → New → edit B)
  // always remounts with a fresh form — useState initialisers run once per
  // mount, never per prop change (review P1).
  // `epoch`: the board's epoch it was opened in (see boardEpoch below).
  const [drawer, setDrawer] = useState<{ mode: DrawerMode; nonce: number; epoch: number } | null>(null);
  const drawerNonceRef = useRef(0);
  // Counts each time the board's work stops being this account's at this
  // venue (another venue, another account, a refusal). A drawer's save or
  // refusal that lands in a later epoch than the drawer was opened in is not
  // applied: no notice, no copy kept, no read.
  const [boardEpoch, setBoardEpoch] = useState(0);
  const boardEpochRef = useRef(boardEpoch);
  boardEpochRef.current = boardEpoch;
  /** Where focus goes back to when the drawer closes and no board block can
   *  take it — a booking opened from the decisions list may sit in a week the
   *  board is not showing. */
  const drawerReturnFocusRef = useRef<HTMLElement | null>(null);
  const newBookingRef = useRef<HTMLButtonElement | null>(null);
  const focusAfterDrawerRef = useRef<(bookingId: string | null) => void>(() => undefined);
  // The changeover sheet for one gap (T-637). It and the booking drawer
  // share the right-hand edge, so opening either closes the other.
  const [gapSheet, setGapSheet] = useState<{ readonly room: { readonly id: string; readonly name: string }; readonly gap: LaneGap; readonly opened: LaneGap } | null>(null);
  const gapReturnFocusRef = useRef<HTMLElement | null>(null);
  // When the server refuses the venue's diary (signed out, or no longer
  // allowed) the board lets go of everything it read, and the drawer and the
  // changeover sheet close with it: nothing read before stays on screen.
  if (refused !== null && (drawer !== null || gapSheet !== null || drawerAsItStands !== null)) {
    setDrawer(null);
    setGapSheet(null);
    setDrawerAsItStands(null);
  }
  // Focus goes back a frame after the drawer or sheet closes, once it has
  // left the page. By then a newer open or close may have come, or someone may
  // have moved on: a hand-back acts only while it is the latest and focus is
  // still lost, so it never takes focus from where it has gone since.
  const handBackRef = useRef(0);
  const handBack = useCallback((give: () => void) => {
    handBackRef.current += 1;
    const ticket = handBackRef.current;
    requestAnimationFrame(() => {
      if (ticket === handBackRef.current && focusIsLost()) give();
    });
  }, []);
  const openDrawer = useCallback((mode: DrawerMode) => {
    handBackRef.current += 1;
    setDrawerAsItStands(null);
    drawerNonceRef.current += 1;
    if (document.activeElement instanceof HTMLElement) drawerReturnFocusRef.current = document.activeElement;
    setGapSheet(null);
    // What was said of the last one would lie over the button of a new one,
    // which stands where notices do. An Undo stays for as long as it can be used.
    if (mode.kind !== "edit") setToast((said) => (said?.showUndo === true ? said : null));
    setDrawer({ mode, nonce: drawerNonceRef.current, epoch: boardEpochRef.current });
  }, []);
  const openGap = useCallback<OpenGap>((room, gap, opener) => {
    handBackRef.current += 1;
    gapReturnFocusRef.current = opener;
    setDrawer(null);
    setGapSheet({ room, gap, opened: gap });
  }, []);
  const closeGap = useCallback(() => {
    const opener = gapReturnFocusRef.current;
    setGapSheet(null);
    handBack(() => {
      if (opener !== null && opener.isConnected) opener.focus({ preventScroll: true });
    });
  }, [handBack]);
  const [enquiryState, setEnquiryState] = useState<{
    readonly venueId: string | null;
    readonly rows: readonly Enquiry[];
    readonly more: boolean;
    readonly status: "loading" | "ready" | "error";
    readonly error: string | null;
  }>({ venueId, rows: [], more: false, status: "loading", error: null });
  // The tray is read again when the person asks (Refresh, Retry), and when
  // something they or a colleague did may have changed it. The second kind is
  // quiet: the list on screen stays as it is while it is read, with no line
  // above it that moves the slips down.
  const [enquiryRead, setEnquiryRead] = useState({ count: 0, quiet: false });
  const readTray = useCallback((how: "asked" | "quietly") => {
    setEnquiryRead((previous) => ({ count: previous.count + 1, quiet: how === "quietly" }));
  }, []);
  const openEnquiries = enquiryState.venueId === venueId ? enquiryState.rows : [];
  const moreEnquiries = enquiryState.venueId === venueId && enquiryState.more;
  const enquiriesLoading = enquiryState.venueId !== venueId || enquiryState.status === "loading";
  const enquiryError = enquiryState.venueId === venueId ? enquiryState.error : null;

  // First-run welcome (T-520): greet each coordinator once per device; the
  // header's "How the Diary works" button re-opens it any time.
  //
  // Review hardening: the effect keys on the stable user ID (the auth store
  // replaces the user OBJECT on every Clerk sync), and a per-mount ref
  // remembers an in-session dismissal — so even when localStorage writes are
  // denied (kiosks, private browsing), auth churn can never pop the panel
  // back over an in-progress board. Degraded persistence then means
  // "greets again next visit", exactly as documented in lib/welcome.ts.
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const welcomeDismissedForRef = useRef<string | null>(null);
  // Someone the Enquiries desk sent to hold a date is met by the hold's
  // drawer, not the welcome, which waits for their next visit.
  const arrivedForWorkRef = useRef(searchParams.get("enquiry") !== null
    || bookingFromDiarySearch(searchParams) !== null || searchParams.get("ready") === "1");
  const userId = user?.id ?? null;
  useEffect(() => {
    if (userId === null || venueId === null) return;
    if (welcomeDismissedForRef.current === userId) return;
    if (arrivedForWorkRef.current) return;
    if (shouldShowWelcome(userId)) setWelcomeOpen(true);
  }, [userId, venueId]);
  const dismissWelcome = useCallback(() => {
    if (userId !== null) {
      welcomeDismissedForRef.current = userId;
      markWelcomeSeen(userId);
    }
    setWelcomeOpen(false);
  }, [userId]);

  // A colleague's change can be an enquiry turned into a booking, so a live
  // event, or a reconnect after a drop, reloads the tray along with the
  // board (T-619). The socket's first hello reads the board again
  // (hallkeeper-web-4) and the tray stays read once at load. The socket
  // says Live once the board's own read is in.
  //
  // Changes come in bursts (a release that moves a whole ladder up, a
  // colleague dragging), and the person's own save comes back as one: they
  // are read once, a moment after the first, and not at all when the board
  // and the tray have both set out to be read since it came.
  const liveWaitRef = useRef<{ readonly timer: number; readonly boardReads: number; readonly trayReads: number } | null>(null);
  const trayReadsRef = useRef(0);
  const readForChanges = useCallback(() => {
    if (liveWaitRef.current !== null) return;
    const boardReads = readsSetOut();
    const trayReads = trayReadsRef.current;
    const timer = window.setTimeout(() => {
      liveWaitRef.current = null;
      if (readsSetOut() === boardReads) refetch();
      if (trayReadsRef.current === trayReads) readTray("quietly");
    }, LIVE_READ_WAIT_MS);
    liveWaitRef.current = { timer, boardReads, trayReads };
  }, [readsSetOut, readTray, refetch]);
  useEffect(() => () => {
    if (liveWaitRef.current !== null) window.clearTimeout(liveWaitRef.current.timer);
    liveWaitRef.current = null;
  }, []);
  const onLiveChange = useCallback((why: DiaryLiveRefresh): Promise<void> | void => {
    if (why === "changed") {
      readForChanges();
      return;
    }
    if (why === "rejoined") readTray("quietly");
    return refetchAndWait();
  }, [readForChanges, readTray, refetchAndWait]);
  const live = useDiaryLive(venueId !== null, onLiveChange, { device: "desk" });
  /** Presence minus yourself: "who else is on this board right now". */
  const othersPresent = useMemo(
    () => live.presence.filter((person) => person.userId !== userId),
    [live.presence, userId],
  );
  // The venue's "now" window, for the line about the screens (S7). Read
  // once per venue by those who may read it (the API's canManageVenue); a
  // venue that has set none, or a read that fails, says only that no
  // hallkeeper screen is on.
  const mayReadWindows = user?.platformRole === "admin" || hasRole(VENUE_FLOOR_ROLES, user?.role);
  const [nowWindowSeconds, setNowWindowSeconds] = useState<number | null>(null);
  useEffect(() => {
    if (venueId === null || !mayReadWindows) return;
    let cancelled = false;
    getOperatingSettings(venueId)
      .then((settings) => { if (!cancelled) setNowWindowSeconds(settings?.escalationNowSeconds ?? null); })
      .catch(() => { if (!cancelled) setNowWindowSeconds(null); });
    return () => { cancelled = true; };
  }, [venueId, mayReadWindows]);
  const screensLine = useMemo(
    () => presenceLine(live.presence, { nowWindowSeconds, selfUserId: userId }),
    [live.presence, nowWindowSeconds, userId],
  );

  // The tray reloads when the venue changes or something can actually have
  // changed an enquiry — Refresh, a drawer save, a colleague's live change
  // (`enquiryRead`). Not on `data`, which changes on every pan,
  // zoom and refetch: panning a week used to re-read the whole list (T-619).
  useEffect(() => {
    if (venueId === null) return;
    // Aborted on a venue switch, a newer refresh or unmount, so an older
    // response can never land in the tray.
    const controller = new AbortController();
    trayReadsRef.current += 1;
    setEnquiryState((previous) => {
      const sameVenue = previous.venueId === venueId;
      return { venueId, rows: sameVenue ? previous.rows : [], more: sameVenue && previous.more,
        status: enquiryRead.quiet && sameVenue && previous.status === "ready" ? "ready" : "loading", error: null };
    });
    readOpenEnquiries(venueId, controller.signal)
      .then(({ rows, more }) => {
        if (controller.signal.aborted) return;
        setEnquiryState({ venueId, status: "ready", error: null, rows, more });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setEnquiryState((previous) => ({ ...previous, status: "error",
          error: "Enquiries could not be refreshed. Any previously loaded enquiries remain visible." }));
      });
    return () => {
      controller.abort();
    };
  }, [venueId, enquiryRead]);

  useEffect(() => {
    let offsetUsed = clockOffsetMs();
    const tick = (): void => {
      offsetUsed = clockOffsetMs();
      setNowMs(correctedNowMs());
    };
    const timer = window.setInterval(tick, NOW_TICK_MS);
    const unsubscribe = subscribeClock(() => {
      if (Math.abs(clockOffsetMs() - offsetUsed) >= CLOCK_MOVED_MS) tick();
    });
    return () => {
      window.clearInterval(timer);
      unsubscribe();
    };
  }, []);

  // A held write whose own read has settled goes once its range shows a read
  // that first appeared after that. Not a read of another range, nor this
  // range's read from before the write shown again on the way back, nor what
  // is still shown after a read failed. A move still on its way, or one whose
  // read has not settled, stays: a read that lands meanwhile may have set out
  // before it was saved. The same Map when nothing goes: a fresh one would
  // rebuild `entries` (and re-render the board) a second time.
  useEffect(() => {
    if (data === null) return;
    const shownReads = shownReadsRef.current;
    let shownAs = shownReads.numbers.get(data);
    if (shownAs === undefined) {
      shownReads.count += 1;
      shownAs = shownReads.count;
      shownReads.numbers.set(data, shownAs);
    }
    const read = new Set<object>();
    for (const [held, since] of readSinceRef.current) {
      if (since.rangeKey === rangeKey && shownAs > since.shownBefore) read.add(held);
    }
    if (read.size === 0) return;
    for (const held of read) readSinceRef.current.delete(held);
    setOverrides((previous) => withoutHeld(previous, read));
    setSavedCopies((previous) => withoutHeld(previous, read));
  }, [data, rangeKey, readSinceCount]);

  useEffect(() => {
    if (toast === null) return;
    const timer = window.setTimeout(() => {
      setToast(null);
    }, TOAST_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [toast]);

  const setRange = useCallback(
    (nextView: BoardView, nextAnchorMs: number) => {
      const date = msToWallInput(nextAnchorMs).slice(0, 10);
      setSearchParams({ view: nextView, date }, { replace: true });
    },
    [setSearchParams],
  );

  /** A booking as the board holds it: the person's own save from the drawer
   *  and own move stand over a read of it until that read has settled. A
   *  held write stands everywhere until its own read has settled, then on the
   *  range it was asked on alone: any other range's read is newer. */
  const heldCopy = useCallback((entry: CalendarBookingEntry): CalendarBookingEntry => {
    const standsHere = (held: object): boolean => {
      const since = readSinceRef.current.get(held);
      return since === undefined || since.rangeKey === rangeKey;
    };
    const saved = savedCopies.get(entry.id);
    const held = saved === undefined || !standsHere(saved) ? entry : entryAsItStands(entry, saved);
    const override = overrides.get(entry.id);
    return override === undefined || !standsHere(override) ? held : { ...held, ...override };
  }, [overrides, rangeKey, readSinceCount, savedCopies]);

  // This range's read as the board holds it, every booking in it, shown or
  // not: what the board draws, and what speaks for this range's bookings.
  const heldEntries: readonly CalendarEntry[] = useMemo(
    () => (data?.entries ?? []).map((entry) => (entry.entryType === "booking" ? heldCopy(entry) : entry)),
    [data, heldCopy],
  );
  const entries: readonly CalendarEntry[] = useMemo(
    () => filterBoardEntries(heldEntries, { showExited }),
    [heldEntries, showExited],
  );

  const bookingById = useMemo(() => {
    const map = new Map<string, CalendarBookingEntry>();
    for (const entry of entries) {
      if (entry.entryType === "booking") map.set(entry.id, entry);
    }
    return map;
  }, [entries]);

  const rooms = shown?.rooms ?? [];

  // An open changeover sheet says what the board says now, not what it said
  // when it was opened. While the board shows other dates, or has not read
  // these yet, the gap is the one last read, and the sheet says so.
  const gapOpen = gapSheet === null ? null : gapSheet.gap;
  const gapRoomId = gapSheet?.room.id ?? null;
  const gapNow = useMemo(
    () => gapOpen === null || gapRoomId === null ? null
      : gapAsItStands(layoutLane(entries, gapRoomId), shown?.turnaroundRules, gapOpen.id),
    [entries, gapOpen, gapRoomId, shown?.turnaroundRules],
  );
  if (gapSheet !== null && gapNow !== null && !sameGap(gapNow, gapSheet.gap)) setGapSheet({ ...gapSheet, gap: gapNow });
  const gapStanding: GapStanding = gapOpen === null || gapNow !== null ? "shown"
    : rangePending || rangeFailed || shown === null || gapOpen.startMs <= range.fromMs || gapOpen.endMs >= range.toMs ? "elsewhere" : "gone";
  const laneOrder = useMemo(() => rooms.map((room) => room.id), [rooms]);

  // Confirmed bookings a dragged block may not share a room with. One dragged
  // past the range's edge, an evening across midnight on the Day view, meets
  // what lies there too: the neighbours' own reads, which the board reads
  // ahead, hold the next morning. This range's read speaks first: a booking
  // it holds cancelled or provisional is not counted from a neighbour's copy,
  // whether or not released and cancelled bookings are shown.
  const inksByLane = useMemo(() => {
    const map = new Map<string, InkSpan[]>();
    const judged = new Set<string>();
    for (const entry of [...heldEntries, ...ahead.flatMap((read) => read.entries)]) {
      if (entry.entryType !== "booking" || judged.has(entry.id)) continue;
      judged.add(entry.id);
      if (entry.kind !== "ink" || entry.status !== "active") continue;
      const spans = map.get(entry.spaceId) ?? [];
      spans.push({
        id: entry.id,
        startMs: Date.parse(entry.startsAt),
        endMs: Date.parse(entry.endsAt),
        title: entry.title,
      });
      map.set(entry.spaceId, spans);
    }
    return map;
  }, [ahead, heldEntries]);

  const conflictSeverity = useMemo(() => {
    const map = new Map<string, ConflictSeverity>();
    for (const conflict of data?.conflicts.conflicts ?? []) {
      for (const entryId of conflict.entryIds) {
        const existing = map.get(entryId);
        if (existing === undefined || SEVERITY_RANK[conflict.severity] > SEVERITY_RANK[existing]) {
          map.set(entryId, conflict.severity);
        }
      }
    }
    return map;
  }, [data]);

  // With the venue-wide decisions list on the board, a passed decision date
  // is its to show; an older API that sends no list keeps it here.
  const decisionsListed = shown?.decisionsDue !== undefined;
  // The same for next actions (roadmap N3): the venue-wide list carries them.
  const nextActionsListed = shown?.nextActionsDue !== undefined;
  const trayItems = useMemo(
    () => needsAction(entries, nowMs, { decisions: !decisionsListed, nextActions: !nextActionsListed }),
    [decisionsListed, entries, nextActionsListed, nowMs],
  );

  // The room of the booking open in the drawer, so ending the booking can say
  // who stands first after: every hold and confirmed booking the board has
  // read there, and the time that read covers whole. One opened from the
  // decisions list in another week stands where the board has read nothing.
  // Worked out from the copy the drawer holds now: one refused because the
  // booking moved elsewhere holds it where it stands.
  const drawerBooking = drawer !== null && drawer.mode.kind === "edit"
    ? (drawerAsItStands?.id === drawer.mode.booking.id ? drawerAsItStands : drawer.mode.booking)
    : null;
  const drawerStanding = useMemo(
    () => (drawerBooking === null || data === null
      || Date.parse(drawerBooking.startsAt) < range.fromMs || Date.parse(drawerBooking.endsAt) > range.toMs
      ? null : roomStanding(heldEntries, drawerBooking, range)),
    [data, drawerBooking, heldEntries, range],
  );

  // Where a new hold would stand on its ladder (roadmap N3), read only from
  // a range the board has read whole: while one is on its way, nothing is
  // suggested it cannot vouch for.
  const placeOnLadder = useCallback(
    (spaceId: string, startMs: number, endMs: number) =>
      ladderPlace(data?.entries ?? [], data === null ? null : range, spaceId, startMs, endMs),
    [data, range],
  );

  // Go to date (roadmap N3): the words typed, the day they named, whether
  // they could be read, and a weekday said with them that the date does not
  // fall on. The answer comes from the range's own read.
  const [goTo, setGoTo] = useState<GoToState>(GO_TO_CLOSED);
  const goToInputRef = useRef<HTMLInputElement | null>(null);
  const goToButtonRef = useRef<HTMLButtonElement | null>(null);
  const goToHintId = useId();
  // Where focus returns when Go to date closes: the enquiry slip's date it
  // was opened from, else the toolbar's button.
  const goToReturnRef = useRef<HTMLElement | null>(null);
  const openGoTo = useCallback(() => {
    goToReturnRef.current = null;
    setGoTo((previous) => ({ ...previous, open: true }));
    requestAnimationFrame(() => { goToInputRef.current?.focus(); goToInputRef.current?.select(); });
  }, []);
  const closeGoTo = useCallback(() => {
    const opener = goToReturnRef.current;
    goToReturnRef.current = null;
    setGoTo(GO_TO_CLOSED);
    requestAnimationFrame(() => {
      if (opener !== null && opener.isConnected) opener.focus();
      else goToButtonRef.current?.focus();
    });
  }, []);
  const soughtDay = useMemo(
    () => (goTo.sought === null ? null : boardRange(Date.parse(`${goTo.sought}T12:00:00.000Z`), "day")),
    [goTo.sought],
  );
  const soughtAnswer = useMemo(() => {
    if (soughtDay === null || data === null || soughtDay.fromMs < range.fromMs || soughtDay.toMs > range.toMs) return null;
    return {
      day: rangeTitle(soughtDay),
      // The same words the staff header's Find answers a date with.
      rooms: dayAnswer(data.entries, data.rooms, { startMs: soughtDay.fromMs, endMs: soughtDay.toMs }, nowMs),
    };
  }, [data, nowMs, range.fromMs, range.toMs, soughtDay]);
  // An enquiry slip's date (roadmap N3): the board goes there and Go to date
  // answers for it, as if the booker had typed it. Focus moves to the field,
  // which brings the answer into view, and returns to the slip on closing.
  const showDateOnBoard = useCallback((sought: string, typed: string, from: HTMLElement) => {
    goToReturnRef.current = from;
    setGoTo({ open: true, text: typed, sought, unread: false, otherWeekday: null });
    setRange(view, Date.parse(`${sought}T12:00:00.000Z`));
    requestAnimationFrame(() => { goToInputRef.current?.focus(); goToInputRef.current?.select(); });
  }, [setRange, view]);
  // A date found in the staff header's Find arrives as ?goto=YYYY-MM-DD: the
  // board goes there and Go to date answers for it, as for an enquiry slip.
  // The address then keeps the day without goto, so a reload or Back shows
  // the day rather than asking again; anything but a real date is dropped.
  const gotoParam = searchParams.get("goto");
  const linkedBookingId = bookingFromDiarySearch(searchParams);
  useEffect(() => {
    // A link to one booking waits until it is known who follows it.
    if (gotoParam === null || (linkedBookingId !== null && userId === null)) return;
    const today = msToWallInput(correctedNowMs()).slice(0, 10);
    const sought = /^\d{4}-\d{2}-\d{2}$/u.test(gotoParam) ? parseGoToDate(gotoParam, today) : null;
    if (sought === null) {
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous);
        next.delete("goto");
        return next;
      }, { replace: true });
      return;
    }
    // A link to one booking: its drawer opens on that day, and nothing answers
    // for the day itself.
    if (linkedBookingId !== null) {
      setRange(view, Date.parse(`${sought}T12:00:00.000Z`));
      return;
    }
    goToReturnRef.current = null;
    setGoTo({ open: true, text: eventDateLong(sought) ?? sought, sought, unread: false, otherWeekday: null });
    setRange(view, Date.parse(`${sought}T12:00:00.000Z`));
    requestAnimationFrame(() => { goToInputRef.current?.focus(); goToInputRef.current?.select(); });
  }, [gotoParam, linkedBookingId, setRange, setSearchParams, userId, view]);
  const goToNote = goTo.unread
    ? BOARD_COPY.goTo.notADate
    : goTo.otherWeekday === null ? null : BOARD_COPY.goTo.otherWeekday(goTo.otherWeekday.actual, goTo.otherWeekday.said);

  // What a moved booking left on the day it stood on (T-948). Its notice stays
  // until the person is done with it; a press that brings everything along
  // takes it away, with a last word, and focus goes to the booking.
  const leftBehind = useLeftBehind(
    useCallback((bookingId: string, words: string, move: UndoEntry | null) => {
      setToast({ key: Date.now(), message: words, showUndo: move !== null && undoStackRef.current.at(-1) === move });
      focusAfterDrawerRef.current(bookingId);
    }, []),
    refetch,
  );
  const { landed: moveLanded, clear: clearLeftBehind, close: closeLeftBehind } = leftBehind;

  /** Moves a booking from where this board shows it (`seen`): a drag, a
   *  keyboard move or an Undo. One that someone else has moved since the
   *  board last read it is refused and changes nothing (the owner's decision
   *  of 5 December 2026), and the board says so and reads again. */
  const applyMove = useCallback(
    (bookingId: string, title: string, seen: MoveSnapshot, patch: MoveSnapshot, undoEntry: UndoEntry | null) => {
      setPendingMoves((count) => count + 1);
      setOverrides((previous) => new Map(previous).set(bookingId, patch));
      const out = movesOutRef.current.get(bookingId) ?? new Set<{ overlapped: boolean }>();
      const mine = { overlapped: out.size > 0 };
      for (const other of out) other.overlapped = true;
      out.add(mine);
      movesOutRef.current.set(bookingId, out);
      // A move that lands after the board's work stopped being this
      // account's at this venue is not said, offered for Undo, or read for.
      const epoch = boardEpochRef.current;
      // A move the board did not hear the outcome of is asked for once more
      // under the same id: answered with what it did, or done now, never twice.
      const commandId = crypto.randomUUID();
      let left: DayLeftBehind | null | undefined;
      const send = (): Promise<unknown> =>
        updateBookingAsSeen(bookingId, { ...patch, seen: { ...seen } }, undefined, commandId, (told) => { left = told; });
      let askedAgain = false;
      send().catch((caught: unknown) => {
        if (!saveMayHaveLanded(caught)) throw caught;
        askedAgain = true;
        return send();
      })
        .then(() => {
          if (epoch !== boardEpochRef.current) return;
          if (undoEntry !== null) setUndoStack((stack) => pushMove(stack, undoEntry));
          // The notice says where the booking stands and offers Undo, so
          // nothing is said beside it.
          const fromNotice = noticeHoldsFocus();
          if (moveLanded({ bookingId, title, ...patch, stood: seen, undo: undoEntry, back: undoEntry === null }, left)) {
            setToast(null);
          } else {
            setToast(undoEntry === null
              ? { key: Date.now(), message: BOARD_COPY.undo.undone, showUndo: false }
              : { key: Date.now(), message: BOARD_COPY.undo.moved(undoEntry.title), showUndo: true });
            if (fromNotice) focusAfterDrawerRef.current(bookingId);
          }
          // Read again; the move's place stands until this range's read is in.
          const askedOn = rangeKeyRef.current;
          void refetchAndWait().then(() => { readSince(patch, askedOn); });
        })
        .catch((caught: unknown) => {
          // Compare-and-delete (review P1): only roll back the override THIS
          // call wrote — a newer move on the same booking must survive.
          setOverrides((previous) => rollbackOverride(previous, bookingId, patch));
          if (epoch !== boardEpochRef.current) return;
          const movedSince = caught instanceof ApiError && caught.code === BOOKING_CHANGED_SINCE_SEEN;
          const taken = caught instanceof ApiError && caught.code === "INK_SLOT_TAKEN";
          const changedStanding = caught instanceof ApiError
            && (caught.code === "BOOKING_STATE_CHANGED" || caught.code === "BOOKING_NOT_ACTIVE");
          const outcomeUnknown = leavesUnknown(caught, askedAgain);
          // Moved since by someone else, unless this board had another move of
          // the booking out at the same time, which it may have met: that one
          // is said as a move that could not be saved.
          const message = movedSince
            ? (mine.overlapped ? BOARD_COPY.undo.failed : BOARD_COPY.undo.movedSince(title))
            : taken ? BOARD_COPY.undo.slotTaken
              : changedStanding ? BOARD_COPY.undo.changedSince(title) : BOARD_COPY.undo.failed;
          // What nobody knows is for the person who asked, until they dismiss
          // it: they may be looking elsewhere, and nothing else will tell them.
          if (outcomeUnknown) useToastStore.getState().addToast(BOARD_COPY.undo.unheard(title), "error", { stay: true, person: userId });
          else setToast({ key: Date.now(), message, showUndo: false });
          if (taken || changedStanding || movedSince || outcomeUnknown) refetch();
        })
        .finally(() => {
          out.delete(mine);
          if (out.size === 0 && movesOutRef.current.get(bookingId) === out) movesOutRef.current.delete(bookingId);
          setPendingMoves((count) => count - 1);
        });
    },
    [moveLanded, readSince, refetch, refetchAndWait, userId],
  );

  const handleCommit = useCallback(
    (payload: CommitPayload) => {
      const entry = bookingById.get(payload.bookingId);
      // One that has left the board is let go, and said, as soon as it does.
      if (entry === undefined) return;
      // Judged on, and built from, where the board showed the booking when it
      // was lifted: a colleague's move that reached the board during the drag
      // is refused rather than written over, and the booking lands only where
      // it was dropped.
      const before: MoveSnapshot = payload.origin;
      const after: MoveSnapshot = {
        spaceId: payload.patch.spaceId ?? before.spaceId,
        startsAt: payload.patch.startsAt ?? before.startsAt,
        endsAt: payload.patch.endsAt ?? before.endsAt,
      };
      applyMove(payload.bookingId, entry.title, before, after, {
        bookingId: payload.bookingId,
        title: entry.title,
        before,
        after,
        atMs: Date.now(),
      });
    },
    [applyMove, bookingById],
  );

  const handleRejected = useCallback(() => {
    setToast({ key: Date.now(), message: BOARD_COPY.drag.blockedDrop, showUndo: false });
  }, []);

  const handleOutside = useCallback((title: string) => {
    setToast({ key: Date.now(), message: BOARD_COPY.drag.outside(title), showUndo: false });
  }, []);
  const placeWords = (rect: GhostRect): string =>
    placeInWords(rect, (spaceId) => rooms.find((room) => room.id === spaceId)?.name ?? BOARD_COPY.drawer.fields.room, nowMs);

  const openBlock = useCallback(
    (blockId: string) => {
      const booking = bookingById.get(blockId);
      if (booking === undefined) return;
      openDrawer({ kind: "edit", booking });
    },
    [bookingById, openDrawer],
  );

  const drag = useBoardDrag({
    laneOrder,
    inksByLane,
    pxPerHour: PX_PER_HOUR[view],
    writable,
    onCommit: handleCommit,
    onRejected: handleRejected,
    onOutside: handleOutside,
    place: placeWords,
    onOpenBlock: openBlock,
  });
  // A drag, or a move waiting to be confirmed, begun before the board's work
  // stopped being this account's at this venue (boardEpoch) goes with it, and
  // with it what the drag announces.
  const dragUnderway = drag.state.phase !== "idle";
  const dragUnderwayRef = useRef(dragUnderway);
  dragUnderwayRef.current = dragUnderway;
  const cancelDragRef = useRef(drag.cancel);
  cancelDragRef.current = drag.cancel;
  useEffect(() => {
    if (dragUnderwayRef.current) cancelDragRef.current();
  }, [boardEpoch]);

  // Create-in-context (T-619). "New booking" used to seed the first room and
  // the range's first instant — on a week view, Monday in whichever room
  // sorts first. It now seeds the day being looked at (today when today is
  // on the board, else the range's first day); an empty overview square
  // seeds its room and day, and a point on a lane its room and time.
  const days = useMemo(() => dayColumns(range), [range]);
  const seededColumn = days.find((day) => nowMs >= day.startMs && nowMs < day.endMs) ?? days[0];
  const seededDayStartMs = seededColumn?.startMs ?? range.fromMs;
  const seededDayLabel = seededColumn?.label ?? rangeTitle(range);

  /** A DAY was chosen (the toolbar, an overview square, or the lane from
   *  the keyboard): the drawer opens on it at the house's evening window. */
  const openCreateOnDay = useCallback(
    (spaceId: string, dayStartMs: number) => {
      if (userId === null) return;
      openDrawer({ kind: "create", spaceId, dayStartMs, ownerUserId: userId });
    },
    [openDrawer, userId],
  );

  /** An INSTANT was chosen (a point on a lane): the drawer opens at exactly
   *  that time, keeping the default window's length. */
  const openCreateAt = useCallback(
    (spaceId: string, startMs: number) => {
      if (userId === null) return;
      openDrawer({ kind: "create", spaceId, dayStartMs: startMs, ownerUserId: userId, startMs });
    },
    [openDrawer, userId],
  );

  // One object per chosen day, so the memoised lanes keep equal props.
  const boardCreate = useMemo<BoardCreate | undefined>(
    () => (writable
      ? { at: openCreateAt, onDay: openCreateOnDay, day: { startMs: seededDayStartMs, label: seededDayLabel } }
      : undefined),
    [openCreateAt, openCreateOnDay, seededDayLabel, seededDayStartMs, writable],
  );

  const openCreateDrawer = useCallback(() => {
    const firstRoom = rooms[0];
    if (firstRoom === undefined) return;
    openCreateOnDay(firstRoom.id, seededDayStartMs);
  }, [openCreateOnDay, rooms, seededDayStartMs]);

  const openConvertFor = useCallback(
    (enquiry: Enquiry, drop?: { readonly spaceId: string; readonly startMs: number }) => {
      if (userId === null) return;
      openDrawer({
        kind: "convert",
        enquiry: convertSourceOf(enquiry),
        ownerUserId: userId,
        ...(drop === undefined ? {} : { drop }),
      });
    },
    [openDrawer, userId],
  );
  const openConvertDrawer = useCallback(
    (enquiryId: string, drop?: { readonly spaceId: string; readonly startMs: number }) => {
      const enquiry = openEnquiries.find((candidate) => candidate.id === enquiryId);
      if (enquiry !== undefined) openConvertFor(enquiry, drop);
    },
    [openConvertFor, openEnquiries],
  );

  // An enquiry the Enquiries desk sent here to hold a date for (roadmap N6).
  // The address forgets it at once, so a reload or Back never opens a second
  // hold. The enquiry is read afresh, since the tray lists only the newest
  // open ones, and its drawer opens once the board has its rooms.
  const linkedEnquiryId = searchParams.get("enquiry");
  const [enquiryLink, setEnquiryLink] = useState<EnquiryLink | null>(null);
  useEffect(() => {
    if (linkedEnquiryId === null || userId === null) return;
    setEnquiryLink(writable ? { id: linkedEnquiryId, status: "reading" } : null);
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("enquiry");
      return next;
    }, { replace: true });
  }, [linkedEnquiryId, setSearchParams, userId, writable]);
  const readingEnquiryId = enquiryLink?.status === "reading" ? enquiryLink.id : null;
  useEffect(() => {
    if (readingEnquiryId === null || venueId === null) return;
    const controller = new AbortController();
    getEnquiry(readingEnquiryId, controller.signal)
      .then((enquiry) => {
        if (controller.signal.aborted) return;
        const refusal = holdRefusal(enquiry, venueId);
        setEnquiryLink(refusal === null
          ? { id: readingEnquiryId, status: "ready", enquiry }
          : { id: readingEnquiryId, status: "refused", message: refusal, retry: false });
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        const missing = caught instanceof ApiError && (caught.status === 404 || caught.status === 403);
        setEnquiryLink({ id: readingEnquiryId, status: "refused", retry: !missing,
          message: missing ? BOARD_COPY.enquiryLink.notFound : BOARD_COPY.enquiryLink.unread });
      });
    return () => {
      controller.abort();
    };
  }, [readingEnquiryId, venueId]);
  // How long a new hold is kept for (T-1157): asked for with the enquiry, or as
  // the form opens, so that opening the Diary itself asks nothing more.
  const holdRule = useHoldRule(venueId, writable && ((drawer !== null && drawer.mode.kind !== "edit")
    || enquiryLink?.status === "reading" || enquiryLink?.status === "ready"));
  const roomsKnown = shown !== null;
  useEffect(() => {
    if (enquiryLink?.status !== "ready" || !roomsKnown || venueId === null) return;
    setEnquiryLink(null);
    // Checked again as it opens: an enquiry read for another venue than the
    // one the board shows now opens nothing, and names no one here.
    if (enquiryLink.enquiry.venueId !== venueId) return;
    openConvertFor(enquiryLink.enquiry);
  }, [enquiryLink, openConvertFor, roomsKnown, venueId]);

  // A booking a notice or the first screen linked here: `?booking=<id>`,
  // mostly with the day it stood on. The board goes to that day (above), and
  // its drawer opens once the board has read it, with the names the board
  // knows. The address forgets it at once, as it does an enquiry's.
  const [bookingLink, setBookingLink] = useState<BookingLink | null>(null);
  useEffect(() => {
    if (linkedBookingId === null || userId === null) return;
    setBookingLink({ id: linkedBookingId, status: "board" });
    // Going to the day leaves the whole address behind; without one, or with
    // a day that is none, the link is taken out here.
    if (gotoParam !== null && /^\d{4}-\d{2}-\d{2}$/u.test(gotoParam) && parseGoToDate(gotoParam, gotoParam) !== null) return;
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("booking");
      next.delete("goto");
      return next;
    }, { replace: true });
  }, [gotoParam, linkedBookingId, setSearchParams, userId]);
  useEffect(() => {
    if (bookingLink === null || (bookingLink.status !== "board" && bookingLink.status !== "moved")) return;
    // Not before the board stands on the day it was sent to, and has read it.
    if (linkedBookingId !== null || data === null) return;
    if (bookingLink.status === "moved" && (bookingLink.startMs < range.fromMs || bookingLink.startMs >= range.toMs)) return;
    const found = heldEntries.find((entry) => entry.entryType === "booking" && entry.id === bookingLink.id);
    if (found?.entryType === "booking") {
      setBookingLink(null);
      openDrawer({ kind: "edit", booking: found });
      return;
    }
    setBookingLink(bookingLink.status === "board" ? { id: bookingLink.id, status: "reading" }
      : { id: bookingLink.id, status: "refused", message: BOARD_COPY.bookingLink.unread, retry: true });
  }, [bookingLink, data, heldEntries, linkedBookingId, openDrawer, range.fromMs, range.toMs]);
  const readingBookingId = bookingLink?.status === "reading" ? bookingLink.id : null;
  useEffect(() => {
    if (readingBookingId === null || venueId === null) return;
    const controller = new AbortController();
    getBooking(readingBookingId, controller.signal)
      .then((booking) => {
        if (controller.signal.aborted) return;
        if (booking.venueId !== venueId) {
          setBookingLink({ id: readingBookingId, status: "refused", message: BOARD_COPY.bookingLink.otherVenue, retry: false });
          return;
        }
        const startMs = Date.parse(booking.startsAt);
        setBookingLink({ id: readingBookingId, status: "moved", startMs });
        setRange(view, startMs);
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        const missing = caught instanceof ApiError && (caught.status === 404 || caught.status === 403);
        setBookingLink({ id: readingBookingId, status: "refused", retry: !missing,
          message: missing ? BOARD_COPY.bookingLink.notFound : BOARD_COPY.bookingLink.unread });
      });
    return () => { controller.abort(); };
  }, [readingBookingId, setRange, venueId, view]);

  // The first screen's link to the bookings that are ready (T-1116): the panel
  // that lists them, brought into view with focus on it. It stands empty when
  // the last of them has been confirmed since.
  const readyAsked = searchParams.get("ready") === "1";
  const [readyPanelAsked, setReadyPanelAsked] = useState(0);
  const readyPanelRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!readyAsked || !roomsKnown) return;
    setReadyPanelAsked((count) => count + 1);
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete("ready");
      return next;
    }, { replace: true });
  }, [readyAsked, roomsKnown, setSearchParams]);
  useEffect(() => {
    if (readyPanelAsked > 0) readyPanelRef.current?.focus();
  }, [readyPanelAsked]);
  const readyToConfirm = shown?.readyToConfirm;
  const readyIds = useMemo(
    () => (readyToConfirm === undefined ? NONE_READY : new Set(readyToConfirm.bookings.map((booking) => booking.id))),
    [readyToConfirm],
  );

  // --- the unplaced clipboard's drag-on (C1) ------------------------------
  // A slip dragged from the tray follows the pointer as a paper chip; over a
  // room lane it announces the snapped pencil time, and release opens the
  // SAME convert drawer, prefilled — the drawer keeps every rule (hold
  // hygiene, kinds, validation). Escape or releasing off-lane cancels.
  // The chip tracks the cursor itself (EnquiryDragGhost); page state holds
  // only the drop target, so the board re-renders when the target changes,
  // not on every pointermove.
  const [enquiryDrag, setEnquiryDrag] = useState<{
    readonly enquiryId: string;
    readonly name: string;
    readonly originX: number;
    readonly originY: number;
    readonly laneId: string | null;
    readonly startMs: number | null;
  } | null>(null);

  // The board's own work belongs to this account at this venue while the
  // server lets it read the diary. When that changes under the open page
  // (another venue, another account, a refusal), nothing begun or said there
  // stays: the drawer and the changeover sheet close, a notice naming a
  // booking and its Undo go, as do the board's Undo history, an enquiry being
  // dragged and one waiting for the rooms to open a drawer. A drag or a move
  // waiting to be confirmed is cancelled as soon as the change is drawn.
  // Decided while rendering, so none of it is ever drawn for the other venue.
  const boardOwner = refused === null ? `${userId ?? ""}|${venueId ?? ""}` : null;
  const [boardOwnerShown, setBoardOwnerShown] = useState(boardOwner);
  if (boardOwnerShown !== boardOwner) {
    setBoardOwnerShown(boardOwner);
    setBoardEpoch((epoch) => epoch + 1);
    setDrawer(null);
    setGapSheet(null);
    setDrawerAsItStands(null);
    setToast(null);
    setUndoStack([]);
    clearLeftBehind();
    setEnquiryDrag(null);
    setEnquiryLink(null);
    setBookingLink(null);
    // A place drawn ahead of a read that will never be waited for now.
    setOverrides(new Map());
  }

  // Lifting a slip (T-619). A pointerdown used to call preventDefault() and
  // lift at once, which on a phone cancels the browser's scroll before it
  // starts: every attempt to push the tray up picked a slip off it instead.
  // A finger now scrolls and a deliberate long press lifts; a mouse, which
  // has no scroll gesture to steal, still lifts on press. Text selection is
  // suppressed in CSS. A non-passive touchmove listener, registered at
  // pointerdown, holds the page still once the slip is lifted — a
  // touch-action change at lift time cannot (lib/touch-scroll.ts). A press
  // that stopped the tray gliding is the tray's, and lifts nothing.
  const longPressRef = useRef<{ timer: number; x: number; y: number } | null>(null);
  /** Synchronous mirror of "a slip is lifted": the touchmove listener fires
   *  far more often than React renders and must read this instant's truth. */
  const slipLiftedRef = useRef(false);
  const slipScrollHoldRef = useRef<ScrollHold | null>(null);

  const endSlipPress = useCallback(() => {
    if (longPressRef.current !== null) {
      window.clearTimeout(longPressRef.current.timer);
      longPressRef.current = null;
    }
    slipScrollHoldRef.current?.release();
    slipScrollHoldRef.current = null;
  }, []);

  // While slips can be lifted, every touch stays holdable from its first
  // event, which WebKit decides at touchstart (lib/touch-scroll.ts).
  useEffect(() => (writable ? keepTouchesHoldable() : undefined), [writable]);

  const liftSlip = useCallback((enquiry: TrayEnquiry, x: number, y: number) => {
    slipLiftedRef.current = true;
    setEnquiryDrag({ enquiryId: enquiry.id, name: enquiry.name, originX: x, originY: y, laneId: null, startMs: null });
  }, []);

  const beginEnquiryDrag = useCallback(
    (enquiry: TrayEnquiry, event: React.PointerEvent<HTMLElement>) => {
      if (!writable) return;
      const { clientX, clientY } = event;
      // Only a real finger or pen waits for the press to ripen; anything else
      // (a mouse, or a synthetic event with no pointerType) lifts at once.
      if (event.pointerType !== "touch" && event.pointerType !== "pen") {
        liftSlip(enquiry, clientX, clientY);
        return;
      }
      endSlipPress();
      // Before the press ripens, deliberately: a listener added at the lift
      // may never be consulted for a gesture already under way.
      const scrollHold = holdScrollWhileLifted(() => slipLiftedRef.current);
      slipScrollHoldRef.current = scrollHold;
      longPressRef.current = {
        x: clientX,
        y: clientY,
        timer: window.setTimeout(() => {
          longPressRef.current = null;
          // A press that landed on the tray still gliding from a flick only
          // stopped it; the browser will not let the page hold that touch.
          if (!scrollHold.holdable()) {
            endSlipPress();
            return;
          }
          liftSlip(enquiry, clientX, clientY);
        }, LONG_PRESS_MS),
      };
    },
    [endSlipPress, liftSlip, writable],
  );

  /** A finger that travelled while the press was ripening was scrolling. */
  const moveEnquiryPress = useCallback((event: React.PointerEvent<HTMLElement>) => {
    const press = longPressRef.current;
    if (press === null) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > LONG_PRESS_SLOP_PX) {
      window.clearTimeout(press.timer);
      longPressRef.current = null;
    }
  }, []);

  useEffect(() => endSlipPress, [endSlipPress]);

  const enquiryDragActive = enquiryDrag !== null;
  // True is set synchronously in liftSlip, because the touchmove listener
  // must not miss the instant of the lift; false can follow the render — one
  // extra held touchmove after a drop costs nothing.
  useEffect(() => {
    slipLiftedRef.current = enquiryDragActive;
    if (!enquiryDragActive) endSlipPress();
  }, [enquiryDragActive, endSlipPress]);
  const presentationKey = `${String(range.fromMs)}:${String(range.toMs)}:${showingOverview ? "overview" : "timeline"}`;
  // A booking being carried, or asked about, that this board no longer shows:
  // a colleague ended it, or moved it to other dates. Its block has gone, and
  // would never hear it let go, so the move ends here and is said. So it is
  // where ended bookings are shown: the block of one that has ended is drawn
  // still, and hears only a press. Not when the board itself went, to other
  // dates or another venue: that was no change to the booking.
  const carried = drag.state.phase === "idle" || data === null ? null : drag.state.context;
  const carriedNow = carried === null ? undefined : bookingById.get(carried.blockId);
  const carriedTitle = carried === null || carriedNow?.status === "active" ? null : carried.title;
  const carriedStillDrawn = carriedNow !== undefined;
  const boardShown = `${String(boardEpoch)}:${presentationKey}`;
  const dragPresentationRef = useRef(boardShown);
  useEffect(() => {
    if (dragPresentationRef.current !== boardShown) {
      dragPresentationRef.current = boardShown;
      drag.cancel();
      setEnquiryDrag(null);
    } else if (carriedTitle !== null) {
      drag.cancel();
      const words = carriedStillDrawn ? BOARD_COPY.drag.ended : BOARD_COPY.drag.gone;
      setToast({ key: Date.now(), message: words(carriedTitle), showUndo: false });
      handBack(() => { (newBookingRef.current ?? goToButtonRef.current)?.focus({ preventScroll: true }); });
    }
  }, [boardShown, carriedStillDrawn, carriedTitle, drag.cancel, handBack]);
  useEffect(() => {
    if (!enquiryDragActive) return;
    const HOUR = 3_600_000;
    const pxPerHour = PX_PER_HOUR[range.view];
    const onMove = (event: PointerEvent): void => {
      const lane = laneAt(event.clientX, event.clientY);
      let laneId: string | null = null;
      let startMs: number | null = null;
      if (lane !== null) {
        laneId = lane.spaceId;
        const rect = lane.element.getBoundingClientRect();
        const rawMs = range.fromMs + ((event.clientX - rect.left) / pxPerHour) * HOUR;
        const snapped = snapMs(rawMs, 15);
        startMs = Math.min(Math.max(snapped, range.fromMs), range.toMs - 15 * 60_000);
      }
      setEnquiryDrag((current) =>
        current === null || (current.laneId === laneId && current.startMs === startMs)
          ? current
          : { ...current, laneId, startMs },
      );
    };
    const onUp = (): void => {
      setEnquiryDrag((current) => {
        if (current !== null && current.laneId !== null && current.startMs !== null) {
          openConvertDrawer(current.enquiryId, {
            spaceId: current.laneId,
            startMs: current.startMs,
          });
        }
        return null;
      });
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setEnquiryDrag(null);
    };
    // The browser took the gesture back: nobody let the slip go on a room.
    const onCancel = (): void => { setEnquiryDrag(null); };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey);
    };
  }, [enquiryDragActive, openConvertDrawer, range.fromMs, range.toMs, range.view]);

  const onDrawerSaved = useCallback(
    (nonce: number, epoch: number, message: string, stood: CalendarBookingEntry | null, saved?: Booking, staysOpenOver?: CalendarBookingEntry, left?: DayLeftBehind | null) => {
      // Opened before the board's work stopped being this account's at this
      // venue: nothing of it is applied here.
      if (epoch !== boardEpochRef.current) return;
      // A booking moved from the drawer outdates this board's Undo of its
      // earlier moves: Undo would meet the person's own change as one made
      // elsewhere.
      if (saved !== undefined) {
        setUndoStack((stack) => afterSavedInDrawer(stack, saved));
        setSavedCopies((previous) => new Map(previous).set(saved.id, saved));
        // A move of it this board already had answered is behind this save,
        // which is what now stands; one still on its way may land after it.
        if (!movesOutRef.current.has(saved.id)) setOverrides((previous) => withoutBooking(previous, saved.id));
      }
      // Only the drawer that saved closes. The drawer is not modal: while its
      // save was on its way the person may have opened another booking, or a
      // new one, and that drawer keeps what was typed in it. One with a next
      // step still asked in it stays open over the booking as saved.
      if (staysOpenOver === undefined) {
        setDrawer((current) => (current?.nonce === nonce ? null : current));
        if (drawerNonceRef.current === nonce) focusAfterDrawerRef.current(saved?.id ?? null);
      } else if (drawerNonceRef.current === nonce) setDrawerAsItStands(staysOpenOver);
      // The notice of what was left behind waits while a drawer is open, so a
      // save that leaves the drawer open is said by itself as well.
      const told = saved !== undefined
        && moveLanded({ bookingId: saved.id, title: saved.title, startsAt: saved.startsAt, endsAt: saved.endsAt, stood }, left);
      setToast(told && staysOpenOver === undefined ? null : { key: Date.now(), message, showUndo: false });
      // Read again; the booking as saved stands until this range's read is in.
      const askedOn = rangeKeyRef.current;
      void refetchAndWait().then(() => { if (saved !== undefined) readSince(saved, askedOn); });
      // A save is the moment an enquiry's standing can have moved (a
      // conversion, a lifecycle step), so the tray reloads here (T-619).
      readTray("quietly");
    },
    [moveLanded, readSince, readTray, refetchAndWait],
  );

  const undo = useCallback(() => {
    const { entry, stack } = popMove(undoStack);
    if (entry === null) return;
    setUndoStack(stack);
    setToast(null);
    // From where this board's own move left it: one moved since by someone
    // else stays where they put it.
    applyMove(entry.bookingId, entry.title, entry.after, entry.before, null);
  }, [applyMove, undoStack]);

  const cancelTimelineDrag = drag.cancel;
  const showTimeline = useCallback((on: boolean) => {
    cancelTimelineDrag();
    setEnquiryDrag(null);
    setTimeline(on);
  }, [cancelTimelineDrag]);

  const drawerOpen = drawer !== null;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      const target = event.target;
      // While a modal is over the board (the header's Find among them) no key
      // reaches the board behind it, wherever focus is, even on the page itself.
      if (document.querySelector('[aria-modal="true"]') !== null) return;
      // Text-entry surfaces own their keystrokes; a focused checkbox still
      // gets t/d/w/f.
      if (target instanceof HTMLTextAreaElement) return;
      if (target instanceof HTMLElement && target.isContentEditable) return;
      if (
        target instanceof HTMLInputElement &&
        target.type !== "checkbox" &&
        target.type !== "radio" &&
        target.type !== "button"
      ) {
        return;
      }
      // A <select> owns its letters: "d" in the Room list is type-ahead, and
      // taking it to re-range the board loses the keystroke (T-619).
      if (target instanceof HTMLSelectElement) return;
      // While the drawer is open it is the surface being worked on: single
      // letters do not reach past it. Ctrl/Cmd-Z still does — undo is the
      // board's history, which a drawer never writes to.
      if (drawerOpen && !event.ctrlKey && !event.metaKey) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undo();
        return;
      }
      // Ctrl/Cmd-K is the staff header's Find, which brings the board's own
      // findings with it (findSource below).
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // A dialog over the board takes the letters; none reach behind it.
      // Find's own field holds the keys while it is open (inputs return above).
      if (welcomeOpen) return;
      if (drag.state.phase !== "idle") return;
      if (event.key === "t") setRange(view, correctedNowMs());
      else if (event.key === "d") setRange("day", anchorMs);
      else if (event.key === "w") setRange("week", anchorMs);
      else if (event.key === "f") setRange("2w", anchorMs);
      else if (event.key === "[") setRange(view, shiftRange(range, -1).fromMs + 12 * 3_600_000);
      else if (event.key === "]") setRange(view, shiftRange(range, 1).fromMs + 12 * 3_600_000);
      else if (event.key === "g") {
        // Held back, or the letter would land in the field it opens.
        event.preventDefault();
        openGoTo();
      } else if (event.key === "o" && view !== "day") showTimeline(!timeline);
      else if (event.key === "n" && writable) {
        event.preventDefault();
        openCreateDrawer();
      } else if (event.key === "?") {
        event.preventDefault();
        setWelcomeOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [anchorMs, drag.state.phase, drawerOpen, openCreateDrawer, openGoTo, range, setRange, showTimeline, timeline, undo, view, welcomeOpen, writable]);

  /** Scrolls a booking's block, or an event's phase in a room it has not
   *  booked, into view and focuses it; false when the board is not showing
   *  it. */
  const focusEntry = useCallback((entryId: string): boolean => {
    const element = document.getElementById(`diary-block-${entryId}`)
      ?? document.querySelector<HTMLElement>(`[data-diary-phase="${CSS.escape(entryId)}"]`);
    if (element === null) return false;
    element.scrollIntoView({ block: "nearest", inline: "center" });
    element.focus({ preventScroll: true });
    return true;
  }, []);

  /** A conflict names two entries, and the board may show only the second
   *  (a phase drawn inside its own booking, one hidden by the view): the first
   *  it shows is brought into view, or the room they are in. */
  const showConflict = (conflict: CalendarConflict): void => {
    if (conflict.entryIds.some((entryId) => focusEntry(entryId))) return;
    roomOnBoard(conflict.spaceId)?.scrollIntoView({ block: "center", inline: "nearest" });
  };

  /** Focus after the drawer has gone: to the booking on the board; to
   *  whatever opened the drawer, for a booking the board is not showing (one
   *  opened from the decisions list in another week); and where that has gone
   *  too, to New booking or Go to date, which are always there. */
  const focusAfterDrawer = useCallback((bookingId: string | null): void => {
    const opener = drawerReturnFocusRef.current;
    handBack(() => {
      if (bookingId !== null && focusEntry(bookingId)) return;
      const back = opener !== null && opener.isConnected && opener !== document.body ? opener : newBookingRef.current ?? goToButtonRef.current;
      back?.focus({ preventScroll: true });
    });
  }, [focusEntry, handBack]);
  useLayoutEffect(() => { focusAfterDrawerRef.current = focusAfterDrawer; }, [focusAfterDrawer]);

  /** The question about a confirmed booking's move goes with its answer, and
   *  focus goes back to the booking it was asked of. */
  const answerMove = (answer: () => void): void => {
    const asked = drag.activeBlockId;
    answer();
    if (asked !== null) handBack(() => { focusEntry(asked); });
  };

  // --- Find (Ctrl/Cmd-K, the staff header's) --------------------------------
  // The board adds what it holds in memory: its rooms, the bookings it has
  // read and the open enquiries (lib/board-palette.ts). The source keeps one
  // identity for the page's life and reads the latest board through a ref, so
  // handing it to the header re-renders neither, and typing in Find renders
  // Find alone, never this page or its overview.
  const pickFound = useCallback(
    (kind: PaletteResult["kind"], id: string) => {
      if (kind === "booking") {
        focusEntry(id);
        return;
      }
      if (kind === "room") {
        roomOnBoard(id)?.scrollIntoView({ block: "center", inline: "nearest" });
        return;
      }
      if (writable) openConvertDrawer(id);
    },
    [focusEntry, openConvertDrawer, writable],
  );
  // Find offers only what picking can open: the rooms and the bookings the
  // board shows (a released or cancelled one only while those are shown), and
  // the open enquiries only to those who may hold a date for one.
  const calendarForFind = useMemo(() => (data === null ? null : { rooms: data.rooms, entries }), [data, entries]);
  const enquiriesForFind = writable ? openEnquiries : NO_ENQUIRIES;
  const boardForFind = useRef({ calendar: calendarForFind, enquiries: enquiriesForFind, pick: pickFound });
  const findListeners = useRef(new Set<() => void>());
  useLayoutEffect(() => { boardForFind.current = { calendar: calendarForFind, enquiries: enquiriesForFind, pick: pickFound }; });
  // An open Find reads the board again when what it offers changes (a week
  // still loading when Find opened, a live change).
  useEffect(() => { for (const listener of findListeners.current) listener(); }, [calendarForFind, enquiriesForFind]);
  const [findSource] = useState<FindSource>(() => ({
    label: BOARD_COPY.palette.label,
    find: (query) => findPaletteResults(query, boardForFind.current.calendar, boardForFind.current.enquiries, correctedNowMs())
      // A room is offered only where the board draws it (the phone's agenda
      // has no room rows to bring into view).
      .filter((result) => result.kind !== "room" || roomOnBoard(result.id) !== null)
      .map((result) => ({
        id: `${result.kind}:${result.id}`, title: result.label, detail: result.detail, kind: BOARD_COPY.palette.kinds[result.kind],
      })),
    pick: (found) => {
      const split = found.indexOf(":");
      const kind = found.slice(0, split);
      if (split < 0 || (kind !== "room" && kind !== "booking" && kind !== "enquiry")) return;
      boardForFind.current.pick(kind, found.slice(split + 1));
    },
    subscribe: (listener) => {
      findListeners.current.add(listener);
      return () => { findListeners.current.delete(listener); };
    },
  }));

  // Stable identities, so the memoised overview skips page renders that do
  // not change what it shows (toasts, presence, refresh status, enquiries).
  // The side lists (decisions due, next actions, contested dates) list the
  // read's own copies: the drawer opens the booking as the board holds it, so
  // the person's own save or move still on its way is never met as a change
  // made elsewhere.
  const asTheBoardHasIt = useRef((entry: CalendarBookingEntry): CalendarBookingEntry => entry);
  useLayoutEffect(() => { asTheBoardHasIt.current = (entry) => bookingById.get(entry.id) ?? heldCopy(entry); });
  const openBookingFromOverview = useCallback(
    (entry: CalendarBookingEntry) => {
      openDrawer({ kind: "edit", booking: asTheBoardHasIt.current(entry) });
    },
    [openDrawer],
  );
  const cancelBoardDrag = drag.cancel;
  const openDayFromOverview = useCallback(
    (startMs: number) => {
      cancelBoardDrag();
      setEnquiryDrag(null);
      setRange("day", startMs);
    },
    [cancelBoardDrag, setRange],
  );


  // A venue's own account not connected to it yet is told so, as on every
  // dashboard view; anyone else with no venue keeps the Diary's own line.
  if (user !== null && venueId === null) {
    return awaitsVenue(user) ? (
      <DashboardLayout mainLabel={BOARD_COPY.title} surface="rota">
        <VenueNotConnected title={BOARD_COPY.title} consequence="there is no diary to show" />
      </DashboardLayout>
    ) : (
      <DashboardLayout mainLabel={BOARD_COPY.title}>
        <div className="diary-page">
          <div className="diary-notice">{BOARD_COPY.noVenue}</div>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout mainLabel={BOARD_COPY.title} findSource={findSource}>
      {/* The board wears the app shell now, so the nav rail, the account block
          and sign-out follow you here. This is a <div>, not a <main> — the
          shell owns the single <main> a page is allowed. */}
      <div className="diary-page">
      <header className="diary-header">
        <div className="diary-heading">
          <h1 className="diary-title">{BOARD_COPY.title}</h1>
          {/* New booking keeps one place, whatever the toolbar holds (roadmap N3). */}
          <div className="diary-heading-actions">
            {/* The count is OTHER people (T-619): alone on the board it read
                "Live · 1" and sent a coordinator looking for a colleague who
                was not there. The tooltip already excluded you. */}
            {live.connected ? (
              <span className="diary-live is-connected" title={BOARD_COPY.presence.here(othersPresent.map((person) => person.name))}>
                {BOARD_COPY.presence.live}
                {othersPresent.length > 0 ? ` · ${String(othersPresent.length)}` : ""}
              </span>
            ) : (
              <span className="diary-live">
                <ActivityIndicator size={16} />
                {live.dropped ? BOARD_COPY.presence.offline : BOARD_COPY.presence.connecting}
              </span>
            )}
            {/* Which screens are on beyond this one (S7, D8): the wall, the
                hallkeepers' phones, and when none is, how soon the duty
                admin is told. Only while the socket is up: a line about
                screens cannot be trusted from a stale list. */}
            {live.connected && (
              <span className="diary-screens" role="status" title={BOARD_COPY.presence.screensTitle}>
                {screensLine}
              </span>
            )}
            {writable ? (
              <button ref={newBookingRef} type="button" className="diary-button is-primary" aria-keyshortcuts="N"
                title={BOARD_COPY.withKey(BOARD_COPY.drawer.createTitle, "N")} onClick={openCreateDrawer}>
                {BOARD_COPY.drawer.createTitle}
              </button>
            ) : <span className="diary-readonly">{BOARD_COPY.readOnly}</span>}
          </div>
        </div>
        {/* Where the board looks, then how it is shown (roadmap N3). */}
        <div className="diary-controls">
          <div className="diary-controls-where">
            <div className="diary-range-nav" role="group" aria-label="Range">
              <button
                type="button"
                className="diary-button is-icon"
                aria-label={BOARD_COPY.previous}
                aria-keyshortcuts="["
                title={BOARD_COPY.withKey(BOARD_COPY.previous, "[")}
                onClick={() => {
                  const previous = shiftRange(range, -1);
                  setRange(view, previous.fromMs + 12 * 3_600_000);
                }}
              >
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="diary-button"
                aria-keyshortcuts="T"
                title={BOARD_COPY.withKey(BOARD_COPY.today, "T")}
                onClick={() => {
                  setRange(view, correctedNowMs());
                }}
              >
                {BOARD_COPY.today}
              </button>
              <button
                type="button"
                className="diary-button is-icon"
                aria-label={BOARD_COPY.next}
                aria-keyshortcuts="]"
                title={BOARD_COPY.withKey(BOARD_COPY.next, "]")}
                onClick={() => {
                  const next = shiftRange(range, 1);
                  setRange(view, next.fromMs + 12 * 3_600_000);
                }}
              >
                <ChevronRight size={18} aria-hidden="true" />
              </button>
              <button
                ref={goToButtonRef}
                type="button"
                className="diary-button"
                aria-expanded={goTo.open}
                aria-keyshortcuts="G"
                title={BOARD_COPY.withKey(BOARD_COPY.goTo.open, "G")}
                onClick={() => { if (goTo.open) closeGoTo(); else openGoTo(); }}
              >
                {BOARD_COPY.goTo.open}
              </button>
            </div>
            <span className="diary-range-title">{rangeTitle(range)}</span>
          </div>
          <div className="diary-controls-how">
            <div className="diary-view-switch" role="group" aria-label="Zoom">
              {VIEWS.map((candidate) => (
                <button
                  key={candidate}
                  type="button"
                  className={`diary-button${candidate === view ? " is-active" : ""}`}
                  aria-pressed={candidate === view}
                  aria-keyshortcuts={VIEW_KEYS[candidate]}
                  title={BOARD_COPY.withKey(BOARD_COPY.views[candidate], VIEW_KEYS[candidate])}
                  onClick={() => {
                    setRange(candidate, anchorMs);
                  }}
                >
                  {BOARD_COPY.views[candidate]}
                </button>
              ))}
            </div>
            {view !== "day" ? <div className="diary-view-switch" role="group" aria-label="Board presentation">
              <button type="button" className={`diary-button${!timeline ? " is-active" : ""}`} aria-pressed={!timeline}
                aria-keyshortcuts="O" title={BOARD_COPY.withKey("Overview", "O")}
                onClick={() => { showTimeline(false); }}>Overview</button>
              <button type="button" className={`diary-button${timeline ? " is-active" : ""}`} aria-pressed={timeline}
                aria-keyshortcuts="O" title={BOARD_COPY.withKey("Timeline", "O")}
                onClick={() => { showTimeline(true); }}>Timeline</button>
            </div> : null}
            {/* Refresh means the whole board, tray included: the one explicit
                re-read now that panning no longer drags the enquiries along. */}
            <ViewMenu
              showExited={showExited}
              onShowExited={setShowExited}
              onRefresh={() => {
                refetch();
                readTray("asked");
              }}
              onHowItWorks={() => { setWelcomeOpen(true); }}
            />
          </div>
        </div>
        {goTo.open ? (
          <form
            className="diary-goto"
            role="search"
            aria-label={BOARD_COPY.goTo.label}
            onSubmit={(event) => {
              event.preventDefault();
              const today = msToWallInput(correctedNowMs()).slice(0, 10);
              const sought = parseGoToDate(goTo.text, today);
              if (sought === null) {
                setGoTo((previous) => ({ ...previous, sought: null, unread: true, otherWeekday: null }));
                return;
              }
              const said = saidWeekday(goTo.text);
              const actual = new Date(`${sought}T12:00:00.000Z`).getUTCDay();
              const otherWeekday = said === null || said === actual ? null : { said, actual };
              setGoTo((previous) => ({ ...previous, sought, unread: false, otherWeekday }));
              setRange(view, Date.parse(`${sought}T12:00:00.000Z`));
            }}
          >
            <label className="diary-goto-field">
              <span>{BOARD_COPY.goTo.label}</span>
              <input
                ref={goToInputRef}
                type="text"
                value={goTo.text}
                placeholder="5 Jun 27"
                autoComplete="off"
                aria-invalid={goTo.unread}
                aria-describedby={goToHintId}
                onChange={(event) => { const text = event.target.value; setGoTo((previous) => ({ ...previous, text, unread: false, otherWeekday: null })); }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    closeGoTo();
                  }
                }}
              />
            </label>
            <button type="submit" className="diary-button is-primary">{BOARD_COPY.goTo.go}</button>
            <button type="button" className="diary-button" onClick={closeGoTo}>{BOARD_COPY.goTo.close}</button>
            {/* A note replaces the hint as a new element, so it is announced. */}
            {goToNote === null
              ? <p key="hint" id={goToHintId} className="diary-goto-hint">{BOARD_COPY.goTo.hint}</p>
              : <p key={goToNote} id={goToHintId} className="diary-goto-error" role="alert">{goToNote}</p>}
            {/* Announced once the range's own read can answer it. */}
            <div className="diary-goto-answer" role="status">
              {soughtAnswer === null ? null : (
                <>
                  <p className="diary-goto-day">{soughtAnswer.day}</p>
                  <dl className="diary-goto-rooms">
                    {soughtAnswer.rooms.map((room) => (
                      <div key={room.id} className="diary-goto-room">
                        <dt>{room.name}</dt>
                        {room.lines.map((roomLine) => <dd key={roomLine.key}>{roomLine.text}</dd>)}
                      </div>
                    ))}
                  </dl>
                </>
              )}
            </div>
          </form>
        ) : null}
        <div className="diary-header-foot">
          <ul className="diary-legend" aria-label="Legend">
            <li className="diary-legend-item is-ink">{BOARD_COPY.legend.ink}</li>
            <li className="diary-legend-item is-hold">{BOARD_COPY.legend.hold}</li>
            <li className="diary-legend-item is-prospect">{BOARD_COPY.legend.prospect}</li>
            <li className="diary-legend-item is-internal_block">{BOARD_COPY.legend.internal_block}</li>
            <li className="diary-legend-item is-viewing">{BOARD_COPY.legend.viewing}</li>
            <li className="diary-legend-item is-phase">{BOARD_COPY.legend.phase}</li>
          </ul>
          {/* One fixed place for what the board is doing, so a refresh or a
              save never pushes the board down (roadmap N3). */}
          <div className="diary-status-slot">
            {rangePending ? <ActivityStatus>{BOARD_COPY.opening(rangeTitle(range))}</ActivityStatus> : null}
            {isRefreshing ? <ActivityStatus>{BOARD_COPY.refreshing}</ActivityStatus> : null}
            {pendingMoves > 0 ? <ActivityStatus>Saving booking moves…</ActivityStatus> : null}
            {enquiryLink !== null && enquiryLink.status !== "refused"
              ? <ActivityStatus>{BOARD_COPY.enquiryLink.opening}</ActivityStatus> : null}
            {enquiryLink?.status === "refused" ? (
              <p className="diary-status-notice" role="status">
                {enquiryLink.message}
                {enquiryLink.retry ? (
                  <button type="button" className="diary-status-retry"
                    onClick={() => { setEnquiryLink({ id: enquiryLink.id, status: "reading" }); }}>
                    {BOARD_COPY.retry}
                  </button>
                ) : null}
                <button type="button" className="diary-status-retry" onClick={() => { setEnquiryLink(null); }}>
                  {BOARD_COPY.enquiryLink.dismiss}
                </button>
              </p>
            ) : null}
            {bookingLink !== null && bookingLink.status !== "refused"
              ? <ActivityStatus>{BOARD_COPY.bookingLink.opening}</ActivityStatus> : null}
            {bookingLink?.status === "refused" ? (
              <p className="diary-status-notice" role="status">
                {bookingLink.message}
                {bookingLink.retry ? (
                  <button type="button" className="diary-status-retry"
                    onClick={() => { refetch(); setBookingLink({ id: bookingLink.id, status: "reading" }); }}>
                    {BOARD_COPY.retry}
                  </button>
                ) : null}
                <button type="button" className="diary-status-retry" onClick={() => { setBookingLink(null); }}>
                  {BOARD_COPY.enquiryLink.dismiss}
                </button>
              </p>
            ) : null}
            {refreshFailedAtMs !== null ? (
              <p className="diary-status-notice" role="status">
                {BOARD_COPY.refreshFailed(formatWallTime(correctedNowMs(refreshFailedAtMs)),
                  readAtMs === null ? null : formatWallTime(correctedNowMs(readAtMs)))}
                <button type="button" className="diary-status-retry" onClick={refetch}>{BOARD_COPY.retry}</button>
              </p>
            ) : null}
          </div>
        </div>
      </header>

      {shown === null && status === "error" ? (
        <div className="diary-notice is-error" role="alert">
          <p>{BOARD_COPY.errorTitle}</p>
          {error !== null ? <p className="diary-notice-detail">{refused === 403 ? BOARD_COPY.accessRefused : error}</p> : null}
          <button type="button" className="diary-button" onClick={refetch}>
            {BOARD_COPY.retry}
          </button>
        </div>
      ) : shown === null ? (
        <div className="diary-notice"><ActivityStatus variant="panel">{BOARD_COPY.loading}</ActivityStatus></div>
      ) : (
        <div className="diary-layout">
          {/* A range that could not be read says so where its bookings would
              be; the rooms' side of the page stays. */}
          {rangeFailed ? (
            <div className="diary-notice is-error diary-range-error" role="alert">
              <p>{BOARD_COPY.rangeError(rangeTitle(range))}</p>
              {error !== null ? <p className="diary-notice-detail">{error}</p> : null}
              <button type="button" className="diary-button" onClick={refetch}>
                {BOARD_COPY.retry}
              </button>
            </div>
          ) : showingOverview ? (narrow ? <BoardAgenda rooms={rooms} entries={entries} range={range} nowMs={nowMs}
            conflictSeverity={conflictSeverity} onOpenBooking={openBookingFromOverview} pending={rangePending}
            soughtDayMs={soughtDay?.fromMs ?? null} readyIds={readyIds}
            onOpenDay={openDayFromOverview} onCreateOnDay={writable && !rangePending ? openCreateOnDay : undefined} /> : <BoardOverview venueSlug={shown.venueSlug} rooms={rooms} entries={entries} range={range} nowMs={nowMs}
            conflictSeverity={conflictSeverity} onOpenBooking={openBookingFromOverview} pending={rangePending}
            soughtDayMs={soughtDay?.fromMs ?? null} readyIds={readyIds}
            onOpenDay={openDayFromOverview} onCreateOnDay={writable && !rangePending ? openCreateOnDay : undefined} />) : <BoardGrid
            rooms={rooms}
            entries={entries}
            range={range}
            pxPerHour={PX_PER_HOUR[view]}
            conflictSeverity={conflictSeverity}
            drag={drag}
            writable={writable}
            nowMs={nowMs}
            onOpenBlock={openBlock}
            create={rangePending ? undefined : boardCreate}
            pending={rangePending}
            turnaroundRules={shown.turnaroundRules}
            venueSlug={shown.venueSlug}
            onOpenGap={venueId === null ? undefined : openGap}
            readyIds={readyIds}
          />}
          <aside className="diary-side">
            {readyToConfirm === undefined || (readyToConfirm.total === 0 && readyPanelAsked === 0) ? null : (
              <ReadyToConfirmPanel
                ready={readyToConfirm}
                rooms={rooms}
                nowMs={nowMs}
                onOpen={openBookingFromOverview}
                panelRef={readyPanelRef}
              />
            )}
            {shown.decisionsDue === undefined ? null : (
              <DecisionsDuePanel
                decisions={shown.decisionsDue}
                rooms={rooms}
                nowMs={nowMs}
                onOpen={openBookingFromOverview}
              />
            )}
            <HoldingTray
              items={trayItems}
              itemsPending={data === null}
              onFocusEntry={focusEntry}
              nextActions={shown.nextActionsDue}
              rooms={rooms}
              nowMs={nowMs}
              onOpenBooking={openBookingFromOverview}
              enquiries={openEnquiries.map((enquiry) => ({
                id: enquiry.id,
                name: enquiry.name,
                eventType: enquiry.eventType,
                estimatedGuests: enquiry.estimatedGuests,
                preferredDate: enquiry.preferredDate,
              }))}
              enquiriesLoading={enquiriesLoading}
              enquiriesMore={moreEnquiries}
              enquiryError={enquiryError}
              onRetryEnquiries={() => { readTray("asked"); }}
              canConvert={writable}
              onConvertEnquiry={openConvertDrawer}
              onShowDate={showDateOnBoard}
              onBeginEnquiryDrag={writable && !showingOverview ? beginEnquiryDrag : undefined}
              onEnquiryPressMove={writable && !showingOverview ? moveEnquiryPress : undefined}
              onEnquiryPressEnd={writable && !showingOverview ? endSlipPress : undefined}
              liftedEnquiryId={enquiryDrag?.enquiryId ?? null}
            />
            {shown.contested === undefined ? null : (
              <ContestedDatesPanel
                contested={shown.contested}
                rooms={rooms}
                nowMs={nowMs}
                onOpen={openBookingFromOverview}
              />
            )}
            {/* This range's own: shown once it is read, never as "none". */}
            {data === null ? null : <ConflictRail report={data.conflicts} onShow={showConflict} />}
            {data !== null && entries.length === 0 ? (
              <p className="diary-panel-empty">{BOARD_COPY.emptyRange}</p>
            ) : null}
          </aside>
        </div>
      )}

      {welcomeOpen ? <WelcomePanel onDismiss={dismissWelcome} /> : null}

      {drawer !== null && venueId !== null ? (
        <BookingDrawer
          key={drawer.nonce}
          mode={drawer.mode}
          rooms={rooms}
          nowMs={nowMs}
          venueId={venueId}
          role={user?.role ?? ""}
          onClose={() => {
            setDrawer(null);
            focusAfterDrawer(drawer.mode.kind === "edit" ? drawer.mode.booking.id : null);
          }}
          onSaved={(message, saved, staysOpenOver, left) => { onDrawerSaved(drawer.nonce, drawer.epoch, message, drawerBooking, saved, staysOpenOver, left); }}
          ladderPlace={placeOnLadder}
          standing={drawerStanding}
          boardCopy={drawerBooking === null ? undefined : bookingById.get(drawerBooking.id)}
          confirmRuleSet={readyToConfirm !== undefined}
          holdRule={holdRule}
          holdRuleSetter={user?.venueId === venueId && hasRole(HOLD_RULE_ROLES, user.role) ? user.id : null}
          onChangedElsewhere={(asItStands) => {
            if (drawer.epoch !== boardEpochRef.current) return;
            setDrawerAsItStands(asItStands);
            refetch();
          }}
          onBehind={() => {
            if (drawer.epoch !== boardEpochRef.current) return;
            refetch();
            readTray("quietly");
          }}
          onSaidAfterClosing={(message) => {
            if (drawer.epoch !== boardEpochRef.current) return;
            // Of work, so for the person who did it, and until they dismiss it.
            useToastStore.getState().addToast(message, "error", { stay: true, person: userId });
            refetch();
            readTray("quietly");
          }}
        />
      ) : null}

      {gapSheet !== null && venueId !== null ? (
        <GapSheet
          key={gapSheet.gap.id}
          venueId={venueId}
          room={gapSheet.room}
          gap={gapSheet.gap}
          standing={gapStanding}
          opened={gapSheet.opened}
          canEdit={canEditChangeovers}
          onClose={closeGap}
          onChanged={() => { if (boardEpoch === boardEpochRef.current) refetch(); }}
        />
      ) : null}

      {drag.state.phase === "confirming" ? (
        <InkConfirm
          title={drag.state.context.title}
          from={placeWords({
            spaceId: drag.state.context.originSpaceId, startMs: drag.state.context.originStartMs, endMs: drag.state.context.originEndMs,
          })}
          to={placeWords(drag.state.ghost)}
          onConfirm={() => { answerMove(drag.confirmDrop); }}
          onCancel={() => { answerMove(drag.cancel); }}
        />
      ) : null}

      {enquiryDrag !== null ? (
        <EnquiryDragGhost
          name={enquiryDrag.name}
          startMs={enquiryDrag.startMs}
          originX={enquiryDrag.originX}
          originY={enquiryDrag.originY}
        />
      ) : null}

      <div className="diary-notices">
        {toast !== null ? (
          <UndoToast
            key={toast.key}
            message={toast.message}
            showUndo={toast.showUndo}
            onUndo={undo}
          />
        ) : null}
        {leftBehind.notice === null ? null : (
          <LeftBehindNotice
            notice={leftBehind.notice}
            waiting={leftBehind.waiting}
            canUndo={leftBehind.notice.undo !== null && undoStack.at(-1) === leftBehind.notice.undo}
            moving={pendingMoves > 0}
            hidden={drawer !== null || gapSheet !== null || drag.state.phase === "confirming"}
            onUndo={undo}
            onBring={leftBehind.bring}
            onRight={leftBehind.right}
            onClose={() => {
              const { bookingId } = leftBehind.notice ?? { bookingId: null };
              closeLeftBehind();
              focusAfterDrawer(bookingId);
            }}
          />
        )}
      </div>
      <div aria-live="polite" className="vv-sr-only">
        {drag.announcement}
      </div>
      <div aria-live="polite" className="vv-sr-only" data-testid="diary-left-behind-said">
        {noticeSpoken(leftBehind.notice)}
      </div>
      </div>
    </DashboardLayout>
  );
}

export default DiaryBoardPage;
