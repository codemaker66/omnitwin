import { useEffect, useRef } from "react";
import { create } from "zustand";
import { ApiError } from "../api/client.js";
import { claimTrackedDraft, type DraftClaim } from "../lib/planner-claim.js";
import { trackedClaimSecret } from "../lib/tracked-claim-secret.js";
import { layoutClaimedEventKind } from "../lib/event-kind-record.js";
import { useAuthStore } from "../stores/auth-store.js";
import { captureEditorSession, isCurrentEditorSession, useEditorStore } from "../stores/editor-store.js";

// ---------------------------------------------------------------------------
// Making the open draft the signed-in person's own.
//
// Only a draft this browser created is claimed (release audit
// public-surface-1): a layout opened from someone's shared link stays theirs.
// Two places ask, and share one request: the planner page, whenever a
// signed-in person has their own draft open, and the sign-in dialog, which
// shows the claim happening and offers "Try again".
//
// The page asks because the dialog cannot be relied on (audit
// web-auth-routing-2). Signing in sends the person back to the plan's address,
// or puts the planner inside Clerk's provider, whose access gate stands in for
// the page while access is checked. Either way the dialog is gone before the
// account is known, and the plan used to stay ownerless.
//
// A claim the page asked for that failed is said on the page, in the dialog's
// own words (PlannerClaimNotice), with "Try again" where trying again can
// help. One that failed in passing (no connection, the server's own fault) is
// asked again by itself when the connection comes back or the page is shown
// again, because an unclaimed plan is deleted by the nightly sweep once it
// has stood idle. Only for the person and the layout it was asked for, and
// only while that layout is still open as their unclaimed draft.
// ---------------------------------------------------------------------------

// Claim is not idempotent. Share its result across StrictMode effect replay,
// the page and the dialog, and dismissal/reopening; server settlement belongs
// to this editor/account session.
const pendingClaims = new Map<string, Promise<DraftClaim>>();

/**
 * Claims the open draft for the signed-in person and, once it is theirs,
 * saves it through their account. Resolves "not-created-here", with nothing
 * sent, for a draft this browser did not create; rejects with the server's
 * error when the claim is refused or does not arrive.
 */
export function claimOpenDraft(configId: string, userId: string | null): Promise<DraftClaim> {
  const session = captureEditorSession();
  const key = JSON.stringify([configId, session.generation, userId]);
  const pending = pendingClaims.get(key);
  if (pending !== undefined) return pending;
  const request = claimTrackedDraft(configId, userId).then((outcome) => {
    const auth = useAuthStore.getState();
    if (outcome !== "claimed" || !isCurrentEditorSession(session) || !auth.isAuthenticated || (auth.user?.id ?? null) !== userId) return outcome;
    useEditorStore.setState({ isPublicPreview: false });
    // The event's answer, given while it was a guest's draft, now belongs with the layout (T-674).
    layoutClaimedEventKind(configId);
    void useEditorStore.getState().saveToServer(true);
    return outcome;
  }).finally(() => { pendingClaims.delete(key); });
  pendingClaims.set(key, request);
  return request;
}

/** What a failed claim tells the person, and whether trying again can help. */
export interface ClaimProblem {
  readonly message: string;
  readonly retryable: boolean;
}

export const NOT_CREATED_HERE: ClaimProblem = {
  message: "This layout was started in another browser, so it can’t be added to your account from here. It is still open as a preview.",
  retryable: false,
};

/** The sign-in dialog's words for a failed claim, shared with the page's notice. */
export function claimProblemFor(error: unknown): ClaimProblem {
  if (error instanceof ApiError && error.code === "NOT_PLAN_CREATOR") return NOT_CREATED_HERE;
  // Already claimed, and not by this person (lib/planner-claim.ts reads whose
  // it is): their preview can no longer be saved, and asking again cannot help.
  if (error instanceof ApiError && error.code === "ALREADY_CLAIMED") {
    return { message: "This layout is already on another account, so it can’t be added to yours.", retryable: false };
  }
  if (error instanceof ApiError && error.code === "CONFIGURATION_IN_VENUE_WORK") {
    return { message: "The venue is already using this layout for an event, so it stays with the venue. It is still open as a preview.", retryable: false };
  }
  return { message: "Couldn't add this layout to your account. Your preview is still available.", retryable: true };
}

/** A failure that says nothing of the plan: no answer at all, an ended
 *  session, or the server's own fault. Asked again by itself. */
function failedInPassing(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.status === 0 || error.status === 401 || error.status === 408 || error.status === 429 || error.status >= 500;
}

/** The page's claim that did not go through, for the layout and the person it was for. */
export interface ClaimTrouble {
  readonly configId: string;
  readonly userId: string | null;
  readonly problem: ClaimProblem;
  readonly inPassing: boolean;
}

interface ClaimTroubleState {
  readonly trouble: ClaimTrouble | null;
  /** A claim the page asked for is on its way. */
  readonly trying: boolean;
  /** A claim asked for again waits for the page to allow it (its own gate,
   *  or a save under way), and goes then. */
  readonly waiting: boolean;
  /** The page's own gate for its claim (usePlannerDraftClaim's
   *  `openAtAddress`): asking again waits whenever the page would not ask. */
  readonly gateOpen: boolean;
}

/** The page's failed claim, for the notice that says it. */
export const usePlannerClaimTrouble = create<ClaimTroubleState>(() => ({ trouble: null, trying: false, waiting: false, gateOpen: false }));

function clearTrouble(): void {
  usePlannerClaimTrouble.setState({ trouble: null, trying: false, waiting: false });
}

/** Whether the trouble's layout is still open as the same person's own
 *  unclaimed draft, and whether the page would ask for it now: its own gate
 *  open and no public save under way on it. */
function standingOf(trouble: ClaimTrouble): "ask" | "wait" | "gone" {
  const auth = useAuthStore.getState();
  const editor = useEditorStore.getState();
  if (!auth.isAuthenticated || (auth.user?.id ?? null) !== trouble.userId) return "gone";
  if (editor.configId !== trouble.configId || !editor.isPublicPreview || trackedClaimSecret(trouble.configId) === null) return "gone";
  if (!usePlannerClaimTrouble.getState().gateOpen) return "wait";
  return editor.isSaving ? "wait" : "ask";
}

/** Asks for the claim, and keeps what came of it for the notice. */
function askForClaim(configId: string, userId: string | null): void {
  usePlannerClaimTrouble.setState({ trying: true, waiting: false });
  claimOpenDraft(configId, userId).then(() => {
    const { trouble } = usePlannerClaimTrouble.getState();
    if (trouble === null || (trouble.configId === configId && trouble.userId === userId)) clearTrouble();
  }, (error: unknown) => {
    const auth = useAuthStore.getState();
    const editor = useEditorStore.getState();
    // The person or the layout moved on while it was asked: nothing to say.
    if ((auth.user?.id ?? null) !== userId || editor.configId !== configId || !editor.isPublicPreview) {
      clearTrouble();
      return;
    }
    usePlannerClaimTrouble.setState({
      trouble: { configId, userId, problem: claimProblemFor(error), inPassing: failedInPassing(error) },
      trying: false,
    });
  });
}

/**
 * Asks again for the page's failed claim: on "Try again", or by itself
 * (`onlyInPassing`) when the connection is back or the page is shown again.
 * Nothing is asked while a claim is on its way, for another person or
 * layout, or for a plan that is no longer their unclaimed draft. While the
 * page would not ask (its gate shut, or a save under way) it waits, and
 * usePlannerDraftClaim asks as soon as the page would.
 */
export function retryPlannerClaim(onlyInPassing: boolean): void {
  const { trouble, trying } = usePlannerClaimTrouble.getState();
  if (trouble === null || trying || !trouble.problem.retryable || (onlyInPassing && !trouble.inPassing)) return;
  const standing = standingOf(trouble);
  if (standing === "gone") clearTrouble();
  else if (standing === "wait") usePlannerClaimTrouble.setState({ waiting: true });
  else askForClaim(trouble.configId, trouble.userId);
}

/**
 * On the planner page: a signed-in person's own draft, open at its address,
 * becomes theirs. `openAtAddress` is false while the page is still starting a
 * plan: it claims a new plan itself, before it navigates to it.
 *
 * Asked once each time the page opens the draft for the person. A claim that
 * is refused or does not arrive leaves a public preview, which still opens
 * and saves as one (stores/editor-store.ts, usesSignedInRoutes), and is said
 * on the page (PlannerClaimNotice); one that failed in passing is asked again
 * when the connection comes back or the page is shown again.
 */
export function usePlannerDraftClaim(openAtAddress: boolean): void {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const userId = useAuthStore((state) => state.user?.id ?? null);
  const configId = useEditorStore((state) => state.configId);
  const isPublicPreview = useEditorStore((state) => state.isPublicPreview);
  // A save under way went through the public route: it lands first, or the
  // claim would close that route under it.
  const isSaving = useEditorStore((state) => state.isSaving);
  const asked = useRef<string | null>(null);
  const waiting = usePlannerClaimTrouble((state) => state.waiting);

  // The page's own gate, where asking again reads it: Try again waits exactly
  // when the page's own claim would.
  useEffect(() => {
    usePlannerClaimTrouble.setState({ gateOpen: openAtAddress });
  }, [openAtAddress]);

  // A claim asked for again while the page would not ask goes once it would.
  useEffect(() => {
    if (waiting && openAtAddress && !isSaving) retryPlannerClaim(false);
  }, [waiting, openAtAddress, isSaving]);

  useEffect(() => {
    if (!openAtAddress || !isAuthenticated || configId === null || !isPublicPreview || isSaving) return;
    const key = JSON.stringify([configId, userId]);
    if (asked.current === key || trackedClaimSecret(configId) === null) return;
    asked.current = key;
    askForClaim(configId, userId);
  }, [openAtAddress, isAuthenticated, userId, configId, isPublicPreview, isSaving]);

  // A failure stands only for the person and the layout it was for, while
  // that layout is still their unclaimed draft (the dialog's Try again may
  // have claimed it since).
  useEffect(() => {
    const { trouble } = usePlannerClaimTrouble.getState();
    if (trouble === null) return;
    if (trouble.configId !== configId || trouble.userId !== userId || !isAuthenticated || !isPublicPreview) clearTrouble();
  }, [configId, userId, isAuthenticated, isPublicPreview]);

  useEffect(() => {
    if (!openAtAddress) return undefined;
    const again = (): void => {
      if (document.visibilityState === "hidden") return;
      retryPlannerClaim(true);
    };
    window.addEventListener("online", again);
    window.addEventListener("pageshow", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("online", again);
      window.removeEventListener("pageshow", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [openAtAddress]);

  // The page that asked is gone, and with it what its notice would say.
  useEffect(() => () => {
    clearTrouble();
    usePlannerClaimTrouble.setState({ gateOpen: false });
  }, []);
}
