import { z } from "zod";
import { Fragment, useEffect, useState, useCallback, useRef, useMemo } from "react";
import {
  ackProgressIf,
  enqueueProgress,
  inRowOrder,
  isReplayStatusTerminal,
  isSameQueuedTick,
  isStillQueued,
  leaveForItsSheet,
  listPendingProgress,
  progressQueueKey,
  QUEUE_RETRY_MS,
  rowInTurn,
  restoreProgressIf,
  SHARED_CHECKS_READ_TIMEOUT_MS,
  UNREAD_CHECKS_TIMEOUT_MS,
  SHARED_CHECKS_REFRESH_MS,
  sheetOf,
  type QueuedProgressOp,
  type ReplayResult,
} from "../lib/progress-sync-queue.js";
import { forgetShownScope, recallShownScope, rememberShownScope } from "../lib/sheet-scope-memory.js";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type {
  HallkeeperSheetV2,
  ManifestRowV2,
  Phase,
  AccessibilityCallout,
  OtherPlanChanges,
  SheetApproval,
} from "@omnitwin/types";
import {
  BRAND,
  EVENT_NOT_GOING_AHEAD,
  EventInstructionsSchema,
  HallkeeperSheetV2Schema,
  PHASE_METADATA,
  SEVERITY_PALETTE,
  SHEET_LINE_REFUSALS,
  approvedNumbers,
  buildAccessibilityCallouts,
  buildDoorScheduleSummary,
  changedLineWords,
  dietaryTotal,
  drawnForAnotherWords,
  dressingWords,
  formatTableLabels,
  guestsInOneLine,
  hasDietaryContent,
  lineNumberWords,
  lineWords,
  planNoteSays,
  plannerHasNotes,
  chairNotesOnPlan,
  sheetGuests,
  tickStandsFor,
} from "@omnitwin/types";
import { API_URL } from "../config/env.js";
import { CHECKED_AS_IT_IS } from "../api/answer-check.js";
import { aheadOr, answerCameAt } from "../api/answers-ahead.js";
import { ApiError, getAuthToken } from "../api/client.js";
import { limitReading, readJson, untilStopped } from "../api/reading-limit.js";
import { changeSheetLine, lookedAtLineChanges } from "../api/sheet-lines.js";
import { SENT_BY_THE_SHEET, useKeptWorkAtSignIn } from "../components/auth/kept-work-at-sign-in.js";
import { InstructionsBanner, hasPlannerBrief } from "../components/hallkeeper/InstructionsBanner.js";
import { CHAIR_NAMES_HEADING, CHAIR_NOTES_HEADING, chairsCounted } from "../components/hallkeeper/ChairNotes.js";
import { InteractiveFloorPlan } from "../components/hallkeeper/InteractiveFloorPlan.js";
import { HallkeeperStatusBanner } from "../components/hallkeeper/HallkeeperStatusBanner.js";
import { HallkeeperWorkspace } from "../components/hallkeeper/HallkeeperWorkspace.js";
import {
  NOBODY_CAN_TELL, NO_CONNECTION, NOT_ON_THE_SHEET, lastChangeOf, ownChange, refusalOf, stillUnheard, type LineAnswer, type LinePress,
} from "../components/hallkeeper/line-work.js";
import { SheetChanges } from "../components/hallkeeper/SheetChanges.js";
import { SheetGangways } from "../components/hallkeeper/SheetGangways.js";
import { useHallkeeperContext } from "../components/hallkeeper/useHallkeeperContext.js";
import { ON_PAPER, chairNamePlaces } from "../lib/chair-note-marks.js";
import { prepareFrozenPlan } from "../lib/hallkeeper-frozen-plan.js";
import { ProtectedPremisesBlock } from "../components/hallkeeper/ProtectedPremisesBlock.js";
import { SheetStandingMark, describeSheetStanding, type SheetReading } from "../components/hallkeeper/SheetStandingMark.js";
import { useSheetStanding } from "../components/hallkeeper/useSheetStanding.js";
import { PaperCopyStamp, paperCopyLine, usePrintedAt } from "../components/hallkeeper/PaperCopyStamp.js";
import { dateUnlessOn, deadlineWhen, formatSheetTimes, venueDay } from "../components/hallkeeper/sheet-facts.js";
import { ActivityIndicator, ActivityStatus } from "../components/shared/Activity.js";
import { RefusedWorkLines, type RefusedLine } from "../components/shared/RefusedWorkLines.js";
import { answeredWithin, DEVICE_WAIT_AFTER_FAILED_SEND_MS, DEVICE_WAIT_BEFORE_SENDING_MS, heardByNow } from "../lib/device-answer.js";
import { openRefusedWork, REFUSED_WORK_DBS, type RefusedWork } from "../lib/refused-work.js";
import { authRouteWithReturnTo } from "../lib/auth-return.js";
import { saveMayHaveLanded } from "../lib/may-have-landed.js";
import { landedIn, progressPath, progressUrl, setupSheetPath, type TakenTick } from "../lib/sheet-progress.js";
import { eventOf, sendSheetTicks, tellSheetChecksMoved, tickName, whyItStays, type SentTicks } from "../lib/sheet-tick-sender.js";
import { correctedNowMs, observeServerNow } from "../lib/clock-offset.js";
import { eventOfPress, isDrawn, isForAnotherEvent, judgeKeptTick, sortKeptTicks, tappedWhen, type WhyItStays } from "../lib/kept-ticks.js";
import { checkedWhen, doneWhen, isTheirs, keptBy, signedAs, type KeptWork } from "../lib/kept-work.js";
import { keptRowNotes, SheetKeptTicks } from "./hallkeeper/SheetKeptTicks.js";
import { useAuthStore } from "../stores/auth-store.js";
import { CLIENT_SIDE_ROLES, hasRole } from "../lib/role-capabilities.js";
import "../styles/hallkeeper-register.css";
import "./hallkeeper-sheet.css";

const GOLD = "#986246";
const GREEN = "#385542";
const BORDER = "#e4dcd0";
const TEXT_MUT = "#726c61";
const TEXT_SEC = "#575a4e";
const INK = "#2e382e";

// ---------------------------------------------------------------------------
// HallkeeperPage — S+ operations-grade events sheet
//
// Server-backed: fetches /v2 (manifest) + /progress (checkboxes) in
// parallel. Checkbox toggles are optimistic with rollback on failure.
// Multiple hallkeepers share the same state: an open sheet reads the
// checks again while it is in view, and what this device has ticked but
// the server has not yet settled stands over every such read.
//
// Design principles (matching the PDF):
//   - Scanability: phase headers are bold + collapsible
//   - Pen-friendliness: checkboxes are 44px touch targets
//   - Authority: gold accents, structured info grid, progress bar
//   - Responsive: works on phone (320px) through desktop (1200px)
// ---------------------------------------------------------------------------

type CheckMap = Readonly<Record<string, boolean>>;

interface DownloadNotice {
  readonly kind: "success" | "error";
  readonly message: string;
}

const APPROVED_SNAPSHOT_UNAVAILABLE = "The approved setup sheet is unavailable.";
const NO_PERMISSION = "You don't have permission to view this event's sheet.";
/** The venue could not be reached, gave no answer, or has trouble of its own: nothing is wrong with the link. */
const NOT_REACHED = "The sheet could not be opened just now.";
const NOT_OPENED = "The sheet could not be opened.";
/** The answer came, and is no sheet. */
const NOT_A_SHEET = "This sheet could not be read.";
/** The API was asked without a sign-in: the session has ended, or the sign-in service could not be reached and its
 *  silence reads the same (api/client.ts). A session known to have ended takes the person to the sign-in by itself. */
const SIGN_IN_UNCHECKED = "We could not check your sign-in.";
const OTHER_LAYOUT = "The returned sheet does not match this layout. Reload the current handoff link.";
/** What to do where it is not to look at the link again. */
const WHAT_TO_DO: Readonly<Record<string, string>> = {
  [NO_PERMISSION]: "Ask the event manager to share this sheet or open it with a hallkeeper-approved account.",
  [APPROVED_SNAPSHOT_UNAVAILABLE]: "Contact venue staff before using a replacement. You can try again once the approved sheet is available.",
  [NOT_REACHED]: "Your link may be fine. Try again in a moment.",
  [NOT_A_SHEET]: "Reload the page. If it says this again, tell the event manager.",
  [SIGN_IN_UNCHECKED]: "Try again in a moment. If it says this again, sign in, and this sheet opens.",
};

/** What a refusal without words for this page means to its reader. */
function refusalWords(status: number): string {
  if (status === 401) return SIGN_IN_UNCHECKED;
  // The server's own trouble, or too many questions at once, passes by itself.
  return status === 429 || status >= 500 ? NOT_REACHED : NOT_OPENED;
}

/** A sheet opened without an event, on a layout that serves several, keeps
 *  checks no Day Board line counts; it says so rather than look like tonight's. */
const UNTIED_CHECKS = "This layout serves more than one event and this sheet wasn't opened from one, so these checks won't count on Today's rooms. To check off a room for an event, open it from";
/** The same, for a sheet that was opened from an event: the server's "no
 *  event" then means that event is not going ahead, or is not one of the
 *  layout's, never that none was named. */
const UNTIED_CHECKS_FOR_EVENT = "This layout serves more than one event, and the event this sheet was opened for isn't going ahead or isn't one this layout serves, so these checks won't count on Today's rooms. To check off a room for an event, open it from";
const ApprovedSnapshotErrorSchema = z.object({ code: z.literal("APPROVED_SNAPSHOT_UNAVAILABLE") });

async function isApprovedSnapshotUnavailable(response: Response): Promise<boolean> {
  if (response.status !== 503) return false;
  try {
    return ApprovedSnapshotErrorSchema.safeParse(await response.json()).success;
  } catch {
    return false;
  }
}

/** A queued tick made on this sheet: the same layout and the same address.
 *  Where the server keeps the tick is its choice when it takes it, so a tick
 *  still waiting to be sent stays the sheet's own however the layout's events
 *  change in the meantime. */
function onSheet(op: QueuedProgressOp, configId: string, sheetEventId: string | null): boolean {
  return op.configId === configId && eventOf(op, sheetEventId) === sheetEventId;
}

/** Whether two ticks are kept under one queue entry: the same row of the same
 *  sheet and event. */
function sameQueueRow(a: QueuedProgressOp, b: QueuedProgressOp): boolean {
  return progressQueueKey(a.configId, a.rowKey, a.eventId) === progressQueueKey(b.configId, b.rowKey, b.eventId);
}

/** A tick the server refused for good, as it is kept on the device: the
 *  tick, and the names it had on screen when it was refused, if its sheet
 *  was open (otherwise the open sheet names it when it can). */
interface RefusedTick {
  readonly op: QueuedProgressOp;
  /** The row's item, as its sheet names it ("Round table"). */
  readonly item: string | null;
  /** The sheet's name ("First dinner"). */
  readonly sheet: string | null;
  /** Never sent: the row was checked at this time, after it was cleared here. */
  readonly checkedAt?: string;
  /** Never sent, a check: the other number it was checked at then, after the
   *  sheet this one was made on was read. */
  readonly checkedAtNumber?: number;
  /** Never sent: who set the row on this device after it, while it waited for
   *  its author. */
  readonly changedBy?: string;
}

/** Every row of a sheet, in its order. */
function rowsOf(sheet: HallkeeperSheetV2): readonly ManifestRowV2[] {
  return sheet.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows));
}

/** A row's item as its sheet names it, or null when the sheet has no such row. */
function rowItem(sheet: HallkeeperSheetV2, rowKey: string): string | null {
  return rowsOf(sheet).find((row) => row.key === rowKey)?.name ?? null;
}

/** Whether a check given to a number of pieces stands for its row. */
type Stands = (rowKey: string, quantity: number | undefined) => boolean;

/** The rule for a sheet's rows as it lists them now. A row that it does not
 *  list is not drawn either way. */
function standsOn(sheet: HallkeeperSheetV2 | null): Stands {
  const now = new Map((sheet === null ? [] : rowsOf(sheet)).map((row) => [row.key, row.qty]));
  return (rowKey, quantity) => {
    const pieces = now.get(rowKey);
    return pieces === undefined || tickStandsFor(quantity, pieces);
  };
}

/** The server's checks as the sheet draws them: one given to another number of
 *  a row's pieces leaves the row open. */
function standingChecks(server: ServerChecks, stands: Stands): CheckMap {
  return Object.fromEntries(Object.keys(server.checkedAt)
    .filter((rowKey) => stands(rowKey, server.quantities[rowKey])).map((rowKey) => [rowKey, true]));
}

/** The server's checks with one row's as it is known to be now: a check given
 *  at this time, or none. */
function withCheck<Known extends HeldChecks>(server: Known, rowKey: string, check: { readonly at: string; readonly quantity: number | undefined } | null): Known {
  const others = <T,>(known: Readonly<Record<string, T>>): [string, T][] => Object.entries(known).filter(([key]) => key !== rowKey);
  const [times, numbers, before] = [others(server.checkedAt), others(server.quantities), others(server.beforeNote)];
  if (check !== null) times.push([rowKey, check.at]);
  if (check?.quantity !== undefined) numbers.push([rowKey, check.quantity]);
  return { ...server, checkedAt: Object.fromEntries(times), quantities: Object.fromEntries(numbers), beforeNote: Object.fromEntries(before) };
}

/** What the printed copy says on a row that this device has changed and the
 *  server does not have yet: still waiting here, or on its way. */
const CHECKED_HERE = "Checked here, not yet shared.";
const CLEARED_HERE = "Cleared here, not yet shared.";

/** The rows that read otherwise on this screen than on the shared sheet. */
function unsharedNotes(sheet: HallkeeperSheetV2 | null, checks: CheckMap, shared: CheckMap): ReadonlyMap<string, string> {
  return new Map((sheet === null ? [] : rowsOf(sheet))
    .filter((row) => (checks[row.key] === true) !== (shared[row.key] === true))
    .map((row) => [row.key, checks[row.key] === true ? CHECKED_HERE : CLEARED_HERE]));
}

/** The rows that somebody checked at another number after this sheet was read,
 *  and what is said on each. The plan changed before one of the two sheets was
 *  opened, and which number is the older this one cannot say: it can be its
 *  own. So no press on such a row goes until the sheet is read again. */
function checkedSinceNotes(sheet: HallkeeperSheetV2 | null, server: HeldChecks): ReadonlyMap<string, string> {
  const notes = new Map<string, string>();
  if (sheet === null) return notes;
  for (const row of rowsOf(sheet)) {
    const at = server.checkedAt[row.key];
    const set = server.quantities[row.key];
    if (at === undefined || set === undefined || tickStandsFor(set, row.qty) || Date.parse(at) <= Date.parse(sheet.generatedAt)) continue;
    notes.set(row.key, `Checked when it said ${String(set)}, ${doneWhen(at, correctedNowMs(), sheet.venue.timezone)}, after this sheet was opened. Open the sheet again to see which number counts now.`);
  }
  return notes;
}

/** The same, said once for the sheet, beside the press that opens it again. */
function checkedSinceLine(sheet: HallkeeperSheetV2, since: readonly (readonly [string, string])[]): string {
  const [[rowKey, words] = ["", ""], ...others] = since;
  return others.length === 0
    ? `“${rowItem(sheet, rowKey) ?? rowKey}” was ${words.charAt(0).toLowerCase()}${words.slice(1)}`
    : `${String(since.length)} rows were checked at another number after this sheet was opened. Each is marked on its row. Open the sheet again to see which numbers count now.`;
}

/** Why a press on a row cannot go from this sheet, or null when it can. */
function heldUntilReadAgain(sheet: HallkeeperSheetV2 | null, server: HeldChecks, rowKey: string): string | null {
  const since = checkedSinceNotes(sheet, server).get(rowKey);
  return sheet === null || since === undefined ? null : `“${rowItem(sheet, rowKey) ?? rowKey}” was not changed. ${since}`;
}

/** What is said on a row that is open though somebody checked it: at another
 *  number, how many were set then, by the server's check or by one that waits
 *  here, unless this sheet's own number can be the older one; or before the
 *  row's note was changed. */
function numberNotes(
  sheet: HallkeeperSheetV2 | null, checks: CheckMap, server: HeldChecks, waiting: readonly QueuedProgressOp[],
): ReadonlyMap<string, string> {
  const { quantities, beforeNote } = server;
  const notes = new Map([...checkedSinceNotes(sheet, server)].filter(([rowKey]) => checks[rowKey] !== true));
  for (const row of sheet === null ? [] : rowsOf(sheet)) {
    const here = waiting.find((op) => op.rowKey === row.key);
    if (checks[row.key] === true || notes.has(row.key) || here?.desiredChecked === false) continue;
    const set = here?.quantity ?? quantities[row.key];
    const before = beforeNote[row.key];
    if (set !== undefined && !tickStandsFor(set, row.qty)) notes.set(row.key, `${String(set)} ${set === 1 ? "was" : "were"} set. Now ${lineNumberWords(row.qty)}.`);
    else if (before !== undefined && sheet !== null) {
      notes.set(row.key, `Checked ${doneWhen(before, correctedNowMs(), sheet.venue.timezone)}, before its note was changed, so it has to be checked again.`);
    }
  }
  return notes;
}

/** Two sets of notes on the same rows, the first's words first. */
function joinNotes(first: ReadonlyMap<string, string>, second: ReadonlyMap<string, string>): ReadonlyMap<string, string> {
  const joined = new Map(first);
  for (const [rowKey, words] of second) joined.set(rowKey, [first.get(rowKey), words].filter((said) => said !== undefined).join(" "));
  return joined;
}

/** A tick the server refused for good, as its line names it: the item from
 *  the open sheet when the tick is that sheet's, else as it was kept, else
 *  from its row key (phase|zone|item|n). */
function refusedTickLine(row: RefusedWork<RefusedTick>, open: HallkeeperSheetV2 | null, routeConfigId: string | undefined): RefusedLine {
  const { op } = row.work;
  const onOpen = open !== null && open.config.id === op.configId;
  const item = (onOpen ? rowItem(open, op.rowKey) : null) ?? row.work.item ?? op.rowKey.split("|")[2] ?? op.rowKey;
  const sheet = onOpen ? open.config.name : row.work.sheet;
  // On its own sheet's page, loaded or not (a layout that is gone), it is no other sheet's.
  const where = onOpen || op.configId === routeConfigId ? "" : sheet === null ? " on another sheet" : ` on “${sheet}”`;
  return {
    key: row.key,
    item: `${op.desiredChecked ? "The check" : "Clearing the check"} on “${item}”${where}`,
    ...(row.work.changedBy !== undefined ? { why: `was not sent, because ${row.work.changedBy} changed it on this device first` }
      : row.work.checkedAt !== undefined ? { why: `was not sent, because the row was ${checkedWhen(row.work.checkedAtNumber, doneWhen(row.work.checkedAt, correctedNowMs(), open?.venue.timezone ?? "Europe/London"))}, after ${row.work.checkedAtNumber === undefined ? "it" : "the sheet it was made on was opened"}` } : {}),
    notDone: "saved",
    words: `${sheet === null ? "" : `${sheet}: `}${item}, ${op.desiredChecked ? "checked" : "not checked"}`,
  };
}

/** Said where a check was refused for a note that was changed since, and the device could not keep it to ask about. */
function noteChangedWords(why: { readonly by: string | null; readonly at: string }, sheet: HallkeeperSheetV2 | null): string {
  const when = doneWhen(why.at, correctedNowMs(), sheet?.venue.timezone ?? "Europe/London");
  return `${why.by ?? "A colleague"} changed the note on this row ${when}, and this sheet did not have that yet, so your check was not saved. Read the note, then check the row again.`;
}

/** The device's queued ticks, or none when the queue cannot be read. */
async function queuedTicks(): Promise<readonly QueuedProgressOp[]> {
  try {
    return await listPendingProgress();
  } catch {
    return [];
  }
}

/** A row this device is writing or has just written: what it made of the
 *  row, how many of its writes are still out, and when the last one settled
 *  (on the sheet's own count of settled writes). */
interface OwnRow {
  readonly checked: boolean;
  /** The event it was last tapped for, or null (lib/kept-ticks.ts eventOfPress). */
  readonly forEvent: string | null;
  /** How many pieces the row read when it was last tapped. */
  readonly quantity: number | undefined;
  /** The server took the last one: where it keeps it (an event, null for none,
   *  undefined when it did not say), and when its answer came. Absent until then. */
  readonly landed?: { readonly place: string | null | undefined; readonly at: string };
  readonly inFlight: number;
  readonly settledAt: number;
}

/** A tick that waited here and that the server has taken. */
interface LandedTick {
  readonly op: QueuedProgressOp;
  readonly place: string | null | undefined;
  readonly at: number;
}

/** Whether the check that stands once the server took one is that very one, and not a colleague's that it found there. */
function isTheirCheck(pressedAt: string, stands: TakenTick["stands"]): boolean {
  return stands === undefined || stands.at === pressedAt;
}

/** How a row stood before a tap: on screen, and in the device's queue. */
interface RowStood {
  readonly checked: boolean;
  readonly queued: Promise<readonly QueuedProgressOp[]>;
}

/** The number of the last tap on each row, for as long as the tab lives: a tick
 *  the device keeps late is behind any tap made since, also one made in a sheet
 *  opened again. */
const latestTaps = new Map<string, number>();

/**
 * What the sheet shows after a read of the shared checks: the server's set,
 * with this person's own unsettled work standing over it. First their ticks
 * still queued (the server has not heard them), then the rows it is writing
 * or wrote while the answer was on its way (the answer may be older than
 * they are). Everything else is the server's, so a colleague's ticks arrive.
 */
function standOver(
  server: CheckMap, queued: ReadonlyMap<string, boolean>, own: ReadonlyMap<string, boolean>,
): CheckMap {
  const checked = new Set(Object.keys(server).filter((rowKey) => server[rowKey] === true));
  const put = (rowKey: string, isChecked: boolean): void => {
    if (isChecked) checked.add(rowKey);
    else checked.delete(rowKey);
  };
  for (const [rowKey, isChecked] of queued) put(rowKey, isChecked);
  for (const [rowKey, isChecked] of own) put(rowKey, isChecked);
  const shown: Record<string, boolean> = {};
  for (const rowKey of checked) shown[rowKey] = true;
  return shown;
}

/** Do two sets of checks tick the same rows? */
function sameChecks(a: CheckMap, b: CheckMap): boolean {
  const ticked = (checks: CheckMap): string[] => Object.keys(checks).filter((rowKey) => checks[rowKey] === true);
  const inA = ticked(a);
  return inA.length === ticked(b).length && inA.every((rowKey) => b[rowKey] === true);
}

/** Where the server keeps this sheet's ticks: an event, or null for the
 *  layout's own eventless ticks; and how many events the layout is linked to. */
interface TickScope {
  readonly eventId: string | null;
  readonly linkedEvents: number;
}

/** What a sheet shows after a read of its shared checks, and whether any of it
 *  is this device's own work standing over the server's answer: a tick of this
 *  sheet still queued, or a row being written, or written since the read began. */
interface ShownChecks {
  readonly checks: CheckMap;
  readonly sending: boolean;
}

/** The server moved this layout's ticks to another scope while the sheet was
 *  open, or since this device last showed it: every scope the sheet showed
 *  before, other than the one it shows now (`earlier`; null is no event), and
 *  where its checks count now (`to`). */
interface ScopeMoved {
  readonly earlier: readonly (string | null)[];
  readonly to: TickScope;
  /** Whether the sheet opened on the new scope, and knows of the move from what
   *  this device last showed at its address, rather than saw it while open. */
  readonly whileAway: boolean;
  /** Whether this device was still sending changes of this sheet when it showed
   *  the new scope (`ShownChecks`). They are sent by the sheet's address, so
   *  they land there and show as made, unlike the earlier checks. */
  readonly sending: boolean;
  /** When the move is to no event: the event the checks counted on until then,
   *  if the server still keeps checks for it, so the alert can lead there. */
  readonly checksOn: string | null;
}

const EVENTS_CHANGED = "The events on this layout changed after this sheet was opened.";
const EVENTS_CHANGED_WHILE_AWAY = "The events on this layout changed after this device last showed this sheet.";
const COUNT_ON_NO_EVENT = "Its checks now count on no event.";
const COUNT_ON_ITS_EVENT = "Its checks now count on the event this sheet was opened for, and show what has been checked for it.";
const COUNT_ON_THE_ONLY_EVENT = "Its checks now count on the only event going ahead, and show what has been checked for it.";
const EARLIER_WITH_NO_EVENT = "while it counted on no event stay with no event";
const EARLIER_WITH_AN_EVENT = "while it counted on an event stay with that event";
const STILL_SENDING_COUNTS_HERE = "Changes this device was still sending count here.";
const OPEN_ITS_CHECKS = "Open the sheet for the event its checks counted on";
const NOT_SAVED = "That check could not be saved. Your previous check has been restored; please try again.";
const NOT_OPENED_AGAIN = "The sheet could not be opened again, so this is still the one from before. Try again in a moment.";
/** The server refused a tap because the sheet's checks count on another event
 *  since: the sheet follows at once, and scopeMovedWords says where to. */
const NOT_FOR_THIS_EVENT = "That change was not saved: it was for an event that this sheet’s checks no longer count on. Make it again if it is right here too.";

/**
 * Where the sheet's checks count now, and where the earlier ones are, said
 * when the server's scope for the layout is no longer the sheet's.
 *
 * The words say only what the sheet knows. A scope other than the sheet's own
 * address is the layout's only event going ahead: the server falls back to
 * that one alone (progressEventFor). Whether an earlier event is still going
 * ahead is not known (it may have been cancelled, or have left the layout's
 * events while still going ahead: an archived variant, a phase frozen on
 * another layout), so it is called an event, never one that is no longer going
 * ahead. Every scope the sheet showed is accounted for, not only the last. A
 * sheet that opened on the new scope says the events changed since this device
 * last showed it, not since it was opened. What the device was still sending
 * is not among the earlier checks, and is said to count here.
 */
function scopeMovedWords(moved: ScopeMoved, address: string | null): string {
  const to = moved.to.eventId;
  const now = to === null ? COUNT_ON_NO_EVENT : to === address ? COUNT_ON_ITS_EVENT : COUNT_ON_THE_ONLY_EVENT;
  const withNoEvent = moved.earlier.includes(null);
  const withEvents = moved.earlier.some((scope) => scope !== null);
  const before = withNoEvent && withEvents
    ? `Checks made here ${EARLIER_WITH_NO_EVENT}, and those made ${EARLIER_WITH_AN_EVENT}; none are shown here.`
    : `Checks made here ${withNoEvent ? EARLIER_WITH_NO_EVENT : EARLIER_WITH_AN_EVENT}, and aren't shown here.`;
  const changed = moved.whileAway ? EVENTS_CHANGED_WHILE_AWAY : EVENTS_CHANGED;
  return `${changed} ${now} ${before}${moved.sending ? ` ${STILL_SENDING_COUNTS_HERE}` : ""}`;
}

const ProgressResponseSchema = z.object({ data: z.object({
  checked: z.record(z.string(), z.string()),
  // Absent from an API older than the number a check was given to.
  quantities: z.record(z.string(), z.number().int().nonnegative()).optional(),
  // The checks given before their row's note was changed, which do not stand. Absent where there are none.
  beforeNote: z.record(z.string(), z.string()).optional(),
  // Absent from an API older than ticks per event.
  eventId: z.uuid().nullable().optional(),
  linkedEvents: z.number().int().nonnegative().optional(),
}) });

/** The shared checks as the server gave them: when each was given, and how many
 *  pieces the row read then, where the check carries it. */
interface HeldChecks {
  readonly checkedAt: Readonly<Record<string, string>>;
  readonly quantities: Readonly<Record<string, number>>;
  /** When the checks were given that do not stand, because their row's note was changed since. */
  readonly beforeNote: Readonly<Record<string, string>>;
}

/** The same, from one reading of them. */
interface ServerChecks extends HeldChecks {
  /** Where the server keeps them, in its own answer to a read: null from an
   *  API that does not say, absent where they are what was held already. */
  readonly scope?: TickScope | null;
}

/** The checks as an opening sheet reads them: the server's, and those that this device holds, asked for first. */
interface ChecksRead {
  /** This device's settled writes when the reading began. */
  readonly since: number;
  readonly queued: () => readonly QueuedProgressOp[];
  readonly askedAt: number;
  readonly loaded: Awaited<ReturnType<typeof readProgress>>;
}

/** The sheet's shared checks and their scope (null from an older API), or
 *  null when the server would not give them. `opening`: the sheet is only now
 *  opening for this sign-in, and the link that opens it may have asked already. */
async function readProgress(
  configId: string,
  eventId: string | null,
  headers: Readonly<Record<string, string>>,
  opening?: { readonly token: string | null },
): Promise<ServerChecks & { readonly scope: TickScope | null } | null> {
  const limit = limitReading(undefined);
  let answer: unknown;
  try {
    const ask = (): Promise<Response> => fetch(progressUrl(configId, eventId), { headers, cache: "no-store", signal: limit.signal });
    const progressRes = await (opening === undefined ? ask() : aheadOr(progressPath(configId, eventId), opening.token, limit.signal, ask));
    if (!progressRes.ok) return null;
    limit.heard();
    answer = await readJson(progressRes, limit.signal, limit.heard);
  } finally {
    limit.end();
  }
  const { data } = ProgressResponseSchema.parse(answer, CHECKED_AS_IT_IS);
  const scope = data.eventId === undefined ? null : { eventId: data.eventId, linkedEvents: data.linkedEvents ?? 0 };
  return { checkedAt: data.checked, quantities: data.quantities ?? {}, beforeNote: data.beforeNote ?? {}, scope };
}

/**
 * The event to lead back to when a sheet's checks move to no event: the one
 * they counted on until then, `from`, when the server still keeps checks for
 * it. The server answers by the address it is asked, so asking by that event
 * is what the sheet it leads to will be asked too: it is served when the
 * answer's scope is the event itself, and not when the layout's events changed
 * so that it answers with another event or none (an event cancelled, or left
 * out of the layout), or when it cannot answer. Only a move to no event leads
 * back: a sheet opened with no event is answered with the only event going
 * ahead, so an address for no event would not lead to the checks made there.
 */
async function eventChecksCountedOn(
  configId: string,
  from: string | null,
  to: string | null,
  headers: Readonly<Record<string, string>>,
): Promise<string | null> {
  if (from === null || to !== null) return null;
  try {
    const answer = await readProgress(configId, from, headers);
    return answer?.scope?.eventId === from ? from : null;
  } catch {
    return null;
  }
}

/**
 * Set-or-clear a row's checked state without dynamic `delete`, which is
 * banned by @typescript-eslint/no-dynamic-delete. We rebuild the map
 * each toggle — map sizes are small (≤ hundreds of rows) so this is
 * cheaper than the allocator overhead of a `Set`.
 */
function toggleCheck(prev: CheckMap, rowKey: string, next: boolean): CheckMap {
  if (next) return { ...prev, [rowKey]: true };
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(prev)) {
    if (k !== rowKey) out[k] = v;
  }
  return out;
}

/** How long a changed line's answer is waited for, and a reading of the sheet in its place. */
const LINE_ANSWER_MS = 40_000;
const SHEET_AGAIN_MS = 15_000;
const NOT_SAVED_LOOKED = "That could not be saved, so these stay here. Press again in a moment.";

/** The name a downloaded sheet is saved under: the layout's, written as the
 *  server writes it in its own Content-Disposition (routes/hallkeeper-sheet.ts),
 *  which the API does not let the page read. A name with nothing to write (in
 *  another script, or punctuation only), or no sheet, leaves the plain one. */
function sheetFileName(layoutName: string | undefined): string {
  const written = (layoutName ?? "").replace(/[^a-zA-Z0-9\-_ ]/gu, "").replace(/ +/gu, "-").replace(/-+$/u, "");
  return written === "" ? "hallkeeper-sheet.pdf" : `hallkeeper-sheet-${written}.pdf`;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function HallkeeperPage(): React.ReactElement {
  const { configId } = useParams<{ configId: string }>();
  const location = useLocation();
  // The corridor carries ?eventId=; a layout reused across events prints the
  // wrong event's hour without it, so both the sheet payload and the PDF ask
  // for the event the hallkeeper actually arrived from.
  const [searchParams] = useSearchParams();
  const eventId = searchParams.get("eventId");
  const eventQuery = eventId === null ? "" : `eventId=${encodeURIComponent(eventId)}`;
  const [data, setData] = useState<HallkeeperSheetV2 | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [checks, setChecks] = useState<CheckMap>({});
  const [highlightedRowKey, setHighlightedRowKey] = useState<string | null>(null);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState<DownloadNotice | null>(null);
  // The ticks that wait on this device, for any sheet and whoever made them,
  // but for those a tap here is sending now.
  const [deviceTicks, setDeviceTicks] = useState<readonly QueuedProgressOp[]>([]);
  // Whether the server's last answer to a write, or to a sync's read of the
  // shared checks, refused it because the session has ended (401). While
  // ticks wait, the badge then asks for a sign-in; any other answer clears it.
  const [sessionEnded, setSessionEnded] = useState(false);
  const [progressWrites, setProgressWrites] = useState<ReadonlyMap<string, number>>(new Map());
  const [syncingConfigs, setSyncingConfigs] = useState<ReadonlySet<string>>(new Set());
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  // As the staff frame names its pages, and as it lets go of the name (DashboardLayout.tsx). Not the event's own name:
  // titles stay in a shared browser's history.
  const sheetVenue = data?.venue.name;
  useEffect(() => {
    document.title = sheetVenue === undefined ? "Hallkeeper sheet — Venviewer" : `Hallkeeper sheet · ${sheetVenue} — Venviewer`;
    return () => { document.title = "Venviewer"; };
  }, [sheetVenue]);
  // Actual work belongs to its sheet. Persisted offline intent never keeps an
  // indicator running, and an old sheet's settlement cannot retire new work.
  const beginProgressWrite = useCallback((sheetId: string): (() => void) => {
    setProgressWrites((previous) => new Map(previous).set(sheetId, (previous.get(sheetId) ?? 0) + 1));
    return () => {
      if (!mountedRef.current) return;
      setProgressWrites((previous) => {
        const next = new Map(previous);
        const remaining = (next.get(sheetId) ?? 1) - 1;
        if (remaining === 0) next.delete(sheetId);
        else next.set(sheetId, remaining);
        return next;
      });
    };
  }, []);
  const fetchCountRef = useRef(0);
  const downloadOperationRef = useRef(0);
  const activeConfigRef = useRef(configId);
  activeConfigRef.current = configId;
  const activeEventRef = useRef(eventId);
  activeEventRef.current = eventId;
  const checksRef = useRef<CheckMap>({});
  // Rows whose last taps nothing holds yet, neither the server nor the device
  // (it has not answered for them): how each stood before the first of them.
  const unheldRowsRef = useRef(new Map<string, RowStood>());
  // The sheet stands before its checks do. `checksReading` until their first
  // read lands or is given up, `progressUnavailable` from then on where it did
  // not land. Until they are read nothing on the sheet says how a row stands,
  // and no row can be pressed.
  const [checksReading, setChecksReading] = useState(true);
  const [progressUnavailable, setProgressUnavailable] = useState(false);
  const checksUnread = checksReading || progressUnavailable;
  // The checklist is the venue crew's record (release audit tenancy-f-2): a
  // client or planner opening their own layout's sheet reads the ticks and
  // makes none. The API refuses their writes either way.
  const checksReadOnly = useAuthStore((state) =>
    hasRole(CLIENT_SIDE_ROLES, state.user?.role) && state.user?.platformRole !== "admin");
  const checksReadOnlyRef = useRef(checksReadOnly);
  checksReadOnlyRef.current = checksReadOnly;
  const [progressNotice, setProgressNotice] = useState<string | null>(null);
  const progressReloadRef = useRef(0);
  const [checksReloading, setChecksReloading] = useState(false);
  // A reload that also failed says so: otherwise the retry looks like it did nothing.
  const [checksReloadFailed, setChecksReloadFailed] = useState(false);
  // Where the server said this sheet's ticks are kept: what the sheet shows,
  // and what its words and its notices speak of. It is never what a request
  // asks by. Every read, write and queued tick asks by the sheet's own address
  // (`eventId`: the event its link names, or none), and the server chooses the
  // scope from that and the layout's events going ahead, again each time. So
  // every sheet at one address is answered alike, and the answer changes only
  // when the layout's events do: an event cancelled or booked again, or left
  // out of the layout, a booking linked. When an answer's scope is not the one
  // shown, the sheet follows it and says so (refreshChecks), in either
  // direction, rather than keep a checklist of its own beside the other
  // sheets'. Until the first read (or from an older API) the address stands.
  const [tickScope, setTickScope] = useState<TickScope | null>(null);
  const shownScope = tickScope === null ? eventId : tickScope.eventId;
  const shownScopeRef = useRef(shownScope);
  shownScopeRef.current = shownScope;
  // Set when the sheet followed the server to another scope, or opened on
  // another than this device last showed: where its checks count now, and every
  // scope it showed before.
  const [scopeMoved, setScopeMoved] = useState<ScopeMoved | null>(null);
  // Every scope the sheet has shown, so a second move can say where all the
  // earlier checks are, not only the last.
  const shownBeforeRef = useRef<ReadonlySet<string | null>>(new Set());
  // The scope the server first gave this sheet, or null from an older API (the
  // sheet then shows its address).
  //
  // The device remembers the scope it showed last at this address
  // (sheet-scope-memory). A tablet that was away while the layout's events
  // changed is given another scope now, and the sheet says so, naming where the
  // earlier checks are. A device that never showed the address says nothing.
  // The memory is the venue team's, as the queue is: on the sheet of a reader
  // who may not tick nothing is recalled and nothing remembered, so the
  // hallkeeper who opens the tablet next is still told.
  const learnScope = useCallback((scope: TickScope | null, sending: boolean): void => {
    const shown = scope === null ? eventId : scope.eventId;
    setTickScope(scope);
    shownScopeRef.current = shown;
    shownBeforeRef.current = new Set<string | null>([shown]);
    if (scope === null || configId === undefined || checksReadOnlyRef.current) return;
    const last = recallShownScope(configId, eventId);
    rememberShownScope(configId, eventId, shown);
    if (last === null || last.scope === shown) return;
    shownBeforeRef.current = new Set<string | null>([last.scope, shown]);
    setScopeMoved({ earlier: [last.scope], to: scope, whileAway: true, sending, checksOn: null });
  }, [configId, eventId]);

  // Ticks the server refused for good, set aside on this device and named
  // with Copy and Discard until the person discards them: nothing is dropped
  // without a press (the owner's rule of 5 December 2026). Each is shown to
  // the person who tapped it (any venue hand, for a tick with no author).
  const [refusedStore] = useState(() => openRefusedWork<RefusedTick>(REFUSED_WORK_DBS.setupSheet));
  const [refusedTicks, setRefusedTicks] = useState<readonly RefusedWork<RefusedTick>[]>([]);
  const signedInId = useAuthStore((state) => state.user?.id ?? null);
  const signedInVenue = useAuthStore((state) => state.user?.venueId ?? null);
  const readRefused = useCallback((): void => {
    void refusedStore.list().then((rows) => { if (mountedRef.current) setRefusedTicks(rows); }, () => undefined);
  }, [refusedStore]);
  useEffect(() => { readRefused(); }, [readRefused]);
  const discardRefused = useCallback((key: string): void => {
    void refusedStore.discard(key).then(readRefused, readRefused);
  }, [refusedStore, readRefused]);
  const sheetRef = useRef<HallkeeperSheetV2 | null>(null);
  sheetRef.current = data;
  /** Sets another person's tick aside for them, under a name of its own, with
   *  who changed the row on this device after it. Rejects when the device
   *  could not keep it: nothing is then written over it. */
  const setAsideReplaced = useCallback(async (op: QueuedProgressOp, by: KeptWork | null): Promise<void> => {
    const open = sheetRef.current;
    await refusedStore.setAside(tickName(op), {
      op, item: open === null ? null : rowItem(open, op.rowKey), sheet: open?.config.name ?? null, changedBy: keptBy(by ?? {}),
    }, 0);
    readRefused();
  }, [refusedStore, readRefused]);
  const refusedLines = useMemo(() => (checksReadOnly ? [] : refusedTicks
    .filter((row) => row.work.op.authorUserId === undefined || row.work.op.authorUserId === signedInId)
    .map((row) => refusedTickLine(row, data, configId))), [checksReadOnly, refusedTicks, signedInId, data, configId]);

  // What the queue holds, as the open sheet shows it: this person's own ticks
  // on the badge ("3 edits pending sync"), and in words what waits for somebody
  // else, or for their own answer (SheetKeptTicks).
  // A tap this sheet is sending now is on the device too (handleToggle), but
  // it is not waiting: it is neither counted on the badge nor a reason to try
  // the queue again, unless it is still there once its answer is in.
  const sendingTicksRef = useRef(new Set<QueuedProgressOp>());
  // Every tick this device last said it holds, for any sheet.
  const deviceTicksRef = useRef<readonly QueuedProgressOp[]>([]);
  const showPending = useCallback((all: readonly QueuedProgressOp[]): void => {
    if (!mountedRef.current) return;
    deviceTicksRef.current = all;
    const sending = [...sendingTicksRef.current];
    setDeviceTicks(all.filter((op) => !sending.some((tick) => isSameQueuedTick(op, tick))));
  }, []);
  // When each check the server holds was given, as its last answer for this
  // sheet said: what a kept tick is judged by (lib/kept-ticks.ts). Null until
  // it has answered.
  const [checkedAt, setCheckedAt] = useState<Readonly<Record<string, string>> | null>(null);
  const checkedAtRef = useRef<Readonly<Record<string, string>>>({});
  // How many pieces each of those checks was given to, where it carries one.
  const [quantities, setQuantities] = useState<Readonly<Record<string, number>>>({});
  const quantitiesRef = useRef<Readonly<Record<string, number>>>({});
  // When the checks were given that no longer stand, their row's note having been changed since.
  const [beforeNote, setBeforeNote] = useState<Readonly<Record<string, string>>>({});
  const beforeNoteRef = useRef<Readonly<Record<string, string>>>({});
  /** What the server last said of the checks, as this page holds it. */
  const heldChecks = useCallback((): HeldChecks => ({
    checkedAt: checkedAtRef.current, quantities: quantitiesRef.current, beforeNote: beforeNoteRef.current,
  }), []);
  // Where they are kept, as shownChecks was last told: undefined until the
  // server has said, and from an API that does not.
  const placeRef = useRef<string | null | undefined>(undefined);
  const holdServerChecks = useCallback((server: ServerChecks): void => {
    if (server.scope !== undefined) placeRef.current = server.scope?.eventId;
    checkedAtRef.current = server.checkedAt;
    setCheckedAt(server.checkedAt);
    quantitiesRef.current = server.quantities;
    setQuantities(server.quantities);
    beforeNoteRef.current = server.beforeNote;
    setBeforeNote(server.beforeNote);
  }, []);
  // The ticks a sync left here for their author to settle, by name, and why:
  // of other sheets too, which are told of in a line that leads there.
  const [stays, setStays] = useState<ReadonlyMap<string, WhyItStays>>(new Map());
  const staysRef = useRef(stays);
  const keptTicks = useMemo(() => sortKeptTicks(deviceTicks, {
    // A reader who may not tick has nothing waiting here: the queue is the venue team's.
    personId: checksReadOnly ? null : signedInId, venueId: signedInVenue,
    onSheet: (op) => configId !== undefined && onSheet(op, configId, eventId), open: data !== null,
    checkedAt, quantities, place: tickScope?.eventId, stays: (op) => stays.get(tickName(op)), nowMs: correctedNowMs(),
  }), [deviceTicks, checksReadOnly, signedInId, signedInVenue, configId, eventId, data, checkedAt, quantities, tickScope, stays]);
  const pendingCount = keptTicks.mine.length;
  // Whether anything of this person's waits that a sync can send, for any
  // sheet: while it does, the queue is tried again on a timer.
  const queueWaiting = useMemo(() => deviceTicks.some((op) => isTheirs(op, signedInId)
    && !keptTicks.asks.includes(op) && !keptTicks.asksElsewhere.includes(op) && !keptTicks.strays.includes(op)
    && !keptTicks.cleared.some((kept) => kept.op === op)), [deviceTicks, signedInId, keptTicks]);
  // A colleague's tick that the sheet already says adds nothing: it goes from
  // the device without a word.
  useEffect(() => {
    const said = keptTicks.said.filter((op) => !rowInTurn(op.configId, op.rowKey));
    if (said.length === 0) return;
    void Promise.allSettled(said.map(ackProgressIf)).then(listPendingProgress).then(showPending).catch(() => undefined);
  }, [keptTicks, showPending]);

  // What a server's answer to a progress request says of the session. No
  // answer at all (no connection) says nothing, and changes nothing.
  const noteAnswer = useCallback((status: number | null): void => {
    if (status === null || !mountedRef.current) return;
    setSessionEnded(status === 401);
  }, []);

  // The rows this device is writing or has just written, keyed by sheet,
  // address and row (the address is what its writes ask by, so they stand over
  // an answer whichever scope the server then keeps them in), and a count of
  // its writes that have settled. A read of the shared checks leaves such rows
  // as this device left them (`standOver`).
  const ownRowsRef = useRef(new Map<string, OwnRow>());
  const settledWritesRef = useRef(0);
  // The checks made here that the server has said it keeps: when each was pressed, and the server's time for it.
  const takenChecksRef = useRef(new Map<string, string>());
  // This device's waiting ticks that a sync has landed since the shared checks
  // were last read, for the sheet they are of: where the server keeps each, and
  // when it landed on the count above. A read that listed one before it went
  // still has it among those waiting.
  const landedRef = useRef<readonly LandedTick[]>([]);

  // What a sheet shows for a read of its shared checks. `since` is the count
  // of settled writes when the read began: a row written after that is this
  // device's to say, as is any row still being written. `under` is what they
  // are laid over when it is not the server's own answer.
  const shownChecks = useCallback((
    server: ServerChecks, queued: readonly QueuedProgressOp[], sheetId: string, sheetEventId: string | null, since: number, under?: CheckMap,
  ): ShownChecks => {
    const stands = standsOn(sheetRef.current);
    // A check made here at another number than the row reads now says nothing
    // of the row as it is: the server's word on it stays.
    const lay = (over: Map<string, boolean>, rowKey: string, isChecked: boolean, quantity: number | undefined): void => {
      if (!isChecked || stands(rowKey, quantity)) over.set(rowKey, isChecked);
    };
    const prefix = `${sheetId}|${sheetEventId ?? ""}|`;
    const own = new Map<string, boolean>();
    const place = server.scope === undefined ? placeRef.current : server.scope?.eventId;
    let known = server;
    for (const [key, row] of ownRowsRef.current) {
      if (!key.startsWith(prefix) || (row.inFlight === 0 && row.settledAt <= since)) continue;
      // Tapped for one event, it says nothing of the room set for another.
      if (row.forEvent !== null && place !== undefined && place !== row.forEvent) continue;
      const landed = row.inFlight === 0 ? row.landed : undefined;
      // Kept somewhere else than these checks are.
      if (landed?.place !== undefined && place !== undefined && place !== landed.place) continue;
      const rowKey = key.slice(prefix.length);
      // Taken by the server after this reading was asked for: it can be missing there, and is shared all the same.
      const says = known.checkedAt[rowKey] !== undefined && stands(rowKey, known.quantities[rowKey]);
      if (landed !== undefined && says !== row.checked) known = withCheck(known, rowKey, row.checked ? { at: landed.at, quantity: row.quantity } : null);
      lay(own, rowKey, row.checked, row.quantity);
    }
    holdServerChecks(known);
    const landedElsewhere = (op: QueuedProgressOp): boolean => place !== undefined
      && landedRef.current.some((tick) => tick.place !== undefined && tick.place !== place && isSameQueuedTick(tick.op, op));
    // A reader who may not tick has no ticks waiting: the queue is the venue
    // team's. Another person's is not drawn as done: it is not on the sheet
    // yet. Nor is one of this person's own that they are asked about.
    const waiting = checksReadOnlyRef.current ? [] : queued.filter((op) => onSheet(op, sheetId, sheetEventId) && isTheirs(op)
      && !isForAnotherEvent(op, place) && !landedElsewhere(op)
      && isDrawn(judgeKeptTick(op, known.checkedAt[op.rowKey], correctedNowMs(), known.quantities[op.rowKey]), staysRef.current.get(tickName(op))));
    const landedHere = place !== undefined && landedRef.current.some((tick) => tick.place === place && onSheet(tick.op, sheetId, sheetEventId));
    const said = new Map<string, boolean>();
    for (const op of waiting) lay(said, op.rowKey, op.desiredChecked, op.quantity);
    return { checks: standOver(under ?? standingChecks(known, stands), said, own), sending: waiting.length > 0 || own.size > 0 || landedHere };
  }, [holdServerChecks]);

  // The ticks waiting on this device, for a read of the shared checks. The
  // device is asked before the server: a tick sent while the server's answer
  // is on its way is then in one or the other, still listed here or already in
  // what the server says. A device that has said nothing for a second is not
  // waited for: what it last said stands in, the sheet says that its own ticks
  // may be missing, and `answeredLate` runs when it does answer.
  const [deviceSilent, setDeviceSilent] = useState(false);
  const ticksOnDevice = useCallback(async (answeredLate: () => void): Promise<() => readonly QueuedProgressOp[]> => {
    const asked = queuedTicks().then((queued) => { deviceTicksRef.current = queued; return queued; });
    const device = await answeredWithin(asked, DEVICE_WAIT_BEFORE_SENDING_MS);
    if (mountedRef.current) setDeviceSilent(!device.answered);
    if (device.answered) return () => device.value;
    void asked.then(() => {
      if (mountedRef.current) setDeviceSilent(false);
      answeredLate();
    });
    return () => deviceTicksRef.current;
  }, []);
  // The device's own ticks laid over the checks on screen, once it has
  // answered for them. A row tapped since `since` stays as it was tapped.
  const layDeviceTicks = useCallback((sheetId: string, sheetEventId: string | null, since: number): void => {
    const shown = shownChecks(heldChecks(), deviceTicksRef.current,
      sheetId, sheetEventId, since, checksRef.current).checks;
    if (sameChecks(shown, checksRef.current)) return;
    checksRef.current = shown;
    setChecks(shown);
  }, [shownChecks]);

  // A read asked for before the sheet's checks were loaded is made once they are.
  const sharedReadWantedRef = useRef(false);

  // When the shared checks on screen were asked for, on this device's clock:
  // noted by every read of them that lands. While the last read has failed, or
  // has had no answer, `sharedChecksAsOf` is that time and the sheet says it;
  // it is null while the last read landed.
  const sharedAskedAtRef = useRef<number | null>(null);
  const [sharedChecksAsOf, setSharedChecksAsOf] = useState<number | null>(null);
  const sharedReadLanded = useCallback((askedAt: number): void => {
    sharedAskedAtRef.current = askedAt;
    setSharedChecksAsOf(null);
  }, []);
  // The venue's day when the last read began, kept only to draw the sheet
  // again once it turns: the time above stays the same however many reads fail,
  // and on a tablet left on overnight it needs its day beside it by morning.
  const [, setDayOfLastRead] = useState<string | null>(null);

  // The sheet read again from the page itself: from the mark that says it is out of date (SheetStandingMark), or from the
  // line that says its numbers have changed since they were ticked. On poor signal the copy in hand must never be lost, so
  // it stays on screen until another has come, and when none comes that is said where it was asked for.
  const [readingAgain, setReadingAgain] = useState<SheetReading>("no");

  /** Lets go of the sheet on screen, and of all that is known of its checks. */
  const letGoOfSheet = useCallback((): void => {
    // A retry or route change retires PDF work, including A → B → A responses.
    downloadOperationRef.current += 1;
    setDownloadBusy(false);
    setDownloadNotice(null);
    setLoading(true);
    setError(null);
    setData(null);
    setChecks({});
    checksRef.current = {};
    setChecksReading(true);
    setProgressUnavailable(false);
    setProgressNotice(null);
    setChecksReloading(false);
    setChecksReloadFailed(false);
    setTickScope(null);
    setScopeMoved(null);
    shownBeforeRef.current = new Set<string | null>([eventId]);
    setHighlightedRowKey(null);
    setCheckedAt(null);
    checkedAtRef.current = {};
    placeRef.current = undefined;
    landedRef.current = [];
    setQuantities({});
    quantitiesRef.current = {};
    setBeforeNote({});
    beforeNoteRef.current = {};
    sharedReadWantedRef.current = false;
    sharedAskedAtRef.current = null;
    setSharedChecksAsOf(null);
    setReadingAgain("no");
  }, [eventId]);

  // --- Fetch sheet data + progress in parallel ---
  const readSheet = useCallback((askedFrom: "address" | "mark" | "numbers") => {
    if (configId === undefined) return;
    let onScreen = askedFrom !== "address";
    const letGo = (): void => { onScreen = false; letGoOfSheet(); };
    const stays = (why: "failed" | "signed out"): void => {
      setReadingAgain(askedFrom === "mark" ? why : "no");
      if (askedFrom === "numbers") setProgressNotice(NOT_OPENED_AGAIN);
    };
    if (onScreen) {
      setReadingAgain("reading");
      setProgressNotice((said) => (said === NOT_OPENED_AGAIN ? null : said));
    } else letGo();
    fetchCountRef.current += 1;
    const thisFetch = fetchCountRef.current;
    const isCurrent = (): boolean => mountedRef.current
      && thisFetch === fetchCountRef.current && activeConfigRef.current === configId;
    void (async () => {
      const limit = limitReading(undefined);
      try {
        const token = await untilStopped(getAuthToken(), limit.signal);
        if (!isCurrent()) return;
        limit.heard();
        const headers: Record<string, string> = {};
        if (token !== null) headers["Authorization"] = `Bearer ${token}`;

        // Most often the link that opened this sheet has asked for both already (lib/staff-questions-ahead.ts).
        const sheetPath = setupSheetPath(configId, eventId);
        const sheetAsked = aheadOr(sheetPath, token, limit.signal, () => fetch(`${API_URL}${sheetPath}`, { headers, cache: "no-store", signal: limit.signal }));
        sheetAsked.catch(() => undefined);

        // The shared checks are asked for beside the sheet, not after it: on a
        // phone that is a fifth of a second. They wait for the sheet they
        // belong to; one that is refused shows nothing of them. Read again,
        // they are asked for once the sheet in hand is let go of, and with it
        // what this device knew of its checks.
        let shared = false;
        const readChecks = async (): Promise<ChecksRead> => {
          const since = settledWritesRef.current;
          const queued = await ticksOnDevice(() => { if (shared && isCurrent()) layDeviceTicks(configId, eventId, since); });
          const askedAt = Date.now();
          return { since, queued, askedAt, loaded: await readProgress(configId, eventId, headers, { token }) };
        };
        const checksAsked = onScreen ? null : readChecks();
        checksAsked?.catch(() => undefined);

        const sheetRes = await sheetAsked;
        const answeredAt = answerCameAt(sheetRes);

        // Stale-request guard
        if (!isCurrent()) return;
        limit.heard();
        if (onScreen && !sheetRes.ok) {
          // A sign-in that has expired, or a server that is busy or broken, says nothing about the sheet on screen, so it
          // stays. Any other refusal is about the sheet, and is shown in its place.
          const busy = sheetRes.status === 408 || sheetRes.status === 429
            || (sheetRes.status >= 500 && !await isApprovedSnapshotUnavailable(sheetRes.clone()));
          if (!isCurrent()) return;
          if (busy || sheetRes.status === 401) { stays(busy ? "failed" : "signed out"); return; }
        }
        const sheetBody = sheetRes.ok
          ? z.object({ data: HallkeeperSheetV2Schema }).parse(await readJson(sheetRes, limit.signal, limit.heard), CHECKED_AS_IT_IS) : null;
        if (!isCurrent()) return;
        if (sheetBody !== null && sheetBody.data.config.id !== configId) {
          if (onScreen) stays("failed");
          else setError(OTHER_LAYOUT);
          return;
        }
        if (onScreen) letGo();

        if (sheetRes.status === 403) { setError(NO_PERMISSION); return; }
        if (sheetRes.status === 404) {
          // The layout is gone, whoever asked: there is nothing left to compare this address with.
          forgetShownScope(configId, eventId);
          setError("Configuration not found.");
          return;
        }
        if (sheetBody === null) {
          const snapshotUnavailable = await isApprovedSnapshotUnavailable(sheetRes);
          if (!isCurrent()) return;
          setError(snapshotUnavailable ? APPROVED_SNAPSHOT_UNAVAILABLE : refusalWords(sheetRes.status));
          return;
        }

        // Made for this request, never a copy that the browser kept (no-store): it says the server's time, by which the
        // presses made here are told, no further out than the answer was on its way.
        observeServerNow(Date.parse(sheetBody.data.generatedAt), answeredAt);
        sheetRef.current = sheetBody.data;
        setData(sheetBody.data);
        // The room, its words and its paper stand now, and the checks follow.
        setLoading(false);

        // "Reload checks", pressed since, is the read that counts.
        const reloads = progressReloadRef.current;
        const isAwaited = (): boolean => isCurrent() && reloads === progressReloadRef.current;
        const checksNotRead = (): void => {
          if (!isAwaited()) return;
          setChecksReading(false);
          setProgressUnavailable(true);
        };
        const unanswered = window.setTimeout(checksNotRead, UNREAD_CHECKS_TIMEOUT_MS);
        try {
          const { since, queued, askedAt, loaded } = await (checksAsked ?? readChecks());
          if (!isAwaited()) return;
          if (loaded === null) {
            checksNotRead();
          } else {
            // Ticks still waiting to be sent stand on the sheet: it is this
            // hallkeeper's work, and the badge beside it says it is not saved.
            const shown = shownChecks(loaded, queued(), configId, eventId, since);
            checksRef.current = shown.checks;
            setChecks(checksRef.current);
            learnScope(loaded.scope, shown.sending);
            sharedReadLanded(askedAt);
            shared = true;
            setChecksReading(false);
            setProgressUnavailable(false);
          }
        } catch {
          checksNotRead();
          // Progress is an enhancement over the sheet payload. A failed
          // progress fetch must not mask a valid sheet or its 403/404 status.
        } finally {
          window.clearTimeout(unanswered);
        }
      } catch (err: unknown) {
        if (!isCurrent()) return;
        if (onScreen) { stays("failed"); return; }
        // No connection, no answer, one cut short, or a sign-in service that
        // fails: each has words of its own for that, for nobody to read.
        setError(err instanceof z.ZodError ? NOT_A_SHEET : NOT_REACHED);
      } finally {
        limit.end();
        if (isCurrent()) setLoading(false);
      }
    })();
  }, [configId, eventId, letGoOfSheet, shownChecks, ticksOnDevice, layDeviceTicks, learnScope, sharedReadLanded]);
  const loadData = useCallback(() => { readSheet("address"); }, [readSheet]);

  useEffect(() => {
    loadData();
    return () => {
      fetchCountRef.current += 1;
      downloadOperationRef.current += 1;
    };
  }, [loadData]);

  // "Reload checks" asks again for the shared checks only. The sheet already
  // on screen stays whatever happens: on poor signal a hallkeeper must never
  // lose the copy in hand to a second read of the sheet that fails.
  const reloadChecks = useCallback(() => {
    if (configId === undefined) return;
    progressReloadRef.current += 1;
    const thisReload = progressReloadRef.current;
    const sheetFetch = fetchCountRef.current;
    const isCurrent = (): boolean => mountedRef.current && thisReload === progressReloadRef.current
      && sheetFetch === fetchCountRef.current && activeConfigRef.current === configId;
    setChecksReloading(true);
    const unanswered = window.setTimeout(() => {
      if (!isCurrent()) return;
      setChecksReloadFailed(true);
      setChecksReloading(false);
    }, UNREAD_CHECKS_TIMEOUT_MS);
    void (async () => {
      try {
        const token = await getAuthToken();
        if (!isCurrent()) return;
        const headers: Record<string, string> = {};
        if (token !== null) headers["Authorization"] = `Bearer ${token}`;
        const since = settledWritesRef.current;
        let shared = false;
        const queued = await ticksOnDevice(() => { if (shared && isCurrent()) layDeviceTicks(configId, eventId, since); });
        const askedAt = Date.now();
        const loaded = await readProgress(configId, eventId, headers);
        if (!isCurrent()) return;
        // Still unavailable: the sheet and the notice stay, and the notice
        // says the reload failed too.
        if (loaded === null) { setChecksReloadFailed(true); return; }
        const shown = shownChecks(loaded, queued(), configId, eventId, Number.POSITIVE_INFINITY);
        checksRef.current = shown.checks;
        setChecks(checksRef.current);
        learnScope(loaded.scope, shown.sending);
        sharedReadLanded(askedAt);
        shared = true;
        setProgressUnavailable(false);
        setChecksReloadFailed(false);
      } catch {
        if (isCurrent()) setChecksReloadFailed(true);
      } finally {
        window.clearTimeout(unanswered);
        if (isCurrent()) setChecksReloading(false);
      }
    })();
  }, [configId, eventId, shownChecks, ticksOnDevice, layDeviceTicks, learnScope, sharedReadLanded]);

  // --- Read the shared checks again ---
  //
  // The checks are shared: a colleague ticking rows on their own phone, and
  // this device's queued ticks landing, both change what the server holds
  // while this sheet stays open. It is read again every
  // SHARED_CHECKS_REFRESH_MS while the page is in view, when the page is shown
  // again, when the device comes back online and after a drain that settled
  // any of this sheet's queued ticks. The read is laid under this device's
  // own unsettled work (`shownChecks`), so it never undoes a tap. A read that
  // fails, or has no answer in SHARED_CHECKS_READ_TIMEOUT_MS, changes no
  // check: those on screen stand until one lands, and the sheet and its paper
  // say from when other people's are (`sharedChecksAsOf`).
  //
  // The read asks by the sheet's own address, as every write does, so every
  // sheet at one address is answered alike. When the answer's scope is not the
  // one the sheet shows (an event cancelled or booked again, left out of the
  // layout, a booking linked mid-setup), in either direction, the sheet follows
  // it, never silently: it shows what is ticked there and says where its
  // checks count now and where the earlier ones are.
  const checksLive = !loading && data !== null && !checksUnread;
  const checksLiveRef = useRef(checksLive);
  checksLiveRef.current = checksLive;
  const sharedReadRef = useRef(0);
  const refreshChecks = useCallback((): void => {
    if (configId === undefined) return;
    if (!checksLiveRef.current) { sharedReadWantedRef.current = true; return; }
    if (document.visibilityState === "hidden") return;
    sharedReadRef.current += 1;
    const thisRead = sharedReadRef.current;
    const sheetFetch = fetchCountRef.current;
    const shownAtStart = shownScopeRef.current;
    const since = settledWritesRef.current;
    // The newest read wins, and only on the sheet it was made for, showing
    // the scope it began under.
    const isCurrent = (): boolean => mountedRef.current && thisRead === sharedReadRef.current
      && sheetFetch === fetchCountRef.current && activeConfigRef.current === configId
      && shownScopeRef.current === shownAtStart;
    const venueZone = sheetRef.current?.venue.timezone;
    if (venueZone !== undefined) setDayOfLastRead(venueDay(Date.now(), venueZone));
    const readFailed = (): void => { if (isCurrent()) setSharedChecksAsOf(sharedAskedAtRef.current); };
    const unanswered = window.setTimeout(readFailed, SHARED_CHECKS_READ_TIMEOUT_MS);
    void (async () => {
      try {
        const token = await getAuthToken();
        const headers: Record<string, string> = {};
        if (token !== null) headers["Authorization"] = `Bearer ${token}`;
        let shared = false;
        const queued = await ticksOnDevice(() => { if (shared && isCurrent()) layDeviceTicks(configId, eventId, since); });
        // The token and the queue take a moment. A sheet closed since, or a
        // newer read begun, would throw the answer away: do not ask for it.
        if (!isCurrent()) return;
        const askedAt = Date.now();
        const loaded = await readProgress(configId, eventId, headers);
        if (loaded === null) { readFailed(); return; }
        if (!isCurrent()) return;
        const scope = loaded.scope;
        if (scope !== null && scope.eventId !== shownScopeRef.current) {
          // The server keeps this layout's ticks somewhere else now. The sheet
          // goes with it, and says so: it shows what is ticked there, and the
          // ticks made here before stay where they were made (named in the
          // notice). Any it had waiting to send are still its own: they ask by
          // its address, as everything it sends does, so they count in the new
          // place, and the notice says so. A move to no event also asks by the
          // event the checks counted on until now, once, to know whether the
          // notice can lead there.
          const checksOn = await eventChecksCountedOn(configId, shownScopeRef.current, scope.eventId, headers);
          if (!isCurrent()) return;
          const shownBefore = shownBeforeRef.current;
          shownBeforeRef.current = new Set(shownBefore).add(scope.eventId);
          const followed = shownChecks(loaded, queued(), configId, eventId, since);
          landedRef.current = landedRef.current.filter((tick) => tick.at > since);
          shared = true;
          sharedReadLanded(askedAt);
          checksRef.current = followed.checks;
          setChecks(followed.checks);
          shownScopeRef.current = scope.eventId;
          if (!checksReadOnlyRef.current) rememberShownScope(configId, eventId, scope.eventId);
          setTickScope(scope);
          setScopeMoved({
            earlier: [...shownBefore].filter((earlier) => earlier !== scope.eventId), to: scope,
            whileAway: false, sending: followed.sending, checksOn,
          });
          return;
        }
        const shown = shownChecks(loaded, queued(), configId, eventId, since).checks;
        landedRef.current = landedRef.current.filter((tick) => tick.at > since);
        shared = true;
        sharedReadLanded(askedAt);
        if (sameChecks(shown, checksRef.current)) return;
        checksRef.current = shown;
        setChecks(shown);
      } catch {
        // No signal, or no answer: the checks on screen stand, and the sheet says from when they are.
        readFailed();
      } finally {
        window.clearTimeout(unanswered);
      }
    })();
  }, [configId, eventId, shownChecks, ticksOnDevice, layDeviceTicks, sharedReadLanded]);
  const refreshChecksRef = useRef(refreshChecks);
  refreshChecksRef.current = refreshChecks;
  /** Draws the sheet as this device knows it (drawAgain, below). */
  const drawAgainRef = useRef<() => void>(() => undefined);

  // --- The sheet read again in its place ---
  //
  // One line of it was changed, here or by a colleague. The page stays as it
  // stands: what is typed, open or checked on it is not let go of, as it is
  // when the sheet is opened anew (readSheet). The checks are then read again,
  // since one given to another number or note does not stand.
  const takeSheet = useCallback((sheet: HallkeeperSheetV2, answeredAt: number): boolean => {
    const open = sheetRef.current;
    if (!mountedRef.current || open === null || sheet.config.id !== configId || open.config.id !== configId
      || activeConfigRef.current !== configId || activeEventRef.current !== eventId) return false;
    // A newer reading is on the page already.
    if (Date.parse(sheet.generatedAt) < Date.parse(open.generatedAt)) return true;
    observeServerNow(Date.parse(sheet.generatedAt), answeredAt);
    sheetRef.current = sheet;
    setData(sheet);
    drawAgainRef.current();
    refreshChecksRef.current();
    return true;
  }, [configId, eventId]);
  const [sheetReading, setSheetReading] = useState(0);
  const sheetAgain = useCallback(async (): Promise<HallkeeperSheetV2 | null> => {
    if (configId === undefined) return null;
    setSheetReading((readings) => readings + 1);
    try {
      const asked = getAuthToken().then(async (token) => {
        const answer = await fetch(`${API_URL}${setupSheetPath(configId, eventId)}`, { headers: token === null ? {} : { Authorization: `Bearer ${token}` }, cache: "no-store" });
        const answeredAt = Date.now();
        return answer.ok ? { sheet: z.object({ data: HallkeeperSheetV2Schema }).parse(await answer.json()).data, answeredAt } : null;
      });
      const heard = await answeredWithin(asked, SHEET_AGAIN_MS);
      if (!heard.answered || heard.value === null) return null;
      return takeSheet(heard.value.sheet, heard.value.answeredAt) ? heard.value.sheet : null;
    } catch {
      return null;
    } finally {
      if (mountedRef.current) setSheetReading((readings) => readings - 1);
    }
  }, [configId, eventId, takeSheet]);
  /** A tick stays on the device for its author to settle. */
  const stay = useCallback((op: QueuedProgressOp, why: WhyItStays): void => {
    leaveForItsSheet(op);
    if (!mountedRef.current) return;
    staysRef.current = new Map(staysRef.current).set(tickName(op), why);
    setStays(staysRef.current);
    // A check that somebody has cleared since, or whose note is another now, comes off the row at once.
    if (why.why === "cleared" || why.why === "note") drawAgainRef.current();
    // The note that its author has to read is on the row before they are asked about it.
    if (why.why === "note") void sheetAgain();
  }, [sheetAgain]);
  /** Sends what waits (drainQueue, below). */
  const drainQueueRef = useRef<() => void>(() => undefined);
  // One drain per sheet at a time from this page, while another sheet's drain
  // goes ahead even when this one still has a request in flight. A tap that
  // leaves something for the sync while its sheet's drain runs asks for one more.
  const drainingSheetsRef = useRef(new Set<string>());
  const drainOnceMoreRef = useRef(new Set<string>());

  useEffect(() => {
    if (!checksLive) return;
    if (sharedReadWantedRef.current) {
      sharedReadWantedRef.current = false;
      refreshChecks();
    }
    const onShown = (): void => { if (document.visibilityState === "visible") refreshChecks(); };
    const timer = window.setInterval(refreshChecks, SHARED_CHECKS_REFRESH_MS);
    window.addEventListener("online", refreshChecks);
    document.addEventListener("visibilitychange", onShown);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", refreshChecks);
      document.removeEventListener("visibilitychange", onShown);
    };
  }, [checksLive, refreshChecks]);

  // --- Toggle with optimistic UI + offline-resilient server PATCH ---
  //
  // The tap is written to the device's queue BEFORE it is sent: a tablet
  // locked in a dead spot, or a tab closed or discarded while the request is
  // on its way, leaves the tick on the device, and the next sync sends it.
  // While it is being sent it is not counted as waiting (`sendingTicksRef`).
  // Then:
  //   1. PATCH succeeds → UI matches server; this tick is cleared from the
  //      device, and so is any older tick that was queued for the row when
  //      it was tapped, each only while its row still holds it: a newer tick
  //      written over it meanwhile (a later tap, another tab) stays.
  //   2. PATCH fails (network / 5xx) → the tick stays on the device and the
  //      optimistic UI is KEPT. The queue is sent when the server can next
  //      be reached (below). A device that could not keep the tick (no
  //      storage that outlasts the page, a write that did not commit) takes
  //      the check back and says so: it is neither on the server nor here.
  //   3. The server refuses it, or the session has ended → the check is
  //      taken back and the tick cleared from the device, as before. Where
  //      it is somebody's later word on the row that the server holds, the
  //      tick stays on the device, and its author is asked there about it.
  //
  // A clearing that takes back a check still waiting on the device is not sent:
  // the queue is, which finds out whether the server has that check at all.
  //
  // A device can also never answer (device-answer.ts). The tap is then sent
  // without it after a moment, and if the send fails, the check is taken back
  // after a longer wait, as in 2. Neither the row's turn nor the sheet's words
  // wait for the device beyond that: a tick it keeps later is cleared by its
  // own id when it lands, unless it is still waiting to be sent.
  //
  // Each goes with the moment it was pressed, which the server weighs. A row's
  // writes still go out one at a time, in tap order (`inRowOrder`): an API
  // from before that keeps the last one it hears, so two sent side by side
  // could leave it holding the older. The turn is the row's
  // at every address of its sheet, so it holds however the server's
  // scope moves while they wait: a replay still waiting from before the move
  // and a tap made after it share the one turn.
  //
  // An older tick of this person's on the row can wait at another of the
  // sheet's addresses. Whether the server keeps both in one place is the
  // sync's to find out (lib/sheet-tick-sender.ts), so a tap it has taken is
  // then left on the device for the next one, which holds the older against it.
  const handleToggle = useCallback((rowKey: string) => {
    if (configId === undefined || checksUnread || checksReadOnly) return;
    const held = heldUntilReadAgain(sheetRef.current, heldChecks(), rowKey);
    if (held !== null) {
      setProgressNotice(held);
      return;
    }
    const wasChecked = checksRef.current[rowKey] === true;
    const operationKey = `${configId}|${eventId ?? ""}|${rowKey}`;
    const tapNumber = (latestTaps.get(operationKey) ?? 0) + 1;
    latestTaps.set(operationKey, tapNumber);
    const isLatest = (): boolean => latestTaps.get(operationKey) === tapNumber;
    const isCurrent = (): boolean => activeConfigRef.current === configId && activeEventRef.current === eventId && isLatest();
    const ownRows = ownRowsRef.current;
    const unheldRows = unheldRowsRef.current;
    /** How the row stood before this tap, and before any tap under it that nothing holds. */
    const stood = (): RowStood => unheldRows.get(operationKey) ?? { checked: wasChecked, queued: queuedAtTap };
    /** This tap ended with nobody holding it: a later tap that is not saved either goes back to before both. */
    const nothingHolds = (): void => { if (!unheldRows.has(operationKey)) unheldRows.set(operationKey, stood()); };
    let takenBack = false;
    /** Takes the check back on screen, and says so, but where its line says it (null). Whether
     *  anybody was told: not once the row was tapped again, or its sheet was left. */
    const rollback = (words: string | null = NOT_SAVED): boolean => {
      if (!isCurrent()) return false;
      takenBack = true;
      const { checked } = stood();
      checksRef.current = toggleCheck(checksRef.current, rowKey, checked);
      setChecks(checksRef.current);
      const row = ownRows.get(operationKey);
      if (row !== undefined) ownRows.set(operationKey, { ...row, checked });
      setProgressNotice(words);
      return mountedRef.current;
    };
    const desiredChecked = !wasChecked;
    // A check goes with the number the row reads now: it stands for no other.
    const open = sheetRef.current;
    const quantity = desiredChecked && open !== null ? rowsOf(open).find((row) => row.key === rowKey)?.qty : undefined;
    const given = quantity === undefined ? {} : { quantity };
    // Kept with it on the device: how old that number is.
    const readAt = quantity === undefined || open === null ? {} : { sheetReadAt: open.generatedAt };
    // And what the sheet has of the row's changes: a note changed since is one nobody here has read.
    const changes = open?.lineChanges;
    const lineRead = !desiredChecked || changes === undefined || changes.version === null ? {}
      : { lineRead: { version: changes.version, last: lastChangeOf(rowKey, changes) } };
    // On an event's sheet it is for the event whose checks it shows, and for no other.
    const pressed = eventId === null ? {} : { countsOn: shownScopeRef.current };
    const forEvent = eventOfPress({ configId, eventId, rowKey, desiredChecked, queuedAt: "", ...pressed });
    // When it was pressed, by the server's clock: after all that the sheet says of the row, which is what was pressed on.
    const cleared = checkedAtRef.current[rowKey];
    // One given to another number left the row open: a clearing is not of that one.
    const openThere = cleared === undefined || !standsOn(open)(rowKey, quantitiesRef.current[rowKey]);
    const seen = [cleared, ...deviceTicksRef.current.filter((op) => op.rowKey === rowKey && onSheet(op, configId, eventId)).map((op) => {
      const why = staysRef.current.get(tickName(op));
      return why?.why === "cleared" ? why.at : undefined;
    })].flatMap((at) => (at === undefined ? [] : [Date.parse(at) + 1]));
    const pressedAt = new Date(Math.max(correctedNowMs(), ...seen)).toISOString();

    checksRef.current = toggleCheck(checksRef.current, rowKey, desiredChecked);
    setChecks(checksRef.current);
    setProgressNotice(null);

    // The row is this device's to say until its write has settled, and for
    // any read of the shared checks that began before it did.
    const rowBefore = ownRows.get(operationKey);
    const unheld = unheldRows.get(operationKey);
    // Taken back already: the row stands as it is shown now.
    if (unheld !== undefined && (rowBefore?.inFlight ?? 0) === 0) unheldRows.set(operationKey, { ...unheld, checked: wasChecked });
    ownRows.set(operationKey, {
      checked: desiredChecked, forEvent, quantity, inFlight: (rowBefore?.inFlight ?? 0) + 1, settledAt: rowBefore?.settledAt ?? 0,
    });
    const settleRow = (): void => {
      settledWritesRef.current += 1;
      const row = ownRows.get(operationKey);
      if (row !== undefined) ownRows.set(operationKey, { ...row, inFlight: row.inFlight - 1, settledAt: settledWritesRef.current });
    };

    const finishWrite = beginProgressWrite(configId);
    const author = signedAs(useAuthStore.getState().user?.venueId);
    // Another person's tick on the row that says something else, or says it of
    // another event, is not lost to this tap: it is set aside for them, before
    // the tap takes its place.
    const setAsideOthers = async (queued: readonly QueuedProgressOp[]): Promise<void> => {
      for (const op of queued) {
        if (op.rowKey === rowKey && onSheet(op, configId, eventId) && op.authorUserId !== author?.authorUserId
          && (op.desiredChecked !== desiredChecked || eventOfPress(op) !== forEvent)) {
          await setAsideReplaced(op, author);
        }
      }
    };
    // What the device held for the row when it was tapped: older than this
    // tap, so retired once the server holds it. Listed before the tap is
    // written, which replaces whatever its own key held.
    const queuedOnRow = queuedTicks().then((queued) => queued.filter((op) => op.configId === configId && op.rowKey === rowKey));
    const queuedAtTap = queuedOnRow.then((queued) => queued.filter((op) => onSheet(op, configId, eventId)));
    const queuedElsewhere = queuedOnRow.then((queued) => queued.filter((op) => !onSheet(op, configId, eventId) && op.authorUserId === author?.authorUserId));
    let leftForSync = false;
    // The tap on the device, or null where the device has not kept it.
    const kept = queuedAtTap.then(setAsideOthers).then(() => enqueueProgress(configId, rowKey, desiredChecked, eventId, author, {
      tappedAt: pressedAt, ...(desiredChecked || openThere ? {} : { against: cleared }), ...given, ...readAt, ...pressed, ...lineRead,
    }, openThere)).then((op) => {
      sendingTicksRef.current.add(op);
      return op;
    }, () => null);
    // Both ends to the wait for the device, each counted from the tap.
    const keptBeforeSend = answeredWithin(kept, DEVICE_WAIT_BEFORE_SENDING_MS);
    const keptAfterAll = answeredWithin(kept, DEVICE_WAIT_AFTER_FAILED_SEND_MS);
    // The server holds this tap, the newest word on the row: the tap is
    // cleared from the device, and so is every tick queued for the row
    // before it, each only while its row still holds it.
    const clearFromDevice = async (landed: string | null | undefined): Promise<void> => {
      // One that fails is left queued: the next sync finds the server already holds it.
      await Promise.allSettled([
        queuedAtTap.then(async (queued) => {
          for (const op of queued) {
            if (!(await isStillQueued(op))) continue;
            await setAsideOthers([op]);
            await ackProgressIf(op);
          }
        }),
        kept.then(async (tick) => {
          if (tick === null) return;
          for (const op of landed === undefined ? [] : await queuedElsewhere) {
            if (await isStillQueued(op)) leftForSync = true;
          }
          if (!leftForSync) await ackProgressIf(tick);
        }),
      ]);
    };
    // The check was taken back. The tick the row held before this tap (an
    // offline check, say) is the person's word again, as the check put back
    // on screen shows: it goes back on the device, only while the row still
    // holds this tap. With none before it, or once the row was tapped again,
    // the tap is cleared.
    const takeOffDevice = async (): Promise<void> => {
      const tick = await kept;
      if (tick === null) return;
      const queued = isLatest() ? await answeredWithin(stood().queued, DEVICE_WAIT_BEFORE_SENDING_MS) : null;
      const before = queued?.answered === true ? queued.value.find((op) => sameQueueRow(op, tick)) : undefined;
      const put = await (before === undefined ? ackProgressIf(tick) : restoreProgressIf(tick, before)).catch(() => false);
      // Back in its place, it is no longer one that was replaced.
      if (put && before !== undefined && !isTheirs(before, author?.authorUserId ?? null)) discardRefused(tickName(before));
    };
    // What is left to do on the device once the tap's end is known: done
    // whenever the device answers.
    let onDevice: Promise<void> = Promise.resolve();
    // The turn resolves whether the tap's end is known: not yet when it could
    // not be sent and the device has not answered for it.
    void inRowOrder(configId, rowKey, async (): Promise<boolean> => {
      const device = await keptBeforeSend;
      // It takes back a check that waits here and that the server is not known to have. Sent now it would take off
      // whatever check stands there: the sync looks first, and settles the two of them.
      const undoes = desiredChecked || !device.answered ? undefined : device.value?.undoes;
      const ownCheck = undoes?.map((at) => takenChecksRef.current.get(at)).find((at) => at !== undefined);
      if (undoes !== undefined && ownCheck === undefined) {
        unheldRows.delete(operationKey);
        leftForSync = true;
        return true;
      }
      let result: ReplayResult;
      // Where the server kept the tick, when it took it and said where, and what stands on the row.
      let landed: TakenTick = { place: undefined };
      let refused: WhyItStays | null = null;
      try {
        const token = await getAuthToken();
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (token !== null) headers["Authorization"] = `Bearer ${token}`;
        const res = await fetch(progressUrl(configId, eventId), {
          method: "PATCH", headers, body: JSON.stringify({ rowKey, checked: desiredChecked, ...given, pressedAt, ...(forEvent === null ? {} : { forEvent }), ...lineRead }),
        });
        result = { ok: res.ok, status: res.status };
        if (res.ok) landed = await landedIn(res);
        else refused = await whyItStays(res);
      } catch {
        // No response at all — treat as offline / retriable.
        result = { ok: false, status: null };
      }
      noteAnswer(result.status);

      // Somebody's later word on the row stands, a clearing, a check or another note: this one is not on the sheet. Its line asks
      // about it, or the sync names it, while the device has it; the row reads as it was until the checks are read again.
      const { stands } = landed;
      const anotherStands = stands !== undefined && quantity !== undefined && !tickStandsFor(stands.quantity, quantity);
      if (device.answered && device.value !== null && (anotherStands || refused?.why === "cleared" || refused?.why === "note" || refused?.why === "asked")) {
        rollback(null);
        if (refused === null) leftForSync = true;
        else stay(device.value, refused);
        unheldRows.delete(operationKey);
        return true;
      }

      if (result.ok && !anotherStands) {
        // The server chooses where the tick is kept, from the sheet's address
        // and the layout's events. If it kept it somewhere else than the sheet
        // shows, the layout's events have changed since: read the shared
        // checks now, so the sheet follows and says so at once.
        if (landed.place !== undefined && landed.place !== shownScopeRef.current) refreshChecksRef.current();
        // A Day Board opened since the press counts it too.
        tellSheetChecksMoved(configId);
        const check = stands ?? { at: new Date(correctedNowMs()).toISOString(), quantity };
        // Until the next read: what this sheet knows of the row's check.
        if (isCurrent()) {
          holdServerChecks(withCheck(heldChecks(), rowKey, desiredChecked ? check : null));
        }
        if (desiredChecked && isTheirCheck(pressedAt, stands)) takenChecksRef.current.set(pressedAt, check.at);
        unheldRows.delete(operationKey);
        const own = ownRows.get(operationKey);
        if (own !== undefined && isLatest()) ownRows.set(operationKey, { ...own, landed: { place: landed.place, at: check.at } });
        onDevice = clearFromDevice(landed.place);
        if (device.answered) await answeredWithin(onDevice, DEVICE_WAIT_BEFORE_SENDING_MS);
        return true;
      }

      // The server actively REJECTED the toggle (revoked access, deleted
      // row, bad payload). Replaying it could never succeed, so it is not
      // left waiting — revert the optimistic flip so the UI stays honest
      // about what the server actually holds. A 401 (the session has ended)
      // is reverted too, not queued: the hallkeeper is told at once, as the
      // Day Board tells them. A tick already queued that meets a 401 on
      // replay is kept (resolveReplayDisposition), and while any waits the
      // badge asks for a sign-in (sessionEnded).
      if (result.ok || result.status === 401 || (result.status !== null && isReplayStatusTerminal(result.status))) {
        nothingHolds();
        const told = rollback(refused?.why === "event" ? NOT_FOR_THIS_EVENT : refused?.why === "note" ? noteChangedWords(refused, open) : NOT_SAVED);
        if (refused?.why === "note") void sheetAgain();
        // Nobody was told on a sheet left by then: the tick waits, and the next
        // sync sends it, or names it once it is refused for good.
        if (told || !isLatest()) onDevice = takeOffDevice();
        if (device.answered) await answeredWithin(onDevice, DEVICE_WAIT_BEFORE_SENDING_MS);
        return true;
      }

      // Retriable failure (offline / 5xx / 408 / 429) — the tick waits on
      // the device and the optimistic UI is KEPT. A device that did not keep
      // it takes the check back: it is neither on the server nor here.
      if (!device.answered) {
        nothingHolds();
        return false;
      }
      if (device.value === null) { nothingHolds(); rollback(); }
      else {
        unheldRows.delete(operationKey);
        // The check it takes back is there: it waits as a clearing of that one.
        if (ownCheck !== undefined) await restoreProgressIf(device.value, { ...device.value, undoes: undefined, against: ownCheck }).catch(() => false);
      }
      return true;
    }).then(async (ended) => {
      if (ended) return;
      // The row's turn is over; the check stands, and the sheet says it is
      // saving, until the device answers or the longer wait ends. A send that
      // took longer than that to fail finds what the device has said since.
      const device = await heardByNow(kept, keptAfterAll);
      const told = (!device.answered || device.value === null) && rollback();
      // Kept in the end, the tick waits there for the next sync, unless the
      // person was told it was not saved, or has tapped the row again since.
      onDevice = kept.then(() => (told || !isLatest() ? takeOffDevice() : undefined));
    }).finally(() => {
      void onDevice.then(() => kept).then((tick) => {
        if (tick !== null) sendingTicksRef.current.delete(tick);
        if (isLatest()) unheldRows.delete(operationKey);
        return queuedTicks();
        // A read of the shared checks that waited for the device can have listed
        // the tick just before it went, and the server can have taken a tap whose
        // answer was lost: what it holds is read once more.
      }).then(showPending).then(() => {
        if (takenBack) refreshChecksRef.current();
        if (!leftForSync) return;
        if (drainingSheetsRef.current.has(configId)) drainOnceMoreRef.current.add(configId);
        else drainQueueRef.current();
      });
      settleRow();
      finishWrite();
    });
  }, [configId, eventId, checksUnread, checksReadOnly, beginProgressWrite, showPending, noteAnswer, holdServerChecks, heldChecks, stay, sheetAgain, setAsideReplaced, discardRefused]);

  // The sheet as this device knows it, drawn at once and with no connection
  // too: what the server last said, with the ticks that wait here laid over it.
  const drawAgain = useCallback((): void => {
    if (configId === undefined || !checksLiveRef.current) return;
    const shown = shownChecks(heldChecks(), deviceTicksRef.current,
      configId, eventId, Number.POSITIVE_INFINITY).checks;
    checksRef.current = shown;
    setChecks(shown);
  }, [configId, eventId, shownChecks]);

  // Somebody else has signed in on the open sheet: it is drawn again without
  // the last person's waiting ticks.
  const drawnForRef = useRef(signedInId);
  useEffect(() => {
    if (drawnForRef.current === signedInId) return;
    drawnForRef.current = signedInId;
    if (configId === undefined || !checksLiveRef.current) return;
    drawAgain();
    if (signedInId !== null) refreshChecksRef.current();
  }, [signedInId, configId, drawAgain]);

  drawAgainRef.current = drawAgain;

  // --- Send one sheet's queued ticks ---
  //
  // They go by the one sender every page shares (lib/sheet-tick-sender.ts).
  // This page says what comes of them: the badge, the activity line, the ones
  // that are asked about, and the ones refused for good, each set aside with
  // the names it has on the open sheet.
  //
  // `untaggedEventId` is the address a tick queued before ticks carried an
  // event goes by: the open sheet's, and such a tick is only ever drained there.
  const drainSheet = useCallback(async (
    sheetId: string, queued: readonly QueuedProgressOp[], untaggedEventId: string | null,
  ): Promise<void> => {
    if (drainingSheetsRef.current.has(sheetId)) return;
    drainingSheetsRef.current.add(sheetId);
    /** What the sheet shows once ticks have landed, or been refused and set
     *  aside: what the server now holds, not what was hoped for. */
    const showAnswers = ({ moved }: SentTicks): void => {
      if (moved && mountedRef.current && activeConfigRef.current === sheetId) refreshChecksRef.current();
      readRefused();
    };
    const showQueue = (): Promise<void> => listPendingProgress().then(showPending, () => undefined);
    if (mountedRef.current) setSyncingConfigs((previous) => new Set(previous).add(sheetId));
    const { rest, ...sent } = await sendSheetTicks(sheetId, queued, {
      untaggedEventId,
      heard: noteAnswer,
      stays: stay,
      landed: (op, { place, stands }) => {
        const check = op.desiredChecked ? stands ?? { at: tappedWhen(op), quantity: op.quantity } : null;
        if (check !== null && isTheirCheck(tappedWhen(op), stands)) takenChecksRef.current.set(tappedWhen(op), check.at);
        // Until the next read, which may not get through: what the open sheet knows of the row's check.
        if (checksLiveRef.current && activeConfigRef.current === sheetId && onSheet(op, sheetId, activeEventRef.current) && place === placeRef.current) {
          holdServerChecks(withCheck(heldChecks(), op.rowKey, check));
        }
        settledWritesRef.current += 1;
        landedRef.current = [...landedRef.current, { op, place, at: settledWritesRef.current }];
      },
      setAside: async (op, status, why) => {
        const open = sheetRef.current;
        const named = open !== null && open.config.id === op.configId;
        await refusedStore.setAside(tickName(op), {
          op, item: named ? rowItem(open, op.rowKey) : null, sheet: named ? open.config.name : null, ...why,
        }, status);
      },
    });
    await showQueue();
    drainingSheetsRef.current.delete(sheetId);
    if (mountedRef.current) setSyncingConfigs((previous) => {
      const next = new Set(previous);
      next.delete(sheetId);
      return next;
    });
    showAnswers(sent);
    if (drainOnceMoreRef.current.delete(sheetId)) drainQueueRef.current();
    if (rest !== null) void rest.then((settled) => showQueue().then(() => { showAnswers(settled); }));
  }, [showPending, noteAnswer, stay, holdServerChecks, refusedStore, readRefused]);

  // --- Send everything this person has queued on this device ---
  //
  // The queue belongs to the device, not to the sheet on screen: a tick
  // queued on the Grand Hall's sheet must not wait for that sheet to be
  // opened again on this device while the Day Board reads the room as rows
  // short. Each sheet's ticks drain on their own, so a reply that never comes
  // for one room does not hold up another's.
  const drainQueue = useCallback((): void => {
    void (async () => {
      let queued: readonly QueuedProgressOp[];
      try {
        queued = await listPendingProgress();
      } catch {
        return;
      }
      if (!mountedRef.current) return;
      showPending(queued);
      const openSheet = activeConfigRef.current;
      const sending = [...sendingTicksRef.current];
      const bySheet = new Map<string, QueuedProgressOp[]>();
      for (const op of queued) {
        // A tick a tap here is sending now is that tap's to settle. Read
        // against the server before the tap's turn has come, it could look
        // already done (a clearing tapped while the check before it is still
        // on its way), and be cleared from the device after its own send
        // failed. If that send fails it stays queued for the next sync.
        if (sending.some((tick) => isSameQueuedTick(op, tick))) continue;
        // Another person's tick waits for them.
        if (!isTheirs(op)) continue;
        // A tick queued before ticks carried an event names none; it belongs
        // to the event of the sheet it was made on, so it waits for that sheet.
        if (op.eventId === undefined && op.configId !== openSheet) continue;
        const ops = bySheet.get(op.configId) ?? [];
        ops.push(op);
        bySheet.set(op.configId, ops);
      }
      for (const [sheetId, ops] of bySheet) void drainSheet(sheetId, ops, activeEventRef.current);
    })();
  }, [drainSheet, showPending]);
  drainQueueRef.current = drainQueue;

  // When the queue is sent: on opening a sheet (an earlier visit may have
  // left ticks), when their author signs in on it, when the device comes back
  // online, when the page is shown again, and, while anything of theirs still
  // waits, every QUEUE_RETRY_MS. A tick
  // queued on a 5xx or a blip never sees an "online" event, so the timer is
  // what sends it; a try that finds no connection fails at once and costs
  // nothing. A reader who may not tick sends nothing.
  useEffect(() => {
    if (configId === undefined || checksReadOnly) return;
    drainQueue();
    const onShown = (): void => { if (document.visibilityState === "visible") drainQueue(); };
    window.addEventListener("online", drainQueue);
    document.addEventListener("visibilitychange", onShown);
    return () => {
      window.removeEventListener("online", drainQueue);
      document.removeEventListener("visibilitychange", onShown);
    };
  }, [configId, eventId, shownScope, checksReadOnly, signedInId, drainQueue]);

  useEffect(() => {
    if (!queueWaiting || checksReadOnly) return;
    const timer = window.setInterval(drainQueue, QUEUE_RETRY_MS);
    return () => { window.clearInterval(timer); };
  }, [queueWaiting, checksReadOnly, drainQueue]);

  // The rest of what they left here goes as they sign in on a sheet, too.
  useKeptWorkAtSignIn(SENT_BY_THE_SHEET);

  const removeKept = (op: QueuedProgressOp): Promise<void> => ackProgressIf(op).then(listPendingProgress).then(showPending);
  const navigate = useNavigate();
  const clock = { nowMs: correctedNowMs(), timeZone: data?.venue.timezone ?? "Europe/London" };
  const serverHolds = { checkedAt, quantities, place: tickScope?.eventId };

  // --- One line of the approved sheet, changed by the venue ---
  //
  // Never kept on the device to be sent later: with no connection nothing is
  // sent and the form keeps what was typed. A lost answer is looked for on the
  // sheet before anything is said of it.
  const sendLine = useCallback(async (press: LinePress): Promise<LineAnswer> => {
    if (configId === undefined || !navigator.onLine) return press.askedAgain ? stillUnheard("offline") : NO_CONNECTION;
    const open = sheetRef.current;
    const when = (iso: string): string => doneWhen(iso, correctedNowMs(), open?.venue.timezone ?? "Europe/London");
    /** The sheet that came with the answer, or read again where none did. Resolves the one on the page, which can be newer than either. */
    const show = async (sheet: HallkeeperSheetV2 | null): Promise<HallkeeperSheetV2 | null> =>
      (sheet !== null && takeSheet(sheet, Date.now())) || await sheetAgain() !== null ? sheetRef.current : null;
    try {
      const asked = changeSheetLine(configId, eventId, press.change, press.key);
      const heard = await answeredWithin(asked, LINE_ANSWER_MS);
      if (heard.answered) {
        // A check of the line may not stand any more: a Day Board that is open counts again.
        tellSheetChecksMoved(configId);
        return { kind: "made", sheet: await show(heard.value.sheet) };
      }
      // An answer that comes in the end is shown when it does.
      void asked.then(({ sheet }) => show(sheet)).catch(() => undefined);
    } catch (error) {
      if (!saveMayHaveLanded(error)) {
        if (error instanceof ApiError && error.code === SHEET_LINE_REFUSALS.changedSince) void sheetAgain();
        return refusalOf(error, press, when);
      }
    }
    const sheet = await sheetAgain();
    if (sheet === null) return NOBODY_CAN_TELL;
    return ownChange(press.key, sheet.lineChanges) === undefined ? NOT_ON_THE_SHEET : { kind: "made", sheet };
  }, [configId, eventId, takeSheet, sheetAgain]);
  const readLinesAgain = useCallback((): void => {
    // Not read in its place: opened again as a whole, which says why where it cannot be.
    void sheetAgain().then((sheet) => { if (sheet === null && mountedRef.current) readSheet("numbers"); });
  }, [sheetAgain, readSheet]);
  const lookedAtOther = useCallback(async ({ snapshotId, made }: OtherPlanChanges): Promise<string | null> => {
    const forEvent = sheetRef.current?.lineChanges?.eventId ?? null;
    if (configId === undefined || forEvent === null) return NOT_SAVED_LOOKED;
    try {
      const heard = await answeredWithin(lookedAtLineChanges(configId, { snapshotId, forEvent, last: Math.max(...made.map((change) => change.number)) }), LINE_ANSWER_MS);
      if (!heard.answered) return NOT_SAVED_LOOKED;
    } catch (error) {
      return error instanceof ApiError && error.status === 401
        ? "Your sign-in has expired, so that was not saved. Sign in again in another tab, then press again." : NOT_SAVED_LOOKED;
    }
    return await sheetAgain() === null ? "Saved. The sheet could not be read again just now, so these are still shown here." : null;
  }, [configId, sheetAgain]);
  const lineChange = useMemo(() => ({
    place: `${configId ?? ""}|${eventId ?? ""}`,
    send: sendLine, look: sheetAgain, readAgain: readLinesAgain, reading: sheetReading > 0, looked: lookedAtOther,
    checkedAt: (rowKey: string): string | undefined => checkedAt?.[rowKey],
  }), [configId, eventId, sendLine, sheetAgain, readLinesAgain, sheetReading, lookedAtOther, checkedAt]);
  const keptLines = <SheetKeptTicks
    kept={keptTicks}
    shared={serverHolds}
    itemOf={(rowKey) => (data === null ? null : rowItem(data, rowKey)) ?? rowKey.split("|")[2] ?? rowKey}
    clock={clock}
    onSet={(op) => {
      if (checksReading && data !== null) return "The shared checks are still being read, so nothing was changed. Press this again in a moment.";
      if (progressUnavailable || data === null) return "The shared checks are not loaded, so nothing was changed. Reload them, then press this again.";
      const held = heldUntilReadAgain(data, heldChecks(), op.rowKey);
      if (held !== null) return held;
      // Checked on a sheet without the note that stands: that has to be on this one before it is checked again.
      const noted = keptTicks.noted.find((row) => row.op === op);
      if (noted !== undefined && Date.parse(data.generatedAt) < Date.parse(noted.at)) {
        void sheetAgain();
        return "The new note is not on this page yet, so nothing was changed. It is being read: press this again once you have read it.";
      }
      if ((checksRef.current[op.rowKey] === true) !== op.desiredChecked) handleToggle(op.rowKey);
      // Made for another event, and this one's row reads so already: there is nothing to send.
      else if (keptTicks.strays.includes(op)) void removeKept(op).catch(() => undefined);
      return null;
    }}
    onRemove={removeKept}
    onOpen={(op) => { void navigate(sheetOf(op)); }}
  />;

  const handleDownload = useCallback(() => {
    if (configId === undefined || downloadBusy) return;
    const operation = ++downloadOperationRef.current;
    const isCurrent = (): boolean => mountedRef.current
      && activeConfigRef.current === configId && downloadOperationRef.current === operation;
    void (async () => {
      setDownloadBusy(true);
      setDownloadNotice(null);
      try {
        const token = await getAuthToken();
        if (!isCurrent()) return;
        const headers: Record<string, string> = {};
        if (token !== null) headers["Authorization"] = `Bearer ${token}`;
        const res = await fetch(`${API_URL}/hallkeeper/${configId}/sheet?download=true${eventQuery === "" ? "" : `&${eventQuery}`}`, { headers });
        if (!isCurrent()) return;
        if (!res.ok) {
          const snapshotUnavailable = await isApprovedSnapshotUnavailable(res);
          if (!isCurrent()) return;
          if (snapshotUnavailable) {
            // The current authority has failed: retire both screen and print copies.
            setData(null);
            setError(APPROVED_SNAPSHOT_UNAVAILABLE);
            return;
          }
          setDownloadNotice({
            kind: "error",
            message: "PDF could not be downloaded. Try again or use Print.",
          });
          return;
        }
        if (res.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/pdf") {
          throw new Error("The download response is not a PDF.");
        }
        const blob = await res.blob();
        if (!isCurrent()) return;
        const url = URL.createObjectURL(blob);
        try {
          const a = document.createElement("a");
          a.href = url;
          // Never the layout's id: a visitor's plan opens to whoever holds it, and files are forwarded.
          a.download = sheetFileName(sheetRef.current?.config.name);
          a.click();
        } finally {
          URL.revokeObjectURL(url);
        }
        setDownloadNotice({ kind: "success", message: "PDF download started." });
      } catch {
        if (!isCurrent()) return;
        setDownloadNotice({
          kind: "error",
          message: "PDF could not be downloaded. Try again or use Print.",
        });
      } finally {
        if (isCurrent()) setDownloadBusy(false);
      }
    })();
  }, [configId, downloadBusy, eventQuery]);

  const handlePrint = useCallback(() => { window.print(); }, []);

  // Paper leaves the room and cannot be put right: its boxes and its count are
  // the shared sheet's, and what this device has changed and the server does
  // not have yet is said beside them.
  const shared = useMemo((): CheckMap => (checkedAt === null ? {} : standingChecks({ checkedAt, quantities, beforeNote }, standsOn(data))), [data, checkedAt, quantities, beforeNote]);
  const unshared = useMemo(() => unsharedNotes(data, checks, shared), [data, checks, shared]);
  // Said on its row, on the screen and on paper: it was checked at another number, or before its note was changed.
  const numbers = useMemo(() => numberNotes(data, checks, { checkedAt: checkedAt ?? {}, quantities, beforeNote }, keptTicks.mine), [data, checks, checkedAt, quantities, beforeNote, keptTicks]);
  // Kept from one tick to the next: the printed copy's plan finds a place for every number from them.
  const chairNotes = useMemo(() => (data === null ? [] : chairNotesOnPlan(data)), [data]);
  /** Where the chairs stand that the printed copy's plan has no room to number. */
  const namePlaces = useMemo((): ReturnType<typeof chairNamePlaces> => {
    const saved = prepareFrozenPlan(data?.floorPlan);
    return saved.kind === "saved" ? chairNamePlaces(chairNotes, saved.plan, ON_PAPER) : new Map();
  }, [chairNotes, data]);
  const paperWords = useMemo((): ReturnType<typeof lineWords> => (data === null ? new Map() : lineWords(data)), [data]);
  // The printed copy states its own printed minute ("…, printed 17 Oct 06:02").
  const printedAt = usePrintedAt();
  // Whether this screen is still the version in force, asked again while it stays open (goal 05).
  const standingResult = useSheetStanding(data?.paperCheck);
  const standing = describeSheetStanding(standingResult, data?.approval?.version ?? null, data?.lineChanges);
  const outOfForce = standing !== null && !standing.inForce;
  // The event this sheet was opened for, read once for the screen and the printed copy, so the two cannot differ.
  const eventContext = useHallkeeperContext(data?.config.id, eventId);
  const eventNotGoingAhead = eventContext.context?.notGoingAhead === true;

  if (loading) {
    return <main className="hk-page hk-sheet-state" aria-label="Hallkeeper sheet loading">
      <SheetNavigation />
      <div className="hk-state-card">
        <h1>Hallkeeper sheet</h1>
        <ActivityStatus variant="panel">Loading sheet…</ActivityStatus>
      </div>
    </main>;
  }

  if (error !== null || data === null) {
    const isPermissionError = error === NO_PERMISSION;
    return <main className="hk-page hk-sheet-state" aria-label="Hallkeeper sheet unavailable">
      <SheetNavigation />
      <section className="hk-state-card" aria-labelledby="hallkeeper-error-title">
        <h1 id="hallkeeper-error-title" role="alert">{error ?? "Configuration not found"}</h1>
        <p>{WHAT_TO_DO[error ?? ""] ?? "Check that the handoff link is current, then try again."}</p>
        {/* Trying again cannot grant access: the way out is the navigation above. */}
        {isPermissionError ? null : <button type="button" className="hk-button hk-button-primary hk-retry-btn" onClick={loadData}>Try Again</button>}
        {error === SIGN_IN_UNCHECKED && <Link className="hk-text-button" to={authRouteWithReturnTo("/login", location.pathname + location.search)}>Sign in</Link>}
        {/* Ticks refused for good stay named where the sheet cannot load: a
            sheet whose layout is gone is the one place its ticks are looked for. */}
        <RefusedWorkLines lines={refusedLines} onDiscard={discardRefused} lineClassName="hk-notice" buttonClassName="hk-button" />
        {keptLines}
      </section>
    </main>;
  }

  const parsedInstructions = EventInstructionsSchema.nullable().safeParse(data.instructions ?? null);
  const instructions = parsedInstructions.success ? parsedInstructions.data : null;
  const approval = data.approval ?? null;
  const guests = sheetGuests(data);
  const drawnForAnother = drawnForAnotherWords(guests);
  const doorSummary = instructions === null ? null : buildDoorScheduleSummary(instructions.doorSchedule);
  // The day guests come in, as the PDF counts it: the notes and the doors date a time on any other.
  const eventDay = data.timing === null ? null : venueDay(Date.parse(data.timing.eventStart), data.venue.timezone);
  // From when the shared checks are, on the venue's clock, while they cannot be read again.
  const checksReadAt = sharedChecksAsOf === null ? null
    : deadlineWhen(new Date(sharedChecksAsOf).toISOString(), data.venue.timezone, venueDay(Date.now(), data.venue.timezone));

  // Said on each row, and here with the way to read the sheet again; a press on such a row says it in the line's place.
  const since = [...checkedSinceNotes(data, { checkedAt: checkedAt ?? {}, quantities, beforeNote })];
  const pressHeld = since.some(([, words]) => progressNotice?.endsWith(words) === true);
  const sinceOpened = since.filter(([rowKey]) => checks[rowKey] !== true);
  const openAgain = <button type="button" className="hk-text-button" onClick={() => { readSheet("numbers"); }} aria-busy={readingAgain === "reading"}>
    {readingAgain === "reading" && <ActivityIndicator size={14} />}
    {readingAgain === "reading" ? "Opening the sheet again…" : "Open the sheet again"}
  </button>;

  return <main className="hk-page hk-focused-page" aria-label={`Hallkeeper sheet for ${data.config.name} at ${data.venue.name}`}>
    <HallkeeperWorkspace key={data.config.id} data={data} eventContext={eventContext} checks={checks} onToggle={handleToggle}
      highlightedRowKey={highlightedRowKey} onHighlight={setHighlightedRowKey} disabled={checksUnread} checksReading={checksReading}
      checksReadOnly={checksReadOnly} rowNotes={joinNotes(numbers, keptRowNotes(keptTicks, serverHolds, clock))} outOfForce={outOfForce} lineChange={lineChange}
      downloadBusy={downloadBusy} onDownload={handleDownload} onPrint={handlePrint}
      notices={<>
        {standing !== null && <SheetStandingMark standing={standing} opening={readingAgain} onOpen={() => { readSheet("mark"); }} />}
        {pendingCount > 0 && <OfflinePendingBadge count={pendingCount} sessionEnded={sessionEnded} />}
        {configId !== undefined && (progressWrites.get(configId) ?? 0) > 0 && <ActivityStatus>Saving shared checks…</ActivityStatus>}
        {configId !== undefined && syncingConfigs.has(configId) && <ActivityStatus>Syncing saved checks…</ActivityStatus>}
        {progressUnavailable && <div className="hk-notice" role="alert">{checksReloadFailed ? "Shared checks still could not be loaded." : "Shared checks could not be loaded."} The layout is available; reload before changing checks. <button type="button" className="hk-text-button" onClick={reloadChecks} disabled={checksReloading} aria-busy={checksReloading}>
          {checksReloading && <ActivityIndicator size={14} />}
          {checksReloading ? "Reloading checks…" : "Reload checks"}
        </button></div>}
        {scopeMoved !== null && <div className="hk-notice" role="alert">
          {scopeMovedWords(scopeMoved, eventId)}
          {configId !== undefined && scopeMoved.checksOn !== null && <>{" "}
            <Link className="hk-text-button" to={`/hallkeeper/${configId}?eventId=${encodeURIComponent(scopeMoved.checksOn)}`}>{OPEN_ITS_CHECKS}</Link>
          </>}
        </div>}
        {tickScope !== null && tickScope.eventId === null && tickScope.linkedEvents > 0 && <div className="hk-notice" role="status">
          {eventId === null ? UNTIED_CHECKS : UNTIED_CHECKS_FOR_EVENT} <Link className="hk-text-button" to="/hallkeeper/today">{"Today's rooms"}</Link>.
        </div>}
        {deviceSilent && !checksUnread && !checksReadOnly && <div className="hk-notice" role="status">
          This device has not answered yet, so a check made here and not yet sent may be missing below. The shared checks are shown.</div>}
        {checksReadAt !== null && !progressUnavailable && <div className="hk-notice" role="status">
          Other people's checks are as read at {checksReadAt}; they could not be read since.</div>}
        {progressNotice !== null && <div className="hk-notice" role="alert">{progressNotice}{pressHeld && <> {openAgain}</>}</div>}
        {sinceOpened.length > 0 && !pressHeld && <div className="hk-notice" role="status">{checkedSinceLine(data, sinceOpened)} {openAgain}</div>}
        <RefusedWorkLines lines={refusedLines} onDiscard={discardRefused} lineClassName="hk-notice" buttonClassName="hk-button" />
        {keptLines}
        {downloadNotice !== null && <div className={`hk-notice hk-notice-${downloadNotice.kind}`} role={downloadNotice.kind === "error" ? "alert" : "status"}>{downloadNotice.message}</div>}
      </>}
      details={<>
        {instructions !== null && hasPlannerBrief(instructions) ? <InstructionsBanner instructions={instructions} timezone={data.venue.timezone} eventDay={eventDay} /> : !plannerHasNotes(instructions) && <p>No instructions, load-in notes, deadlines or day-of contact entered.</p>}
        {instructions !== null && <AccessibilityCallouts callouts={buildAccessibilityCallouts(instructions.accessibility)} />}
        {instructions !== null && instructions.dietary !== null && hasDietaryContent(instructions.dietary) && <DietarySummaryBlock dietary={instructions.dietary} />}
        {doorSummary !== null && <DoorScheduleBlock summary={doorSummary} timezone={data.venue.timezone} eventDay={eventDay} />}
        {/* T-648: always shown, with "Not set" lines when nothing was entered. */}
        <ProtectedPremisesBlock record={instructions?.protectedPremises} guests={{ numbers: data.eventNumbers, layout: data.config.guestCount }} timeZone={data.venue.timezone} />
      </>} />
    <div className="hk-print-only" aria-hidden="true">
      <h1>{data.space.name}</h1><h2>{data.config.name}</h2><p>{data.venue.name} · {formatDims(data.space)} · {guestsInOneLine(guests)} · {formatLayoutStyle(data.config.layoutStyle)}</p>
      <p className="hk-print-version">{paperCopyLine(data, printedAt)}</p>
      {drawnForAnother !== null && <p className="hk-print-drawn-for">{drawnForAnother}</p>}
      {standing !== null && <SheetStandingMark standing={standing} />}
      {eventNotGoingAhead && <div className="hkf-approval-band is-brick hk-standing"><span>{EVENT_NOT_GOING_AHEAD}</span></div>}
      <p>{formatSheetTimes(data, data.venue.timezone, printedAt, eventNotGoingAhead)}</p>
      <SheetChanges changes={data.lineChanges} timeZone={data.venue.timezone} now={null} />
      <SheetGangways data={data} paper />
      {!outOfForce && <HallkeeperStatusBanner key={data.config.id} configId={data.config.id} approved={approval !== null} timeZone={data.venue.timezone} />}
      {approval !== null && !outOfForce && <ApprovalStampBanner approval={approval} timezone={data.venue.timezone} />}
      <p>{checksReading ? "Shared checks not read yet" : progressUnavailable ? "Shared checks unavailable" : `${sharedCount(data, shared, unshared)}${checksReadAt === null ? "" : `; other people's checks as read at ${checksReadAt}`}`}</p>
      <InteractiveFloorPlan floorPlan={data.floorPlan} gangways={data.gangwayReview} room={data.space} phases={data.phases} highlightedRowKey={null} onMarkerClick={() => undefined} chairNotes={chairNotes} />
      {chairNotes.some(({ name }) => name !== true) && <section className="hk-chair-notes">
        <h3>{CHAIR_NOTES_HEADING}</h3>
        <ul>{chairNotes.filter(({ name }) => name !== true).map(({ number, note, chairs, since }) => <li key={note}><strong>{number}</strong><span>{planNoteSays(note, since)} ({chairsCounted(chairs.length)})</span></li>)}</ul>
      </section>}
      {/* In one run: a hall can have a name on every seat. */}
      {chairNotes.some(({ name }) => name === true) && <section className="hk-chair-notes">
        <h3>{CHAIR_NAMES_HEADING}</h3>
        <p>{chairNotes.filter(({ name }) => name === true).map(({ number, note }, index, all) => <Fragment key={note}>{index > 0 && " "}<span><strong>{number}</strong>{"\u00A0"}{note}{namePlaces.has(note) && ` (${namePlaces.get(note) ?? ""})`}{index < all.length - 1 && " ·"}</span></Fragment>)}</p>
      </section>}
      {data.phases.map((phase) => <PhaseBlock key={phase.phase} phase={phase} sheet={data} words={paperWords} checks={shared} rowNotes={joinNotes(numbers, unshared)} onToggle={handleToggle}
        highlightedRowKey={null} onHighlightRow={() => undefined} isCollapsed={false} onToggleCollapse={() => undefined} disabled={checksUnread || checksReadOnly} />)}
      {instructions !== null && <InstructionsBanner instructions={instructions} timezone={data.venue.timezone} eventDay={eventDay} />}
      {instructions !== null && <AccessibilityCallouts callouts={buildAccessibilityCallouts(instructions.accessibility)} />}
      {instructions !== null && instructions.dietary !== null && hasDietaryContent(instructions.dietary) && <DietarySummaryBlock dietary={instructions.dietary} />}
      {doorSummary !== null && <DoorScheduleBlock summary={doorSummary} timezone={data.venue.timezone} eventDay={eventDay} />}
      <ProtectedPremisesBlock record={instructions?.protectedPremises} guests={{ numbers: data.eventNumbers, layout: data.config.guestCount }} timeZone={data.venue.timezone} />
      <PaperCopyStamp data={data} printedAt={printedAt} />
    </div>
  </main>;
}

function SheetNavigation(): React.ReactElement {
  return <nav className="hk-top-nav" aria-label="Hallkeeper navigation">
    <Link to="/hallkeeper/today" className="hk-brand"><span aria-hidden="true">▥</span><span>VENVIEWER<small>Hallkeeper</small></span></Link>
    <div><Link to="/hallkeeper/today">Today's rooms</Link><Link to="/hallkeeper/rooms">Room plans</Link></div>
  </nav>;
}

// ---------------------------------------------------------------------------
// PhaseBlock — collapsible phase section
// ---------------------------------------------------------------------------

interface PhaseBlockProps {
  readonly phase: Phase;
  /** The sheet it is of: which of its lines the venue has changed, and the clock those are told by. */
  readonly sheet: Pick<HallkeeperSheetV2, "lineChanges" | "venue">;
  /** The planner's words on each line, by its key. */
  readonly words: ReturnType<typeof lineWords>;
  readonly checks: CheckMap;
  /** Said on a row, by its key. */
  readonly rowNotes: ReadonlyMap<string, string>;
  readonly onToggle: (rowKey: string) => void;
  readonly highlightedRowKey: string | null;
  readonly onHighlightRow: (rowKey: string) => void;
  readonly isCollapsed: boolean;
  readonly onToggleCollapse: () => void;
  readonly disabled: boolean;
}

function PhaseBlock({ phase, sheet, words, checks, rowNotes, onToggle, highlightedRowKey, onHighlightRow, isCollapsed, onToggleCollapse, disabled }: PhaseBlockProps): React.ReactElement {
  const meta = PHASE_METADATA[phase.phase];
  const rows = phase.zones.flatMap((zone) => zone.rows);
  const doneCount = rows.filter((row) => checks[row.key] === true).length;
  // Counted from the plan, which no change of a line touches; where one has, that is said.
  const approved = approvedNumbers(sheet.lineChanges);
  const qtyTotal = rows.reduce((total, row) => total + approved(row), 0);
  const asApproved = rows.some((row) => approved(row) !== row.qty) ? " as approved" : "";
  return <section id={`hk-phase-${phase.phase}`} className={`hk-phase hk-tone-${phase.phase}`}>
    <button type="button" className="hk-phase-heading" onClick={onToggleCollapse} aria-expanded={!isCollapsed} aria-controls={`hk-phase-content-${phase.phase}`}>
      <span className="hk-phase-icon" aria-hidden="true">{meta.icon}</span>
      <span className="hk-phase-title">Phase {meta.order} — {meta.label}<small>{qtyTotal} items{asApproved} · {rows.length} checklist rows</small></span>
      <span className="hk-phase-count">{disabled ? "—" : `${String(doneCount)}/${String(rows.length)}`}<span aria-hidden="true">{isCollapsed ? " +" : " −"}</span></span>
    </button>
    <div id={`hk-phase-content-${phase.phase}`} className={`hk-phase-content${isCollapsed ? " hk-collapsed" : ""}`}>
      {phase.zones.map(({ zone, rows: zoneRows }) => <div key={zone} className="hk-zone">
        <h3 className="hk-zone-name">{zone}</h3>
        {zoneRows.map((row) => {
          const done = checks[row.key] === true;
          const highlighted = highlightedRowKey === row.key;
          const runtimeRow: { readonly positions?: readonly unknown[] } = row;
          const positions = runtimeRow.positions ?? [];
          const { notes, labels: names } = words.get(row.key) ?? { notes: row.notes, labels: [] };
          const dressing = dressingWords([{ ...row, onPlan: approved(row) }]).join(" · ");
          const labels = formatTableLabels(names);
          // Paper is read on any day, so the change is told with its date.
          const changed = changedLineWords({ rowKeys: [row.key], quantity: row.qty, onPlan: approved(row) }, sheet.lineChanges, sheet.venue.timezone, null).join(" ");
          return <div key={row.key} className={`hk-row-wrap${highlighted ? " highlighted" : ""}`}>
            <div data-row-key={row.key} className={`hk-row${done ? " checked" : ""}${highlighted ? " highlighted" : ""}`}
              onClick={() => { if (!disabled) onToggle(row.key); }}
              onKeyDown={(event) => { if (!disabled && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onToggle(row.key); } }}
              role="checkbox" aria-checked={done} aria-disabled={disabled} tabIndex={disabled ? -1 : 0}>
              <span className="hk-checkbox" aria-hidden="true">{done ? "✓" : ""}</span>
              <span className="hk-row-copy"><span className="hk-row-name">{row.name}{row.afterDepth > 0 && <span className="hk-after">after</span>}</span>
                {labels !== "" && <span className="hk-row-dressing">{labels}</span>}
                {dressing !== "" && <span className="hk-row-dressing">{dressing}</span>}
                {notes.length > 0 && <span className="hk-row-note">{notes}</span>}
                {changed !== "" && <span className="hk-row-note hk-row-changed">{changed}</span>}
                {rowNotes.has(row.key) && <span className="hk-row-note">{rowNotes.get(row.key)}</span>}
              </span>
              <strong className="hk-row-qty">×{row.qty}</strong>
            </div>
            {positions.length > 0 && <button type="button" className={`hk-locate${highlighted ? " active" : ""}`}
              onClick={() => { onHighlightRow(row.key); }} aria-label={highlighted ? "Hide on floor plan" : "Locate on floor plan"}
              title={highlighted ? "Hide on floor plan" : `Locate ×${String(positions.length)} on floor plan`}>◎</button>}
          </div>;
        })}
      </div>)}
    </div>
  </section>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The printed copy's count: the shared sheet's, with what only this device
 *  has named beside it. */
function sharedCount(data: HallkeeperSheetV2, shared: CheckMap, unshared: ReadonlyMap<string, string>): string {
  const rows = rowsOf(data);
  const here = (words: string): number => [...unshared.values()].filter((said) => said === words).length;
  const [checked, cleared] = [here(CHECKED_HERE), here(CLEARED_HERE)];
  return [
    `${String(rows.filter((row) => shared[row.key] === true).length)} of ${String(rows.length)} setup rows checked`,
    ...(checked === 0 ? [] : [`${String(checked)} more checked here, not yet shared`]),
    ...(cleared === 0 ? [] : [`${String(cleared)} cleared here, not yet shared`]),
  ].join("; ");
}

function formatDims(space: { widthM: number; lengthM: number; heightM: number }): string {
  return `${String(space.widthM)}m × ${String(space.lengthM)}m × ${String(space.heightM)}m`;
}

function formatLayoutStyle(style: string): string {
  return style.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

// ---------------------------------------------------------------------------
// AccessibilityCallouts — critical / warning / info bands.
//
// Critical callouts (hearing loop, wheelchair spaces, sign-language
// interpreter) render FIRST in a red-bordered stack at the top so the
// hallkeeper sees them before anything else. Warning + info callouts
// follow in a compact info block. Empty → renders nothing.
// ---------------------------------------------------------------------------

function AccessibilityCallouts(
  { callouts }: { callouts: readonly AccessibilityCallout[] },
): React.ReactElement | null {
  if (callouts.length === 0) return null;
  const critical = callouts.filter((c) => c.severity === "critical");
  const other = callouts.filter((c) => c.severity !== "critical");

  return (
    <section style={{ margin: "12px 0", display: "flex", flexDirection: "column", gap: 8 }}>
      {critical.length > 0 && (
        <div
          role="alert"
          aria-live="assertive"
          style={{
            padding: "12px 14px",
            borderLeft: `4px solid ${SEVERITY_PALETTE.critical.border}`,
            background: "rgba(239, 68, 68, 0.12)",
            borderRadius: "0 6px 6px 0",
          }}
        >
          <div style={{
            fontSize: 12, fontWeight: 700, letterSpacing: 0.4,
            textTransform: "uppercase",
            color: SEVERITY_PALETTE.critical.foreground,
            marginBottom: 6,
          }}>
            Critical — action required before guests arrive
          </div>
          {critical.map((c, i) => (
            <div key={`${c.label}-${String(i)}`} style={{ fontSize: 12, color: INK, padding: "3px 0" }}>
              <strong style={{ color: SEVERITY_PALETTE.critical.foreground }}>{c.label}:</strong>{" "}
              <span style={{ color: TEXT_SEC }}>{c.detail}</span>
            </div>
          ))}
        </div>
      )}

      {other.length > 0 && (
        <div
          role="status"
          style={{
            padding: "10px 14px",
            borderLeft: `3px solid ${SEVERITY_PALETTE.info.border}`,
            background: "rgba(255, 255, 255, 0.02)",
            borderRadius: "0 6px 6px 0",
            border: `1px solid ${BORDER}`,
          }}
        >
          <div style={{
            fontSize: 12, fontWeight: 700, letterSpacing: 0.4,
            textTransform: "uppercase", color: TEXT_SEC, marginBottom: 6,
          }}>
            Accessibility
          </div>
          {other.map((c, i) => (
            <div key={`${c.label}-${String(i)}`} style={{ fontSize: 12, color: TEXT_SEC, padding: "2px 0" }}>
              <strong style={{ color: INK }}>{c.label}:</strong> {c.detail}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// DietarySummaryBlock — single-line summary row.
//
// Only counts with value > 0 render. Empty → parent gates via
// hasDietaryContent. Total is bolded + gold so the hallkeeper's eye
// lands on it first. Other allergies, when set, render on a second line.
// ---------------------------------------------------------------------------

import type { DietarySummary, DoorScheduleSummary } from "@omnitwin/types";

type DietaryCountKey = "vegetarian" | "vegan" | "glutenFree" | "nutFree" | "halal" | "kosher";

const DIETARY_LABELS: readonly { readonly key: DietaryCountKey; readonly label: string }[] = [
  { key: "vegetarian", label: "Veg" },
  { key: "vegan", label: "Vegan" },
  { key: "glutenFree", label: "GF" },
  { key: "nutFree", label: "Nut-free" },
  { key: "halal", label: "Halal" },
  { key: "kosher", label: "Kosher" },
];

function DietarySummaryBlock(
  { dietary }: { dietary: DietarySummary },
): React.ReactElement {
  const total = dietaryTotal(dietary);
  const entries = DIETARY_LABELS
    .map((d) => ({ ...d, count: dietary[d.key] }))
    .filter((d) => d.count > 0);

  return (
    <section
      style={{
        margin: "12px 0",
        padding: "10px 14px",
        background: "rgba(255,255,255,0.02)",
        border: `1px solid ${BORDER}`,
        borderRadius: 8,
        borderLeft: `3px solid ${GOLD}`,
      }}
    >
      <div style={{
        fontSize: 12, fontWeight: 700, letterSpacing: 0.4,
        textTransform: "uppercase", color: TEXT_SEC, marginBottom: 6,
      }}>
        Dietary — <span style={{ color: GOLD }}>{String(total)}</span> special meals
      </div>
      {entries.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, fontSize: 12, color: INK }}>
          {entries.map((d) => (
            <span key={d.key}>
              <strong style={{ color: GOLD, fontVariantNumeric: "tabular-nums" }}>{String(d.count)}</strong>
              <span style={{ color: TEXT_SEC, marginLeft: 4 }}>{d.label}</span>
            </span>
          ))}
        </div>
      )}
      {dietary.otherAllergies.trim().length > 0 && (
        <div style={{
          fontSize: 12, color: INK, marginTop: 6,
          padding: "6px 10px",
          background: "rgba(239, 68, 68, 0.12)",
          borderLeft: `3px solid ${SEVERITY_PALETTE.critical.border}`,
          borderRadius: "0 4px 4px 0",
        }}>
          <strong style={{ color: SEVERITY_PALETTE.critical.foreground }}>Allergies:</strong>{" "}
          <span>{dietary.otherAllergies.trim()}</span>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// DoorScheduleBlock — compact per-door timeline.
//
// Each door renders a label + ordered list of {time} {open|lock} {note}
// rows. Events already sorted by buildDoorScheduleSummary. Open events
// get a green dot; lock events a muted dot — fast visual parsing. A time that
// is not on the event's day has its date before the note.
// ---------------------------------------------------------------------------

function DoorScheduleBlock(
  { summary, timezone, eventDay }: { summary: DoorScheduleSummary; timezone: string; eventDay: string | null },
): React.ReactElement {
  const fmtTime = (iso: string): string => {
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return iso;
      return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: timezone });
    } catch {
      return iso;
    }
  };

  return (
    <section
      style={{
        margin: "12px 0",
        padding: "10px 14px",
        background: "rgba(255,255,255,0.02)",
        border: `1px solid ${BORDER}`,
        borderRadius: 8,
      }}
    >
      <div style={{
        fontSize: 12, fontWeight: 700, letterSpacing: 0.4,
        textTransform: "uppercase", color: TEXT_SEC, marginBottom: 8,
      }}>
        Door schedule
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {summary.entries.map((door, doorIdx) => (
          <div key={`${door.label}-${String(doorIdx)}`}>
            <div style={{ fontSize: 12, fontWeight: 600, color: INK, marginBottom: 4 }}>
              {door.label}
            </div>
            {door.events.length === 0 ? (
              <div style={{ fontSize: 12, color: TEXT_MUT, paddingLeft: 12 }}>
                No events scheduled
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {door.events.map((ev, eventIdx) => (
                  <div
                    key={`${String(doorIdx)}-${String(eventIdx)}`}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "10px 56px 60px 1fr",
                      gap: 8,
                      alignItems: "center",
                      fontSize: 12,
                      color: TEXT_SEC,
                      padding: "2px 0",
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        background: ev.kind === "open" ? GREEN : TEXT_MUT,
                      }}
                    />
                    <span style={{ color: INK, fontVariantNumeric: "tabular-nums" }}>
                      {fmtTime(ev.at)}
                    </span>
                    <span style={{ textTransform: "uppercase", letterSpacing: 0.3, fontSize: 12, fontWeight: 700, color: ev.kind === "open" ? GREEN : TEXT_MUT }}>
                      {ev.kind}
                    </span>
                    <span>{[dateUnlessOn(eventDay, ev.at, timezone), ev.note].filter((words) => words !== null && words.length > 0).join(" · ")}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// ApprovalStampBanner — surfaces the PDF's approval band on the tablet.
//
// Renders a green full-width band at the top of the page (above the
// status banner and header) with:
//   - checkmark + "APPROVED" + snapshot version (left)
//   - approver name + ISO-formatted date (right)
//
// Mirrors the PDF banner pixel-for-pixel in intent: one line, authoritative
// colour from the shared `BRAND.greenDeep` token, no animation. The
// hallkeeper sees the same proof-of-sign-off on paper and on screen.
// ---------------------------------------------------------------------------

function ApprovalStampBanner({
  approval,
  timezone,
}: {
  approval: SheetApproval;
  timezone: string;
}): React.ReactElement {
  // Pin rendering to the venue's own IANA timezone so the displayed
  // date matches the PDF and doesn't shift by a day near midnight UTC
  // depending on the reader's device. `timezone` is passed through
  // from /v2 → `data.venue.timezone` (migration 0015).
  const approvedDate = new Date(approval.approvedAt).toLocaleDateString("en-GB", {
    day: "2-digit", month: "short", year: "numeric", timeZone: timezone,
  });
  return (
    <div
      role="status"
      className="hk-approval-band"
      aria-label={`Approved version ${String(approval.version)} by ${approval.approverName} on ${approvedDate}`}
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 12,
        padding: "10px 16px",
        marginBottom: 10,
        background: BRAND.greenDeep,
        color: "#fff",
        flexWrap: "wrap",
        borderRadius: 8,
        fontWeight: 600,
        fontSize: 13,
        letterSpacing: 0.3,
      }}
    >
      <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span aria-hidden="true" style={{ fontSize: 16, fontWeight: 700 }}>✓</span>
        <span style={{ textTransform: "uppercase", letterSpacing: 1.2, fontWeight: 700 }}>
          Approved
        </span>
        <span style={{ opacity: 0.8 }}>·</span>
        <span style={{ fontFamily: "ui-monospace, SFMono-Regular, monospace" }}>
          v{String(approval.version)}
        </span>
      </span>
      <span
        style={{
          display: "flex", alignItems: "center", gap: 10,
          opacity: 0.95, fontWeight: 500,
          minWidth: 0, // allow flex shrink so long names truncate instead of overflow
        }}
      >
        <span
          style={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            maxWidth: 280,
          }}
          title={approval.approverName}
        >
          {approval.approverName}
        </span>
        <span aria-hidden="true" style={{ opacity: 0.6, flexShrink: 0 }}>·</span>
        <span style={{ fontVariantNumeric: "tabular-nums", flexShrink: 0 }}>
          {approvedDate}
        </span>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// OfflinePendingBadge — surfaces queued progress toggles
//
// When the tablet's WiFi drops, or the server falters, mid-event-setup,
// each checkbox toggle is enqueued to IDB by the toggle handler. This
// badge tells the hallkeeper "your last 3 edits haven't synced yet" so
// they don't double-tap or worry that the work is lost. Drains to 0 as
// the queue is sent — the badge disappears automatically. Its note names
// the connection, not the WiFi: a tick is also queued when the WiFi is
// fine and the server is not. When the last sync was refused because the
// session has ended, the note asks for a sign-in instead.
//
// `role="status"` + an aria-label so screen readers announce the
// pending count change.
// ---------------------------------------------------------------------------

/** Said beside the count while changes wait and the last send was refused
 *  because the session has ended (the owner's wording, 6 December 2026). */
const SIGN_IN_TO_SEND = "Sign in again to send these.";

function OfflinePendingBadge({ count, sessionEnded }: { count: number; sessionEnded: boolean }): React.ReactElement {
  const noun = count === 1 ? "edit" : "edits";
  const label = `${String(count)} offline ${noun} pending sync`;
  // The last sync was refused because the session has ended: the
  // connection is not what they wait for, a sign-in is.
  const note = sessionEnded ? SIGN_IN_TO_SEND : "will sync when the connection returns";
  return (
    <div
      role="status"
      aria-label={sessionEnded ? `${label}. ${SIGN_IN_TO_SEND}` : label}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "8px 14px",
        marginBottom: 10,
        background: "#fff4e0",
        border: "1px solid #dca475",
        borderRadius: 8,
        color: "#7e4620",
        fontWeight: 500,
        fontSize: 13,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: 8,
          height: 8,
          borderRadius: "50%",
          background: "#d97706",
        }}
      />
      <span>{label}</span>
      <span style={{ marginLeft: "auto", fontSize: 12 }}>
        {note}
      </span>
    </div>
  );
}
