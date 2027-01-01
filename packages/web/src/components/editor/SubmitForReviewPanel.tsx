import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown } from "lucide-react";
import "./SubmitForReviewPanel.css";
import { gangwayCountsWords, isPlannerEditable, type ConfigurationReviewStatus, type ReviewGangways } from "@omnitwin/types";
import { ActivityIndicator } from "../shared/Activity.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { captureEditorSession, isCurrentEditorSession, isEditorGestureActive } from "../../stores/editor-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { ApiError } from "../../api/client.js";
import { updatePublicThumbnail } from "../../api/configurations.js";
import { isLayoutTimelineMutationLocked } from "../../lib/layout-timeline-preview-lock.js";
import { useEscapeLayer } from "../../lib/planner-keys.js";
import { goToSaveClash } from "../../lib/save-clash.js";
import { SAVED_AS_DRAWN_LIMIT_MS, savedAsDrawn } from "../../lib/saved-as-drawn.js";
import { capturePlanPicture, reportPlanImageFailure } from "./send-layout-flow.js";
import { ALREADY_GONE, ALREADY_GONE_LOOK, isMoveRefused, moveRefusal, ReviewMoveStopped } from "./review-move-refusal.js";
import {
  GangwayReviewNotSavedError,
  GangwayRoomNotReadError,
  isGangwayReviewNotSaved,
  LayoutChangedElsewhereError,
  recordGangwayReview,
  retryGangwayReviewRecord,
  subscribeGangwayReviewNotSaved,
} from "../../lib/gangway-review-record.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";
import {
  getAvailableTransitions,
  getReviewHistory,
  submitForReview,
  withdrawReview,
  type ReviewHistoryEntry,
  type ReviewNotificationPolicy,
} from "../../api/configuration-reviews.js";
import { parseRevisionConflict } from "../../api/configuration-conflict.js";
import { getReviewGangways } from "../../api/review-gangways.js";
import { SentPlan } from "./SentPlan.js";

// ---------------------------------------------------------------------------
// SubmitForReviewPanel — editor-side review-state affordance.
//
// Renders a status-aware pill + primary CTA in the top-right of the 3D
// editor. Unlike the legacy SaveSendPanel (a single "Send to Events Team"
// button that always opened the enquiry modal), this panel reacts to the
// configuration's current `review_status` and shows:
//
//   draft / changes_requested / rejected /
//   withdrawn                                 → "Submit for Approval" (the
//                                               layout is the planner's to
//                                               edit and send again)
//   submitted / under_review                  → locked banner + "Withdraw"
//   approved                                  → "Approved" read-only pill
//                                               (edits below still go through —
//                                               snapshot is frozen, editor
//                                               shows divergence banner)
//   archived                                  → minimal closed pill
//
// Submit and Withdraw are offered only to whom the API offers them
// (available-transitions): the plan's owner, and the venue's reviewers acting
// for them, may do both; a hallkeeper neither.
//
// The venue's last answer (approved, declined, changes asked for) and its note
// are read from the review history with the status, as the plan opens, and
// stand at the top of the panel until the layout is sent again. A reading
// begun before a send or a withdrawal is set aside once that has begun: the
// move answers for the layout. The panel opens by itself, as the plan opens,
// where there is something to do or read: furniture on the floor of a layout
// its reader can send, a note from the venue, or a failure (never later, when a
// first piece is put down); opened so, it takes no Escape until the person opens
// or enters it. Before Submit it says who is emailed and what is held; where the
// venue asked for changes, what to do first; beside Withdraw, what withdrawing
// does; after either, what has happened, with the keyboard on the summary.
//
// A button at work keeps the keyboard: it says it is busy (aria-busy) and takes
// no press (aria-disabled), and its working words are said in a region that is
// there from the start, as is the line that says what happened. A refusal is
// said in the panel's own words (review-move-refusal), never the API's.
//
// What is sent is what is on screen: the layout is saved until nothing is
// unsaved (lib/saved-as-drawn), its aisle check and picture follow, and an edit
// made meanwhile is saved and checked in turn before the submit goes, or the
// send stops and says so. A page left open with nothing unsaved meets no newer
// layout by a save, so the aisle check, which reads the stored one, stops the
// send for it, and the same choice is put. The send names the revision that was
// on screen, so one saved elsewhere after that check is refused by the server,
// and the choice is put for that too. A send refused because the aisle check could not be
// saved says so aloud, and, once a record of that same layout has saved the
// check, says that the layout has still not gone, until the next press.
//
// Pre-submit validation guards:
//   1. At least one placed object, held at every round of a send: a floor
//      cleared while it is on its way is never sent. A layout the venue holds
//      or answered keeps its panel on an empty floor.
//   2. FRONTEND_URL or fallback base URL resolved (server-side concern —
//      we don't pre-check; the server surfaces a 409 if snapshot build fails)
// ---------------------------------------------------------------------------

const pill: React.CSSProperties = {
  padding: "6px 12px", fontSize: 11, fontWeight: 600,
  letterSpacing: 0.4, textTransform: "uppercase",
  borderRadius: 999, border: "1px solid transparent",
};

const primaryBtn: React.CSSProperties = {
  padding: "9px 20px", fontSize: 13, fontWeight: 500, letterSpacing: 0.3,
  border: "1px solid rgba(201, 138, 91,0.3)", borderRadius: 6,
  cursor: "pointer", transition: "opacity 0.2s ease",
  background: "linear-gradient(135deg, #c98a5b 0%, #c98a5b 100%)",
  color: "#1a1a1a", boxShadow: "0 2px 12px rgba(201, 138, 91,0.2)",
};

const secondaryBtn: React.CSSProperties = {
  padding: "8px 16px", fontSize: 12, fontWeight: 500,
  border: "1px solid #d0c8b0", borderRadius: 6,
  cursor: "pointer", background: "#fff", color: "#333",
};

// ---------------------------------------------------------------------------
// Status pill + label descriptors
// ---------------------------------------------------------------------------

interface StatusVisual {
  readonly label: string;
  readonly background: string;
  readonly color: string;
  readonly borderColor: string;
}

const STATUS_VISUALS: Readonly<Record<ConfigurationReviewStatus, StatusVisual>> = {
  draft:              { label: "Draft",              background: "#f7f5f0", color: "#666",    borderColor: "#e5e5e0" },
  // Awaiting = sage ink (--vv-sage-ink); changes requested =
  // oxblood (--vv-oxblood on --vv-oxblood-bg). Fix round 1 gave both the same
  // copper ink, so the two states a planner most needs to tell apart looked
  // alike. The awaiting GROUND stays ivory (--vv-ivory-3) rather than a sage
  // tint, so "Awaiting Review" cannot be mistaken for the green "Approved".
  // Distinctness is asserted in src/__tests__/house-tokens.test.ts.
  submitted:          { label: "Awaiting Review",    background: "#fbf8ee", color: "#4a6650", borderColor: "#c3d5bf" },
  under_review:       { label: "Under Review",       background: "#e6f1fd", color: "#1f4e9b", borderColor: "#bcd3ef" },
  approved:           { label: "Approved",           background: "#e8f7ec", color: "#0b6b2c", borderColor: "#a9dfb7" },
  rejected:           { label: "Rejected",           background: "#fdecec", color: "#a02020", borderColor: "#f0b7b7" },
  changes_requested:  { label: "Changes Requested",  background: "#fbf0ec", color: "#8e3a2c", borderColor: "#e3bdb2" },
  withdrawn:          { label: "Withdrawn",          background: "#f5f5f5", color: "#777",    borderColor: "#e0e0e0" },
  archived:           { label: "Archived",           background: "#eeeeee", color: "#666",    borderColor: "#d5d5d5" },
};

function pillStyle(visual: StatusVisual): React.CSSProperties {
  return {
    ...pill,
    background: visual.background,
    color: visual.color,
    borderColor: visual.borderColor,
  };
}

export const TIMELINE_PREVIEW_REVIEW_MESSAGE =
  "Exit the room timeline preview before changing this saved plan's review status.";

function assertReviewMutationAllowed(): void {
  if (isLayoutTimelineMutationLocked()) {
    throw new ReviewMoveStopped(TIMELINE_PREVIEW_REVIEW_MESSAGE);
  }
}

/**
 * The review mutation boundary. It deliberately owns the preview checks so a
 * caller cannot bypass the panel's disabled state by invoking the flow itself.
 */
export async function submitConfigurationForReview(
  configId: string,
  notifyTeam?: boolean,
): Promise<ConfigurationReviewStatus> {
  return (await submitReviewWithNotifications(configId, notifyTeam)).reviewStatus;
}

/** Said, beside Try again, while the open layout's aisle check is not saved with it. */
const AISLE_CHECK_NOT_SAVED = "The aisle check was not saved. Try again before sending.";

/**
 * The layout on screen could not be confirmed as saved within the time a send waits (lib/saved-as-drawn): a save
 * refused, one still on its way, or a layout that kept changing. Not "failed": a slow save may yet land.
 */
export const NOT_SAVED_AS_DRAWN = "The layout has not saved as it stands, so it has not gone to the venue. Send it again once it has saved.";

/**
 * A save of this tab's has met a newer layout: nothing more is saved, so nothing can be sent, until the person chooses
 * between the two. The planner's notice of the clash asks for that choice, so the words point there. It can be put away,
 * and the press this stopped brings it back, as the guest's Send does it (use-send-press). "Elsewhere", not "in another
 * tab": whoever sends for approval is signed in, and the newer layout can be a colleague's.
 */
const CHANGED_ELSEWHERE =
  "The layout has not gone to the venue: it was changed elsewhere. Choose which version to keep, then send it again.";

/**
 * The stored layout is newer than the one this page last read, and nothing here was unsaved: the person has not seen
 * what would go. The same notice opens it, by the button these words name.
 */
const changedUnseen = (kept: string): string =>
  `This layout was changed elsewhere after this page last read it, so ${kept}. Show the newer version, look at it, then send it.`;
const CHANGED_UNSEEN = changedUnseen("it was not sent");
const CHANGED_NOT_CHECKED = changedUnseen("its aisle check was not saved");
/** Said while two versions wait for the person's choice, and gone once it is made. */
const CLASH_LINES: ReadonlySet<string | null> = new Set([CHANGED_ELSEWHERE, CHANGED_UNSEEN, CHANGED_NOT_CHECKED]);

/**
 * The review lock refused a write, to the pieces or to the aisle check: the layout was sent from another tab, or by a
 * press whose answer was lost. It holds in every state a layout reaches only by being sent (with the venue, approved,
 * archived), and the same write meets it again for as long as it stands, so nothing here says to try again.
 */
const LOCKED_NOT_SENT = "This layout has already gone to the venue and is locked, so it was not sent again.";
const LOCKED_NOT_SAVED = `${LOCKED_NOT_SENT} Your latest changes are not saved.`;
const LOCKED_NOT_CHECKED = "This layout has already gone to the venue and is locked, so its aisle check cannot be saved.";
const LOCKED_LINES: ReadonlySet<string | null> = new Set([LOCKED_NOT_SENT, LOCKED_NOT_SAVED, LOCKED_NOT_CHECKED]);

/**
 * Whether the last Submit is known to have sent nothing. A room timeline preview can also stop the panel once the send
 * has landed, so its words are no sign of that.
 */
function sentNothing(error: unknown): boolean {
  return error instanceof ReviewMoveStopped ? error.message !== TIMELINE_PREVIEW_REVIEW_MESSAGE : isMoveRefused(error);
}

/** Whether the review lock is what kept the aisle check from being saved. */
function lockedByReview(error: GangwayReviewNotSavedError): boolean {
  return error.cause instanceof ApiError && error.cause.code === "CONFIG_LOCKED";
}

/** Why the layout on screen is not the one the server holds, said as the send stops for it. */
function notSavedBecause(): string {
  const { saveConflict, reviewLockRefused } = useEditorStore.getState();
  if (saveConflict !== null) return CHANGED_ELSEWHERE;
  return reviewLockRefused ? LOCKED_NOT_SAVED : NOT_SAVED_AS_DRAWN;
}

/**
 * The most times a send saves, checks the aisles and draws the picture before
 * it gives up on a layout that changed each time while that was done.
 */
export const SEND_ROUNDS_AT_MOST = 3;

const LAYOUT_KEPT_CHANGING =
  "The layout was changed while it was being sent, so it has not gone to the venue. Send it again when you have finished.";
const PIECE_STILL_HELD =
  "A piece is still being moved, so the layout has not gone to the venue. Put it down, then send it again.";
/** The panel's own rule (at least one placed object), held at every round: the floor can be cleared during a send. */
export const LAYOUT_IS_EMPTY =
  "There is nothing on the floor, so the layout has not gone to the venue. Place the furniture, then send it.";

/** How often to look whether the piece in hand has been put down. */
const IN_HAND_CHECK_MS = 100;

/**
 * Waits for a piece in the hand to be put down, as long as a save as drawn may
 * take. False when it is still held then, or the open layout has changed.
 */
async function pieceIsPutDown(isCurrent: () => boolean): Promise<boolean> {
  const giveUpAt = Date.now() + SAVED_AS_DRAWN_LIMIT_MS;
  while (isEditorGestureActive()) {
    if (Date.now() >= giveUpAt || !isCurrent()) return false;
    await new Promise((resolve) => { setTimeout(resolve, IN_HAND_CHECK_MS); });
  }
  return true;
}

async function submitReviewWithNotifications(configId: string, notifyTeam?: boolean): ReturnType<typeof submitForReview> {
  const session = captureEditorSession();
  const assertCurrent = (): void => {
    assertReviewMutationAllowed();
    if (useEditorStore.getState().configId !== configId || !isCurrentEditorSession(session)) {
      throw new ReviewMoveStopped("The open layout changed. Submit from the current layout.");
    }
  };
  assertCurrent();
  // The submit snapshots the layout as the server holds it. Each round saves
  // until the plan on screen is the plan saved, then records the aisle check
  // and the picture from it; a piece moved (or brought by a co-editor) while
  // those were on their way means a round more, so it is in what is sent.
  let seenRevision: number | null;
  for (let round = 1; ; round += 1) {
    if (isEditorGestureActive()) {
      const putDown = await pieceIsPutDown(() => useEditorStore.getState().configId === configId && isCurrentEditorSession(session));
      assertCurrent();
      if (!putDown) throw new ReviewMoveStopped(PIECE_STILL_HELD);
    }
    const saved = await savedAsDrawn();
    assertCurrent();
    if (!saved) throw new ReviewMoveStopped(notSavedBecause());
    const asSaved = useEditorStore.getState().objects;
    // The round that ends the loop sends what it saved here, so an empty floor is never sent.
    if (asSaved.length === 0) throw new ReviewMoveStopped(LAYOUT_IS_EMPTY);
    const checked = await recordAisleCheck();
    assertCurrent();
    await attachPlanPicture(configId, assertCurrent);
    assertCurrent();
    const now = useEditorStore.getState();
    // A Save pressed meanwhile met a newer layout: the server holds that one, though nothing here has moved.
    if (now.saveConflict !== null) throw new ReviewMoveStopped(notSavedBecause());
    seenRevision = now.configRevision;
    if (checked && now.objects === asSaved && !now.isDirty && !now.isSaving && !isEditorGestureActive()) break;
    if (round >= SEND_ROUNDS_AT_MOST) throw new ReviewMoveStopped(LAYOUT_KEPT_CHANGING);
  }

  try {
    const result = await submitForReview(configId, { ...(notifyTeam === undefined ? {} : { notifyTeam }), ...(seenRevision === null ? {} : { seenRevision }) });
    assertCurrent();
    return result;
  } catch (error) {
    // Somebody else's save landed between the aisle check and the send: the venue would have got what nobody here has seen.
    const newer = parseRevisionConflict(error);
    if (newer === null) throw error;
    assertCurrent();
    useEditorStore.getState().meetNewerVersion(configId, newer.currentRevision);
    // Working together, the page can have it already; then there is nothing to choose between.
    throw new ReviewMoveStopped(useEditorStore.getState().saveConflict === null ? LAYOUT_KEPT_CHANGING : CHANGED_UNSEEN);
  }
}

/**
 * The gangway review goes to the venue with the layout: the submit snapshots its metadata. False when a save of this
 * page's own moved the layout on while it was read, so the round is made again.
 */
async function recordAisleCheck(): Promise<boolean> {
  try {
    return await recordGangwayReview();
  } catch (error) {
    if (error instanceof LayoutChangedElsewhereError) {
      useEditorStore.getState().meetNewerVersion(error.configId, error.revision);
      throw new ReviewMoveStopped(CHANGED_UNSEEN);
    }
    // Named in gangway-review-record until a record of this layout succeeds; the panel says it beside Try again.
    if (error instanceof GangwayReviewNotSavedError) {
      if (lockedByReview(error)) throw new ReviewMoveStopped(LOCKED_NOT_SENT);
      throw new ReviewMoveStopped(AISLE_CHECK_NOT_SAVED, { cause: error });
    }
    if (!(error instanceof GangwayRoomNotReadError)) throw new ReviewMoveStopped(AISLE_CHECK_NOT_SAVED);
    // A read still out may yet answer, so trying again can work. One that failed is made again only with the layout.
    throw new ReviewMoveStopped(error.readFailed
      ? "This layout is saved, but its room could not be loaded, so it was not sent. Reload the page, then send it again."
      : "This layout is saved, but its room has not loaded yet, so it was not sent. Try again in a moment.");
  }
}

/**
 * Best-effort floor-plan picture, for a guest's preview only. A picture problem
 * is non-blocking, but a timeline lock appearing across either await must stop
 * the review mutation.
 */
async function attachPlanPicture(configId: string, assertCurrent: () => void): Promise<void> {
  try {
    const { scene, space, isPublicPreview } = useEditorStore.getState();
    assertReviewMutationAllowed();
    if (scene !== null && space !== null && isPublicPreview) {
      const dataUrl = await capturePlanPicture(scene);
      // No plan to attach (a blank draw, or none within the API's cap).
      if (dataUrl === null) reportPlanImageFailure(null);
      assertCurrent();
      if (dataUrl !== null) {
        await updatePublicThumbnail(configId, dataUrl);
        assertCurrent();
      }
    }
  } catch (error) {
    // The API's answer stands whatever the editor did meanwhile, so it is reported first.
    if (error instanceof ApiError) reportPlanImageFailure(error);
    if (isLayoutTimelineMutationLocked()) throw error;
    // Capture/upload failure is non-blocking for the review submission.
  }
}

export async function withdrawConfigurationReview(
  configId: string,
): Promise<ConfigurationReviewStatus> {
  assertReviewMutationAllowed();
  const next = await withdrawReview(configId);
  assertReviewMutationAllowed();
  return next;
}

// ---------------------------------------------------------------------------
// The venue's answer, as the review history records it
// ---------------------------------------------------------------------------

type VenueDecision = "approved" | "rejected" | "changes_requested";

/** The venue's decision on the layout it was sent, with its note as written. */
export interface VenueAnswer {
  readonly decision: VenueDecision;
  readonly note: string | null;
  readonly at: string;
}

function isVenueDecision(status: ConfigurationReviewStatus): status is VenueDecision {
  return status === "approved" || status === "rejected" || status === "changes_requested";
}

/** Statuses under which no answer of the venue's can stand, so a history that cannot be read misses nothing. */
const NO_STANDING_ANSWER: ReadonlySet<ConfigurationReviewStatus> = new Set(["draft", "submitted", "under_review"]);

/**
 * The venue's last answer while it still stands: none once the layout has been
 * sent again, whose answer is still to come. The history is oldest first (the
 * route's order). A withdrawal after changes were asked for leaves the ask
 * standing: the layout still needs them.
 */
export function venueAnswerOf(history: readonly ReviewHistoryEntry[]): VenueAnswer | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const entry = history[index];
    if (entry === undefined || entry.toStatus === "submitted") return null;
    if (isVenueDecision(entry.toStatus)) {
      const note = entry.note?.trim() ?? "";
      return { decision: entry.toStatus, note: note === "" ? null : entry.note, at: entry.createdAt };
    }
  }
  return null;
}

const ANSWER_TITLES: Readonly<Record<VenueDecision, string>> = {
  changes_requested: "The venue asked for changes",
  rejected: "The venue declined this layout",
  approved: "The venue approved this layout",
};

const ANSWER_DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** "18 December 2026", in the reader's own calendar; null for a time that does not read. */
function answerDate(iso: string): string | null {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ANSWER_DATE.format(ms) : null;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/** Where the review status of the open layout stands, as last read. */
type ReviewCheck =
  | { readonly kind: "checking"; readonly configId: string }
  | { readonly kind: "failed"; readonly configId: string }
  | {
    readonly kind: "ready";
    readonly configId: string;
    /**
     * Whether this reader sends and withdraws the layout, as the API says by
     * offering either. The two belong to the same people (the plan's owner,
     * and the venue's reviewers acting for them), so it holds after a move.
     */
    readonly sender: boolean;
    readonly answer: VenueAnswer | null;
    /** The layout's tight gangways as the venue left them; null where there is none, or they could not be read. */
    readonly gangways: ReviewGangways | null;
    /** The history could not be read, so an answer there may be missing. */
    readonly historyFailed: boolean;
  };

/** A status that could not be read: not known, never "not checked", which reads as the venue's doing. */
const NOT_KNOWN_VISUAL: StatusVisual = { label: "Not known", background: "#f5f5f5", color: "#666", borderColor: "#d5d5d5" };

// Held while the venue has it, and for good once approved (approved moves only to archived); withdrawing is
// offered only until they answer.
const SEND_LINE = "This goes to the venue's reviewers by email. You cannot change the layout while they have it, or after they approve it. Until they answer, you can withdraw it.";
const PRACTICE_SEND_LINE = "Nobody is emailed: it is kept as a practice review. You cannot change the layout while it waits, or after it is approved. Until it is answered, you can withdraw it.";
const WITHDRAW_LINE = "Takes the layout back from the venue so you can change it. You will need to send it again.";
// For a reader the review never holds back (editsThroughReview): nothing they cannot change is claimed.
const SEND_LINE_NOT_HELD = "This goes to the venue's reviewers by email. Until they answer, you can withdraw it.";
const PRACTICE_SEND_LINE_NOT_HELD = "Nobody is emailed: it is kept as a practice review. Until it is answered, you can withdraw it.";
const WITHDRAW_LINE_NOT_HELD = "Takes the layout back from the venue. You will need to send it again.";

/**
 * Whether the review never holds this reader back from changing the open layout: a platform administrator, or an
 * administrator of the layout's own venue. The same rule as the editor's lock (editor-store lockReasonFor) and the
 * API's (canOverrideReviewLock in require-editable-config); everyone else is held while the venue has the layout,
 * and once it is approved.
 */
function editsThroughReview(): boolean {
  const user = useAuthStore.getState().user;
  if (user === null) return false;
  const { venueId } = useEditorStore.getState();
  return user.platformRole === "admin" || (user.role === "admin" && user.venueId !== null && user.venueId === venueId);
}

/** What to do before sending again, where the venue's answer asks for it. */
const NEXT_STEP: Readonly<Partial<Record<VenueDecision, string>>> = {
  changes_requested: "Make the changes they asked for, then send it again.",
  rejected: "Change the layout before you send it again.",
};

/** Said once a move has gone through, where the person pressed. The panel reads the answer as the plan opens. */
const SENT: Readonly<Record<ReviewNotificationPolicy, string>> = {
  team_requested: "Sent to the venue's reviewers. Their answer will show here when the plan is next opened.",
  suppressed_demo: "Sent for a practice review. Nobody was emailed.",
  not_sent_no_change: "The venue already has this layout as it stands, so it was not sent again.",
};
const WITHDRAWN = "Taken back from the venue. You can change the layout now.";

/** A send refused because the aisle check could not be saved, said until the next press. */
const NOT_SENT_AISLE_CHECK = "The layout has not gone to the venue: its aisle check was not saved. Try again, then send it.";
/** Said only once a record of the same layout has saved its aisle check since the refusal. */
const NOT_SENT_AISLE_CHECK_SAVED = "The aisle check is saved now, but the layout has not gone to the venue. Send it when you are ready.";

/** The history could not be read: a note of the venue's may be missing, or there may be none to miss. */
const NOTE_NOT_LOADED = "Could not load the venue's answer, so a note from them may be missing.";

/** Why the layout's status and history are read again: a Try again on one of the two notices, or a move refused. */
type ReadAgain = "status" | "note" | "submit-refused" | "withdraw-refused";

/**
 * Where a keyboard the page dropped goes once a press or a reading has ended: the control named, while it is there,
 * or else the summary (for the aisle check's Try again, Submit first: the send is what comes next).
 */
type KeyboardTo = "summary" | "submit" | "withdraw" | "status" | "note" | "aisle";

const KEYBOARD_AFTER_READING: Readonly<Record<ReadAgain, KeyboardTo>> = {
  status: "status", note: "note", "submit-refused": "submit", "withdraw-refused": "withdraw",
};

export function SubmitForReviewPanel(): React.ReactElement | null {
  const disclosureId = useId();
  const disclosureButton = useRef<HTMLButtonElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const withdrawButton = useRef<HTMLButtonElement>(null);
  const statusRetryButton = useRef<HTMLButtonElement>(null);
  const noteRetryButton = useRef<HTMLButtonElement>(null);
  const aisleRetryButton = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  /**
   * Whether the person has opened or entered the panel. One that opened by
   * itself takes no Escape until then: Escape steps back from what they did
   * (a selection first), not from a panel they never touched.
   */
  const [touched, setTouched] = useState(false);
  const hasObjects = useEditorStore((s) => s.objects.length > 0);
  const configId = useEditorStore((s) => s.configId);
  // Public-preview configs belong to the guest-enquiry flow (SaveSendPanel).
  // The review workflow is authenticated-only: skip rendering + skip the
  // auth-gated available-transitions call so we don't generate 401 noise
  // for anonymous visitors.
  const isPublicPreview = useEditorStore((s) => s.isPublicPreview);
  /** A save here has met a newer version, and the person has not chosen between the two. */
  const choosing = useEditorStore((s) => s.saveConflict !== null);
  const timelinePreviewActive = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  /** This layout's own aisle check is not saved: asked of this layout alone, whatever the floor holds and whatever
   *  is known of its status, and untouched by another layout's record. */
  const aisleCheckUnsaved = useSyncExternalStore(subscribeGangwayReviewNotSaved, () => isGangwayReviewNotSaved(configId));

  const [eligibilityConfigId, setEligibilityConfigId] = useState<string | null>(null);
  const [demoEligible, setDemoEligible] = useState(false);
  const [notifyTeam, setNotifyTeam] = useState(true);
  const [completion, setCompletion] = useState<string | null>(null);
  /** Counts the review moves (and the layouts) begun: a reading or an answer from before the last is out of date. */
  const submitOperation = useRef(0);
  const [reviewStatus, setReviewStatus] = useState<ConfigurationReviewStatus | null>(null);
  const [check, setCheck] = useState<ReviewCheck | null>(null);
  /** Bumped by Try again, and by a move refused, so the layout's status and history are read again. */
  const [retry, setRetry] = useState<{ readonly configId: string | null; readonly count: number; readonly reason: ReadAgain | null }>({ configId: null, count: 0, reason: null });
  /** The layout the last reading was for: a Try again counts as one only for the layout it was pressed on. */
  const lastReadFor = useRef<string | null>(null);
  /** A Try again's reading is on its way; what was shown stays meanwhile. */
  const [rechecking, setRechecking] = useState(false);
  const [inFlight, setInFlight] = useState(false);
  const [retryingAisleCheck, setRetryingAisleCheck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The last press was refused because the aisle check was not saved: said until the next press. */
  const [refusedForAisleCheck, setRefusedForAisleCheck] = useState(false);
  /** The last press was a Submit that sent nothing: its words hold only until the layout is read as gone already. */
  const sendStopped = useRef(false);
  /**
   * Where the keyboard goes once the press, or the reading, that has just ended is drawn. State, not a ref: it is
   * drawn in the same render as the change it answers (a Submit gone, a notice answered), never in one before it.
   */
  const [keyboardTo, setKeyboardTo] = useState<{ readonly to: KeyboardTo; readonly n: number } | null>(null);
  /** Counts the requests of keyboardTo, never going back, so none is taken for one already answered. */
  const keyboardAsked = useRef(0);
  /** The last request of keyboardTo already answered. */
  const keyboardAnswered = useRef(0);
  /**
   * A press of Submit, Withdraw or the aisle check's Try again is on its way. Busy, a button takes no press
   * (aria-disabled) but is not switched off, so it keeps the keyboard; this turns away a second press before the page
   * has drawn the first.
   */
  const pressing = useRef(false);

  // A new layout, or a guest's preview, starts the panel afresh.
  useEffect(() => {
    submitOperation.current += 1;
    pressing.current = false;
    sendStopped.current = false;
    setKeyboardTo(null);
    setExpanded(false);
    setTouched(false);
    setEligibilityConfigId(null);
    setDemoEligible(false);
    setNotifyTeam(true);
    setInFlight(false);
    setRetryingAisleCheck(false);
    setCompletion(null);
    setError(null);
    setRefusedForAisleCheck(false);
    setReviewStatus(null);
    setCheck(null);
    setRechecking(false);
  }, [configId, isPublicPreview]);

  // Read the review status and its history on mount, when configId changes
  // and on Try again. available-transitions returns the current status AND
  // the moves this reader may make; the history holds the venue's answer.
  useEffect(() => {
    const readBefore = lastReadFor.current;
    lastReadFor.current = configId === null || isPublicPreview ? null : configId;
    if (configId === null || isPublicPreview) return;
    // Typed explicitly as `boolean` (not the literal `false`) so the
    // post-mount mutation in the cleanup closure is visible to the
    // `!cancelled` narrowing below — otherwise @typescript-eslint's
    // no-unnecessary-condition flags every guard as dead.
    let cancelled: boolean = false;
    const again = retry.configId === configId && retry.count > 0 && readBefore === configId;
    // What was pressed for this reading: the keyboard goes back to it once the reading is drawn, while it is there.
    const pressed = !again || retry.reason === null ? null : KEYBOARD_AFTER_READING[retry.reason];
    // A send or a withdrawal begun after this reading started answers for the
    // layout instead: the reading was made before it reached the server.
    const operation = submitOperation.current;
    if (again) setRechecking(true);
    else setCheck({ kind: "checking", configId });
    void (async () => {
      const [gates, history] = await Promise.allSettled([getAvailableTransitions(configId), getReviewHistory(configId)]);
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- mutated by cleanup closure
      if (cancelled) return;
      setRechecking(false);
      if (submitOperation.current !== operation) return;
      // A control that went with what it was for (a notice answered, a Submit no longer offered) leaves the keyboard
      // on the summary, which names where the layout stands.
      if (pressed !== null) {
        keyboardAsked.current += 1;
        setKeyboardTo({ to: pressed, n: keyboardAsked.current });
      }
      if (gates.status === "rejected") {
        // The panel stays, says it, and offers Try again: auto-save is
        // independent, but the person cannot send without knowing the status.
        setReviewStatus(null);
        setCheck({ kind: "failed", configId });
        setExpanded(true);
        return;
      }
      const { currentStatus, availableTransitions, internalDemoReviewEligible } = gates.value;
      const sender = availableTransitions.includes("submitted") || availableTransitions.includes("withdrawn");
      const answer = history.status === "fulfilled" ? venueAnswerOf(history.value) : null;
      // An answer can stand on a layout the venue answered, and on one withdrawn or archived after it; a new draft
      // has none, and a layout sent again waits for a new one.
      const historyFailed = history.status === "rejected" && !NO_STANDING_ANSWER.has(currentStatus);
      setReviewStatus(currentStatus);
      // A send stopped here, whatever stopped it, of a layout that another tab or an earlier press had sent: beside its
      // status and a Withdraw, words that it has not gone would have the person take it back.
      if (sendStopped.current && !isPlannerEditable(currentStatus)) {
        const gone = useEditorStore.getState().isDirty ? `${ALREADY_GONE} Your latest changes are not saved.` : ALREADY_GONE_LOOK;
        setRefusedForAisleCheck(false);
        setError((was) => (LOCKED_LINES.has(was) ? was : gone));
      }
      // The editor's view-only reason follows the review state too.
      useEditorStore.getState().setReviewStatus(configId, currentStatus);
      setDemoEligible(internalDemoReviewEligible);
      setEligibilityConfigId(configId);
      setCheck({ kind: "ready", configId, sender, answer, gangways: null, historyFailed });
      // Open as the plan opens where there is something to do or read: furniture on the floor of a layout its reader
      // can send, a note from the venue, or a failure. An empty floor stays folded, and so does the panel when a
      // first piece is put down later: that is the person at work in the room, not something to read.
      const furnished = useEditorStore.getState().objects.length > 0;
      if (!again && ((isPlannerEditable(currentStatus) && sender && furnished) || (answer !== null && answer.note !== null) || historyFailed)) setExpanded(true);
      // Beside an answer, how the venue left the tight gangways. It is one line more, so nothing waits for it.
      if (answer === null) return;
      const gangways = await getReviewGangways(configId).catch(() => null);
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- mutated by cleanup closure
      if (cancelled || gangways === null || gangways.places.length === 0) return;
      setCheck((was) => (was?.kind === "ready" && was.configId === configId && was.answer === answer ? { ...was, gangways } : was));
    })();
    return () => { cancelled = true; };
  }, [configId, isPublicPreview, retry]);

  const current = check !== null && check.configId === configId ? check : null;
  const ready = current?.kind === "ready" ? current : null;
  // An empty floor has nothing to send (the panel's first rule), but a layout
  // the venue holds or answered keeps its panel whatever the floor holds: its
  // Withdraw, its note, and a send stopped on the way, are only said here.
  const worthShowing = hasObjects || inFlight || error !== null || refusedForAisleCheck
    || (ready !== null && (reviewStatus !== "draft" || ready.answer !== null));
  const shown = configId !== null && !isPublicPreview && current !== null && current.kind !== "checking" && worthShowing;
  // The review lock's own rule: wherever the planner may edit, they may send
  // the layout (again) for approval. A copy of the list here once left a
  // withdrawn layout with neither edits nor a way to send it back.
  const isEditable = reviewStatus !== null && isPlannerEditable(reviewStatus);
  const isLocked = reviewStatus === "submitted" || reviewStatus === "under_review";
  const canSubmit = ready !== null && isEditable && ready.sender && (hasObjects || inFlight);
  const canWithdraw = ready !== null && isLocked && ready.sender;
  /** Said, with its Try again, where the person sends from; not beside words that the lock has just refused it. */
  const aisleCheckFailed = canSubmit && aisleCheckUnsaved && !LOCKED_LINES.has(error);

  // An aisle check left unsaved (its own tries by itself spent, or a send
  // refused for it) is said where the person sends from.
  useEffect(() => {
    if (aisleCheckFailed) setExpanded(true);
  }, [aisleCheckFailed]);

  // A floor found empty stopped a send; furnished again, that is no longer so.
  useEffect(() => {
    if (hasObjects) setError((was) => (was === LAYOUT_IS_EMPTY ? null : was));
  }, [hasObjects]);

  // Two versions stopped a send; once one of them is chosen there is no choice left for its words to point at.
  useEffect(() => {
    if (!choosing) setError((was) => (CLASH_LINES.has(was) ? null : was));
  }, [choosing]);

  // Escape folds the open panel and hands focus back to its disclosure, once
  // the person has opened or entered it.
  useEscapeLayer("panel", {
    open: shown && expanded && touched,
    onEscape: () => { setExpanded(false); },
    returnFocusTo: disclosureButton,
  });

  // Once a press or a reading has ended and the panel is drawn for it, a
  // keyboard the page dropped goes where the person can go on (keyboardTo):
  // a control gone with what it was for leaves the keyboard on the bare page. A
  // busy control is never switched off, so it keeps the keyboard while it works;
  // and a keyboard the person has moved is theirs.
  useEffect(() => {
    if (keyboardTo === null || keyboardTo.n === keyboardAnswered.current || inFlight || retryingAisleCheck) return;
    keyboardAnswered.current = keyboardTo.n;
    const active = document.activeElement;
    if (active !== null && active !== document.body && active.isConnected) return;
    const named = keyboardTo.to === "submit" || keyboardTo.to === "aisle" ? submitButton.current
      : keyboardTo.to === "withdraw" ? withdrawButton.current
        : keyboardTo.to === "status" ? statusRetryButton.current
          : keyboardTo.to === "note" ? noteRetryButton.current : null;
    // The aisle check's Try again, once saved, has gone with its notice: the send is what comes next.
    const there = keyboardTo.to === "aisle" ? aisleRetryButton.current ?? named : named;
    (there ?? disclosureButton.current)?.focus();
  }, [keyboardTo, inFlight, retryingAisleCheck]);

  if (!shown) {
    return null;
  }

  const eligibleHere = demoEligible && eligibilityConfigId === configId;
  const visual = ready !== null && reviewStatus !== null ? STATUS_VISUALS[reviewStatus] : NOT_KNOWN_VISUAL;
  const answer = ready?.answer ?? null;
  const gangwaysLeft = ready?.gangways ?? null;
  const answerOn = answer === null ? null : answerDate(answer.at);
  const nextStep = answer === null || !canSubmit ? undefined : NEXT_STEP[answer.decision];
  const pressFailed = error !== null || refusedForAisleCheck;
  /**
   * A failure is in the summary's name only while the panel is folded over it. Open, its own line has said it aloud,
   * and a keyboard brought to the summary then hears where the layout stands, not the failure a second time.
   */
  const failureFoldedAway = pressFailed && !expanded;
  const statusFailed = current.kind === "failed";
  const historyFailed = ready?.historyFailed === true;
  const notHeld = editsThroughReview();
  const practice = eligibleHere && !notifyTeam;
  const sendLine = practice ? (notHeld ? PRACTICE_SEND_LINE_NOT_HELD : PRACTICE_SEND_LINE) : (notHeld ? SEND_LINE_NOT_HELD : SEND_LINE);
  const withdrawLine = notHeld ? WITHDRAW_LINE_NOT_HELD : WITHDRAW_LINE;
  /** What happened, said where it happened: the "saved now" line only once a record of this layout saved its check. */
  const said = completion ?? (refusedForAisleCheck && !aisleCheckUnsaved ? NOT_SENT_AISLE_CHECK_SAVED : "");
  /** The working words of what is at work now, said in a region that is there from the start. */
  const working = inFlight ? (canWithdraw ? "Withdrawing…" : "Submitting…")
    : retryingAisleCheck ? "Trying again…"
      : rechecking && statusFailed ? "Checking again…"
        : rechecking && historyFailed ? "Loading it again…" : "";

  /**
   * Reads the layout's status and history again. After a move that did not go
   * through it may have moved elsewhere (another tab, the venue), and a reading
   * the press set aside may have been the right one.
   */
  const readAgain = (reason: ReadAgain): void => { setRetry((was) => ({ configId, count: was.count + 1, reason })); };

  /** Asks for the keyboard to go to `to` once the press now ending is drawn, if the page has dropped it. */
  const keyboardGoesTo = (to: KeyboardTo): void => {
    keyboardAsked.current += 1;
    setKeyboardTo({ to, n: keyboardAsked.current });
  };

  // -------------------------------------------------------------------------
  // Submit handler — save as drawn, record the aisle check, call submit API
  // -------------------------------------------------------------------------

  const handleSubmit = (): void => {
    // Busy, the button says so and takes no press: it is not switched off, so it keeps the keyboard.
    if (pressing.current || inFlight || retryingAisleCheck || timelinePreviewActive) return;
    pressing.current = true;
    const session = captureEditorSession();
    const operation = ++submitOperation.current;
    setInFlight(true);
    setError(null);
    setRefusedForAisleCheck(false);
    sendStopped.current = false;
    setCompletion(null);
    // A reading still out is set aside by this press (it began before it), so it no longer marks the panel busy.
    setRechecking(false);
    void (async () => {
      try {
        const result = await submitReviewWithNotifications(configId, eligibleHere ? notifyTeam : undefined);
        if (!isCurrentEditorSession(session) || submitOperation.current !== operation) return;
        setReviewStatus(result.reviewStatus);
        useEditorStore.getState().setReviewStatus(configId, result.reviewStatus);
        const policy = result.notificationPolicy ?? (result.reviewStatus === "submitted" ? "team_requested" : "not_sent_no_change");
        // Sent again, the layout waits for a new answer; one not sent keeps the answer it had.
        if (policy !== "not_sent_no_change") {
          setCheck((was) => (was?.kind === "ready" && was.configId === configId ? { ...was, answer: null, historyFailed: false } : was));
        }
        setCompletion(SENT[policy]);
        keyboardGoesTo("summary");
      } catch (err) {
        if (isCurrentEditorSession(session) && submitOperation.current === operation) {
          setExpanded(true);
          // An aisle check that did not save is said, with its Try again, by its own line.
          if (err instanceof Error && err.cause instanceof GangwayReviewNotSavedError) setRefusedForAisleCheck(true);
          else setError(moveRefusal(err, "submit"));
          sendStopped.current = sentNothing(err);
          keyboardGoesTo("submit");
          readAgain("submit-refused");
          // The choice may have been put away: the words point at it, so it is brought back, with the keyboard on it.
          if (err instanceof ReviewMoveStopped && CLASH_LINES.has(err.message)) goToSaveClash();
        }
      } finally {
        if (submitOperation.current === operation) {
          pressing.current = false;
          setInFlight(false);
        }
      }
    })();
  };

  const handleWithdraw = (): void => {
    if (pressing.current || inFlight || timelinePreviewActive) return;
    pressing.current = true;
    const session = captureEditorSession();
    const operation = ++submitOperation.current;
    setInFlight(true);
    setError(null);
    setRefusedForAisleCheck(false);
    sendStopped.current = false;
    setCompletion(null);
    // A reading still out is set aside by this press (it began before it), so it no longer marks the panel busy.
    setRechecking(false);
    void (async () => {
      try {
        const next = await withdrawConfigurationReview(configId);
        if (!isCurrentEditorSession(session) || submitOperation.current !== operation) return;
        setReviewStatus(next);
        useEditorStore.getState().setReviewStatus(configId, next);
        setCompletion(WITHDRAWN);
        keyboardGoesTo("summary");
      } catch (err) {
        if (isCurrentEditorSession(session) && submitOperation.current === operation) {
          setExpanded(true);
          setError(moveRefusal(err, "withdraw"));
          keyboardGoesTo("withdraw");
          readAgain("withdraw-refused");
        }
      } finally {
        if (submitOperation.current === operation) {
          pressing.current = false;
          setInFlight(false);
        }
      }
    })();
  };

  const handleRetryAisleCheck = (): void => {
    if (pressing.current || retryingAisleCheck || inFlight || timelinePreviewActive) return;
    pressing.current = true;
    const session = captureEditorSession();
    const operation = submitOperation.current;
    setRetryingAisleCheck(true);
    setError(null);
    void (async () => {
      try {
        await retryGangwayReviewRecord();
      } catch (err) {
        // Failing again, its line stays, unless the review lock refused it: the layout has gone since, so the panel
        // says that and reads where it stands. Anything else (the layout itself not saved, its room not read) is said
        // as a submit would say it.
        if (isCurrentEditorSession(session) && submitOperation.current === operation) {
          if (err instanceof LayoutChangedElsewhereError) {
            useEditorStore.getState().meetNewerVersion(err.configId, err.revision);
            setError(CHANGED_NOT_CHECKED);
            goToSaveClash();
          } else if (!(err instanceof GangwayReviewNotSavedError)) {
            setError(err instanceof GangwayRoomNotReadError
              ? "The layout's room has not loaded, so its aisle check cannot be saved yet. Reload the page if this stays."
              : "This layout has not saved yet, so its aisle check cannot be saved. Wait for it to save, then try again.");
          } else if (lockedByReview(err)) {
            setRefusedForAisleCheck(false);
            setError(LOCKED_NOT_CHECKED);
            readAgain("submit-refused");
          }
        }
      } finally {
        // Another layout opened since has its own: the end of this one's try says nothing of it.
        if (submitOperation.current === operation) {
          // Saved, its Try again goes with its notice: the keyboard goes on to the send.
          if (isCurrentEditorSession(session)) keyboardGoesTo("aisle");
          pressing.current = false;
          setRetryingAisleCheck(false);
        }
      }
    })();
  };

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  return (
    <section className="submit-review" data-testid="submit-for-review-panel" data-status={reviewStatus ?? "not-known"}
      onFocus={() => { setTouched(true); }}>
      <button type="button" ref={disclosureButton} className="submit-review__summary"
        id={`${disclosureId}-summary`} aria-controls={`${disclosureId}-body`} aria-expanded={expanded}
        aria-label={`Review saved plan: ${visual.label}${failureFoldedAway ? ", action failed" : ""}`}
        aria-busy={inFlight || rechecking} onClick={() => { setTouched(true); setExpanded(value => !value); }}>
        {(inFlight || rechecking) && <ActivityIndicator size={16} />}
        <span>Review</span>
        <span style={pillStyle(visual)}>{timelinePreviewActive && ready !== null ? `Saved plan: ${visual.label}` : visual.label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div className="submit-review__body" id={`${disclosureId}-body`} hidden={!expanded}
        role="region" aria-labelledby={`${disclosureId}-summary`}>

      {statusFailed && (
        <div className="submit-review__notice" data-testid="review-check-failed">
          <p>Could not check where this layout stands.</p>
          {/* At work it keeps its name and the keyboard; its working words are said by the panel's working line. */}
          <button type="button" ref={statusRetryButton} className="submit-review__retry"
            onClick={() => { if (!rechecking) readAgain("status"); }}
            aria-disabled={rechecking || undefined} aria-busy={rechecking} aria-label={rechecking ? "Try again" : undefined}>
            {rechecking && <ActivityIndicator size={16} />}
            {rechecking ? "Checking again…" : "Try again"}
          </button>
        </div>
      )}

      {answer !== null && (
        <div className="submit-review__answer" data-testid="venue-answer" data-decision={answer.decision}>
          <p className="submit-review__answer-title">{ANSWER_TITLES[answer.decision]}</p>
          {answerOn !== null && <p className="submit-review__answer-date"><time dateTime={answer.at}>{answerOn}</time></p>}
          {answer.note !== null && <p className="submit-review__answer-note">{answer.note}</p>}
          {gangwaysLeft !== null && <p className="submit-review__answer-note">{`Tight gangways: ${gangwayCountsWords(gangwaysLeft.places)}.`}</p>}
          {gangwaysLeft !== null && !gangwaysLeft.withVenue && answer.decision !== "approved" && <SentPlan configId={configId} gangways={gangwaysLeft} />}
        </div>
      )}
      {historyFailed && (
        <div className="submit-review__notice" data-testid="venue-answer-failed">
          <p>{NOTE_NOT_LOADED}</p>
          {/* Takes no press while a send or a withdrawal is on its way: that answers for the layout, and a reading begun before it would not. */}
          <button type="button" ref={noteRetryButton} className="submit-review__retry"
            onClick={() => { if (!rechecking && !inFlight) readAgain("note"); }}
            aria-disabled={rechecking || inFlight || undefined} aria-busy={rechecking} aria-label={rechecking ? "Try again" : undefined}>
            {rechecking && <ActivityIndicator size={16} />}
            {rechecking ? "Loading it again…" : "Try again"}
          </button>
        </div>
      )}
      {(aisleCheckFailed || (refusedForAisleCheck && aisleCheckUnsaved)) && (
        <div className="submit-review__notice" data-testid="aisle-check-not-saved">
          {/* A refused send is said aloud once. Once a record of this layout saves the check, the panel's said line takes over. */}
          {refusedForAisleCheck
            ? <p key="refused" role="alert">{NOT_SENT_AISLE_CHECK}</p>
            : <p key="unsaved">{AISLE_CHECK_NOT_SAVED}</p>}
          <button type="button" ref={aisleRetryButton} className="submit-review__retry" onClick={handleRetryAisleCheck}
            disabled={timelinePreviewActive} aria-disabled={retryingAisleCheck || inFlight || undefined} aria-busy={retryingAisleCheck}
            aria-label={retryingAisleCheck ? "Try again" : undefined}>
            {retryingAisleCheck && <ActivityIndicator size={16} />}
            {retryingAisleCheck ? "Trying again…" : "Try again"}
          </button>
        </div>
      )}

      {canSubmit && eligibleHere && (
        <label className="submit-review__notification-choice">
          <input type="checkbox" checked={notifyTeam} disabled={timelinePreviewActive} aria-disabled={inFlight || undefined}
            onChange={event => { if (!inFlight) setNotifyTeam(event.target.checked); }} /> Email the venue's reviewers
          <span>Untick to send it for a practice review that emails nobody. Offered only on plans named DEMO ONLY.</span>
        </label>
      )}
      {/* There from the start, empty until something has happened, so a screen reader hears it when it fills. */}
      <p className="submit-review__message submit-review__said" role="status" data-testid="review-said">{said}</p>
      {canSubmit && (
        <>
          {nextStep !== undefined && <p className="submit-review__next">{nextStep}</p>}
          <p className="submit-review__line" id={`${disclosureId}-send`}>{sendLine}</p>
          <button
            ref={submitButton}
            type="button"
            style={{ ...primaryBtn, opacity: inFlight || retryingAisleCheck || timelinePreviewActive ? 0.6 : 1 }}
            onClick={handleSubmit}
            disabled={timelinePreviewActive}
            aria-disabled={inFlight || retryingAisleCheck || undefined}
            aria-busy={inFlight}
            aria-label={inFlight ? "Submit for Approval" : undefined}
            data-testid="submit-for-review-button"
            aria-describedby={`${disclosureId}-send`}
            title={timelinePreviewActive ? TIMELINE_PREVIEW_REVIEW_MESSAGE : undefined}
          >
            {inFlight && <ActivityIndicator size={16} />}
            {inFlight
              ? "Submitting…"
              : timelinePreviewActive ? "Exit preview to submit" : "Submit for Approval"}
          </button>
        </>
      )}

      {canWithdraw && (
        <>
          <p className="submit-review__line" id={`${disclosureId}-withdraw`}>{withdrawLine}</p>
          <button
            ref={withdrawButton}
            type="button"
            style={{ ...secondaryBtn, opacity: inFlight || timelinePreviewActive ? 0.6 : 1 }}
            onClick={handleWithdraw}
            disabled={timelinePreviewActive}
            aria-disabled={inFlight || undefined}
            aria-busy={inFlight}
            aria-label={inFlight ? "Withdraw" : undefined}
            data-testid="withdraw-review-button"
            aria-describedby={`${disclosureId}-withdraw`}
            title={timelinePreviewActive ? TIMELINE_PREVIEW_REVIEW_MESSAGE : undefined}
          >
            {inFlight && <ActivityIndicator size={16} />}
            {inFlight ? "Withdrawing…" : timelinePreviewActive ? "Exit preview to withdraw" : "Withdraw"}
          </button>
        </>
      )}

      {error !== null && (
        <div
          role="alert"
          className="submit-review__message"
          style={{
            padding: "6px 12px",
            fontSize: 12,
            borderRadius: 6,
            background: "#fdecec",
            color: "#a02020",
            border: "1px solid #f0b7b7",
          }}
        >
          {error}
        </div>
      )}
      </div>
      {/* The working words of a busy control, which keeps its own name: there from the start, folded or open. */}
      <p className="vv-sr-only" aria-live="polite" aria-atomic="true" data-testid="review-working">{working}</p>
    </section>
  );
}
