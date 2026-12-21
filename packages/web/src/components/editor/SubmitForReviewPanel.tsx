import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown } from "lucide-react";
import "./SubmitForReviewPanel.css";
import { isPlannerEditable, type ConfigurationReviewStatus } from "@omnitwin/types";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { captureEditorSession, isCurrentEditorSession, isEditorGestureActive } from "../../stores/editor-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { ApiError } from "../../api/client.js";
import { updatePublicThumbnail } from "../../api/configurations.js";
import { isLayoutTimelineMutationLocked } from "../../lib/layout-timeline-preview-lock.js";
import { useEscapeLayer } from "../../lib/planner-keys.js";
import { SAVED_AS_DRAWN_LIMIT_MS, savedAsDrawn } from "../../lib/saved-as-drawn.js";
import { capturePlanPicture, reportPlanImageFailure } from "./send-layout-flow.js";
import {
  GangwayReviewNotSavedError,
  GangwayRoomNotReadError,
  gangwayReviewNotSavedFor,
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
// move answers for the layout. The panel opens by itself where there is
// something to do or read: a layout its reader can send, a note from the
// venue, or a failure; opened so, it takes no Escape until the person opens or
// enters it. Before Submit it says who is emailed and what is held; where the
// venue asked for changes, what to do first; beside Withdraw, what withdrawing
// does; after either, what has happened, with the keyboard on the summary.
//
// What is sent is what is on screen: the layout is saved until nothing is
// unsaved (lib/saved-as-drawn), its aisle check and picture follow, and an edit
// made meanwhile is saved and checked in turn before the submit goes, or the
// send stops and says so. A send refused because the aisle check could not be
// saved says so aloud, and goes on saying the layout has not gone after the
// check is saved, until the next press.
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
    throw new Error(TIMELINE_PREVIEW_REVIEW_MESSAGE);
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
      throw new Error("The open layout changed. Submit from the current layout.");
    }
  };
  assertCurrent();
  // The submit snapshots the layout as the server holds it. Each round saves
  // until the plan on screen is the plan saved, then records the aisle check
  // and the picture from it; a piece moved (or brought by a co-editor) while
  // those were on their way means a round more, so it is in what is sent.
  for (let round = 1; ; round += 1) {
    if (isEditorGestureActive()) {
      const putDown = await pieceIsPutDown(() => useEditorStore.getState().configId === configId && isCurrentEditorSession(session));
      assertCurrent();
      if (!putDown) throw new Error(PIECE_STILL_HELD);
    }
    const saved = await savedAsDrawn();
    assertCurrent();
    if (!saved) {
      throw new Error("Save failed. Retry before submitting the layout.");
    }
    const asSaved = useEditorStore.getState().objects;
    // The round that ends the loop sends what it saved here, so an empty floor is never sent.
    if (asSaved.length === 0) throw new Error(LAYOUT_IS_EMPTY);
    await recordAisleCheck();
    assertCurrent();
    await attachPlanPicture(configId, assertCurrent);
    assertCurrent();
    const now = useEditorStore.getState();
    if (now.objects === asSaved && !now.isDirty && !now.isSaving && !isEditorGestureActive()) break;
    if (round >= SEND_ROUNDS_AT_MOST) throw new Error(LAYOUT_KEPT_CHANGING);
  }

  const result = notifyTeam === undefined ? await submitForReview(configId) : await submitForReview(configId, undefined, notifyTeam);
  assertCurrent();
  return result;
}

/** The gangway review goes to the venue with the layout: the submit snapshots its metadata. */
async function recordAisleCheck(): Promise<void> {
  try {
    await recordGangwayReview();
  } catch (error) {
    // Named in gangway-review-record until a record of this layout succeeds; the panel says it beside Try again.
    if (error instanceof GangwayReviewNotSavedError) throw new Error(AISLE_CHECK_NOT_SAVED, { cause: error });
    if (!(error instanceof GangwayRoomNotReadError)) throw new Error(AISLE_CHECK_NOT_SAVED);
    // A read still out may yet answer, so trying again can work. One that failed is made again only with the layout.
    throw new Error(error.readFailed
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

/** What to do before sending again, where the venue's answer asks for it. */
const NEXT_STEP: Readonly<Partial<Record<VenueDecision, string>>> = {
  changes_requested: "Make the changes they asked for, then send it again.",
  rejected: "Change the layout before you send it again.",
};

/** Said once a move has gone through, where the person pressed. */
const SENT: Readonly<Record<ReviewNotificationPolicy, string>> = {
  team_requested: "Sent to the venue's reviewers. Their answer will show here.",
  suppressed_demo: "Sent for a practice review. Nobody was emailed.",
  not_sent_no_change: "The venue already has this layout as it stands, so it was not sent again.",
};
const WITHDRAWN = "Taken back from the venue. You can change the layout now.";

/** A send refused because the aisle check could not be saved, said until the next press. */
const NOT_SENT_AISLE_CHECK = "The layout has not gone to the venue: its aisle check was not saved. Try again, then send it.";
const NOT_SENT_AISLE_CHECK_SAVED = "The aisle check is saved now, but the layout has not gone to the venue. Send it when you are ready.";

export function SubmitForReviewPanel(): React.ReactElement | null {
  const disclosureId = useId();
  const section = useRef<HTMLElement>(null);
  const disclosureButton = useRef<HTMLButtonElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const withdrawButton = useRef<HTMLButtonElement>(null);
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
  const timelinePreviewActive = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  const aisleCheckNotSavedFor = useSyncExternalStore(subscribeGangwayReviewNotSaved, gangwayReviewNotSavedFor);

  const [eligibilityConfigId, setEligibilityConfigId] = useState<string | null>(null);
  const [demoEligible, setDemoEligible] = useState(false);
  const [notifyTeam, setNotifyTeam] = useState(true);
  const [completion, setCompletion] = useState<string | null>(null);
  /** Counts the review moves (and the layouts) begun: a reading or an answer from before the last is out of date. */
  const submitOperation = useRef(0);
  const [reviewStatus, setReviewStatus] = useState<ConfigurationReviewStatus | null>(null);
  const [check, setCheck] = useState<ReviewCheck | null>(null);
  /** Bumped by Try again, so the layout's status and history are read again. */
  const [retry, setRetry] = useState<{ readonly configId: string | null; readonly count: number }>({ configId: null, count: 0 });
  /** The layout the last reading was for: a Try again counts as one only for the layout it was pressed on. */
  const lastReadFor = useRef<string | null>(null);
  /** A Try again's reading is on its way; what was shown stays meanwhile. */
  const [rechecking, setRechecking] = useState(false);
  const [inFlight, setInFlight] = useState(false);
  const [retryingAisleCheck, setRetryingAisleCheck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The last press was refused because the aisle check was not saved: said until the next press. */
  const [refusedForAisleCheck, setRefusedForAisleCheck] = useState(false);
  /** Where the keyboard goes once the press that has just ended is drawn. */
  const focusAfterPress = useRef<(() => HTMLElement | null) | null>(null);

  // A new layout, or a guest's preview, starts the panel afresh.
  useEffect(() => {
    submitOperation.current += 1;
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
      // The editor's view-only reason follows the review state too.
      useEditorStore.getState().setReviewStatus(configId, currentStatus);
      setDemoEligible(internalDemoReviewEligible);
      setEligibilityConfigId(configId);
      setCheck({ kind: "ready", configId, sender, answer, historyFailed });
      // Open as the plan opens where there is something to do or read.
      if (!again && ((isPlannerEditable(currentStatus) && sender) || (answer !== null && answer.note !== null) || historyFailed)) setExpanded(true);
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
  /** This layout's aisle check is not saved, whatever the floor holds now. */
  const aisleCheckUnsaved = ready !== null && aisleCheckNotSavedFor === configId;
  /** Said, with its Try again, where the person sends from. */
  const aisleCheckFailed = canSubmit && aisleCheckUnsaved;

  // An aisle check left unsaved (its own tries by itself spent, or a send
  // refused for it) is said where the person sends from.
  useEffect(() => {
    if (aisleCheckFailed) setExpanded(true);
  }, [aisleCheckFailed]);

  // A floor found empty stopped a send; furnished again, that is no longer so.
  useEffect(() => {
    if (hasObjects) setError((was) => (was === LAYOUT_IS_EMPTY ? null : was));
  }, [hasObjects]);

  // Escape folds the open panel and hands focus back to its disclosure, once
  // the person has opened or entered it.
  useEscapeLayer("panel", {
    open: shown && expanded && touched,
    onEscape: () => { setExpanded(false); },
    returnFocusTo: disclosureButton,
  });

  // Once a press has ended and the panel is drawn for it, the keyboard goes
  // where the person can go on (focusAfterPress), unless they have taken it
  // elsewhere: a button switched off while it worked, or gone once it has,
  // leaves the keyboard on the bare page.
  useEffect(() => {
    const target = focusAfterPress.current;
    if (target === null || inFlight) return;
    focusAfterPress.current = null;
    const active = document.activeElement;
    if (active === null || active === document.body || section.current?.contains(active) === true) target()?.focus();
  });

  if (!shown) {
    return null;
  }

  const eligibleHere = demoEligible && eligibilityConfigId === configId;
  const visual = ready !== null && reviewStatus !== null ? STATUS_VISUALS[reviewStatus] : NOT_KNOWN_VISUAL;
  const answer = ready?.answer ?? null;
  const answerOn = answer === null ? null : answerDate(answer.at);
  const nextStep = answer === null || !canSubmit ? undefined : NEXT_STEP[answer.decision];
  const pressFailed = error !== null || refusedForAisleCheck;

  const tryAgain = (): void => { setRetry((was) => ({ configId, count: was.count + 1 })); };

  /**
   * A move that did not go through reads the layout again: it may have moved
   * elsewhere (another tab, the venue), and a reading this press set aside
   * may have been the right one.
   */
  const readAgainAfterRefusal = (): void => { tryAgain(); };

  // -------------------------------------------------------------------------
  // Submit handler — save as drawn, record the aisle check, call submit API
  // -------------------------------------------------------------------------

  const handleSubmit = (): void => {
    const session = captureEditorSession();
    const operation = ++submitOperation.current;
    setInFlight(true);
    setError(null);
    setRefusedForAisleCheck(false);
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
        focusAfterPress.current = () => disclosureButton.current;
      } catch (err) {
        if (isCurrentEditorSession(session) && submitOperation.current === operation) {
          setExpanded(true);
          // An aisle check that did not save is said, with its Try again, by its own line.
          if (err instanceof Error && err.cause instanceof GangwayReviewNotSavedError) setRefusedForAisleCheck(true);
          else setError(err instanceof Error ? err.message : "Failed to submit for review");
          focusAfterPress.current = () => submitButton.current ?? disclosureButton.current;
          readAgainAfterRefusal();
        }
      } finally {
        if (submitOperation.current === operation) setInFlight(false);
      }
    })();
  };

  const handleWithdraw = (): void => {
    const session = captureEditorSession();
    const operation = ++submitOperation.current;
    setInFlight(true);
    setError(null);
    setRefusedForAisleCheck(false);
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
        focusAfterPress.current = () => disclosureButton.current;
      } catch (err) {
        if (isCurrentEditorSession(session) && submitOperation.current === operation) {
          setExpanded(true);
          setError(err instanceof Error ? err.message : "Failed to withdraw");
          focusAfterPress.current = () => withdrawButton.current ?? disclosureButton.current;
          readAgainAfterRefusal();
        }
      } finally {
        if (submitOperation.current === operation) setInFlight(false);
      }
    })();
  };


  const handleRetryAisleCheck = (): void => {
    const session = captureEditorSession();
    const operation = submitOperation.current;
    setRetryingAisleCheck(true);
    setError(null);
    void (async () => {
      try {
        await retryGangwayReviewRecord();
      } catch (err) {
        // Failing again, its line stays. Anything else (the layout itself not
        // saved, its room not read) is said as a submit would say it.
        if (!(err instanceof GangwayReviewNotSavedError) && isCurrentEditorSession(session) && submitOperation.current === operation) {
          setError(err instanceof GangwayRoomNotReadError
            ? "The layout's room has not loaded, so its aisle check cannot be saved yet. Reload the page if this stays."
            : "This layout has not saved yet, so its aisle check cannot be saved. Wait for it to save, then try again.");
        }
      } finally {
        setRetryingAisleCheck(false);
      }
    })();
  };

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  return (
    <section ref={section} className="submit-review" data-testid="submit-for-review-panel" data-status={reviewStatus ?? "not-known"}
      onFocus={() => { setTouched(true); }}>
      <button type="button" ref={disclosureButton} className="submit-review__summary"
        id={`${disclosureId}-summary`} aria-controls={`${disclosureId}-body`} aria-expanded={expanded}
        aria-label={`Review saved plan: ${visual.label}${pressFailed ? ", action failed" : ""}`}
        aria-busy={inFlight || rechecking} onClick={() => { setTouched(true); setExpanded(value => !value); }}>
        {(inFlight || rechecking) && <ActivityIndicator size={16} />}
        <span>Review</span>
        <span style={pillStyle(visual)}>{timelinePreviewActive && ready !== null ? `Saved plan: ${visual.label}` : visual.label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div className="submit-review__body" id={`${disclosureId}-body`} hidden={!expanded}
        role="region" aria-labelledby={`${disclosureId}-summary`}>

      {current.kind === "failed" && (
        <div className="submit-review__notice" data-testid="review-check-failed">
          <p>Could not check where this layout stands.</p>
          {rechecking
            ? <ActivityStatus className="submit-review__checking">Checking again…</ActivityStatus>
            : <button type="button" className="submit-review__retry" onClick={tryAgain}>Try again</button>}
        </div>
      )}

      {answer !== null && (
        <div className="submit-review__answer" data-testid="venue-answer" data-decision={answer.decision}>
          <p className="submit-review__answer-title">{ANSWER_TITLES[answer.decision]}</p>
          {answerOn !== null && <p className="submit-review__answer-date"><time dateTime={answer.at}>{answerOn}</time></p>}
          {answer.note !== null && <p className="submit-review__answer-note">{answer.note}</p>}
        </div>
      )}
      {ready?.historyFailed === true && (
        <div className="submit-review__notice" data-testid="venue-answer-failed">
          <p>Could not load the venue's note.</p>
          {/* Not while a send or a withdrawal is on its way: that answers for the layout, and a reading begun before it would not. */}
          {rechecking
            ? <ActivityStatus className="submit-review__checking">Loading it again…</ActivityStatus>
            : <button type="button" className="submit-review__retry" onClick={tryAgain} disabled={inFlight}>Try again</button>}
        </div>
      )}
      {(aisleCheckFailed || refusedForAisleCheck) && (
        <div className="submit-review__notice" data-testid="aisle-check-not-saved">
          {/* A refused send is said aloud once, and stays said after the check is saved: the layout has still not gone. */}
          {!refusedForAisleCheck
            ? <p>{AISLE_CHECK_NOT_SAVED}</p>
            : aisleCheckUnsaved
              ? <p key="refused" role="alert">{NOT_SENT_AISLE_CHECK}</p>
              : <p key="saved-since" role="status">{NOT_SENT_AISLE_CHECK_SAVED}</p>}
          {aisleCheckUnsaved && (
            <button type="button" className="submit-review__retry" onClick={handleRetryAisleCheck}
              disabled={retryingAisleCheck || inFlight || timelinePreviewActive} aria-busy={retryingAisleCheck}>
              {retryingAisleCheck && <ActivityIndicator size={16} />}
              {retryingAisleCheck ? "Trying again…" : "Try again"}
            </button>
          )}
        </div>
      )}

      {canSubmit && eligibleHere && (
        <label className="submit-review__notification-choice">
          <input type="checkbox" checked={notifyTeam} disabled={inFlight || timelinePreviewActive}
            onChange={event => { setNotifyTeam(event.target.checked); }} /> Email the venue's reviewers
          <span>Untick to send it for a practice review that emails nobody. Offered only on plans named DEMO ONLY.</span>
        </label>
      )}
      {completion !== null && <span className="submit-review__message" role="status">{completion}</span>}
      {canSubmit && (
        <>
          {nextStep !== undefined && <p className="submit-review__next">{nextStep}</p>}
          <p className="submit-review__line" id={`${disclosureId}-send`}>
            {eligibleHere && !notifyTeam ? PRACTICE_SEND_LINE : SEND_LINE}
          </p>
          <button
            ref={submitButton}
            type="button"
            style={{ ...primaryBtn, opacity: inFlight || retryingAisleCheck || timelinePreviewActive ? 0.6 : 1 }}
            onClick={handleSubmit}
            disabled={inFlight || retryingAisleCheck || timelinePreviewActive}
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
          <p className="submit-review__line" id={`${disclosureId}-withdraw`}>{WITHDRAW_LINE}</p>
          <button
            ref={withdrawButton}
            type="button"
            style={{ ...secondaryBtn, opacity: inFlight || timelinePreviewActive ? 0.6 : 1 }}
            onClick={handleWithdraw}
            disabled={inFlight || timelinePreviewActive}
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
    </section>
  );
}
