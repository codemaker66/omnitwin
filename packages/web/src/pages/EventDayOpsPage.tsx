import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertCircle, Bell, Check, CircleDashed, Clock, NotebookPen, RefreshCw, Send, ShieldAlert, Truck } from "lucide-react";
import {
  eventDaySetupProgress,
  eventDisplayName,
  MAX_EARLIER_PRESS_KEYS,
  UpdateOpsTaskStatusConflictSchema,
  unstorableCharacter,
  type ChangeFeedItem, type CreateEventDayIssueInput, type EventDayIssue, type EventDayIssueSeverity, type EventDayIssueStatus,
  type EventDayOpsBoard, type OpsTask, type OpsTaskStatus, type SupplierInstruction, type UpdateOpsTaskStatusInput,
} from "@omnitwin/types";
import { ZodError } from "zod";
import { ApiError, reachedButUnread } from "../api/client.js";
import { createEventDayIssue, getEventDayOpsBoard, updateEventDayIssue, updateOpsTaskStatus } from "../api/event-day-ops.js";
import {
  acknowledgeEventPlanChange,
  getChangesAwaitingAcknowledgement,
  getEventChangeFeed,
  listEventChangeAcknowledgements,
} from "../api/notifications.js";
import {
  ackEventDayOp,
  ackEventDayOpIf,
  enqueueEventDayIssueCreate,
  enqueueEventDayTaskStatus,
  listPendingEventDayOps,
  type QueueAuthor,
  type QueuedEventDayOp,
} from "../lib/event-day-offline-queue.js";
import {
  deviceKeepsEventDayWork, deviceStamp, issueOperationId, issueQueueKey, keepIssueWhileSending, letGoKeptIssue, putNameWithRow, removeKeptRow,
} from "../lib/event-day-kept.js";
import {
  ANOTHER_VENUES_WORK, askToRemove, doneWhen, elsewhereInVenue, isOldEnoughToRemove, isTheirs, keptBy, NAME_IS_WITH_IT, NOBODYS_NAME, NOT_REMOVED,
  NOT_TAKEN, REMOVED, REMOVE_IT, SEND_UNDER_MY_NAME, sentWhen, signedAs, theirWords, whoseWork, type KeptWork,
} from "../lib/kept-work.js";
import { answeredWithin, DEVICE_WAIT_AFTER_FAILED_SEND_MS, DEVICE_WAIT_BEFORE_SENDING_MS, heardByNow, SEND_HOLDS_SYNC_MS } from "../lib/device-answer.js";
import { newOperationId } from "../lib/operation-id.js";
import { openRefusedWork, REFUSED_WORK_DBS, type RefusedWork } from "../lib/refused-work.js";
import { settleTakenIssue, toldStore, type LoggedForThem } from "../lib/taken-issues.js";
import { RefusedWorkLines, type RefusedLine } from "../components/shared/RefusedWorkLines.js";
import { WaitingWorkLines, type WaitingLine } from "../components/shared/WaitingWorkLines.js";
import { EventMissionControl } from "../components/mission-control/EventMissionControl.js";
import "../styles/hallkeeper-register.css";
import "./EventDayOpsPage.css";
import { answerUnknown } from "../components/dashboard/answer-unknown.js";
import { DashboardLayout } from "../components/dashboard/DashboardLayout.js";
import { useOpenRecord } from "../components/dashboard/notes/note-records.js";
import { ChangedSincePack, SetupSheetLink } from "../components/hallkeeper/ChangedSincePack.js";
import { HallkeeperEventLinks } from "../components/hallkeeper/HallkeeperEventLinks.js";
import { OFFICE_MAKES_HANDOFF, plannerForHandoff } from "../components/hallkeeper/handoff-way.js";
import { SupplierPassesSection } from "../components/supplier-passes/SupplierPassesSection.js";
import { ActivityIndicator, ActivityStatus } from "../components/shared/Activity.js";
import { ClientPage } from "../components/shared/client-page/ClientPage.js";
import { EventGuestNumbers } from "../components/shared/guest-numbers/EventGuestNumbers.js";
import { getCalendar } from "../api/diary.js";
import { useAuthStore } from "../stores/auth-store.js";
import { isBoardWorthy } from "./hallkeeper/lib/day-board-state.js";
import { useVenueClock } from "./hallkeeper/lib/use-venue-timezone.js";
import { deviceZone, zoneNote } from "../components/hallkeeper/sheet-facts.js";
import { eventDayKicker } from "../lib/event-day-words.js";
import { returnedToItsPlace } from "../lib/new-page.js";
import { useHashTarget } from "../lib/use-hash-target.js";
import { statedGuestCount } from "../lib/stated-guest-count.js";

// ---------------------------------------------------------------------------
// The event-day board — the hallkeeper's surface while an event is running
// (Ship Friday, gate line 21; decision 7).
//
// Three properties this page owes a hallkeeper who is holding a tablet in a
// room, and did not have before:
//
//   LIVE. Ops state (task status, issues, acknowledgements) does not travel
//   on the diary websocket, so the board polls every 10s behind an in-flight
//   guard and pauses while the tab is hidden — a wall tablet left on overnight
//   must not hammer the API. Every mutation refetches immediately, so the
//   board a second hallkeeper sees is never more than one tick stale.
//
//   ACTIONABLE. An issue can be assigned, resolved and closed here. A board
//   that can only CREATE problems is a list that grows all evening.
//
//   SINGLE AUTHORITY. Tasks and issues are managed here and only here;
//   Mission Control renders alongside as the live phase/timeline record with
//   its own incident form and task grid suppressed. Two forms writing to two
//   different tables, side by side, is how a room ends up with two truths.
// ---------------------------------------------------------------------------

/** Ops state has no push channel of its own; this is the honest interval. */
const POLL_INTERVAL_MS = 10_000;
/** How often the board tries again to send what waits on this device while no reconnect comes. */
const RESEND_INTERVAL_MS = 30_000;

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly board: EventDayOpsBoard };

interface IssueDraft {
  readonly title: string;
  readonly detail: string;
  readonly severity: EventDayIssueSeverity;
}

const EMPTY_ISSUE_DRAFT: IssueDraft = {
  title: "",
  detail: "",
  severity: "attention",
};

/** One report, shared by every press of the same words on the same event
 *  (submitIssue). Each press holds the report itself, so what one of them
 *  learns of it the others see, however late they end. Logged counts before
 *  kept, and kept before not saved. */
interface IssueReport {
  readonly id: string;
  /** How many presses of it are on their way now. */
  presses: number;
  /** How many of those the server has not answered yet. */
  unanswered: number;
  /** The server has it: a press of it was answered. */
  logged: boolean;
  /** The device holds it: its row waits there to be sent, as a press said, or
   *  it was refused and is set aside there. */
  kept: boolean;
  /** The board was closed before a press could say that it is not saved: a row
   *  the device keeps after all is left for the next sync. */
  left: boolean;
  /** The queue key of the colleague's issue it was written from (takeIssue):
   *  once this one is logged theirs goes, and they are told. */
  readonly standsFor?: string;
}

/** What a report is known by while the form holds it: its event and its words. */
function issueWords(eventId: string | undefined, draft: IssueDraft): string {
  return JSON.stringify([eventId, draft.title, draft.detail, draft.severity]);
}

// Every clock face on this page is the VENUE's wall clock. An un-pinned
// toLocaleString reads the tablet's zone, which is whatever the device was
// last set to — not a property of the event.
function formatEventDate(iso: string | null, timeZone: string): string {
  if (iso === null) return "Date not set";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Date not set";
  return date.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    timeZone,
  });
}

/** The changes awaiting the floor's acknowledgement, or null when they could
 *  not be read: a failed read is never taken for "no changes".
 *
 *  The API is asked for exactly those. The newest page of every change is
 *  mostly task moves on a busy set-up, and an unacknowledged guest count used
 *  to fall off it while this board said nothing was waiting. An API from
 *  before that answer says 404; until it catches up the board reads the feed
 *  as it used to, at the feed's largest page. */
function readChangeFeed(eventId: string): Promise<readonly ChangeFeedItem[] | null> {
  return getChangesAwaitingAcknowledgement(eventId)
    .catch((err: unknown) => {
      if (err instanceof ApiError && err.status === 404) return getEventChangeFeed(eventId, 100);
      throw err;
    })
    .catch((): null => null);
}

/** What the page says while the change feed cannot be read: that nothing is
 *  known yet, or from when the changes shown were read. The failing time is
 *  when the reads began to fail, so it stands still while they go on failing;
 *  a retry someone pressed that also failed is said too. */
function changeFeedFailed(since: string, readAt: string | null, triedAt: string | null): string {
  const said = readAt === null
    ? `Couldn't read the changes, so what waits for acknowledgement is not known yet. Trying every 10 seconds since ${since}.`
    : readAt === since
      ? `Couldn't refresh the changes since ${since}.`
      : `Couldn't refresh the changes since ${since}. Showing them as they were at ${readAt}.`;
  return triedAt === null ? said : `${said} Tried again at ${triedAt}.`;
}

/** What is said aloud about the change feed: that its reads began to fail,
 *  that one landed again, or what a pressed retry found. Kept as what
 *  happened and when, so it is said in the venue's own clock. */
interface FeedHeard {
  readonly kind: "failing" | "read" | "tried";
  readonly at: string;
  /** Each saying is a new one, even in words said before. */
  readonly seq: number;
}

function feedHeardWords(heard: FeedHeard, timeZone: string): string {
  const at = formatTime(heard.at, timeZone);
  if (heard.kind === "failing") return `Couldn't read the changes at ${at}.`;
  if (heard.kind === "read") return `The changes were read again at ${at}.`;
  return `Tried again at ${at}. The changes still could not be read.`;
}

/** How a read of the board and its changes landed: the changes read, the
 *  changes not read, or overtaken by a read that set out after it. */
type BoardRead = "read" | "failed" | "stale";

function formatTime(iso: string | null, timeZone: string): string {
  if (iso === null) return "--:--";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--:--";
  return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
}

function formatChangeTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Time unknown";
  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
}

/** What is open, and what this device still holds: a report nobody else can
 *  see yet is never read as "No open issues", and none is said to be open
 *  before the device has said what waits on it (`held` is then null). */
function openIssueCount(count: number, held: number | null): string | undefined {
  const open = count === 0 ? "No open issues." : `${String(count)} open issue${count === 1 ? "" : "s"}.`;
  if (held === null) return count === 0 ? undefined : open;
  if (held === 0) return open;
  const waiting = `${String(held)}${count === 0 ? "" : " more"} on this device, waiting to sync.`;
  return count === 0 ? waiting : `${open} ${waiting}`;
}

function issueStatusLabel(status: EventDayIssueStatus): string {
  switch (status) {
    case "open": return "Open";
    case "in_progress": return "Being handled";
    case "resolved": return "Resolved";
    case "closed": return "Closed";
  }
}

/**
 * The compiler emits two kinds of supplier row: an arrival somebody captured
 * (a named supplier or an arrival window) and a prompt derived from the
 * approved snapshot. Only the first is an arrival; the rest are notes, and
 * they are labelled as notes rather than quietly dropped.
 */
function isHandoffNote(instruction: SupplierInstruction): boolean {
  return instruction.supplierId === null && instruction.arrivalWindow === null;
}

/**
 * The changes the room has already acknowledged, read from the server so a
 * reload or a second tablet agrees with the first. Null when the read fails:
 * the caller keeps what it last knew, so an unacknowledged change stays in
 * front of the hallkeeper rather than disappearing.
 */
async function readAcknowledgedChangeIds(eventId: string): Promise<ReadonlySet<string> | null> {
  try {
    const rows = await listEventChangeAcknowledgements(eventId);
    return new Set(rows.map((row) => row.changeId));
  } catch {
    return null;
  }
}

/** A failure the same request may get past: no answer, the server's own
 *  failure, a timeout or a rate limit, or a write PostgreSQL rolled back for
 *  a lock conflict (409 with code RETRY, the API's RETRY_ANSWER; #247),
 *  which wrote nothing. In each a press keeps its row and its key for the
 *  next drain; a write that did land before its answer was lost is answered
 *  from its key, and an issue that did from the id this page made for it.
 *  Not a request this page's own schema refuses before it is sent
 *  (api/event-day-ops.ts parses first): a blank title or an over-long detail
 *  is refused the same way however often it is tried. */
function isRetriableError(err: unknown): boolean {
  if (err instanceof ZodError) return false;
  if (!(err instanceof ApiError)) return true;
  if (err.status === 0 || err.status >= 500 || err.status === 408 || err.status === 429) return true;
  return err.status === 409 && err.code === "RETRY";
}

/** An API that does not yet take staff's own words on the way in refuses them
 *  in an issue's detail or a task's note with the public-wording rule: a 400
 *  naming that field with the rule's own (custom) issue, which no other check
 *  on either field raises. A page that takes them meets one while the web runs
 *  minutes ahead of the API in a release, or after that API step is rolled
 *  back; the row waits for the API that takes them. Only that answer: any
 *  other refusal, of those fields (too long, say) or of another field (an
 *  escalation note keeps the rule), can never change, and the row goes. */
function refusedStaffWords(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 400 || err.code !== "VALIDATION_ERROR") return false;
  const issues: unknown = err.details;
  return Array.isArray(issues) && issues.some((issue: unknown) => typeof issue === "object" && issue !== null
    && "code" in issue && issue.code === "custom"
    && "path" in issue && Array.isArray(issue.path) && (issue.path[0] === "detail" || issue.path[0] === "note"));
}

/** Whether a queued change keeps its row after this failure: always, unless
 *  the server refused it for a reason that can never change. An expired
 *  session (401) is no such reason: the client asks for a fresh token for
 *  every request, so the same change may land once the person who made it is
 *  signed in again. Nor is a refusal (403) whose answer came when somebody
 *  else had signed in meanwhile: it may be about them. The server's refusal
 *  (FORBIDDEN) of the very person who made it is its answer to the change
 *  itself, and the row goes, as it always did (`byItsAuthor`); a 403 from
 *  anything on the way there, a venue's content filter say, is no answer of
 *  the server's. Nor is this page's own schema refusing the row before it
 *  is sent (a ZodError): the row may have been written by another version of
 *  the page (both input schemas are strict, so one field more is refused).
 *  Nor is an API from before staff's own words refusing them
 *  (refusedStaffWords). A change pressed live that meets any of these is not
 *  queued; the page says at once that it was not saved. An issue is the
 *  exception, being words somebody typed: one that the session's end refused,
 *  or that was refused once its words had left the form, is kept (submitIssue). */
function keepsQueuedRow(err: unknown, byItsAuthor: boolean): boolean {
  if (err instanceof ZodError || refusedStaffWords(err)) return true;
  if (isRetriableError(err)) return true;
  if (!(err instanceof ApiError)) return false;
  return err.status === 401 || (err.status === 403 && !(byItsAuthor && err.code === "FORBIDDEN"));
}

/** A queued change the server refused for good, as it is kept on the
 *  device: the row, and the task's title when the board knew it. */
interface RefusedChange {
  readonly op: QueuedTaskStatus | QueuedIssue;
  readonly taskTitle?: string;
  /** Not refused by the server but never sent: who changed the task on this
   *  device after it, while it waited for its author. */
  readonly changedBy?: string;
}

type QueuedIssue = Extract<QueuedEventDayOp, { readonly kind: "issue_create" }>;

/** Sets a refused row aside on the device, then clears it from the queue
 *  (`ack`). Resolves whether it was set aside: a row that could not be stays
 *  queued, and is still unsent. */
type SetAside = (op: QueuedTaskStatus | QueuedIssue, err: unknown, ack: () => Promise<unknown>) => Promise<boolean>;

/** Whether a queued change holds text no API will store as written (a NUL
 *  character, half of a split emoji: unstorableCharacter). This page's own
 *  schema refuses it before it goes, which would keep it waiting for ever;
 *  an API from before that check fails on a NUL at the database, an answer
 *  worth trying again, and stores half an emoji altered. It is never sent;
 *  it is set aside and named. */
function holdsUnstorableText(op: QueuedTaskStatus | QueuedIssue): boolean {
  const texts = op.kind === "issue_create"
    ? [op.input.title, op.input.detail, op.input.escalationNote ?? ""]
    : [op.input.note ?? ""];
  return texts.some((text) => unstorableCharacter(text) !== null);
}

/** Words as Copy gives them, without the NUL characters no field takes. */
function copyable(text: string): string {
  return text.split("\u0000").join("");
}

/** A refused change, as its line names it. */
function refusedChangeLine(row: RefusedWork<RefusedChange>, board: EventDayOpsBoard | null): RefusedLine {
  const { op } = row.work;
  const why = row.work.changedBy !== undefined
    ? { why: `was not sent, because ${row.work.changedBy} changed it on this device first` }
    : holdsUnstorableText(op)
    ? { why: "holds a character that cannot be stored" }
    : op.kind === "task_status" && row.status === 409
      ? { why: "was not applied, because the task was changed elsewhere first" }
      : {};
  if (op.kind === "issue_create") {
    const title = copyable(op.input.title);
    return { key: row.key, item: `Issue “${title}”`, notDone: "logged", words: `${title}\n${copyable(op.input.detail)}`, ...why };
  }
  const title = row.work.taskTitle ?? board?.handoffPack?.opsTasks.find((task) => task.id === op.opsTaskId)?.title ?? "A task";
  const status = statusLabel(op.input.status);
  return {
    key: row.key,
    item: `“${title}” set to ${status}`,
    notDone: "saved",
    words: `${title}: ${status}${op.input.note === undefined || op.input.note === null ? "" : `\n${copyable(op.input.note)}`}`,
    ...why,
  };
}

/** What a failed send's answer says of the session: true when the server
 *  refused it because the session has ended (401), false for any other
 *  answer of the server's, null when there was no answer (no connection, or
 *  this page's own schema refused it before sending). */
function sessionEndedBy(err: unknown): boolean | null {
  if (!(err instanceof ApiError) || err.status === 0) return null;
  return err.status === 401;
}

/** Said beside the count while changes wait and the last send was refused
 *  because the session has ended (the owner's wording, 6 December 2026). */
const SIGN_IN_TO_SEND = "Sign in again to send these.";
/** What an event says once its day is over or will not be. */
const EVENTS_OVER: ReadonlySet<string> = new Set(["closed", "cancelled", "lost"]);

function makeIdempotencyKey(taskId: string, status: OpsTaskStatus): string {
  const suffix = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `event-day:${taskId}:${status}:${suffix}`;
}

/** A write the server has told this page of: the status it left a task in,
 *  and when (the task's updatedAt). */
interface ServerTaskWrite {
  readonly status: OpsTaskStatus;
  readonly updatedAt: string;
}

/** An issue as the server's answer to a press here gave it. */
interface ToldIssue {
  readonly eventId: string;
  readonly issue: EventDayIssue;
  /** The last reading of the board that had set out when that answer came.
   *  One that set out later holds the issue as it stands. */
  readonly readsOut: number;
}

/** A reading's issues, with what the server has told the page of since that
 *  reading set out: an issue it does not hold yet is on the list, and one it
 *  holds as it stood before a change stands as changed. A later write in the
 *  reading, a colleague's, is kept as read, and so is the detail (changeIssue). */
function issuesAsTold(read: readonly EventDayIssue[], told: readonly EventDayIssue[]): EventDayIssue[] {
  return told.reduce<EventDayIssue[]>((issues, issue) => {
    const row = issues.find((one) => one.id === issue.id);
    if (row === undefined) return [issue, ...issues];
    if (Date.parse(row.updatedAt) > Date.parse(issue.updatedAt)) return issues;
    return issues.map((one) => (one.id === issue.id ? { ...issue, detail: one.detail } : one));
  }, [...read]);
}

/** The later of two writes; the second when they are the same write. */
function laterWrite(a: ServerTaskWrite, b: ServerTaskWrite): ServerTaskWrite {
  return Date.parse(b.updatedAt) >= Date.parse(a.updatedAt) ? b : a;
}

/** Keeps, for a task, the write with the latest updatedAt that the server
 *  has told this page of, from a read of the board or an answer, in
 *  whatever order they come back. Returns whether this one is it. */
function learnServerTask(known: Map<string, ServerTaskWrite>, task: OpsTask): boolean {
  const write: ServerTaskWrite = { status: task.status, updatedAt: task.updatedAt };
  const before = known.get(task.id);
  if (before !== undefined && laterWrite(before, write) !== write) return false;
  known.set(task.id, write);
  return true;
}

/** A status pressed on this page, and what has become of it so far: on its
 *  way, landed, unsent (it failed and may be queued, or it reached the server
 *  after a later press here), or refused. */
interface TaskPress {
  readonly input: { readonly status: OpsTaskStatus; readonly idempotencyKey: string };
  /** When it was pressed, by this device's clock (every tab on the device
   *  reads the same one, and a queued row's queuedAt comes from it too). */
  readonly pressedAt: string;
  /** When it was pressed, on the time a queued row's order is stamped with
   *  (deviceStamp), which never runs backwards on the device. */
  readonly order: string;
  /** The task as the server had last told this page when this was pressed,
   *  or when it last refused this press, or the one this waits for
   *  (sendLivePress). */
  seen: ServerTaskWrite;
  /** The task as the server had last told this page when this was pressed, and
   *  never moved after: a write later than this one is one the person had not
   *  been shown (writtenElsewhereSince). `seen` moves on with each refusal. */
  readonly over: ServerTaskWrite;
  /** Who pressed it, kept with its row if it is queued: the row is sent only
   *  while they are the one signed in. */
  readonly author: QueueAuthor | null;
  outcome: "sending" | "landed" | "unsent" | "refused";
  /** Once it has landed, and only when the answer showed its own status:
   *  the write it made, as the answer gave it (pressLanded). */
  landed?: ServerTaskWrite;
  /** Its queued row waits for a press made here before it, or for this
   *  page's replay of the task's row, still on its way: pressed meanwhile
   *  with a status the task may already hold (setTaskStatus), or held back
   *  by the drain. That one settling sends it (releaseHeldBack, or the
   *  drain once more). */
  heldBack?: boolean;
  /** The device has answered that it holds the row of a press held back: a
   *  sync that no longer finds it there knows another tab has settled it. */
  rowKept?: boolean;
  /** Neither sent nor kept on this device, and the person was told so: it has
   *  no word on the task any more, and nothing brings it back. The server may
   *  have it all the same (only its answer lost), so its key still goes with
   *  the presses after it. */
  notKept?: boolean;
  /** Taken by the server, whose answer could not be read: the last reading of
   *  the board that had set out by then. It stands as pressed until one that
   *  set out later has landed (landRead). */
  unreadAt?: number;
  /** A write from elsewhere had come after it when the next press was made
   *  here: one like it read from then on is somebody else's. */
  past?: boolean;
}

/** A press the server answered: landed, and its own write only when the
 *  answer shows the status it pressed. A key the server had recorded
 *  already is answered with the task as it stands, which may be another
 *  device's later write and is not this press's (#418, ruling B; review
 *  DQ1). Its key still counts among a later press's earlier keys, so the
 *  server applies that press while this one's write is the task's last. */
function pressLanded(press: TaskPress, answer: OpsTask): void {
  press.outcome = "landed";
  if (answer.status === press.input.status) press.landed = { status: answer.status, updatedAt: answer.updatedAt };
}

/** A press the server took, and whose answer could not be read: it landed,
 *  and stands as pressed until a reading later than those out by now. */
function takenUnread(press: TaskPress, readsOut: number): void {
  press.outcome = "landed";
  press.unreadAt = readsOut;
}

/** The presses made on this page, task by task, oldest first. */
type TaskPresses = Map<string, TaskPress[]>;

type QueuedTaskStatus = Extract<QueuedEventDayOp, { readonly kind: "task_status" }>;

/** The press here with the last word on a task: the latest one the server
 *  has not refused, and the person was not told is not saved. */
function standingPress(presses: TaskPresses, opsTaskId: string): TaskPress | undefined {
  return [...(presses.get(opsTaskId) ?? [])].reverse().find((press) => press.outcome !== "refused" && press.notKept !== true);
}

/** Whether a write is somebody else's, and later than the one this press was
 *  made over: another page's or a colleague's, not a press made here. A press
 *  that has landed is known by the write it made; one whose answer has not
 *  told it is taken for a write of its own status, unless something from
 *  elsewhere had been written over it before the next press here (`past`). */
function writtenElsewhereSince(presses: TaskPresses, opsTaskId: string, press: TaskPress, write: ServerTaskWrite): boolean {
  return Date.parse(write.updatedAt) > Date.parse(press.over.updatedAt)
    && !(presses.get(opsTaskId) ?? []).some((made) => (made.landed === undefined
      ? made.outcome !== "refused" && made.past !== true && made.input.status === write.status
      : Date.parse(made.landed.updatedAt) === Date.parse(write.updatedAt)));
}

/** A task as the board draws it. While the press here with the last word on it
 *  is still on its way, or waits here for one that is, or was taken and no
 *  reading has told of it since, it stands as pressed:
 *  the answer to a press before it, or a reading, holds the task as it was
 *  until the server has that press too. Only over that: a later write from
 *  elsewhere is drawn as it is read (review R5Q2). One that waits is drawn so
 *  only for the person who made it: under anybody else it is not sent, and it
 *  is told of beside the task instead. */
function asPressed<T extends Pick<OpsTask, "id" | "status" | "updatedAt">>(presses: TaskPresses, task: T): T {
  const standing = standingPress(presses, task.id);
  if (standing === undefined
    || (standing.outcome !== "sending" && !(standing.heldBack === true && isTheirs(standing.author ?? {})) && standing.unreadAt === undefined)) return task;
  return writtenElsewhereSince(presses, task.id, standing, task) ? task : { ...task, status: standing.input.status };
}

/** The status a press goes against (expectedStatus): what the task held on
 *  the server, as this page knew it, when the press was made, or when the
 *  server last refused it, moved on by any press made here before it that
 *  has landed since. Not a status the page drew for a press of its own that
 *  has not landed: the server may never have held that one. */
function expectedStatusFor(presses: TaskPresses, opsTaskId: string, press: TaskPress): OpsTaskStatus {
  const own = presses.get(opsTaskId) ?? [];
  return own.slice(0, Math.max(own.indexOf(press), 0))
    .reduce((known, earlier) => (earlier.landed === undefined ? known : laterWrite(known, earlier.landed)), press.seen)
    .status;
}

/** What a press goes with, sent at once or queued: its status and key, the
 *  status it goes against, and the keys of this page's earlier presses for
 *  the task that the server may hold as its last write (on their way,
 *  failed, or landed; not refused), the newest MAX_EARLIER_PRESS_KEYS of
 *  them. Only this person's own: nobody's press is written over somebody
 *  else's by a key. The queue adds the keys the replaced row carried, so a
 *  press of this page before a reload, or another tab's, counts too (#418,
 *  ruling A). */
function queuedInput(presses: TaskPresses, opsTaskId: string, press: TaskPress): UpdateOpsTaskStatusInput {
  const own = presses.get(opsTaskId) ?? [];
  const earlierPressKeys = own.slice(0, Math.max(own.indexOf(press), 0))
    .filter((earlier) => earlier.outcome !== "refused" && earlier.author?.authorUserId === press.author?.authorUserId)
    .map((earlier) => earlier.input.idempotencyKey)
    .slice(-MAX_EARLIER_PRESS_KEYS);
  return {
    ...press.input,
    expectedStatus: expectedStatusFor(presses, opsTaskId, press),
    ...(earlierPressKeys.length === 0 ? {} : { earlierPressKeys }),
  };
}

/** A press's input with the earlier-press keys its queued row gathered as
 *  well, each once, the newest MAX_EARLIER_PRESS_KEYS kept. */
function withRowKeys(input: UpdateOpsTaskStatusInput, row: UpdateOpsTaskStatusInput): UpdateOpsTaskStatusInput {
  const earlierPressKeys = [...new Set([...(row.earlierPressKeys ?? []), ...(input.earlierPressKeys ?? [])])]
    .filter((key) => key !== input.idempotencyKey)
    .slice(-MAX_EARLIER_PRESS_KEYS);
  return { ...input, ...(earlierPressKeys.length === 0 ? {} : { earlierPressKeys }) };
}

/** Whether a press says nothing that another person's queued one does not: the
 *  same status, and no note of theirs that would go unread. */
function saysTheSame(op: QueuedTaskStatus, status: OpsTaskStatus): boolean {
  return op.input.status === status && (op.input.note ?? "") === "";
}

/** Sets another person's queued press aside for them, with who changed the
 *  task on this device after it, and then does `clear`. Rejects when the
 *  device could not keep it: its row is then left where it is. */
type SetAsideReplaced = (op: QueuedTaskStatus, by: KeptWork | null, clear: () => Promise<unknown>) => Promise<unknown>;

/** Queues a press of this page's in the task's one row (queuePress). */
type QueuePress = (opsTaskId: string, input: UpdateOpsTaskStatusInput, press: TaskPress) => Promise<void>;

/** Once a press here has landed, a status queued for its task before it was
 *  pressed is an older word, whoever queued it: acked, while its row still
 *  holds that press. A press made here before it is known by its key, and a
 *  press made here after it is never acked by it. A row from another tab,
 *  or from this page before a reload, is judged by the device's clock: it
 *  is acked when it was queued before this press was made, read from the
 *  row's order and the press's (deviceStamp), which never run backwards on
 *  the device whatever its clock does; a row from before rows carried one is
 *  read from its queuedAt, by the clock. The ack is more than a saved
 *  request: a row pressed against the very status this press set would
 *  otherwise be written over it when it replays. Another person's row that
 *  says something else than this press is not lost by it: it is set aside for
 *  them, and named when they sign in. */
async function ackOlderQueuedPresses(presses: TaskPresses, opsTaskId: string, landed: TaskPress, setAsideReplaced: SetAsideReplaced): Promise<void> {
  const own = presses.get(opsTaskId) ?? [];
  const at = own.indexOf(landed);
  const keys = (made: readonly TaskPress[]): ReadonlySet<string> => new Set(made.map((press) => press.input.idempotencyKey));
  const earlier = keys(at < 0 ? [] : own.slice(0, at));
  const later = keys(at < 0 ? [] : own.slice(at + 1));
  const pressedAt = Date.parse(landed.pressedAt);
  const queuedBefore = (op: QueuedTaskStatus): boolean => (op.order === undefined
    ? Date.parse(op.queuedAt) < pressedAt
    : op.order < landed.order);
  const queued = await listPendingEventDayOps();
  await Promise.all(queued.flatMap((op) => {
    if (op.kind !== "task_status" || op.opsTaskId !== opsTaskId) return [];
    const key = op.input.idempotencyKey;
    if (key === undefined || later.has(key)) return [];
    if (!earlier.has(key) && !queuedBefore(op)) return [];
    const ack = (): Promise<unknown> => ackEventDayOpIf(op.queueKey, key);
    const replaced = op.authorUserId !== landed.author?.authorUserId && !saysTheSame(op, landed.input.status);
    return [replaced ? setAsideReplaced(op, landed.author, ack) : ack()];
  }));
}

/** A press the server refused has no word on its task. If it had the last
 *  word, the press here before it has it again, and goes back in the queue
 *  if it never reached the server, under its own author and press time.
 *  Resolves false when the device could not keep that one: it has no word on
 *  the task either then, and the task is to be drawn without it. */
async function refusePress(presses: TaskPresses, opsTaskId: string, press: TaskPress, queuePress: QueuePress): Promise<boolean> {
  const hadLastWord = standingPress(presses, opsTaskId) === press;
  press.outcome = "refused";
  if (!hadLastWord) return true;
  const standing = standingPress(presses, opsTaskId);
  if (standing?.outcome !== "unsent") return true;
  standing.rowKept = false;
  try {
    await queuePress(opsTaskId, queuedInput(presses, opsTaskId, standing), standing);
    standing.rowKept = true;
    return true;
  } catch {
    standing.notKept = true;
    return false;
  }
}

/** Whether a task's queued row still holds this press: another tab on the
 *  device may have written its own press over the row since. */
async function rowHolds(opsTaskId: string, idempotencyKey: string): Promise<boolean> {
  return (await listPendingEventDayOps()).some((op) => op.kind === "task_status"
    && op.opsTaskId === opsTaskId && op.input.idempotencyKey === idempotencyKey);
}

/** Whether an issue's row is still on the device. A sync reads the queue once
 *  and then waits on the network for each change in it: by an issue's turn, a
 *  row that a device slow to answer kept late may have been cleared, since the
 *  server had taken the issue or the person was told it was not saved
 *  (submitIssue). A device that does not answer, or cannot say, is no yes: the
 *  issue is left where it is for the next sync, and this one goes on to the
 *  changes behind it. It is given the longer wait (device-answer.ts): passed
 *  over, an issue can wait long for that next sync. */
async function issueStillQueued(queueKey: string): Promise<boolean> {
  const asked = listPendingEventDayOps().then((ops) => ops.some((op) => op.queueKey === queueKey), () => false);
  const device = await answeredWithin(asked, DEVICE_WAIT_AFTER_FAILED_SEND_MS);
  return device.answered && device.value;
}

/** The server refused a press, sent at once or replayed, because the task has
 *  moved on since it was made (409, TASK_STATUS_CONFLICT): the task as it
 *  stands, if the answer carries it in the shape the API sends. */
function movedOnTo(err: unknown): OpsTask | null {
  if (!(err instanceof ApiError) || err.code !== "TASK_STATUS_CONFLICT") return null;
  const parsed = UpdateOpsTaskStatusConflictSchema.safeParse(err.details);
  return parsed.success ? parsed.data.task : null;
}

/** What is said under a task when a press on it was not taken: what stands
 *  now (`stands`, as the server last told this page), and what the person can
 *  do. That somebody changed the task first is said only when somebody did
 *  (`elsewhere`), or the server says so. */
function refusedPressWords(err: unknown, stands: OpsTaskStatus, pressed: OpsTaskStatus, elsewhere: boolean): string {
  if (sessionEndedBy(err) === true) return "Task not updated: your session has ended. Sign in again, then choose it once more.";
  // Pressed once more, a status the task holds already does nothing.
  if (stands === pressed && (elsewhere || movedOnTo(err) !== null)) return `It is ${statusLabel(stands)} already: it was changed elsewhere first.`;
  if (movedOnTo(err) !== null) {
    return `Task not updated: it was changed elsewhere first, and is now ${statusLabel(stands)}. If ${statusLabel(pressed)} is still right, choose it once more.`;
  }
  if (err instanceof ApiError && err.code === "FORBIDDEN") return "Task not updated: your account cannot change this event's tasks. Ask a colleague who can.";
  if (err instanceof ApiError && err.status === 404 && err.code === "NOT_FOUND") {
    return "Task not updated: it is no longer on this event's list. Ask whoever manages this event's plan.";
  }
  return "Task not updated: the server did not accept it. Choose it once more to try again.";
}

/** An API from before a field (a replay's expectedStatus, an issue's own id)
 *  answers it with a 400 that names it as a key it does not know (its body
 *  schema is strict). Only that answer: any other 400 is a refusal like any
 *  other (#418, ruling C). */
function refusedAsUnknownField(err: unknown, field: string): boolean {
  if (!(err instanceof ApiError) || err.status !== 400 || err.code !== "VALIDATION_ERROR") return false;
  const issues: unknown = err.details;
  return Array.isArray(issues) && issues.some((issue: unknown) => typeof issue === "object" && issue !== null
    && "code" in issue && issue.code === "unrecognized_keys"
    && "keys" in issue && Array.isArray(issue.keys) && issue.keys.includes(field));
}

/** Sends an issue under the id this page made for it: the one in the input
 *  when pressed live, the one its queued row keeps beside the input
 *  (issueId) when replayed. A bridge for a web that runs ahead of the API, as
 *  sendTaskStatus is: an API from before issues carried their own id
 *  refuses the field, and the issue is sent once more without it, as it used
 *  to be (a lost answer to that send can still log it twice, as before). To
 *  be removed once the API that knows the id is live and no rollback to one
 *  without it is planned. */
async function sendIssue(eventId: string, input: CreateEventDayIssueInput, id: string | undefined = input.id): Promise<EventDayIssue> {
  const { id: _sentBelow, ...asBefore } = input;
  if (id === undefined) return createEventDayIssue(eventId, asBefore);
  try {
    return await createEventDayIssue(eventId, { ...asBefore, id });
  } catch (err) {
    if (!refusedAsUnknownField(err, "id")) throw err;
    return createEventDayIssue(eventId, asBefore);
  }
}

/** Sends a status, pressed just now or queued. A bridge for a web that runs
 *  ahead of the API (#418, ruling C): one merge publishes both, and this page
 *  can be live before the API's build and pre-deploy step finish, or the API
 *  be rolled back to a build without the fields. Such an API refuses the
 *  status a press goes against, and the earlier-press keys with it, and the
 *  press is sent once more as it used to be, under the same key, and written
 *  as it arrives. An API that knew expectedStatus but not earlierPressKeys
 *  (never deployed) would name only the keys, so this would not fire and the
 *  press would be refused. To be removed once the API that knows both fields
 *  is live and no rollback to one without them is planned (task T-733). */
async function sendTaskStatus(opsTaskId: string, input: UpdateOpsTaskStatusInput): Promise<OpsTask> {
  try {
    return await updateOpsTaskStatus(opsTaskId, input);
  } catch (err) {
    if (input.expectedStatus === undefined || !refusedAsUnknownField(err, "expectedStatus")) throw err;
    const { expectedStatus: _unknownToTheOlderApi, earlierPressKeys: _alsoUnknown, ...asBefore } = input;
    return updateOpsTaskStatus(opsTaskId, asBefore);
  }
}

/** The most times one live press is sent to a task that keeps moving on. Each
 *  refusal after the first needs another device to have written in the moment
 *  between that answer and the next send, so a press that meets three is told
 *  that it was refused rather than sent for ever. */
const MAX_LIVE_PRESS_SENDS = 3;

/** Sends a press as it is made, with what a queued one goes with: the status
 *  the task held and the keys of the presses made here before it. So of two
 *  quick presses the last one stands, whichever request arrives first: the
 *  later one is written over the earlier by its key, and the earlier one,
 *  arriving after it, is refused.
 *
 *  Refused because the task has moved on, the press takes what the refusal
 *  says the task holds, and so does the page (`known`). While it has the last
 *  word here it is sent again, under the same key, against that: what moved
 *  the task was not a later press of this page's, and a press made before
 *  this page had read a colleague's change is written over it, as it always
 *  was. Once a later press here has the last word, it is over: the refusal is
 *  thrown, and setTaskStatus says nothing of it. A later press that waits on
 *  the device for this one's answer (heldBack) takes what the refusal says
 *  too, so it goes against the task as it now stands, as it would have done
 *  had it been sent at once. */
async function sendLivePress(
  presses: TaskPresses,
  known: Map<string, ServerTaskWrite>,
  opsTaskId: string,
  press: TaskPress,
): Promise<OpsTask> {
  for (let sends = 1; ; sends += 1) {
    try {
      return await sendTaskStatus(opsTaskId, queuedInput(presses, opsTaskId, press));
    } catch (err) {
      const held = movedOnTo(err);
      if (held === null) throw err;
      press.seen = laterWrite(press.seen, { status: held.status, updatedAt: held.updatedAt });
      learnServerTask(known, held);
      const standing = standingPress(presses, opsTaskId);
      if (standing !== press) {
        if (standing?.heldBack === true) standing.seen = laterWrite(standing.seen, { status: held.status, updatedAt: held.updatedAt });
        throw err;
      }
      if (sends >= MAX_LIVE_PRESS_SENDS) throw err;
    }
  }
}

/** Replays one queued status, and resolves the task as the server's answer
 *  gave it, if it gave one. A press this page made and has superseded since
 *  is only acked. This page's own latest press is held back while a press
 *  made here before it is still on its way, since what it is replayed
 *  against depends on where that one ends; it is sent as soon as that one
 *  settles (releaseHeldBack). It goes against the status recomputed then,
 *  with the earlier-press keys of this page and those its row gathered.
 *  Any other row is sent as it was queued. The server decides: a task that
 *  has moved on since, and whose last write none of the row's keys made,
 *  refuses it (409), and the row is acked with nothing sent again. A row
 *  queued before replays carried that status is sent without one, as
 *  before. Every ack compares: a row a later press has written over in the
 *  meantime stays queued. What the server's answer said of the session goes
 *  to `heard` (sessionEndedBy). An answer that came and could not be read
 *  means the server took it: the row goes, nothing is set aside, and the press
 *  stands until a reading later than `readsOut` (landRead). */
async function replayQueuedTaskStatus(
  presses: TaskPresses,
  op: QueuedTaskStatus,
  heard: (sessionEnded: boolean | null) => void,
  setAside: SetAside,
  queuePress: QueuePress,
  readsOut: () => number,
): Promise<OpsTask | undefined> {
  const key = op.input.idempotencyKey;
  const ack = (): Promise<unknown> => (key === undefined ? ackEventDayOp(op.queueKey) : ackEventDayOpIf(op.queueKey, key));
  const own = presses.get(op.opsTaskId) ?? [];
  const press = own.find((made) => made.input.idempotencyKey === key);
  if (press !== undefined && standingPress(presses, op.opsTaskId) !== press) {
    await ack();
    return undefined;
  }
  if (press !== undefined && own.slice(0, own.indexOf(press)).some((earlier) => earlier.outcome === "sending")) {
    press.heldBack = true;
    return undefined;
  }
  // This page's own press goes against the status recomputed now, with the
  // keys its row gathered (other tabs', a mount before a reload) and its own.
  const input = press === undefined ? op.input : withRowKeys(queuedInput(presses, op.opsTaskId, press), op.input);
  if (press !== undefined) {
    press.outcome = "sending";
    press.heldBack = false;
    // On its way again, it can be the one that writes its status after all.
    press.past = false;
  }
  let answer: OpsTask;
  try {
    answer = await sendTaskStatus(op.opsTaskId, input);
    heard(false);
  } catch (err) {
    heard(sessionEndedBy(err));
    if (reachedButUnread(err)) {
      if (press !== undefined) takenUnread(press, readsOut());
      await ack();
      return undefined;
    }
    // The row went as its author's; the answer may find somebody else here.
    if (keepsQueuedRow(err, isTheirs(op))) {
      if (press !== undefined) press.outcome = "unsent";
      return undefined;
    }
    if (err instanceof ApiError && err.status === 409) {
      // A later word stands on the server, and the board shows it as it is;
      // nothing here takes it back. This change was not applied: it is set
      // aside and named to the person who made it (the refusal is about the task,
      // not the person it went under), never dropped without a press. Not
      // kept aside, it stays queued and unsent.
      const standing = movedOnTo(err) ?? undefined;
      if (!(await setAside(op, err, ack))) {
        if (press !== undefined) press.outcome = "unsent";
        return standing;
      }
      if (press !== undefined) press.outcome = "refused";
      return standing;
    }
    // Refused for good. Where somebody else has signed in since it went, it
    // waits for its author; for its author it is set aside on the device and
    // named, never dropped without a press.
    if (!isTheirs(op)) {
      if (press !== undefined) press.outcome = "unsent";
      return undefined;
    }
    if (!(await setAside(op, err, ack))) {
      // Not kept aside: its row is its only copy, and it is still unsent,
      // so the next sync sends it again rather than take it as superseded.
      if (press !== undefined) press.outcome = "unsent";
      return undefined;
    }
    if (press !== undefined) await refusePress(presses, op.opsTaskId, press, queuePress);
    return undefined;
  }
  if (press !== undefined) pressLanded(press, answer);
  await ack();
  return answer;
}

function updateTaskInBoard(board: EventDayOpsBoard, updated: OpsTask): EventDayOpsBoard {
  if (board.handoffPack === null) return board;
  const opsTasks = board.handoffPack.opsTasks.map((task) => task.id === updated.id ? updated : task);
  // Counted as the server counts, so the bar holds still when its next reading lands, and while a press waits for a connection.
  return { ...board, handoffPack: { ...board.handoffPack, opsTasks }, setupProgress: eventDaySetupProgress(opsTasks) };
}

function statusLabel(status: OpsTaskStatus): string {
  switch (status) {
    case "todo": return "To do";
    case "in_progress": return "In progress";
    case "done": return "Done";
    case "blocked": return "Blocked";
    case "waived": return "Waived";
  }
}

function Section(props: {
  readonly title: string;
  readonly subtitle?: string;
  readonly icon: ReactElement;
  /** For a section that takes the focus when what had it is gone. */
  readonly headingRef?: RefObject<HTMLHeadingElement>;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <section className="event-day-section">
      <div className="event-day-section-head">
        {props.icon}
        <div>
          <h2 ref={props.headingRef} tabIndex={props.headingRef === undefined ? undefined : -1}>{props.title}</h2>
          {props.subtitle !== undefined && <p>{props.subtitle}</p>}
        </div>
      </div>
      {props.children}
    </section>
  );
}

/** What became of a press, as it is said on the board. */
interface Said {
  /** The place it is said at: a task's or an issue's id, or the name of a part of the board. */
  readonly at: string;
  /** The report it is said of, in the form, which can have several on their way. */
  readonly of?: string;
  readonly text: string;
  /** The change on this device that these words are about: they go once the
   *  server has answered for it, or it is discarded. */
  readonly waitsFor?: string;
  /** What was typed is neither logged nor kept: these words go only when this
   *  very place is pressed again, or once nothing typed stands there. */
  readonly unsaved?: boolean;
  /** They speak of a report as "Issue", not by its name: of the one in the
   *  form, or the one that has just left it. */
  readonly unnamed?: boolean;
  /** Not where the last press was: the page is not moved to them. */
  readonly elsewhere: boolean;
}
const NOTHING_SAID: readonly Said[] = [];
/** The words that some line has shown. A row that changes lists is drawn anew
 *  with what was said in it, and that is no news. */
const shownBefore = new WeakSet<Said>();

/** The words said at one place on the board. */
function SaidLine({ words }: { readonly words: readonly Said[] }): ReactElement {
  const lineRef = useRef<HTMLParagraphElement>(null);
  // The line stands under what was pressed, which on a phone can be below the
  // edge of the screen. As words come it is brought into view, while the task,
  // row or form it speaks of is still on the screen: it never fetches back
  // someone who has gone on elsewhere, nor moves the page away from a later
  // press and its answer. The line of the issues stays in view by itself (css).
  useEffect(() => {
    const news = words.filter((one) => !shownBefore.has(one));
    for (const one of news) shownBefore.add(one);
    const line = lineRef.current;
    if (line === null || news.every((one) => one.elsewhere)) return;
    const about = line.closest("article, li, form, section")?.getBoundingClientRect();
    if (about !== undefined && about.bottom > 0 && about.top < window.innerHeight) line.scrollIntoView({ block: "nearest" });
  }, [words]);
  // Always in place: a status region inserted already holding its words may not be read out.
  // The form's can speak of several reports, with a gap between them (css). Only
  // what is new is read out, and not the others again as one comes or goes.
  return (
    <p className="event-day-said" role="status" aria-atomic="false" ref={lineRef}>
      {words.map((one, index) => <Fragment key={one.of ?? ""}>{index > 0 && <span />}{one.text}</Fragment>)}
    </p>
  );
}

export function EventDayOpsPage(): ReactElement {
  const { eventId } = useParams<{ eventId: string }>();
  // "Write down" in the header is about this event while its page is open.
  useOpenRecord(eventId === undefined ? null : { kind: "event", id: eventId });
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const currentUserId = useAuthStore((store) => store.user?.id ?? null);
  const user = useAuthStore((store) => store.user);
  // What waits on this device, for any event, as last read: null until it has
  // answered, and "unread" when it could not be read. Neither is "nothing
  // waits". An issue this page is sending now is left out.
  const [device, setDevice] = useState<{ readonly ops: readonly QueuedEventDayOp[] } | "unread" | null>(null);
  // How many of them this person can send: their own changes to tasks and
  // issues, on any event. What waits for somebody else is told of in its place
  // (lib/kept-work.ts), and is not counted as theirs.
  const pending = useMemo(() => (device === null || device === "unread" ? device
    : device.ops.filter((op) => (op.kind === "task_status" || op.kind === "issue_create") && isTheirs(op, currentUserId)).length), [device, currentUserId]);
  const pendingCount = typeof pending === "number" ? pending : 0;
  // Whether the server's last answer to a send (a press, an issue, or a
  // replay of either) refused it because the session has ended. While
  // changes wait, the sync line then asks for a sign-in; any other answer
  // clears it, and no answer at all changes nothing.
  const [sessionEnded, setSessionEnded] = useState(false);
  const heard = useCallback((ended: boolean | null): void => {
    if (ended !== null) setSessionEnded(ended);
  }, []);
  const [syncing, setSyncing] = useState(false);
  const [pendingWrites, setPendingWrites] = useState(0);
  const [pendingIssues, setPendingIssues] = useState(0);
  // This person's reports for this event that wait on this device, each by its
  // id: null until the device has answered, and when it could not be read.
  const heldReports = useMemo(() => (device === null || device === "unread" ? null
    : device.ops.flatMap((op) => (op.kind === "issue_create" && op.eventId === eventId && isTheirs(op, currentUserId) ? [op.issueId ?? op.queueKey] : []))), [device, eventId, currentUserId]);
  // The reports on their way now, by their words (submitIssue), and one that
  // nobody has yet while its words still stand in the form.
  const issuesOut = useRef<Map<string, IssueReport>>(new Map());
  // The queue rows of the reports this page is sending now, each with how
  // many presses share it. Such a row is on the device while its report
  // travels (submitIssue), but it is not waiting: it is neither counted as
  // pending nor sent by a sync beside its own send. A press that says the
  // report is saved on the device takes it out, for the presses of it that
  // are still on their way too: from then on its row waits as any other does.
  const issuesSending = useRef<Map<string, number>>(new Map());
  // Whether this board is still open: what it says once closed reaches nobody.
  const openRef = useRef(true);
  useEffect(() => {
    openRef.current = true;
    return () => { openRef.current = false; };
  }, []);
  const [issueDraft, setIssueDraft] = useState<IssueDraft>(EMPTY_ISSUE_DRAFT);
  // The colleague's kept issue whose words were put in the form, to be logged
  // under this person's name (takeIssue). It holds while words stand there, on
  // the board of its own event: an emptied form is for a report of its own,
  // and so are the words once they are carried to another event's board. What
  // is logged there leaves the kept issue waiting. Let go as that board is
  // drawn, not by an effect after it, so that no press can come between.
  const [taken, setTaken] = useState<QueuedIssue | null>(null);
  if (taken !== null && taken.eventId !== eventId) setTaken(null);
  const formIsEmpty = issueDraft.title === "" && issueDraft.detail === "";
  useEffect(() => { if (formIsEmpty) setTaken(null); }, [formIsEmpty]);
  // The words in the form now and the report pressed last, for answers that
  // come when both may be another's (submitIssue).
  const draftRef = useRef(issueDraft);
  draftRef.current = issueDraft;
  const lastReport = useRef<IssueReport | null>(null);
  const issueTitleRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (taken !== null) issueTitleRef.current?.focus(); }, [taken]);
  // A report that ended neither logged nor kept keeps its id for as long as
  // the form holds its words as they were sent: pressed again, it is the same
  // report (submitIssue). Once they are changed it is let go of here, and the
  // same words typed another time are a report of their own. So are words typed
  // again once a press of the first was logged or kept, while another press of
  // it is still on its way: that press holds the report it was made with.
  useEffect(() => {
    const inForm = issueWords(eventId, issueDraft);
    for (const [words, report] of issuesOut.current) {
      if (words !== inForm && (report.presses === 0 || report.logged || report.kept)) issuesOut.current.delete(words);
    }
  }, [eventId, issueDraft, pendingIssues]);
  // Queued changes the server refused for good, set aside on this device and
  // named with Copy and Discard until the person discards them: nothing is
  // dropped without a press (the owner's rule of 5 December 2026). Each is
  // shown to the person who made it (anybody, for a row with no author).
  const [refusedStore] = useState(() => openRefusedWork<RefusedChange>(REFUSED_WORK_DBS.eventDayBoard));
  const [refusedChanges, setRefusedChanges] = useState<readonly RefusedWork<RefusedChange>[]>([]);
  // And what a colleague logged of theirs, for them to read once.
  const [loggedForThem, setLoggedForThem] = useState<readonly RefusedWork<LoggedForThem>[]>([]);
  const readRefused = useCallback((): void => {
    void refusedStore.list().then(setRefusedChanges, () => undefined);
    void toldStore.list().then(setLoggedForThem, () => undefined);
  }, [refusedStore]);
  useEffect(() => { readRefused(); }, [readRefused, currentUserId]);
  const discardRefused = useCallback((key: string): void => {
    setSaid((before) => before.filter((one) => one.waitsFor !== key));
    void refusedStore.discard(key).then(readRefused, readRefused);
  }, [refusedStore, readRefused]);
  // What became of a press, said where the person pressed: a board is several
  // screens long on a phone, and the top of it is out of sight. Each place has
  // its own words, and the form each report's, so the late answer to an earlier
  // press stands beside what was said of the last one and never in its place.
  // They go as the next press is made (pressed): left there, they would be read
  // as that press's answer, and the same words twice are not read out. What says
  // that a report is neither logged nor kept stays until the form itself is
  // pressed, or emptied: whoever is elsewhere on the board may not have read it,
  // and nothing else tells of it. All are of the event that was pressed on, and
  // are never said on another's board.
  const [said, setSaid] = useState(NOTHING_SAID);
  const pressedAt = useRef("");
  const pressed = useCallback((at: string): void => {
    pressedAt.current = at;
    setSaid((before) => before.filter((one) => one.unsaved === true && one.at !== at));
  }, []);
  const currentEventRef = useRef(eventId);
  currentEventRef.current = eventId;
  const setNotice = useCallback((text: string, at: string, more?: Omit<Said, "at" | "text" | "elsewhere">): void => {
    if (currentEventRef.current !== eventId) return;
    const elsewhere = pressedAt.current !== at;
    setSaid((before) => [...before.filter((one) => one.at !== at || one.of !== more?.of), { ...more, at, text, elsewhere }]);
  }, [eventId]);
  // "Issue logged" goes as the next report is begun in the form: it would be
  // read of that one. "Issue could not be logged" goes as the form is emptied.
  useEffect(() => {
    setSaid((before) => before.filter((one) => one.unnamed !== true || (one.unsaved === true) !== formIsEmpty));
  }, [formIsEmpty]);
  const saidAt = (at: string): ReactElement => <SaidLine words={said.filter((one) => one.at === at)} />;
  // The changes last read, or null before any read has landed; since when
  // the reads have been failing, until one lands; and a pressed retry that
  // failed too. A failed read keeps what was read.
  const [changeFeed, setChangeFeed] = useState<readonly ChangeFeedItem[] | null>(null);
  const [feedReadAt, setFeedReadAt] = useState<string | null>(null);
  const [feedFailedSince, setFeedFailedSince] = useState<string | null>(null);
  const [feedTriedAt, setFeedTriedAt] = useState<string | null>(null);
  const [feedRetrying, setFeedRetrying] = useState(false);
  // Said aloud once for each change: when the reads begin to fail, when one
  // lands again, and what a pressed retry found. Never on every poll.
  const [feedHeard, setFeedHeard] = useState<FeedHeard | null>(null);
  const sayFeed = useCallback((kind: FeedHeard["kind"], at: string): void => {
    setFeedHeard((previous) => ({ kind, at, seq: (previous?.seq ?? 0) + 1 }));
  }, []);
  const feedOutageRef = useRef<string | null>(null);
  // Whether the latest read to land found the changes unreadable, as soon as
  // it lands (the notice follows a render later).
  const feedFailingRef = useRef(false);
  // Reads are numbered as they set out, so an older answer never overrides a
  // newer one: the board shown is the latest read's, and the changes are the
  // latest that were read. A read that could not read the changes overtakes
  // nothing on the feed; it says they could not be read only when no read
  // that set out after it has landed.
  const readsIssuedRef = useRef(0);
  const readsLandedRef = useRef(0);
  const feedLandedRef = useRef(0);
  const acknowledgementsHeadingRef = useRef<HTMLHeadingElement>(null);
  const tryAgainRef = useRef<HTMLButtonElement>(null);
  const [feedFocus, setFeedFocus] = useState<"heading" | "button" | null>(null);
  const [acknowledgedChanges, setAcknowledgedChanges] = useState<ReadonlySet<string>>(new Set());
  // Until the first read of the room's acknowledgements settles, the page does
  // not know which changes are still waiting, and says so rather than listing
  // a change the room may already have acknowledged.
  const [acknowledgementsKnown, setAcknowledgementsKnown] = useState(false);
  const [ackBusyId, setAckBusyId] = useState<string | null>(null);
  const [issueBusyId, setIssueBusyId] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  // The hour this room is actually booked for. `events.starts_at` is planning
  // metadata that drifts from the Diary — on the seeded wedding the event row
  // says 13:00 while the booking says 09:00 — and a board that disagrees with
  // the sheet printed from it is worse than a board with no time at all.
  // It is kept with the event it was found for, and drawn on that event's
  // board and no other (bookedStartsAt).
  // With it the one room those bookings are in, for the way to the planner; null when they are in several.
  const [bookedHour, setBookedHour] = useState<{ readonly eventId: string; readonly startsAt: string; readonly roomSlug: string | null } | null>(null);
  const boardRef = useRef<EventDayOpsBoard | null>(null);
  boardRef.current = state.kind === "ready" ? state.board : null;
  /** Sets aside a queued change the server refused for good (SetAside). */
  const setAsideRefused = useCallback<SetAside>(async (op, err, ack) => {
    const taskTitle = op.kind === "task_status"
      ? boardRef.current?.handoffPack?.opsTasks.find((task) => task.id === op.opsTaskId)?.title
      : undefined;
    try {
      await refusedStore.setAside(op.queueKey, { op, ...(taskTitle === undefined ? {} : { taskTitle }) }, err instanceof ApiError ? err.status : 0);
    } catch {
      return false;
    }
    await ack();
    return true;
  }, [refusedStore]);
  /** Sets another person's press aside for them (SetAsideReplaced), under a
   *  key of its own: the task's next refusal does not write over it. */
  const setAsideReplaced = useCallback<SetAsideReplaced>(async (op, by, clear) => {
    const taskTitle = boardRef.current?.handoffPack?.opsTasks.find((task) => task.id === op.opsTaskId)?.title;
    await refusedStore.setAside(`${op.queueKey}:${op.input.idempotencyKey ?? op.queuedAt}`, { op, ...(taskTitle === undefined ? {} : { taskTitle }), changedBy: keptBy(by ?? {}) }, 0);
    await clear();
    readRefused();
  }, [refusedStore, readRefused]);
  /** The task's one row, now this press. Another person's press standing there
   *  that says something else is set aside for them first: it is written over,
   *  not lost. A device that cannot say what stands there is asked to keep the
   *  press all the same. */
  const queuePress = useCallback<QueuePress>(async (opsTaskId, input, press) => {
    const standing = (await listPendingEventDayOps().catch(() => [])).find((op) => op.kind === "task_status" && op.opsTaskId === opsTaskId);
    const keep = (): Promise<void> => enqueueEventDayTaskStatus(opsTaskId, input, press.author, press.pressedAt);
    if (standing?.kind === "task_status" && standing.authorUserId !== press.author?.authorUserId && !saysTheSame(standing, press.input.status)) {
      await setAsideReplaced(standing, press.author, keep);
    } else {
      await keep();
    }
  }, [setAsideReplaced]);
  // One request at a time for the event on screen. Without this guard a slow
  // API turns a 10s tick into a queue of overlapping reads that each
  // overwrite the last; a Try again joins the read already out.
  const refreshInFlight = useRef<{ readonly eventId: string; readonly read: Promise<BoardRead> } | null>(null);
  // Every status pressed on this page, task by task, with what became of it
  // (audit hallkeeper-web-6; #418; T-1041). A press goes with the status the
  // task held when it was pressed and the keys of the presses made here
  // before it, whether it is sent at once or queued after it failed, and the
  // server writes it only while the task still holds that status, or while
  // the task's last write was made under one of those keys (409 otherwise):
  // that is what keeps a stale replay from undoing a later press, after a
  // reload, on another tab or another device too, and what leaves two quick
  // presses as the last one said, whichever request arrives first. A live
  // press refused so is sent again against what the refusal says the task
  // holds, unless a later press here has the last word (sendLivePress); a
  // replay is not sent again. A press of a status the
  // task may already hold, or that an earlier press on its way goes against,
  // made while that press here or this page's
  // replay of the task's row is still on its way, waits for it, queued, and
  // is replayed once it settles (R5Q1). This page queues or replays only its
  // latest press that the server did not refuse, acks a row only while it
  // still holds the press being acked, and acks a row
  // queued before a press here that landed (ackOlderQueuedPresses). Accepted
  // limits (#418, ruling A): a page that had not yet read a write made
  // elsewhere has its queued press refused, even when that press came after
  // the write (order 2); a press queued on one tab while an earlier press of
  // another tab is still on its way, and then lands, is refused (order 3);
  // and a queued press is written over another device that moved the task
  // on and back to the status it was pressed against (order 5).
  const taskPresses = useRef<TaskPresses>(new Map());
  // The latest write the server has told this page of, task by task: what a
  // press goes against, never a status drawn for a press not landed.
  const serverTasks = useRef<Map<string, ServerTaskWrite>>(new Map());
  // The same for its issues: each as the server's last answer here gave it,
  // until a reading that set out after that answer has landed.
  const toldIssues = useRef<Map<string, ToldIssue>>(new Map());
  // And for the event's guests, given or found here (showGuests).
  const toldGuests = useRef<{ readonly eventId: string; readonly count: number; readonly readsOut: number } | null>(null);

  // The room's acknowledgements are read beside the board, never in front of
  // it: a slow read must not hold the board on its loading state. They are
  // append-only, so the server's list is merged into what this page already
  // knows, and a poll that set out before an acknowledgement was saved cannot
  // bring the change back. A read for an event this page has left is dropped.
  const readAcknowledgements = useCallback(() => {
    if (eventId === undefined || eventId.length === 0) return;
    void readAcknowledgedChangeIds(eventId).then((acknowledged) => {
      if (currentEventRef.current !== eventId) return;
      if (acknowledged !== null) {
        setAcknowledgedChanges((previous) => new Set([...previous, ...acknowledged]));
      }
      setAcknowledgementsKnown(true);
    });
  }, [eventId]);
  useEffect(() => {
    setSaid(NOTHING_SAID);
    setAcknowledgedChanges(new Set());
    setAcknowledgementsKnown(false);
    setChangeFeed(null);
    setFeedReadAt(null);
    setFeedFailedSince(null);
    setFeedTriedAt(null);
    setFeedRetrying(false);
    setFeedHeard(null);
    setFeedFocus(null);
    feedOutageRef.current = null;
    feedFailingRef.current = false;
  }, [eventId]);

  const applyChangeFeed = useCallback((changes: readonly ChangeFeedItem[] | null) => {
    const at = new Date().toISOString();
    feedFailingRef.current = changes === null;
    if (changes === null) {
      setFeedFailedSince((since) => since ?? at);
      return;
    }
    // The notice goes with its button; a focus resting on the button goes to
    // the section's heading rather than fall to the page.
    if (tryAgainRef.current !== null && document.activeElement === tryAgainRef.current) setFeedFocus("heading");
    setChangeFeed(changes);
    setFeedReadAt(at);
    setFeedFailedSince(null);
    setFeedTriedAt(null);
  }, []);

  /** A read of the board and its changes, landing for the event it was for
   *  and only if no read that set out after it has landed first. */
  const landRead = useCallback((forEvent: string, seq: number, board: EventDayOpsBoard, changes: readonly ChangeFeedItem[] | null): BoardRead => {
    if (currentEventRef.current !== forEvent) return "stale";
    // Whatever the order reads land in, the latest write per task is kept. A
    // task this read holds as it stood before a write the server has told the
    // page of since (a press answered while the read was out) is drawn at that
    // write, and counted so; the rest of the task, and of the board, as read.
    // Over both stands a press made here that is still on its way (asPressed).
    let drawn = board;
    for (const task of board.handoffPack?.opsTasks ?? []) {
      const known = learnServerTask(serverTasks.current, task) ? undefined : serverTasks.current.get(task.id);
      const stands = known === undefined ? task : { ...task, status: known.status, updatedAt: known.updatedAt };
      // A press taken before this reading set out is in it: what is read tells how the task stands now.
      for (const made of taskPresses.current.get(task.id) ?? []) {
        if (made.unreadAt !== undefined && seq > made.unreadAt) made.unreadAt = undefined;
      }
      const shown = asPressed(taskPresses.current, stands);
      if (shown !== task) drawn = updateTaskInBoard(drawn, shown);
    }
    // So is an issue logged or changed here while the read was out.
    const told = [...toldIssues.current.values()].filter((one) => one.eventId === forEvent);
    for (const { issue, readsOut } of told) if (seq > readsOut) toldIssues.current.delete(issue.id);
    drawn = { ...drawn, issues: issuesAsTold(drawn.issues, told.filter((one) => seq <= one.readsOut).map((one) => one.issue)) };
    // And the number of guests: a board read before it was given still says the old one.
    const guestsTold = toldGuests.current;
    if (guestsTold !== null && guestsTold.eventId === forEvent) {
      if (seq > guestsTold.readsOut) toldGuests.current = null;
      else drawn = { ...drawn, event: { ...drawn.event, guestCount: guestsTold.count } };
    }
    const boardFresh = seq >= readsLandedRef.current;
    const feedFresh = seq > feedLandedRef.current && (changes !== null || boardFresh);
    if (!boardFresh && !feedFresh) return "stale";
    if (boardFresh) {
      readsLandedRef.current = seq;
      setState({ kind: "ready", board: drawn });
    }
    if (feedFresh) {
      if (changes !== null) feedLandedRef.current = seq;
      applyChangeFeed(changes);
    }
    return changes === null ? "failed" : "read";
  }, [applyChangeFeed]);

  /** A task drawn once more, as a press here ends: at what the server last
   *  told this page of it, under a press still standing (asPressed). Never at
   *  what the board showed when that press was made, which may have been
   *  another press of this page's that the server never held. A press that
   *  goes back in the queue then (`again`) is drawn as any queued one is: as
   *  pressed, until the next reading, and only for the person who made it. */
  const drawTaskAsKnown = useCallback((opsTaskId: string, again?: TaskPress): void => {
    const known = serverTasks.current.get(opsTaskId);
    if (known === undefined) return;
    const presses = taskPresses.current;
    const { status, updatedAt } = again === undefined || !isTheirs(again.author ?? {}) || writtenElsewhereSince(presses, opsTaskId, again, known)
      ? asPressed(presses, { id: opsTaskId, ...known })
      : { ...known, status: again.input.status };
    setState((prev) => {
      const row = prev.kind === "ready" ? prev.board.handoffPack?.opsTasks.find((one) => one.id === opsTaskId) : undefined;
      return prev.kind !== "ready" || row === undefined ? prev
        : { kind: "ready", board: updateTaskInBoard(prev.board, { ...row, status, updatedAt }) };
    });
  }, []);

  /** An issue as the server's answer gives it, drawn at once on its own
   *  event's board, and kept for the readings that had set out by then. */
  const showIssue = useCallback((forEvent: string, issue: EventDayIssue) => {
    const before = toldIssues.current.get(issue.id)?.issue;
    // Two answers can come in the other order: the later write stands.
    if (before !== undefined && Date.parse(before.updatedAt) > Date.parse(issue.updatedAt)) return;
    toldIssues.current.set(issue.id, { eventId: forEvent, issue, readsOut: readsIssuedRef.current });
    if (currentEventRef.current !== forEvent) return;
    setState((prev) => prev.kind === "ready"
      ? { kind: "ready", board: { ...prev.board, issues: issuesAsTold(prev.board.issues, [issue]) } }
      : prev);
  }, []);

  /** The event's expected guests as a Save or a reading of its numbers gave
   *  them, drawn at once and kept for the board readings that had set out by
   *  then. The board says 0 where nobody has given a number. */
  const showGuests = useCallback((forEvent: string, expected: number | null) => {
    // An event left meanwhile is read anew when it is opened again.
    if (currentEventRef.current !== forEvent) return;
    const count = expected ?? 0;
    toldGuests.current = { eventId: forEvent, count, readsOut: readsIssuedRef.current };
    setState((prev) => prev.kind === "ready"
      ? { kind: "ready", board: { ...prev.board, event: { ...prev.board.event, guestCount: count } } }
      : prev);
  }, []);

  const refreshPendingCount = useCallback(() => {
    void listPendingEventDayOps()
      // A fact about a room (goal 19 S5) and a step on a floor request (L9)
      // are the Day Board's to send; they are not this page's pending changes.
      // Nor is a report this page is sending now.
      .then((ops) => { setDevice({ ops: ops.filter((op) => op.kind !== "issue_create" || !issuesSending.current.has(op.queueKey)) }); })
      .catch(() => { setDevice("unread"); });
  }, []);

  /** An issue of this person's, written from a colleague's that waits here, is
   *  logged: the colleague's goes, and they are told when they sign in. */
  const settleTaken = useCallback(async (queueKey: string, by: KeptWork | null): Promise<void> => {
    await settleTakenIssue(queueKey, by);
    refreshPendingCount();
  }, [refreshPendingCount]);

  const loadBoard = useCallback(() => {
    if (eventId === undefined || eventId.length === 0) {
      setState({ kind: "error", message: "The event-day board link is missing an event ID." });
      return;
    }
    setState({ kind: "loading" });
    readAcknowledgements();
    // The board and its change feed are read together, not one after the
    // other. The page still waits for both, as it did, so the changes it
    // lists for acknowledgement never appear after the board has drawn
    // without them; only the board's own read can fail the page.
    // A read for an event the page has left is dropped.
    readsIssuedRef.current += 1;
    const seq = readsIssuedRef.current;
    void Promise.all([getEventDayOpsBoard(eventId), readChangeFeed(eventId)])
      .then(([board, changes]) => {
        if (landRead(eventId, seq, board, changes) !== "stale") setLastSyncedAt(new Date().toISOString());
      })
      .catch(() => {
        // A board read since has landed: the page keeps it.
        if (currentEventRef.current !== eventId || seq < readsLandedRef.current) return;
        setState({
          kind: "error",
          message: "This event-day board could not be loaded. Check the event link or try again.",
        });
      });
  }, [eventId, landRead, readAcknowledgements]);

  /**
   * A background refresh: it never shows the full-page loading state and
   * never clears the board on failure, so a tablet that loses the network
   * mid-event keeps showing the last good truth instead of an error screen.
   */
  const refreshBoard = useCallback((): Promise<BoardRead> => {
    if (eventId === undefined || eventId.length === 0) return Promise.resolve("stale");
    const running = refreshInFlight.current;
    if (running !== null && running.eventId === eventId) return running.read;
    readAcknowledgements();
    readsIssuedRef.current += 1;
    const seq = readsIssuedRef.current;
    const read: Promise<BoardRead> = Promise.all([getEventDayOpsBoard(eventId), readChangeFeed(eventId)])
      .then(([board, changes]) => {
        const landed = landRead(eventId, seq, board, changes);
        if (landed !== "stale") setLastSyncedAt(new Date().toISOString());
        return landed;
      }, (): BoardRead => "failed") // Keep the last good board; the next tick retries.
      .finally(() => {
        if (refreshInFlight.current?.read === read) refreshInFlight.current = null;
      });
    refreshInFlight.current = { eventId, read };
    return read;
  }, [eventId, landRead, readAcknowledgements]);

  /** A reading that sets out from now on: after a change whose answer told
   *  nothing, one already out may hold the board as it was before it. */
  const readBoardAnew = useCallback((): void => {
    void (refreshInFlight.current?.read ?? Promise.resolve()).then(() => refreshBoard());
  }, [refreshBoard]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      // A wall tablet left on overnight must not poll a hidden tab.
      if (typeof document !== "undefined" && document.hidden) return;
      void refreshBoard();
      // A press of a board left before this one opened can have kept its issue, or its sync sent one, since.
      refreshPendingCount();
    }, POLL_INTERVAL_MS);
    return () => { window.clearInterval(timer); };
  }, [refreshBoard, refreshPendingCount]);

  // One drain at a time, guarded here rather than by the rendered `syncing`,
  // which a call made before the next render would not yet see. A drain
  // asked for while one was running, by a press that settled (DQ3) or for a
  // press held back behind that drain's own replay, runs once that one ends,
  // whether or not the board is still on screen: a take-back left queued
  // would otherwise wait for the next opening, tap or reconnect. Such a
  // drain is asked for only by a press settling, once by a press held back as
  // the device has kept it (setTaskStatus), or while the task's row
  // still holds a press held back here (rowHolds), so they stay bounded.
  const draining = useRef(false);
  const drainAgain = useRef(false);
  const flushQueueRef = useRef<() => void>(() => undefined);
  // The tasks whose queued row the drain is replaying now: a press made on
  // one of them meanwhile waits for that replay (setTaskStatus, R5Q1).
  const replaying = useRef<Set<string>>(new Set());
  // The rows a sync has sent and has no answer for yet, by their queue keys. A
  // later sync leaves them to that answer.
  const rowsOut = useRef<Set<string>>(new Set());
  const flushQueue = useCallback(() => {
    if (draining.current) return;
    draining.current = true;
    setSyncing(true);
    const drained = (): void => {
      draining.current = false;
      setSyncing(false);
      if (!drainAgain.current) return;
      drainAgain.current = false;
      flushQueueRef.current();
    };
    /** Sends one row and settles it by the server's answer. */
    const sendRow = async (op: QueuedTaskStatus | QueuedIssue): Promise<void> => {
      // A report this page is sending now is its send's to settle, one
      // whose row has gone since the queue was read is nobody's to send, and
      // one the device does not answer for is the next sync's.
      if (op.kind === "issue_create"
        && (issuesSending.current.has(op.queueKey) || !(await issueStillQueued(op.queueKey)))) return;
      // Only while the person who did it is the one signed in, whoever asked
      // for this sync. Asked of each row as it goes: somebody else can have
      // signed in since the last one.
      if (!isTheirs(op)) return;
      // Text no API will store is never sent: refused for good before it
      // goes, set aside and named.
      if (holdsUnstorableText(op)) {
        const key = op.kind === "task_status" ? op.input.idempotencyKey : undefined;
        await setAsideRefused(op, null, () => (key === undefined ? ackEventDayOp(op.queueKey) : ackEventDayOpIf(op.queueKey, key)));
        return;
      }
      // Once the server has answered for a row, whatever it said, "will sync
      // when the connection returns" is no longer so of it.
      // Nor is it anything to a colleague who has signed in since it went.
      const heardOfRow = (ended: boolean | null): void => {
        if (!isTheirs(op)) return;
        heard(ended);
        if (ended === null) return;
        const change = op.kind === "task_status" ? op.input.idempotencyKey : op.queueKey;
        setSaid((before) => before.filter((one) => one.waitsFor === undefined || one.waitsFor !== change));
      };
      try {
        if (op.kind === "task_status") {
          // The rule at taskPresses: the server's answer is handled there,
          // so what reaches this catch is the device's own storage failing.
          // The task is shown as the answer gives it, a refusal included,
          // unless a later write has been read already.
          replaying.current.add(op.opsTaskId);
          let answered: OpsTask | undefined;
          try {
            const out = replayQueuedTaskStatus(taskPresses.current, op, heardOfRow, setAsideRefused, queuePress, () => readsIssuedRef.current);
            // On its way again, a press made here is drawn as pressed again: a
            // reading while it waited had drawn the task as it was without it.
            if (standingPress(taskPresses.current, op.opsTaskId)?.input.idempotencyKey === op.input.idempotencyKey) drawTaskAsKnown(op.opsTaskId);
            answered = await out;
          } finally {
            replaying.current.delete(op.opsTaskId);
          }
          if (answered !== undefined && learnServerTask(serverTasks.current, answered)) {
            const shown = asPressed(taskPresses.current, answered);
            setState((prev) => prev.kind === "ready" ? { kind: "ready", board: updateTaskInBoard(prev.board, shown) } : prev);
          } else if (taskPresses.current.get(op.opsTaskId)
            ?.some((made) => made.outcome === "refused" && made.input.idempotencyKey === op.input.idempotencyKey) === true) {
            // Refused for good, and drawn as pressed since it was queued.
            drawTaskAsKnown(op.opsTaskId);
          }
          // A press made while this replay was on its way goes once this
          // drain ends, if nothing else of the task's is on its way, and
          // only while the task's row is still that press: the next drain
          // then sends it, so each drain this starts sends a press made
          // here. Another tab may have written its own press over the row
          // since; that row was just sent as it stands, and whatever its
          // answer, sending it again at once has nothing new to send.
          const standing = standingPress(taskPresses.current, op.opsTaskId);
          if (standing?.heldBack === true
            && !(taskPresses.current.get(op.opsTaskId) ?? []).some((made) => made.outcome === "sending")
            && await rowHolds(op.opsTaskId, standing.input.idempotencyKey)) {
            drainAgain.current = true;
          }
          return;
        }
        // Under the id it was logged with, if its row has one: a report
        // whose first answer never came is answered with the issue it made.
        showIssue(op.eventId, await sendIssue(op.eventId, op.input, op.issueId));
        heardOfRow(false);
        await ackEventDayOp(op.queueKey);
        if (op.standsFor !== undefined) await settleTaken(op.standsFor, op);
      } catch (err) {
        heardOfRow(sessionEndedBy(err));
        // Taken, and only its answer unreadable: the reading that ends this sync
        // tells of it. The colleague's issue it was written from goes with it.
        if (reachedButUnread(err)) {
          await ackEventDayOp(op.queueKey);
          if (op.kind === "issue_create" && op.standsFor !== undefined) await settleTaken(op.standsFor, op);
          return;
        }
        // Refused for good: set aside and named, or, with somebody else signed
        // in since it went, waiting for its author.
        if (isTheirs(op) && !keepsQueuedRow(err, true)) {
          await setAsideRefused(op, err, () => ackEventDayOp(op.queueKey));
        }
      }
    };
    /** A row's answer came after its sync had gone on without it: what still
     *  waits, what was refused, and the board are read again, and a press held
     *  back behind it goes now. */
    const answeredLate = (): void => {
      refreshPendingCount();
      readRefused();
      readBoardAnew();
      if (!drainAgain.current || draining.current) return;
      drainAgain.current = false;
      flushQueueRef.current();
    };
    void (async () => {
      const heldBack = [...taskPresses.current].flatMap(([opsTaskId, own]) => own
        .filter((press) => press.heldBack === true && press.rowKept === true)
        .map((press) => ({ opsTaskId, press })));
      const queued = await listPendingEventDayOps();
      // A press that waited here, and whose row another tab has sent (or
      // written over) since, waits no more: what it left is the server's to
      // tell. Its key still goes with the presses after it.
      for (const { opsTaskId, press } of heldBack) {
        if (press.heldBack !== true || press.rowKept !== true || standingPress(taskPresses.current, opsTaskId) !== press
          || queued.some((op) => op.kind === "task_status" && op.input.idempotencyKey === press.input.idempotencyKey)) continue;
        press.heldBack = false;
        press.outcome = "landed";
        drawTaskAsKnown(opsTaskId);
      }
      for (const op of queued) {
        // A fact about a room (goal 19 S5) and a step on a floor request (L9)
        // are the Day Board's to replay; they stay queued here, untouched,
        // for that screen.
        if (op.kind !== "task_status" && op.kind !== "issue_create") continue;
        if (rowsOut.current.has(op.queueKey)) continue;
        rowsOut.current.add(op.queueKey);
        const sent = sendRow(op).finally(() => { rowsOut.current.delete(op.queueKey); });
        // One that hangs does not hold up the rows behind it.
        const { answered } = await answeredWithin(sent, SEND_HOLDS_SYNC_MS);
        if (!answered) void sent.catch(() => undefined).then(answeredLate);
      }
      refreshPendingCount();
      readRefused();
      if (eventId !== undefined) {
        readAcknowledgements();
        readsIssuedRef.current += 1;
        const seq = readsIssuedRef.current;
        const read = Promise.all([getEventDayOpsBoard(eventId), readChangeFeed(eventId)])
          .then(([board, changes]) => { landRead(eventId, seq, board, changes); });
        // Nor does a reading that hangs hold up the next sync: it lands in its turn if it comes.
        await answeredWithin(read, SEND_HOLDS_SYNC_MS);
      }
      drained();
    })().catch(() => {
      refreshPendingCount();
      drained();
    });
  }, [eventId, landRead, readAcknowledgements, readBoardAnew, refreshPendingCount, showIssue, heard, setAsideRefused, readRefused, queuePress, settleTaken, drawTaskAsKnown]);
  flushQueueRef.current = flushQueue;

  /** Sends what waits here, now or as the sync under way ends; offline, the
   *  'online' event does. */
  const sendWaiting = useCallback(() => {
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    if (draining.current) drainAgain.current = true;
    else flushQueueRef.current();
  }, []);

  /** A press here has settled, landed or not: a later press of this page
   *  whose row the drain held back for it is sent now, while the device is
   *  online, rather than at the next 'online' event or Sync tap (review DQ3). */
  const releaseHeldBack = useCallback((opsTaskId: string, settled: TaskPress) => {
    const own = taskPresses.current.get(opsTaskId) ?? [];
    const at = own.indexOf(settled);
    if (at < 0 || !own.slice(at + 1).some((later) => later.heldBack === true)) return;
    sendWaiting();
  }, [sendWaiting]);

  useEffect(() => {
    loadBoard();
    refreshPendingCount();
  }, [loadBoard, refreshPendingCount]);

  useEffect(() => {
    window.addEventListener("online", flushQueue);
    return () => { window.removeEventListener("online", flushQueue); };
  }, [flushQueue]);

  // Work kept because the server could not answer sees no 'online' event:
  // the connection never went. While any of this person's waits it is tried
  // again every so often, as the setup sheet and the Day Board do. Work
  // somebody else left starts no such tries: it is not theirs to send.
  const theirsWaits = pendingCount > 0;
  useEffect(() => {
    if (!theirsWaits) return;
    const timer = window.setInterval(() => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      flushQueueRef.current();
    }, RESEND_INTERVAL_MS);
    return () => { window.clearInterval(timer); };
  }, [theirsWaits]);

  // Work this person left on this device in an earlier visit (an issue, a task
  // status) is sent as the board opens, or as they sign in on it, as the
  // hallkeeper sheet sends its ticks: not only at a tap on Sync or when the
  // browser reports the connection back.
  // Only on a device that keeps work between visits; nothing is ever left
  // waiting on one that does not.
  useEffect(() => {
    if (eventId === undefined || !deviceKeepsEventDayWork()) return;
    let open = true;
    void listPendingEventDayOps()
      .then((ops) => {
        if (open && ops.some((op) => (op.kind === "task_status" || op.kind === "issue_create") && isTheirs(op, currentUserId))) flushQueueRef.current();
      })
      .catch(() => undefined);
    return () => { open = false; };
  }, [eventId, currentUserId]);

  const board = state.kind === "ready" ? state.board : null;
  const { timeZone, settled: clockSettled } = useVenueClock(board?.event.venueId ?? null);

  // Said aloud once as the reads begin to fail and once as one lands again.
  useEffect(() => {
    const was = feedOutageRef.current;
    feedOutageRef.current = feedFailedSince;
    if (feedFailedSince !== null && was === null) sayFeed("failing", feedFailedSince);
    else if (feedFailedSince === null && was !== null && feedReadAt !== null) sayFeed("read", feedReadAt);
  }, [feedFailedSince, feedReadAt, sayFeed]);

  // The focus moves only when it has fallen to the page (a pressed or removed
  // button lets it fall), never from wherever someone has gone since.
  useEffect(() => {
    if (feedFocus === null) return;
    setFeedFocus(null);
    const active = document.activeElement;
    // Only a focus that has fallen moves: a Try again still on the page keeps
    // its focus, since answers landing together can keep the notice up.
    const fallen = active === null || active === document.body || !active.isConnected;
    if (!fallen) return;
    (feedFocus === "heading" ? acknowledgementsHeadingRef.current : tryAgainRef.current)?.focus({ preventScroll: true });
  }, [feedFocus]);

  // Try again joins a read already out, says it is working until that read
  // answers, and then says what it found. Once the changes are read, the
  // notice and its button go, so the focus goes to the section's heading; a
  // retry that fails hands it back to the button. A failure is reported only
  // while the reads are still failing: a read that set out later may have
  // found the changes meanwhile.
  const tryFeedAgain = useCallback(() => {
    if (feedRetrying) return;
    const forEvent = eventId;
    setFeedRetrying(true);
    void refreshBoard().then(() => {
      if (currentEventRef.current !== forEvent) return;
      setFeedRetrying(false);
      if (!feedFailingRef.current) {
        setFeedFocus("heading");
        return;
      }
      const at = new Date().toISOString();
      setFeedTriedAt(at);
      sayFeed("tried", at);
      setFeedFocus("button");
    });
  }, [eventId, feedRetrying, refreshBoard, sayFeed]);
  // The zone is named only for a device on another clock, and the kicker
  // follows the venue's calendar as the day turns.
  const zone = useMemo(() => zoneNote(timeZone, deviceZone()), [timeZone]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => { setNowMs(Date.now()); }, 60_000);
    return () => { window.clearInterval(timer); };
  }, []);

  // One read of the Diary for the event's own day, so the hero shows the
  // booked hour rather than the event record's planned one.
  const eventVenueId = board?.event.venueId ?? null;
  const eventPlannedStart = board?.event.startsAt ?? null;
  const boardEventId = board?.event.id ?? null;
  // Decided as the board is drawn, not by the effect below, so another
  // event's hour is not on it even in its first drawing.
  const bookedStartsAt = bookedHour !== null && bookedHour.eventId === boardEventId ? bookedHour.startsAt : null;
  useEffect(() => {
    // With no day to look on there is no booked hour: one found before the
    // event's date was taken off goes with it.
    if (eventVenueId === null || eventPlannedStart === null || boardEventId === null) {
      setBookedHour(null);
      return;
    }
    const anchor = Date.parse(eventPlannedStart);
    if (!Number.isFinite(anchor)) {
      setBookedHour(null);
      return;
    }
    let current = true;
    const from = new Date(anchor - 36 * 3_600_000).toISOString();
    const to = new Date(anchor + 36 * 3_600_000).toISOString();
    void getCalendar(eventVenueId, from, to)
      .then((calendar) => {
        if (!current) return;
        // Same predicate the Day Board uses, so the two boards and the sheet
        // cannot disagree about which bookings count; and compared as
        // instants, because lexicographic ISO ordering only holds while every
        // string carries the same offset and precision.
        const candidates = calendar.entries
          .flatMap((entry) => entry.entryType === "booking"
            && entry.eventId === boardEventId
            && isBoardWorthy(entry)
            ? [{ iso: entry.startsAt, ms: Date.parse(entry.startsAt), spaceId: entry.spaceId }]
            : [])
          .filter((entry) => Number.isFinite(entry.ms))
          .sort((a, b) => a.ms - b.ms);
        const booked = candidates[0];
        const oneRoom = candidates.every((entry) => entry.spaceId === booked?.spaceId);
        const roomSlug = (oneRoom ? calendar.rooms.find((room) => room.id === booked?.spaceId)?.slug : undefined) ?? null;
        setBookedHour(booked === undefined ? null : { eventId: boardEventId, startsAt: booked.iso, roomSlug });
      })
      .catch(() => {
        // No Diary read: the hero falls back to the event record and says so.
        if (current) setBookedHour(null);
      });
    return () => { current = false; };
  }, [boardEventId, eventPlannedStart, eventVenueId]);
  const tasks = board?.handoffPack?.opsTasks ?? [];
  const setupTasks = useMemo(() => tasks.filter((task) => task.kind === "setup"), [tasks]);
  const roomFlipTasks = useMemo(() => tasks.filter((task) => task.kind === "room_flip"), [tasks]);
  const taskList = useMemo(() => [...setupTasks, ...roomFlipTasks], [setupTasks, roomFlipTasks]);
  // Open means someone still has to act: open or being handled, as the
  // hallkeeper's sheet and Mission Control count it. A resolved issue waits
  // apart, quietly, until someone closes it.
  const openIssues = useMemo(() => board?.issues.filter((issue) => issue.status === "open" || issue.status === "in_progress") ?? [], [board]);
  const resolvedIssues = useMemo(() => board?.issues.filter((issue) => issue.status === "resolved") ?? [], [board]);
  // A report whose answer never came can be on the server already, under the
  // same id, while its row waits here: the board shows it then, and it is not
  // counted twice.
  const heldIssues = useMemo(
    () => heldReports?.filter((id) => board?.issues.some((issue) => issue.id === id) !== true).length ?? null,
    [heldReports, board],
  );
  const handoffNotes = useMemo(
    () => board?.handoffPack?.supplierInstructions.filter(isHandoffNote) ?? [],
    [board],
  );
  const syncLabel = pending === null ? "Checking this device…"
    : pending === "unread" ? "This device could not be read"
    : pending === 0 ? "Synced" : `${String(pending)} pending sync`;
  const refusedLines = useMemo(() => refusedChanges
    .filter((row) => row.work.op.authorUserId === undefined || row.work.op.authorUserId === currentUserId)
    .map((row) => refusedChangeLine(row, board)), [refusedChanges, currentUserId, board]);
  const askSignIn = pendingCount > 0 && sessionEnded;

  // What a colleague left here that the board already says adds nothing: it
  // goes from the device without a word. Judged by what the server has told
  // this page, never by what is drawn for a press of its own.
  useEffect(() => {
    if (device === null || device === "unread" || board === null || currentUserId === null) return;
    const said = device.ops.filter((op) => !isTheirs(op, currentUserId) && (
      (op.kind === "task_status" && saysTheSame(op, op.input.status) && serverTasks.current.get(op.opsTaskId)?.status === op.input.status)
      || (op.kind === "issue_create" && op.issueId !== undefined && board.issues.some((issue) => issue.id === op.issueId))));
    if (said.length === 0) return;
    void Promise.all(said.map((op) => removeKeptRow(op).catch(() => false)))
      .then((gone) => { if (gone.some(Boolean)) refreshPendingCount(); });
  }, [device, board, currentUserId, refreshPendingCount]);

  /** Sends a change that has nobody's name as this person's: its key and its
   *  time stay as they were. */
  const sendUnderMyName = useCallback(async (op: QueuedTaskStatus | QueuedIssue): Promise<string> => {
    const author = signedAs(boardRef.current?.event.venueId);
    const named = author !== null && await putNameWithRow(op, author);
    refreshPendingCount();
    if (!named) return NOT_TAKEN;
    if (draining.current) drainAgain.current = true;
    else flushQueueRef.current();
    return NAME_IS_WITH_IT;
  }, [refreshPendingCount]);

  /** Puts a colleague's kept issue in the form, to be changed or logged as it
   *  is under this person's name. Words that stand in the form are theirs, and
   *  are never written over. */
  const takeIssue = useCallback((op: QueuedIssue): Promise<string | null> => {
    if (!formIsEmpty) return Promise.resolve("The form above already holds words. Log them or clear them, then press this again.");
    pressed("issue-form");
    setIssueDraft({ title: op.input.title, detail: op.input.detail, severity: op.input.severity });
    setTaken(op);
    return Promise.resolve(null);
  }, [formIsEmpty, pressed]);

  // What waits here and is not this person's, each where it belongs: a task's
  // beside the task, an issue's above the issues, and of other events of this
  // venue, or of another venue, that it is there and how it goes.
  const kept = useMemo(() => {
    const tasksHere = new Map<string, WaitingLine[]>();
    const issues: WaitingLine[] = [];
    const above: WaitingLine[] = [];
    if (device === null || device === "unread" || board === null || currentUserId === null) return { tasksHere, issues, above };
    const venueId = board.event.venueId;
    const opsTasks = new Map((board.handoffPack?.opsTasks ?? []).map((task) => [task.id, task]));
    const drawn = new Set(taskList.map((task) => task.id));
    let otherEvents = 0;
    let elsewhere = false;
    for (const op of device.ops) {
      const here = op.kind === "issue_create" ? op.eventId === board.event.id : op.kind === "task_status" && opsTasks.has(op.opsTaskId);
      // From before rows kept their venue: told only where its event is open.
      if (!here && op.venueId === undefined) continue;
      const whose = whoseWork(op, currentUserId, here || op.venueId === venueId);
      if (whose === "mine") continue;
      if (whose === "elsewhere") {
        elsewhere = true;
        continue;
      }
      // A fact about a room and a step on a request are told on the Day Board.
      if (op.kind !== "issue_create" && op.kind !== "task_status") continue;
      if (!here) {
        otherEvents += 1;
        continue;
      }
      const doneAt = op.kind === "task_status" ? op.pressedAt ?? op.queuedAt : op.queuedAt;
      const when = doneWhen(doneAt, nowMs, timeZone);
      const title = op.kind === "issue_create" ? op.input.title : opsTasks.get(op.opsTaskId)?.title ?? "a task";
      const what = op.kind === "issue_create" ? `issue “${title}”` : `“${title}” set to ${statusLabel(op.input.status)}`;
      const remove = {
        label: REMOVE_IT,
        ask: askToRemove(op, op.kind === "issue_create"
          ? `issue “${title}”, written ${when},`
          : `change of “${title}” to ${statusLabel(op.input.status)}, made ${when},`),
        onPress: () => removeKeptRow(op).then(() => { refreshPendingCount(); return REMOVED; }, () => NOT_REMOVED),
      };
      const note = op.kind === "task_status" && (op.input.note ?? "") !== "" ? ` The note with it: ${theirWords(op.input.note ?? "")}` : "";
      let line: WaitingLine;
      if (whose === "nobody") {
        line = {
          key: op.queueKey,
          item: what,
          words: op.kind === "issue_create"
            ? `${NOBODYS_NAME}: the issue “${title}”, written ${when}. It says: ${theirWords(op.input.detail)} Send it under your name if it is so, or remove it.`
            : `${NOBODYS_NAME}: ${what} ${when}.${note} Send it under your name if you know that it was so, or remove it.`,
          actions: [{ label: SEND_UNDER_MY_NAME, onPress: () => sendUnderMyName(op) }, remove],
        };
      } else if (op.kind === "issue_create") {
        const mine = device.ops.some((row) => row.kind === "issue_create" && row.standsFor === op.queueKey && isTheirs(row, currentUserId));
        line = {
          key: op.queueKey,
          item: `${what} by ${op.authorName ?? "a colleague"}`,
          words: `${keptBy(op)} wrote the issue “${title}” ${when} on this device. It says: ${theirWords(op.input.detail)} ${mine
            ? "You wrote it under your name too, and yours waits here to be sent; once it is logged, this one is removed."
            : `${sentWhen(op)} If it matters now, log it under your name.`}`,
          actions: [
            ...(mine ? [] : [{ label: "Log it under my name", onPress: () => takeIssue(op) }]),
            ...(isOldEnoughToRemove(doneAt, nowMs) ? [remove] : []),
          ],
        };
      } else {
        line = {
          key: op.queueKey,
          item: `${what} by ${op.authorName ?? "a colleague"}`,
          words: `${keptBy(op)} set “${title}” to ${statusLabel(op.input.status)} ${when} on this device.${note} ${sentWhen(op)} To have it on the board now, press it yourself.`,
          actions: isOldEnoughToRemove(doneAt, nowMs) ? [remove] : [],
        };
      }
      if (op.kind === "issue_create") issues.push(line);
      else if (drawn.has(op.opsTaskId)) tasksHere.set(op.opsTaskId, [line]);
      else above.push(line);
    }
    if (otherEvents > 0) above.push({ key: "other-events", item: "A change for another event", words: elsewhereInVenue(otherEvents, "events"), actions: [] });
    if (elsewhere) above.push({ key: "another-venue", item: "Work of another venue", words: ANOTHER_VENUES_WORK, actions: [] });
    return { tasksHere, issues, above };
  }, [device, board, currentUserId, taskList, nowMs, timeZone, refreshPendingCount, sendUnderMyName, takeIssue]);
  // What a colleague logged of this person's, told once to them alone.
  const toldLines = useMemo(() => loggedForThem.filter((row) => isTheirs(row.work.op, currentUserId)).map((row): WaitingLine => ({
    key: row.key,
    item: `Your issue “${row.work.op.input.title}”`,
    name: `Your issue “${row.work.op.input.title}” was logged by a colleague`,
    words: `${row.work.loggedBy} logged your issue “${row.work.op.input.title}” ${doneWhen(row.refusedAt, nowMs, timeZone)}, from what you saved on this device. There is nothing left for you to send.`,
    actions: [{ label: "Dismiss", onPress: () => toldStore.discard(row.key).then(() => { readRefused(); return null; }) }],
  })), [loggedForThem, currentUserId, nowMs, timeZone, readRefused]);
  const requiredAcknowledgements = useMemo(
    () => (changeFeed ?? [])
      .filter((change) => change.requiresHallkeeperAcknowledgement)
      .filter((change) => !acknowledgedChanges.has(change.id)),
    [acknowledgedChanges, changeFeed],
  );

  const setTaskStatus = useCallback((task: OpsTask, status: OpsTaskStatus) => {
    if (status === task.status) return;
    pressed(task.id);
    const optimistic = { ...task, status, updatedAt: new Date().toISOString() };
    setState((prev) => prev.kind === "ready" ? { kind: "ready", board: updateTaskInBoard(prev.board, optimistic) } : prev);
    const input = { status, idempotencyKey: makeIdempotencyKey(task.id, status) };
    // The rule at taskPresses. A live press goes against what the task last
    // held, as a queued one does (sendLivePress).
    const presses = taskPresses.current;
    const earlier = presses.get(task.id) ?? [];
    const over = serverTasks.current.get(task.id) ?? { status: task.status, updatedAt: task.updatedAt };
    const press: TaskPress = {
      input,
      pressedAt: new Date().toISOString(),
      order: deviceStamp(),
      seen: over,
      over,
      author: signedAs(boardRef.current?.event.venueId),
      outcome: "sending",
    };
    // What was written over an earlier press by somebody else, that press
    // cannot have written since: one like it read from now on is theirs.
    for (const made of earlier) {
      if (made.outcome !== "sending" && writtenElsewhereSince(presses, task.id, made, over)) made.past = true;
    }
    presses.set(task.id, [...earlier, press]);
    // Said of the press made last on the task alone: under a later one, on its
    // way or refused, this would read as the answer to that one.
    const say = (text: string, waitsFor?: string): void => {
      if (presses.get(task.id)?.slice(-1)[0] === press) setNotice(text, task.id, { waitsFor });
    };
    // Unless the task may already hold this status on the server (as this
    // page last knew it, or as a press made here before it may have left
    // it) while a press here before it, or this page's replay of the task's
    // row, is still on its way (review R5Q1). The server answers a status
    // the task holds with nothing written, so sent now this one would be
    // answered first, and the earlier one would then land over it. So would
    // one still on its way that goes against this very status: written first,
    // this press would put the task back to what that one expects. It waits
    // instead, queued: drawn as pressed and counted in the pending sync, then
    // replayed against what the earlier one wrote once it settles. A press of
    // any other status is sent at once, and stands over the earlier one
    // whichever of them arrives first.
    const known = serverTasks.current.get(task.id)?.status;
    const mayHold = new Set([
      ...(known === undefined ? [] : [known]),
      ...earlier.filter((made) => made.outcome !== "refused").map((made) => made.input.status),
      ...earlier.filter((made) => made.outcome === "sending").map((made) => made.seen.status),
    ]);
    if (mayHold.has(status) && (replaying.current.has(task.id) || earlier.some((made) => made.outcome === "sending"))) {
      press.outcome = "unsent";
      press.heldBack = true;
      void queuePress(task.id, queuedInput(presses, task.id, press), press)
        .then(() => {
          refreshPendingCount();
          press.rowKept = true;
          // A sync that found it meanwhile has it on its way, or done.
          if (press.heldBack !== true) return;
          if (replaying.current.has(task.id) || (presses.get(task.id) ?? []).some((made) => made.outcome === "sending")) {
            say("Task saved on this device. It is sent once the change before it has been answered.", input.idempotencyKey);
            return;
          }
          // The one before it was answered before the device had kept this one:
          // the sync that followed found no row, so this one asks for its own.
          say("Task saved on this device and will sync when the connection returns.", input.idempotencyKey);
          sendWaiting();
        })
        .catch(() => {
          // Neither sent nor saved: it has no word on the task any more.
          press.outcome = "refused";
          press.heldBack = false;
          drawTaskAsKnown(task.id);
          say("Task could not be saved on this device. Please try again.");
        });
      return;
    }
    setPendingWrites((count) => count + 1);
    void sendLivePress(presses, serverTasks.current, task.id, press)
      .then((updated) => {
        heard(false);
        pressLanded(press, updated);
        // Drawn only when it is the latest write this page knows of, as a
        // replay's answer is (review R5Q2).
        if (learnServerTask(serverTasks.current, updated)) {
          const shown = asPressed(presses, updated);
          setState((prev) => prev.kind === "ready" ? { kind: "ready", board: updateTaskInBoard(prev.board, shown) } : prev);
        } else {
          drawTaskAsKnown(task.id);
        }
        say("Task status updated.");
        void refreshBoard();
        // This status reached the server after anything queued for the task
        // before it was pressed: that is stale now.
        void ackOlderQueuedPresses(presses, task.id, press, setAsideReplaced).catch(() => undefined).then(refreshPendingCount);
      })
      .catch((err: unknown) => {
        heard(sessionEndedBy(err));
        // Taken, and only the answer unreadable: it stands as pressed until a
        // reading that sets out from now on tells how the task stands.
        if (reachedButUnread(err)) {
          takenUnread(press, readsIssuedRef.current);
          say(err.message);
          readBoardAnew();
          void ackOlderQueuedPresses(presses, task.id, press, setAsideReplaced).catch(() => undefined).then(refreshPendingCount);
          return;
        }
        // The task had moved on when it arrived, and a later press here has
        // the last word: this one is over, with nothing to say, since the
        // later press speaks for the task. Unsent, not refused: should that
        // one be refused, this one has the last word again (refusePress). What
        // the refusal told is drawn: the later press may have landed already,
        // and somebody changed the task after it.
        const held = movedOnTo(err);
        if (held !== null && standingPress(presses, task.id) !== press) {
          press.outcome = "unsent";
          const later = standingPress(presses, task.id);
          drawTaskAsKnown(task.id, later?.outcome === "unsent" ? later : undefined);
          return;
        }
        if (isRetriableError(err)) {
          press.outcome = "unsent";
          // A status pressed since has the last word, unless the server
          // refuses it (refusePress puts this one back in the queue then).
          if (standingPress(presses, task.id) !== press) return;
          return queuePress(task.id, queuedInput(presses, task.id, press), press)
            .then(() => {
              refreshPendingCount();
              say("Task saved on this device and will sync when the connection returns.", input.idempotencyKey);
            });
        }
        // Refused, it has no word on the task: that is drawn at what the server
        // last told, or as the press here that stands now leaves it, on its way
        // or waiting to be sent. Not at one that waits with the very status
        // just refused: the words here say to choose it once more, which does
        // nothing while it is drawn.
        const hadLastWord = standingPress(presses, task.id) === press;
        void refusePress(presses, task.id, press, queuePress).then((kept) => {
          if (!kept) drawTaskAsKnown(task.id);
          refreshPendingCount();
        });
        const now = standingPress(presses, task.id);
        drawTaskAsKnown(task.id, now?.outcome === "unsent" && !(hadLastWord && now.input.status === status) ? now : undefined);
        if (hadLastWord) {
          const known = serverTasks.current.get(task.id) ?? over;
          say(refusedPressWords(err, known.status, status, writtenElsewhereSince(presses, task.id, press, known)));
        }
      })
      .catch(() => {
        press.notKept = true;
        drawTaskAsKnown(task.id);
        say("Task could not be saved on this device. Please try again.");
      })
      .finally(() => {
        setPendingWrites((count) => count - 1);
        releaseHeldBack(task.id, press);
      });
  }, [refreshBoard, readBoardAnew, refreshPendingCount, releaseHeldBack, sendWaiting, heard, pressed, setNotice, drawTaskAsKnown, queuePress, setAsideReplaced]);

  const submitIssue = useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (eventId === undefined) return;
    // The issue's id is made here, in every browser, so that the same report
    // sent again after an answer that never came (the page queues it then) is
    // answered by the server with the issue it holds, never logged twice.
    // A press of the very words still on their way from a press before it
    // (a double tap: the draft stays until the first is answered) is that
    // same report, and goes under its id, so the server logs it once. So is a
    // press of words that could not be logged or saved and still stand in the
    // form: the server may have taken them, and only its answer been lost. Any
    // other press is a report of its own, under an id of its own, never
    // answered with the first one's words; so is the same report on another
    // event, which the draft can be carried to.
    const words = issueWords(eventId, issueDraft);
    const report: IssueReport = issuesOut.current.get(words) ?? {
      id: newOperationId(), presses: 0, unanswered: 0, logged: false, kept: false, left: false, ...(taken === null ? {} : { standsFor: taken.queueKey }),
    };
    // Logged or kept a moment ago, and the form not drawn empty yet.
    if (report.logged || report.kept) return;
    pressed("issue-form");
    lastReport.current = report;
    report.presses += 1;
    report.unanswered += 1;
    issuesOut.current.set(words, report);
    const { id } = report;
    const input: CreateEventDayIssueInput = {
      id,
      title: issueDraft.title,
      detail: issueDraft.detail,
      severity: issueDraft.severity,
    };
    const author = signedAs(boardRef.current?.event.venueId);
    const standsFor: [] | [string] = report.standsFor === undefined ? [] : [report.standsFor];
    // "Issue" is the report pressed last, while the form holds its words, or
    // none. Under other words, pressed or not, it would be read as theirs, and
    // the report is spoken of by its name.
    const itsName = `“${input.title}”`;
    const say = (text: string, more?: Pick<Said, "waitsFor" | "unsaved">): void => {
      setNotice(text, "issue-form", { ...more, of: id, unnamed: !text.startsWith(itsName) });
    };
    const leftTheForm = (): boolean => !openRef.current || issueWords(currentEventRef.current, draftRef.current) !== words;
    const isTheIssue = (): boolean => lastReport.current === report
      && (!leftTheForm() || (draftRef.current.title === "" && draftRef.current.detail === ""));
    const named = (): string => (isTheIssue() ? "Issue" : itsName);
    // The form stays open while the report travels. What is typed into it
    // meanwhile (a line added, the next report begun) is not this report's
    // to clear: the form is cleared only while it still holds these words, and
    // only by the press that logged or kept the report first. The same words
    // standing there after that were typed again, for another.
    const clearIfStillSent = (): void => {
      if (report.logged || report.kept) return;
      setIssueDraft((draft) => (draft.title === input.title && draft.detail === input.detail && draft.severity === input.severity
        ? EMPTY_ISSUE_DRAFT
        : draft));
    };
    setPendingIssues((count) => count + 1);
    // On the device BEFORE it is sent, as the very row the queue keeps after
    // a failure: a page closed, reloaded or discarded while the report is on
    // its way leaves it there, and the next sync sends it under the same id.
    // Cleared once the server has answered. Queued after a failure, it keeps
    // the id: if this send did land, its replay is answered with the issue it
    // made.
    const sendingKey = issueQueueKey(issueOperationId(id));
    issuesSending.current.set(sendingKey, (issuesSending.current.get(sendingKey) ?? 0) + 1);
    // A device can also never answer (device-answer.ts). The issue is then sent
    // without it after a moment, and if the send fails, its words are kept in
    // the form after a longer wait, as when the device could not keep it. A row
    // the device keeps later is cleared when it lands (letGo).
    // `keeping` is the write the device was asked for last.
    let keeping: Promise<QueuedIssue | null> = keepIssueWhileSending(eventId, input, author, ...standsFor);
    const keptBeforeSend = answeredWithin(keeping, DEVICE_WAIT_BEFORE_SENDING_MS);
    const keptAfterAll = answeredWithin(keeping, DEVICE_WAIT_AFTER_FAILED_SEND_MS);
    // Whether the report's row may go. What the report is by then decides, not
    // how this press ended: unless the server has it, its row stays while
    // another press of it is on its way, which counts on that row if its send
    // fails, and once it is kept there for the next sync.
    const mayGo = (): boolean => report.logged || (!report.kept && !report.left && report.presses === 0);
    // Clears the report from the device: at once, for a row another press of it
    // left there, and again when the device has answered for this one, whose row
    // can land long after, or never. The count is read again after each.
    const letGo = async (): Promise<void> => {
      const clear = (): Promise<void> => letGoKeptIssue(id, mayGo).then(refreshPendingCount);
      await Promise.all([clear(), keeping.then(clear)]);
    };
    // What is left to do on the device once this press has ended: done
    // whenever the device answers. Until then the report's row is not taken for
    // one that waits to be sent, unless it is kept; the form does not wait for
    // it.
    let onDevice = (): Promise<void> => Promise.resolve();
    let signedOut = false;
    void keptBeforeSend.then(() => sendIssue(eventId, input))
      .finally(() => { report.unanswered -= 1; })
      .then((issue) => {
        heard(false);
        clearIfStillSent();
        report.logged = true;
        // The API records the issue as a plan change addressed to staff and
        // hallkeepers (createEventDayIssue, api services/event-day-ops.ts, in
        // the issue's own transaction), which is what raises their
        // notifications; say who hears, so nobody assumes more or less.
        say(`${named()} logged. Staff and hallkeepers are notified.`);
        // Once, though a double tap answers it twice.
        showIssue(eventId, issue);
        void refreshBoard();
        onDevice = letGo;
        if (report.standsFor !== undefined) void settleTaken(report.standsFor, author);
      })
      .catch((err: unknown) => {
        signedOut = sessionEndedBy(err) === true;
        heard(sessionEndedBy(err));
        // Taken, and only the answer unreadable: it is logged, and the reading
        // that sets out now draws it.
        if (reachedButUnread(err)) {
          clearIfStillSent();
          report.logged = true;
          say(isTheIssue() ? err.message : `${itsName} logged. Staff and hallkeepers are notified.`);
          readBoardAnew();
          onDevice = letGo;
          if (report.standsFor !== undefined) void settleTaken(report.standsFor, author);
          return;
        }
        // The server may have it, and only its answer be lost: the board tells.
        if (isRetriableError(err)) void refreshBoard();
        // An ended session refuses the person, not the report: the words are
        // kept for the next sign-in, as a queued row meeting it is.
        const refused = !signedOut && !isRetriableError(err);
        // Refused, its words are in the form to be put right. Once they have
        // left it nothing would hold them: the report is kept here, and named at
        // the top with Copy and Discard, as one that a sync finds refused is.
        // Nothing a person did is dropped without their press (the owner's rule
        // of 5 December 2026).
        const wordsGone = err instanceof ApiError && !report.logged && !report.kept && leftTheForm();
        if (!refused || wordsGone) {
          // Already on the device from before the send, as the very row the
          // queue keeps: it waits as it is. Written again, a write that did
          // not commit would let the kept one go below.
          return heardByNow(keeping, keptAfterAll)
            .then(async (device) => {
              if (!device.answered) throw new Error("The device never answered.");
              // Kept, from this press or from another of it: there is nothing
              // more to ask of the device.
              if (device.value !== null || report.kept) return device.value;
              // The device could not keep it before the send. It is asked once
              // more, and this wait has an end too, counted from here: the
              // send can have taken longer than that to fail.
              const again = enqueueEventDayIssueCreate(eventId, input, author, ...standsFor);
              keeping = again.catch(() => null);
              const late = await answeredWithin(again, DEVICE_WAIT_AFTER_FAILED_SEND_MS);
              if (!late.answered) throw new Error("The device never answered.");
              return late.value;
            })
            .then(async (row) => {
              // Another press of it was answered first: it is logged, and is
              // not said to wait. Or this one was refused while another is still
              // on its way (a double tap): that one decides.
              if (report.logged || (refused && report.unanswered > 0)) {
                onDevice = letGo;
                return;
              }
              // From here on it waits on the device for every press of it: it
              // is counted, and the next sync's to send. The form is cleared of
              // it, unless it was refused: its words have left the form then, and
              // what stands there is not its to clear. Typed back by now, the
              // same words are a report of their own.
              if (!refused) clearIfStillSent();
              else if (issuesOut.current.get(words) === report) issuesOut.current.delete(words);
              report.kept = true;
              // Unless the server has refused it for good. It is not sent again,
              // and it stands at the top before this says so: what comes in up
              // there would push this line off a phone's screen. A device that
              // cannot set it aside, or does not say so in time, leaves that to
              // the next sync.
              if (!keepsQueuedRow(err, true) && row !== null && isTheirs(row)) {
                const aside = setAsideRefused(row, err, () => ackEventDayOp(row.queueKey)).then(async (done) => {
                  if (!done) return false;
                  await refusedStore.list().then(setRefusedChanges, () => undefined);
                  say(`${itsName} could not be logged: see the top of this page.`, { waitsFor: sendingKey });
                  return true;
                }).catch(() => false);
                const answer = await answeredWithin(aside, DEVICE_WAIT_AFTER_FAILED_SEND_MS);
                if (answer.answered && answer.value) return;
              }
              issuesSending.current.delete(sendingKey);
              refreshPendingCount();
              say(signedOut
                ? `${named()} saved on this device. Sign in again to send it.`
                : `${named()} saved on this device and will sync when the connection returns.`, { waitsFor: sendingKey });
            });
        }
        // Another press of it was logged or kept: what that press said stands.
        // Nor is it said while one is on its way, which may be logged yet.
        if (!report.logged && !report.kept && report.unanswered === 0) say(`${named()} could not be logged. Check the wording and try again.`, { unsaved: true });
        onDevice = letGo;
      })
      .catch(() => {
        // Another press of the very words may have settled the report while
        // this one waited for the device, and what that press said stands:
        // logged, it is only cleared from the device; saved there, it is left
        // there too.
        if (!report.logged) {
          if (report.kept) return;
          const gone = leftTheForm();
          const it = gone ? itsName : named();
          say(signedOut
            ? `${it} not logged: your session has ended, and this device could not keep it. ${gone ? "Sign in, then write it again." : "Copy your words before you sign in again."}`
            : `${it} could not be saved on this device. Please ${gone ? "write it" : "try"} again.`, { unsaved: true });
          // Closed before it could say so, the board leaves what the device
          // keeps in the end: the next sync sends it.
          if (!openRef.current) {
            report.left = true;
            return;
          }
        }
        onDevice = letGo;
      })
      .finally(() => {
        setPendingIssues((count) => count - 1);
        report.presses -= 1;
        // Logged or kept, it is over once the form no longer holds its words,
        // and the same words pressed again are another report. Otherwise it
        // keeps its id while they stand there (above, where the draft is held).
        void onDevice().then(() => {
          const left = (issuesSending.current.get(sendingKey) ?? 1) - 1;
          if (left === 0) issuesSending.current.delete(sendingKey);
          else issuesSending.current.set(sendingKey, left);
          refreshPendingCount();
        });
      });
  }, [eventId, issueDraft, taken, refreshBoard, readBoardAnew, refreshPendingCount, showIssue, heard, pressed, setNotice, settleTaken, setAsideRefused, refusedStore]);

  const acknowledgeChange = useCallback((change: ChangeFeedItem) => {
    if (eventId === undefined || ackBusyId !== null) return;
    pressed("changes");
    setAckBusyId(change.id);
    void acknowledgeEventPlanChange(eventId, { changeId: change.id })
      .then(() => {
        setAcknowledgedChanges((prev) => new Set([...prev, change.id]));
        setNotice("Change acknowledged.", "changes");
        void refreshBoard();
      })
      .catch((error: unknown) => {
        const unknown = answerUnknown(error);
        setNotice(unknown
          ? "No answer came, so that change may or may not be acknowledged. It leaves this list once it is."
          : "Change acknowledgement could not be saved.", "changes");
        if (unknown) void refreshBoard();
      })
      .finally(() => { setAckBusyId(null); });
  }, [ackBusyId, eventId, refreshBoard, pressed, setNotice]);

  /**
   * Issue lifecycle. A board that can only create issues is a list that grows
   * all evening; resolving, closing and taking ownership are what let a
   * hallkeeper clear the deck before handback, and the sheet's "Keep in view"
   * strip reads the same `issues` array, so a resolved issue leaves it too.
   */
  const changeIssue = useCallback((issue: EventDayIssue, patch: {
    readonly status?: EventDayIssueStatus;
    readonly assignedTo?: string | null;
  }, doneNotice: string) => {
    if (eventId === undefined || issueBusyId !== null) return;
    pressed(issue.id);
    setIssueBusyId(issue.id);
    void updateEventDayIssue(eventId, issue.id, patch)
      .then((updated) => {
        // A change never touches the detail. The answer gives it with each
        // refused phrase held together for any page (api/event-day-ops.ts),
        // so the detail shown stays the staff's own words, as last read.
        showIssue(eventId, updated);
        // A closed issue leaves the list, and a resolved one goes to the other:
        // its row there is a new one, whose line nobody would hear.
        setNotice(doneNotice, updated.status === "closed" || updated.status === "resolved" ? "issues" : issue.id);
        void refreshBoard();
      })
      .catch((error: unknown) => {
        const unknown = answerUnknown(error);
        setNotice(unknown
          ? "No answer came, so that change may or may not have saved. The issue shows how it stands at the board's next reading."
          : "That issue change could not be saved. Try again.", issue.id);
        if (unknown) void refreshBoard();
      })
      .finally(() => { setIssueBusyId(null); });
  }, [eventId, issueBusyId, refreshBoard, showIssue, pressed, setNotice]);

  // A room's card on the Day Board links to one issue (#issue-…): once the
  // board is read the page comes to it, and the keyboard with it.
  useHashTarget([state.kind]);
  useEffect(() => {
    const { hash } = window.location;
    if (state.kind === "ready" && hash.startsWith("#issue-") && !returnedToItsPlace()) document.getElementById(hash.slice(1))?.focus({ preventScroll: true });
  }, [state.kind]);

  if (state.kind === "loading") {
    return (
      <DashboardLayout mainLabel="Event day">

        <div className="event-day-page event-day-centered" role="status">
        <ActivityIndicator size={64} />
        <h1>Loading event-day board</h1>
        </div>

      </DashboardLayout>
    );
  }

  if (state.kind === "error") {
    return (
      <DashboardLayout mainLabel="Event day">

        <div className="event-day-page event-day-centered">
        <AlertCircle aria-hidden="true" />
        <h1>Event-day board unavailable</h1>
        <p>{state.message}</p>
        <button type="button" className="event-day-button secondary" onClick={loadBoard}>
          <RefreshCw aria-hidden="true" />
          Retry
        </button>
        </div>

      </DashboardLayout>
    );
  }

  const readyBoard = state.board;
  const startsAt = bookedStartsAt ?? readyBoard.event.startsAt;
  const guests = statedGuestCount(readyBoard.event.guestCount);
  // Where whoever reads this makes the handoff; null for someone who may not.
  const planner = plannerForHandoff(user, readyBoard.event, bookedStartsAt === null ? null : bookedHour?.roomSlug ?? null);

  const issueItem = (issue: EventDayIssue): ReactElement => (
    <li key={issue.id} id={`issue-${issue.id}`} tabIndex={-1} data-severity={issue.severity}>
      <div>
        <span>{issue.severity} · {issueStatusLabel(issue.status)}</span>
        <h3>{issue.title}</h3>
        <p>{issue.detail}</p>
        <small>
          {formatChangeTime(issue.createdAt, timeZone)}
          {issue.assignedTo === null
            ? " · unassigned"
            : issue.assignedTo === currentUserId ? " · with you" : " · assigned"}
        </small>
      </div>
      <div className="event-day-issue-actions" aria-label={`${issue.title} actions`}>
        {issue.status !== "resolved" && currentUserId !== null && issue.assignedTo !== currentUserId && (
          <button
            type="button"
            disabled={issueBusyId !== null}
            aria-busy={issueBusyId === issue.id}
            onClick={() => { changeIssue(issue, { assignedTo: currentUserId, status: "in_progress" }, "Issue assigned to you."); }}
          >
            Take it
          </button>
        )}
        {issue.status !== "resolved" && (
          <button
            type="button"
            disabled={issueBusyId !== null}
            aria-busy={issueBusyId === issue.id}
            onClick={() => { changeIssue(issue, { status: "resolved" }, "Issue resolved."); }}
          >
            Resolve
          </button>
        )}
        <button
          type="button"
          disabled={issueBusyId !== null}
          aria-busy={issueBusyId === issue.id}
          onClick={() => { changeIssue(issue, { status: "closed" }, "Issue closed."); }}
        >
          Close
        </button>
      </div>
      {saidAt(issue.id)}
    </li>
  );

  return (
    <DashboardLayout mainLabel="Event day">

      <div className="event-day-page">
      <header className="event-day-hero">
        <div>
          <p className="event-day-kicker">{eventDayKicker(startsAt, timeZone, nowMs)}</p>
          <h1>{eventDisplayName(readyBoard.event, timeZone)}</h1>
          <p>
            {formatEventDate(startsAt, timeZone)}
            {startsAt === null || Number.isNaN(Date.parse(startsAt)) ? "" : ` · ${formatTime(startsAt, timeZone)}${bookedStartsAt === null ? " (planned)" : ""}`}
            {zone === null ? "" : ` · ${zone}`}
            {guests === null ? "" : ` · ${String(guests)} guests`}
          </p>
        </div>
        <div className="event-day-sync">
          <span data-pending={pending === "unread" || pendingCount > 0}>{syncLabel}</span>
          {/* Always in place, empty and unseen until it has the sentence: a
              status region inserted already holding its words may not be
              read out. */}
          <span data-pending="true" role="status" className={askSignIn ? undefined : "vv-sr-only"}>{askSignIn ? SIGN_IN_TO_SEND : ""}</span>
          <span className="event-day-live">{lastSyncedAt === null ? "Checking for changes…" : `Updated ${formatTime(lastSyncedAt, timeZone)}`}</span>
          <button type="button" className="event-day-icon-button" onClick={flushQueue} aria-label="Sync pending event-day changes" aria-busy={syncing}>
            {syncing ? <ActivityIndicator /> : <RefreshCw aria-hidden="true" />}
          </button>
        </div>
      </header>

      {/* Nobody on the floor is asked to acknowledge a number for a day that is over or will not be. Whether a department still is, the API says. */}
      <EventGuestNumbers eventId={readyBoard.event.id} venueId={readyBoard.event.venueId} eventName={eventDisplayName(readyBoard.event, timeZone)} timeZone={timeZone} nowMs={nowMs}
        guests={guests} over={EVENTS_OVER.has(readyBoard.event.status)}
        follows={changeFeed === null ? null : [guests, ...requiredAcknowledgements.map((change) => change.id)].join(" ")} onNumbers={(numbers) => {
          showGuests(readyBoard.event.id, numbers.headcountExpected);
          readBoardAnew();
        }} />

      <ClientPage eventId={readyBoard.event.id} eventName={eventDisplayName(readyBoard.event, timeZone)} timeZone={timeZone} nowMs={nowMs} />

      <HallkeeperEventLinks board={readyBoard} planner={planner} />

      <RefusedWorkLines lines={refusedLines} onDiscard={discardRefused} lineClassName="event-day-notice" buttonClassName="event-day-button secondary" />
      <WaitingWorkLines lines={[...toldLines, ...kept.above]} lineClassName="event-day-notice" buttonClassName="event-day-button secondary" />
      {pendingWrites > 0 && <ActivityStatus>Saving event-day changes…</ActivityStatus>}

      {/* Decision 7: this board owns tasks and issues. Mission Control keeps
          the live phase and timeline record, with its own incident form and
          task grid suppressed so there is one place to act. */}
      <EventMissionControl
        eventId={readyBoard.event.id}
        handoffPackId={readyBoard.handoffPack?.pack.id ?? null}
        ownsExecutionControls={false}
      />

      {readyBoard.sourceStatus === "missing_handoff" && (
        <section className="event-day-empty">
          <h2>No handoff pack linked</h2>
          <p>{planner === null
            ? OFFICE_MAKES_HANDOFF
            : "Make it in the planner once the layout is approved: open Ops and press “Compile ops handoff pack”. Its tasks then show on this page."}</p>
          {planner !== null && <Link className="event-day-button secondary" to={planner}>Open this event in the planner</Link>}
        </section>
      )}

      <Section
        title="Required acknowledgements"
        icon={<Bell aria-hidden="true" />}
        headingRef={acknowledgementsHeadingRef}
      >
        {/* One column beside the heading: what could not be read, above what was. */}
        <div>
          <p className="vv-sr-only" role="status" data-testid="change-feed-heard">
            {feedHeard !== null && clockSettled && <span key={feedHeard.seq}>{feedHeardWords(feedHeard, timeZone)}</span>}
          </p>
          {feedFailedSince !== null && (
            <div className="event-day-feed-notice" data-testid="change-feed-notice">
              <p>
                {changeFeedFailed(
                  formatTime(feedFailedSince, timeZone),
                  feedReadAt === null ? null : formatTime(feedReadAt, timeZone),
                  feedTriedAt === null ? null : formatTime(feedTriedAt, timeZone),
                )}
              </p>
              <button ref={tryAgainRef} type="button" className="event-day-button secondary" onClick={tryFeedAgain} disabled={feedRetrying} aria-busy={feedRetrying}>
                {feedRetrying && <ActivityIndicator size={20} />}
                {feedRetrying ? "Trying again…" : "Try again"}
              </button>
            </div>
          )}
          {saidAt("changes")}
          {changeFeed === null ? null : !acknowledgementsKnown && changeFeed.some((change) => change.requiresHallkeeperAcknowledgement) ? (
            <ActivityStatus>Checking what the room has acknowledged…</ActivityStatus>
          ) : requiredAcknowledgements.length === 0 ? (
            <p className="event-day-muted">No changes awaiting acknowledgement.</p>
          ) : (
            <div className="event-day-change-feed">
              {requiredAcknowledgements.map((change) => (
                <article key={change.id} data-risk={change.riskLevel}>
                  <div>
                    <span>{change.riskLevel}</span>
                    <h3>{change.title}</h3>
                    <p>{change.summary}</p>
                    <small>{formatChangeTime(change.createdAt, timeZone)} · {change.affectedSurfaces.join(", ")}</small>
                  </div>
                  <SetupSheetLink change={change} className="event-day-button secondary" />
                  <button
                    type="button"
                    className="event-day-button secondary"
                    disabled={ackBusyId === change.id}
                    aria-busy={ackBusyId === change.id}
                    onClick={() => { acknowledgeChange(change); }}
                  >
                    {ackBusyId === change.id ? <ActivityIndicator size={20} /> : <Check aria-hidden="true" />}
                    Acknowledge change
                  </button>
                </article>
              ))}
            </div>
          )}
        </div>
      </Section>

      <Section
        title="Phase timeline"
        icon={<Clock aria-hidden="true" />}
      >
        <ol className="event-day-phases">
          {readyBoard.phases.map((phase) => (
            <li key={phase.id}>
              <span>{phase.name}</span>
              <strong>{phase.durationMinutes} min</strong>
            </li>
          ))}
        </ol>
      </Section>

      <Section
        title="Setup progress"
        subtitle={`${String(readyBoard.setupProgress.doneTasks)} of ${String(readyBoard.setupProgress.totalTasks)} tasks done.`}
        icon={<Check aria-hidden="true" />}
      >
        <div className="event-day-progress" aria-label="Setup progress">
          <span style={{ width: `${String(readyBoard.setupProgress.percent)}%` }} />
        </div>
        <div className="event-day-progress-stats">
          <span>{readyBoard.setupProgress.activeTasks} active</span>
          <span>{readyBoard.setupProgress.blockedTasks} blocked</span>
          <span>{readyBoard.setupProgress.percent}% done</span>
        </div>
      </Section>

      <Section
        title="Task checklist"
        subtitle="Tasks are managed here for the whole event."
        icon={<CircleDashed aria-hidden="true" />}
      >
        {taskList.length > 0 && readyBoard.handoffPack !== null && <ChangedSincePack configId={readyBoard.handoffPack.pack.configId} eventId={readyBoard.event.id} className="event-day-since" />}
        {taskList.length === 0 ? (
          <p className="event-day-muted">No setup or room flip tasks in this handoff.</p>
        ) : (
          <div className="event-day-task-list">
            {taskList.map((task) => (
              <article className="event-day-task" key={task.id}>
                <div>
                  <span>{statusLabel(task.status)}</span>
                  <h3>{task.title}</h3>
                  <p>{task.detail}</p>
                </div>
                <div className="event-day-task-actions" aria-label={`${task.title} status actions`}>
                  <button type="button" aria-pressed={task.status === "in_progress"} onClick={() => { setTaskStatus(task, "in_progress"); }}>
                    Start
                  </button>
                  <button type="button" aria-pressed={task.status === "done"} onClick={() => { setTaskStatus(task, "done"); }}>
                    Done
                  </button>
                  <button type="button" aria-pressed={task.status === "blocked"} onClick={() => { setTaskStatus(task, "blocked"); }}>
                    Block
                  </button>
                </div>
                {saidAt(task.id)}
                <WaitingWorkLines lines={kept.tasksHere.get(task.id) ?? []} lineClassName="event-day-kept" buttonClassName="event-day-button secondary" />
              </article>
            ))}
          </div>
        )}
      </Section>

      <Section
        title="Issue report"
        subtitle={openIssueCount(openIssues.length, heldIssues)}
        icon={<ShieldAlert aria-hidden="true" />}
      >
        <form className="event-day-issue-form" onSubmit={submitIssue}>
          {taken !== null && (
            <div className="event-day-taken">
              <p id="event-day-taken">These are {taken.authorName === undefined ? "a colleague’s" : `${taken.authorName}’s`} words. Change what you need, then log it under your name. {taken.authorName ?? "The colleague"} is told, and what waits on this device is removed.</p>
              <button type="button" className="event-day-button secondary" onClick={() => { setIssueDraft(EMPTY_ISSUE_DRAFT); issueTitleRef.current?.focus(); }}>Clear the form</button>
            </div>
          )}
          <label>
            Title
            <input
              ref={issueTitleRef}
              aria-describedby={taken === null ? undefined : "event-day-taken"}
              value={issueDraft.title}
              onChange={(event) => { setIssueDraft((prev) => ({ ...prev, title: event.target.value })); }}
              required
              maxLength={180}
            />
          </label>
          <label>
            Detail
            <textarea
              value={issueDraft.detail}
              onChange={(event) => { setIssueDraft((prev) => ({ ...prev, detail: event.target.value })); }}
              required
              rows={3}
            />
          </label>
          <label>
            Severity
            <select
              value={issueDraft.severity}
              onChange={(event) => { setIssueDraft((prev) => ({ ...prev, severity: event.target.value as EventDayIssueSeverity })); }}
            >
              <option value="info">Info</option>
              <option value="attention">Attention</option>
              <option value="urgent">Urgent</option>
            </select>
          </label>
          <button type="submit" className="event-day-button primary" aria-busy={pendingIssues > 0}>
            {pendingIssues > 0 ? <ActivityIndicator /> : <Send aria-hidden="true" />}
            Log issue
          </button>
          {saidAt("issue-form")}
        </form>
        <div className="event-day-issues">
          <WaitingWorkLines lines={kept.issues} lineClassName="event-day-kept" buttonClassName="event-day-button secondary" saidIsOver={formIsEmpty} />
          {openIssues.length > 0 ? (
            <ul className="event-day-issue-list">{openIssues.map(issueItem)}</ul>
          ) : heldIssues === 0 && kept.issues.length === 0 ? (
            <p className="event-day-muted">No open issues on this event.</p>
          ) : pending === "unread" && (
            <p className="event-day-muted">The venue has no open issue on record. This device could not be read, so a report may still be waiting on it.</p>
          )}
          {resolvedIssues.length === 0 ? null : (
            <>
              <h3 className="event-day-issue-group">Resolved</h3>
              <ul className="event-day-issue-list is-resolved">{resolvedIssues.map(issueItem)}</ul>
            </>
          )}
          {/* After the lists, and held at the foot of the screen while they are
              read (css): the row that was pressed has left its place. */}
          {saidAt("issues")}
        </div>
      </Section>

      <Section
        title="What changed"
        subtitle={readyBoard.changesSinceLastHandoff.summary}
        icon={<RefreshCw aria-hidden="true" />}
      >
        <div className="event-day-change-grid">
          <div>
            <h3>Added</h3>
            <p>{readyBoard.changesSinceLastHandoff.added.length}</p>
          </div>
          <div>
            <h3>Removed</h3>
            <p>{readyBoard.changesSinceLastHandoff.removed.length}</p>
          </div>
          <div>
            <h3>Changed</h3>
            <p>{readyBoard.changesSinceLastHandoff.changed.length}</p>
          </div>
        </div>
      </Section>

      <Section
        title="Supplier arrivals"
        subtitle="Only suppliers or arrival windows someone captured."
        icon={<Truck aria-hidden="true" />}
      >
        {readyBoard.supplierArrivals.length === 0 ? (
          <p className="event-day-muted">No supplier is on the Day Board for this event now.</p>
        ) : (
          <div className="event-day-arrivals">
            {readyBoard.supplierArrivals.map((arrival) => (
              <article key={arrival.instructionId}>
                <span>{arrival.category}</span>
                <h3>{arrival.title}</h3>
                <p>{arrival.statusLabel}</p>
                <p>{arrival.detail}</p>
              </article>
            ))}
          </div>
        )}
      </Section>

      {/* Everyone outside the venue with a part in the event: who has their
          pass, who has read it, and who still needs a word. Read beside the
          board, never in front of it. */}
      <SupplierPassesSection eventId={readyBoard.event.id} />

      {handoffNotes.length > 0 && (
        <Section
          title="Handoff notes"
          subtitle="Made from the approved layout. Notes to check, not booked arrivals."
          icon={<NotebookPen aria-hidden="true" />}
        >
          <ul className="event-day-handoff-notes">
            {handoffNotes.map((note) => (
              <li key={note.id}>
                <span>Note · {note.category}</span>
                <h3>{note.title}</h3>
                <p>{note.detail}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section
        title="Escalation notes"
        icon={<AlertCircle aria-hidden="true" />}
      >
        {readyBoard.escalationNotes.length === 0 ? (
          <p className="event-day-muted">No escalation notes are open.</p>
        ) : (
          <ul className="event-day-escalations">
            {readyBoard.escalationNotes.map((note) => <li key={note}>{note}</li>)}
          </ul>
        )}
      </Section>
      </div>

    </DashboardLayout>
  );
}
