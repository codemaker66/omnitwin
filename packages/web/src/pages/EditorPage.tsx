import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams, useNavigate, useSearchParams } from "react-router-dom";
import { ArrivalArtwork } from "../components/shared/RouteArrival.js";
import {
  readRememberedArrivalRoom,
  rememberArrivalRoom,
  resolveArrivalMedia,
} from "../components/shared/arrival-media.js";
import { PlannerThreshold } from "../components/editor/PlannerThreshold.js";
import { PlannerBehindCurtain } from "../components/editor/PlannerBehindCurtain.js";
import { isTradesHallVenueSlug } from "../lib/trades-hall-slugs.js";
import { ArrivalCurtainLift } from "../components/shared/ArrivalCurtainLift.js";
import {
  PlannerSuspenseUnderlay,
  useHasOuterPlannerArrivalHost,
} from "../components/editor/PlannerArrivalShell.js";
import { usePlannerArrivalStore } from "../stores/planner-arrival-store.js";
import { closeLayout, forgetLayoutChangeAttempt, handOffPublicConfiguration, prefetchPlannerSpace, saveBeforeLayoutChange, useEditorStore } from "../stores/editor-store.js";
import { useAuthStore } from "../stores/auth-store.js";
import { useCockpitStore } from "../stores/cockpit-store.js";
import { useLayoutTimelinePreviewStore } from "../stores/layout-timeline-preview-store.js";
import { isLayoutTimelineMutationLocked } from "../lib/layout-timeline-preview-lock.js";
import { CONFIG_LOCKED_CODE, OPEN_THERE, lockedLayoutLine, savedInStudioLine } from "../lib/editor-save-status.js";
import { NOTE_HELD_CODE, PLAN_FORMAT_NEWER_CODE, pieceNamedForRefusedSave, refusedOverHeldNote } from "../lib/guest-plan-notes.js";
import { studioPlanAddress } from "../lib/studio-open.js";
import { isSettledHere, knownFirst, settleHere, studioStart, type StudioStart } from "../lib/studio-start.js";
import { LeadToStudio, PLANNER_STUCK } from "../components/editor/LeadToStudio.js";
import { hasKeptMarkup } from "../components/MarkupPersistence.js";
import { anonymousPlannerDraftKey, signedInPlannerDraftKey } from "../lib/planner-draft-storage.js";
import { BACK_INSIDE_LINE, PLACEMENT_OUT_OF_BOUNDS_CODE, endedOnce, outsideRoomLine, piecesOutsideRoom } from "../lib/outside-room-refusal.js";
import { useSelectionStore } from "../stores/selection-store.js";
import { SaveSendPanel } from "../components/editor/SaveSendPanel.js";
import { MobilePlannerTopBar } from "../components/editor/MobilePlannerTopBar.js";
import { EventLinkedPlannerBootstrap } from "../components/editor/EventLinkedPlannerBootstrap.js";
import { SubmitForReviewPanel } from "../components/editor/SubmitForReviewPanel.js";
import { PlannerLeavingNotes } from "../components/editor/PlannerLeavingNotes.js";
import { PlannerClaimNotice } from "../components/editor/PlannerClaimNotice.js";
import { useRemovalReceipts } from "../components/editor/use-removal-receipts.js";
import { SaveClashNotice } from "../components/editor/SaveClashNotice.js";
import { EditorBridge } from "../components/editor/EditorBridge.js";
import { LayoutLiveLayer } from "../components/editor/LayoutLiveLayer.js";
import { PlannerCockpit } from "../components/editor/cockpit/PlannerCockpit.js";
import { EventKindPicker } from "../components/editor/event-kind/EventKindPicker.js";
import { ObjectNotePanel } from "../components/editor/ObjectNotePanel.js";
import { EventDetailsSheet } from "../components/editor/EventDetailsSheet.js";
import { TruthModeIndicator } from "../components/truth/TruthModeIndicator.js";
import { FloatingWidgetFrame } from "../components/shared/FloatingWidgetFrame.js";
import { BlueprintPage } from "./BlueprintPage.js";
import { usePlannerRoomDimensions } from "../hooks/use-planner-room-dimensions.js";
import {
  buildPlannerTruthSummary,
  isTruthModeUiEnabled,
} from "../lib/truth-mode-summary.js";
import { getConfig, getPublicConfig, type Configuration } from "../api/configurations.js";
import { claimTrackedDraft } from "../lib/planner-claim.js";
import { layoutClaimedEventKind } from "../lib/event-kind-record.js";
import { usePlannerDraftClaim } from "../hooks/use-planner-draft-claim.js";
import { useIsCoarsePointer, useIsNarrowViewport } from "../hooks/use-media-query.js";
import { prefetchPlannerVenue } from "../hooks/use-planner-venue-identity.js";
import { usePlannerToolKeys } from "../lib/planner-keymap.js";
import { plannerChromeRequested, setMountedPlannerChrome } from "../lib/planner-chrome-flag.js";
import { registerReplayBridge } from "../lib/action-log-replay-bridge.js";
import {
  resolvePlannerVenue,
  type PlannerVenueAccessUser,
} from "../lib/planner-venue-resolution.js";
import * as spacesApi from "../api/spaces.js";
import { recordPlannerArrivalChoice } from "../lib/planner-room-arrival.js";
import { roomSwitchFrom, takeRoomSwitchApproval } from "../lib/planner-room-switch.js";
import { choosePlannerRoom, PLANNER_DEFAULT_SPACE_SLUG } from "../lib/planner-default-room.js";
import { authRouteWithReturnTo } from "../lib/auth-return.js";
import { CLIENT_SIDE_ROLES, hasRole } from "../lib/role-capabilities.js";
import { PlannerWorkContext, type PlannerWork } from "../components/scene/planner-work.js";
import "../components/editor/MobilePlannerChrome.css";
import "../components/editor/SaveErrorToast.css";
const TRACKED_CONFIGS_KEY = "omnitwin_my_configs";
const MAX_REUSABLE_CONFIG_PROBES = 5;
/** How long an empty plan of one's own is offered again before a fresh one. */
const OWN_EMPTY_PLAN_REUSE_MS = 7 * 24 * 60 * 60_000;
/**
 * The most plans the start-up asks for while one mounted page stays at one
 * history entry (an address that names no layout); a page mounted again, or an
 * entry given a new key in place, counts from nothing. Asking again there takes
 * the account, its role or its venue changing in place while a plan's request
 * is out (a sign-in itself mounts the page again): two. A start-up that would
 * ask for a third shows that the planner could not open.
 */
const MAX_PLAN_REQUESTS_PER_STAY = 2;

/** The key of a history entry the router did not write itself (the document's
 *  first entry, a move to a fragment). Unlike the keys it writes, it recurs. */
const ROUTER_UNWRITTEN_KEY = "default";

/**
 * The plan a start-up opened, by the key of each history entry (an address that
 * names no layout) where the page showed it as its own: the entry the start-up
 * ran at, and every other such entry the page was at while it still showed it,
 * by any route (a rewrite in place, the same address asked for again). The
 * page can be mounted again at that entry, or come back to it, before or after
 * it moved to the plan's own address: an access check stood in for it, Back
 * and Forward, a layout opened by its own address in between. It then leaves
 * whatever layout is open there as it leaves any layout it did not open itself,
 * and its start-up opens that plan again by its address instead of asking for
 * another. At an entry the router did not write (ROUTER_UNWRITTEN_KEY), whose
 * key recurs, it does so only when the page has just left that very plan at
 * that entry, so a plan noted under the recurring key is never opened for a
 * different entry. The plan is noted with the account it was opened for: one
 * opened for a signed-in account opens again only for that account (signed
 * out in another tab, the page asks for a plan of its own), and a guest's
 * opens again for whoever is signed in by then, claimed first. Kept for the
 * document's life, one per entry noted.
 */
const planStartedAtEntry = new Map<string, { readonly configId: string; readonly account: string | null }>();

/**
 * The layout whose leaving was cut short before its answer came (the person
 * went Back during the wait, or the page arrived somewhere else), until that
 * answer comes or a newer leaving of the same layout starts. The answer can
 * note the layout's work as kept on this device while the layout stays open; a
 * cut-short leaving then takes that note back, unless a newer leaving waits on
 * the same answer, which closes the layout and needs the note. A load of
 * another layout is a newer leaving too: it waits on the same answer and
 * carries the note onto the layout it opens.
 */
let leavingCutShort: string | null = null;

/** A cut-short leaving's answer has come: a note it left about a layout still
 *  open goes, as when a load opens the layout a note names (a refused clear's
 *  sentence stands until it is dismissed). It stays while a load is in flight:
 *  that load is leaving the layout, and the note is for the layout it opens.
 *  The store forgets the answer with the note: the next leaving of the layout
 *  tries the save again and makes the note afresh. */
function forgetNoteOfCutShortLeaving(configId: string): void {
  if (leavingCutShort !== configId) return;
  leavingCutShort = null;
  const { configId: open, leftBehind: note } = useEditorStore.getState();
  if (open !== configId || note?.configId !== configId || note.kept === null || useEditorStore.getState().isLoading) return;
  forgetLayoutChangeAttempt();
  useEditorStore.setState({ leftBehind: note.notRemoved === undefined ? null : { ...note, kept: null, savesOnReturn: false } });
}

interface TrackedPlannerConfig {
  readonly configId: string;
  readonly createdAt: string;
  /** Present on drafts this browser created since migration 0102. */
  readonly claimSecret?: unknown;
}

type PlannerBootstrapBlocker =
  | { readonly kind: "network" }
  | { readonly kind: "empty" }
  | { readonly kind: "not_found"; readonly requestedSlug: string }
  | { readonly kind: "forbidden"; readonly requestedSlug: string; readonly venueName: string };

interface PlannerBootstrapBlockerCopy {
  readonly title: string;
  readonly body: string | null;
  readonly action: string;
}

function plannerBootstrapBlockerCopy(blocker: PlannerBootstrapBlocker): PlannerBootstrapBlockerCopy {
  switch (blocker.kind) {
    case "empty":
      return {
        title: "No venues are available",
        body: null,
        action: "Retry",
      };
    case "not_found":
      return {
        title: "Venue not found",
        body: `"${blocker.requestedSlug}" is unavailable.`,
        action: "Open main planner",
      };
    case "forbidden":
      return {
        title: "Planner unavailable for this venue",
        body: `Ask an administrator for access to ${blocker.venueName}.`,
        action: "Open main planner",
      };
    case "network":
      return {
        title: "Couldn\u2019t open the planner",
        body: null,
        action: "Retry",
      };
  }
}

function isTrackedPlannerConfig(value: unknown): value is TrackedPlannerConfig {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate["configId"] === "string"
    && typeof candidate["createdAt"] === "string";
}

interface ReuseCandidate {
  readonly configId: string;
  /** This browser holds the draft's claim secret: an unclaimed draft of its own. */
  readonly claimable: boolean;
}

/** The drafts this browser made, newest first. */
function readReuseCandidates(): readonly ReuseCandidate[] {
  if (typeof window === "undefined") return [];
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(TRACKED_CONFIGS_KEY);
  } catch {
    return [];
  }
  if (raw === null) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  return parsed
    .filter(isTrackedPlannerConfig)
    .slice(-MAX_REUSABLE_CONFIG_PROBES)
    .reverse()
    .map((entry) => ({ configId: entry.configId, claimable: typeof entry.claimSecret === "string" }));
}

/** A draft the bootstrap can open instead of making another: a public draft
 *  (claimed first when a signed-in person opens it), or an empty plan the
 *  signed-in person already owns. */
type ReusableDraft =
  | { readonly kind: "public"; readonly config: Configuration }
  | { readonly kind: "own"; readonly config: Configuration };

/**
 * Look up every tracked draft at once. A lookup needs only the local list,
 * not the venue or room it must match, so the bootstrap starts them all
 * beside those requests instead of one after another at the end.
 *
 * A signed-in person's claimed drafts are private, so the public read cannot
 * see them; those are read as theirs (planner-qol A-X3). Without that, every
 * visit to /plan made and claimed another empty plan, filling their list.
 */
function probeReusableDrafts(signal: AbortSignal, signedIn: boolean): readonly Promise<ReusableDraft | null>[] {
  return readReuseCandidates().map((candidate) =>
    // Ignore stale, unreachable or someone else's entries.
    signedIn && !candidate.claimable
      ? getConfig(candidate.configId).then((config): ReusableDraft => ({ kind: "own", config })).catch(() => null)
      : getPublicConfig(candidate.configId, signal).then((config): ReusableDraft => ({ kind: "public", config })).catch(() => null));
}

/** The newest tracked draft that may open for this room and person: answers
 *  are read in the list's order. An owned plan is offered again only while it
 *  is empty and recent; one with pieces stays in the person's list. */
async function findReusableDraft(
  probes: readonly Promise<ReusableDraft | null>[],
  spaceId: string,
  viewerId: string | null,
  isCurrent: () => boolean,
): Promise<ReusableDraft | null> {
  for (const probe of probes) {
    if (!isCurrent()) return null;
    const draft = await probe;
    if (!isCurrent()) return null;
    if (draft === null || draft.config.spaceId !== spaceId) continue;
    if (draft.kind === "public" && draft.config.isPublicPreview) return draft;
    if (draft.kind === "own" && isOwnEmptyRecentPlan(draft.config, viewerId)) return draft;
  }
  return null;
}

function isOwnEmptyRecentPlan(config: Configuration, viewerId: string | null): boolean {
  if (viewerId === null || config.userId !== viewerId || config.isPublicPreview) return false;
  if ((config.objects ?? []).length > 0 || config.updatedAt === undefined) return false;
  return Date.now() - Date.parse(config.updatedAt) < OWN_EMPTY_PLAN_REUSE_MS;
}

/** Changes to a layout that were not sent: only this device holds them. */
function holdsUnsentChanges(configId: string, viewerId: string | null): boolean {
  try {
    return window.localStorage.getItem(anonymousPlannerDraftKey(configId)) !== null
      || (viewerId !== null && window.localStorage.getItem(signedInPlannerDraftKey(viewerId, configId)) !== null);
  } catch {
    return false;
  }
}

/** Work in a layout that this planner has, and until when somebody was at it. What only this device holds has no other way back to it, so it counts as the last. */
interface WorkHere {
  readonly draft: ReusableDraft;
  readonly until: number;
}

/**
 * The newest tracked draft of this room with something in it that somebody would miss: furniture, event details, a drawing
 * on the floor, or changes that were not sent. It goes on here, and one with nothing in it that was begun later does not
 * hide it. An owned plan counts only for what this device alone holds: with the rest it stands in the person's own list.
 */
async function findWorkHere(
  probes: readonly Promise<ReusableDraft | null>[],
  spaceId: string,
  viewerId: string | null,
  isCurrent: () => boolean,
): Promise<WorkHere | null> {
  for (const probe of probes) {
    const draft = await probe;
    if (!isCurrent()) return null;
    if (draft === null || draft.config.spaceId !== spaceId) continue;
    const { config } = draft;
    const mayOpen = draft.kind === "public" ? config.isPublicPreview : viewerId !== null && config.userId === viewerId && !config.isPublicPreview;
    if (!mayOpen) continue;
    if (holdsUnsentChanges(config.id, viewerId) || (hasKeptMarkup(config.id) && (draft.kind === "public" || isOwnEmptyRecentPlan(config, viewerId)))) {
      return { draft, until: Number.POSITIVE_INFINITY };
    }
    const hasDetails = typeof config.metadata === "object" && config.metadata !== null && "instructions" in config.metadata;
    if (draft.kind === "public" && ((config.objects ?? []).length > 0 || hasDetails)) {
      return { draft, until: config.updatedAt === undefined ? Number.POSITIVE_INFINITY : Date.parse(config.updatedAt) };
    }
  }
  return null;
}

/** The options an address carries onto a layout's own address: all but the request for a new plan. */
function layoutAddressSearch(carriedSearch: string): string {
  const carried = new URLSearchParams(carriedSearch);
  carried.delete("new");
  const search = carried.toString();
  return search.length === 0 ? "" : `?${search}`;
}

/** Makes a draft this browser created the signed-in person's own, with the
 *  claim secret it was given (release audit, batch C). False, with the draft
 *  left a public draft, when this browser holds no secret for it or the claim
 *  is refused or does not arrive. */
async function claimOwnDraft(configId: string): Promise<boolean> {
  try {
    return await claimTrackedDraft(configId) === "claimed";
  } catch {
    return false;
  }
}

/** How long a link's failed read waits for the sign-in to settle before it is
 *  said. The sign-in decides whether the link is read again, but one that never
 *  settles must not leave the page loading for good. */
const SIGN_IN_WAIT_MS = 8000;

/** True once `waiting` has stayed true for `ms`. */
function useOverdue(waiting: boolean, ms: number): boolean {
  const [overdue, setOverdue] = useState(false);
  useEffect(() => {
    if (!waiting) {
      setOverdue(false);
      return;
    }
    const timer = setTimeout(() => { setOverdue(true); }, ms);
    return () => { clearTimeout(timer); };
  }, [waiting, ms]);
  return overdue;
}

// ---------------------------------------------------------------------------
// EditorPage — public 3D editor with space picker + save/send flow
// ---------------------------------------------------------------------------

export function EditorPage(): React.ReactElement {
  // Config ID resolution via URL params only. Previously used useLoaderData
  // for loader-backed routes, but React Router v7 surfaces "Internal Server
  // Error" when useLoaderData is called from a component mounted on a route
  // without a loader (e.g. /plan itself). The /:username/:slug route that
  // needed the loader is future work — no accounts have named URLs yet so
  // nothing real is lost.
  const params = useParams<{ configId?: string; code?: string; venueSlug?: string }>();
  const urlConfigId = params.configId ?? params.code;
  const routeVenueSlug = params.venueSlug;
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const requestedEventId = searchParams.get("eventId");
  const carriedSearch = searchParams.toString();
  // "Start a new plan" asks for a fresh plan, never a reused one (A-X3).
  const startNew = searchParams.get("new") === "1";
  const navigate = useNavigate();
  const storeConfigId = useEditorStore((s) => s.configId);
  const isLoading = useEditorStore((s) => s.isLoading);
  const failedRead = useEditorStore((s) => s.failedRead);
  const failedReload = useEditorStore((s) => s.failedReload);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const authLoading = useAuthStore((s) => s.isLoading);
  const authRole = useAuthStore((s) => s.user?.role ?? null);
  const authUserId = useAuthStore((s) => s.user?.id ?? null);
  const authVenueId = useAuthStore((s) => s.user?.venueId ?? null);
  const [autoCreateBlocker, setAutoCreateBlocker] = useState<PlannerBootstrapBlocker | null>(null);
  // Trades Hall Studio has the plan that this entry of the page's history asks for, or may have it.
  const [studioLead, setStudioLead] = useState<{ readonly entry: string; readonly ask: StudioStart["ask"] } | null>(null);
  // Somebody whose plan can't be opened there now goes on here: the start-up runs once more.
  const [startsAgain, setStartsAgain] = useState(0);
  // Name of the space the bootstrap has ACTUALLY resolved (from the venue's
  // own space list). The loading heading stays generic until this is known —
  // it must never claim a room the fallback chain might not open.
  const [openingRoomName, setOpeningRoomName] = useState<string | null>(null);
  const [openingSpaceSlug, setOpeningSpaceSlug] = useState<string | null>(null);
  const [openingIsTradesHall, setOpeningIsTradesHall] = useState<boolean | null>(null);
  const autoCreateAttemptedFor = useRef<string | null>(null);
  const hasOuterArrivalHost = useHasOuterPlannerArrivalHost();
  // When mounted outside router.tsx's PlannerArrivalShell (e.g. isolated unit
  // tests), EditorPage owns its own single persistent arrival session. Inside
  // PlannerArrivalShell, the outer layout owns the session across `/plan` ->
  // `/plan/:code` transitions so `<PlannerThreshold />` and its `<video>` never
  // unmount or restart.
  useLayoutEffect(() => {
    if (hasOuterArrivalHost) return undefined;
    const remembered = urlConfigId !== undefined ? readRememberedArrivalRoom(urlConfigId) : null;
    usePlannerArrivalStore.getState().beginArrival({
      stage: urlConfigId !== undefined ? "layout" : "bootstrap",
      roomSlug: searchParams.get("space") ?? remembered?.roomSlug ?? null,
      roomName: remembered?.roomName ?? null,
      venueName: remembered?.venueName ?? null,
      isTradesHall: remembered?.isTradesHall ?? null,
    });
    return () => {
      usePlannerArrivalStore.getState().reset();
      if (typeof document !== "undefined") {
        delete document.documentElement.dataset["routeBoot"];
      }
    };
    // Start one session per standalone EditorPage mount; route query changes update in place.
  }, [hasOuterArrivalHost]);
  const venueAccessUser = useMemo<PlannerVenueAccessUser | null>(() => {
    if (!isAuthenticated || authRole === null) return null;
    return { role: authRole, venueId: authVenueId };
  }, [authRole, authVenueId, isAuthenticated]);
  const wantedSpaceSlug = searchParams.get("space") ?? PLANNER_DEFAULT_SPACE_SLUG;
  // A read's failure stands for this page only while the page is at that
  // plan's address. The store keeps the newest failure whatever the page has
  // moved to since, and, apart from it, the open layout's own failed reload:
  // another plan's read failing in between leaves that one standing, or the
  // page would show the layout as a planner on a document nothing had read
  // (T-837).
  const failedHere = failedRead !== null && failedRead.configId === urlConfigId ? failedRead
    : failedReload !== null && failedReload.configId === urlConfigId && urlConfigId === storeConfigId ? failedReload
      : null;
  // The address's plan this visit has begun to read. For a plan that is not
  // the open layout, a failure on record before then is an earlier visit's,
  // and is not shown.
  const [readBegun, setReadBegun] = useState<string | null>(null);
  const signInOverdue = useOverdue(authLoading, SIGN_IN_WAIT_MS);
  // The open layout's own reload failed, and the person has signed in, or
  // out, since that read was made: it is made again as they are now. A plain
  // return to the address reads nothing, nor does one signed-in account taking
  // another's place: those wait for Try again.
  const reloadDueAsSomeoneElse = urlConfigId !== undefined && urlConfigId === storeConfigId
    && failedHere !== null && !authLoading && failedHere.signedIn !== isAuthenticated;
  // The address's plan is still to open: this visit has not read it yet, or it
  // is being read, or its read failed before it was known who is signed in
  // (someone signed in then has it read again their way, and the wait to know
  // has an end), or the open layout's failed reload is due again, as above.
  const requestedConfigIsPending = urlConfigId !== undefined && (reloadDueAsSomeoneElse
    || (urlConfigId !== storeConfigId
      && (readBegun !== urlConfigId || failedHere === null || (authLoading && !signInOverdue) || failedHere.signedIn !== isAuthenticated)));
  // Try again was pressed on the screen below, for the plan named here. It
  // takes the screen away with the button the keyboard was on. If that plan's
  // screen comes back, the keyboard goes to its heading. Once anything else
  // shows, the mark is spent.
  const triedAgain = useRef<string | null>(null);
  useEffect(() => {
    if (failedHere === null && !isLoading && !requestedConfigIsPending) triedAgain.current = null;
  }, [failedHere, isLoading, requestedConfigIsPending]);
  const bootstrapContextKey = JSON.stringify([urlConfigId, routeVenueSlug, carriedSearch,
    authLoading, isAuthenticated, authUserId, authRole, authVenueId]);
  const bootstrapContext = useRef(bootstrapContextKey);
  const bootstrapMounted = useRef(false);
  useLayoutEffect(() => { bootstrapContext.current = bootstrapContextKey; }, [bootstrapContextKey]);
  useEffect(() => {
    bootstrapMounted.current = true;
    return () => { bootstrapMounted.current = false; };
  }, []);

  // Load config from URL on mount. The first load uses the current
  // isAuthenticated value (false before Clerk resolves). For public configs
  // this succeeds immediately. For private/claimed configs the public path
  // may 404 — when auth later resolves and isAuthenticated flips to true,
  // the effect re-fires because storeConfigId is still null (set() is not
  // called on error), retrying via the authenticated endpoint.
  // The open layout is read again only when its failed reload is due again
  // (above); the read clears the failure as it starts, so it is asked for
  // once.
  useEffect(() => {
    if (urlConfigId === undefined || (urlConfigId === storeConfigId && !reloadDueAsSomeoneElse)) return;
    void useEditorStore.getState().loadConfiguration(urlConfigId, isAuthenticated);
    setReadBegun(urlConfigId);
    return () => { setReadBegun(null); };
  }, [urlConfigId, storeConfigId, isAuthenticated, reloadDueAsSomeoneElse]);

  // A signed-in person's own draft, open at its address, becomes theirs. The
  // page asks, not only the sign-in dialog: signing in sends the person back
  // here or remounts this page inside Clerk's provider, and either way the
  // dialog is gone before the account is known (audit web-auth-routing-2).
  // A plan still being started below is claimed there, before it has an address.
  // One whose reload failed is not claimed while that stands, nor while it is
  // being read: the claim saves the open document as theirs, and until the
  // plan has been read again that is the document the reload went back to.
  usePlannerDraftClaim(urlConfigId !== undefined && urlConfigId === storeConfigId && failedHere === null && !isLoading);

  // A guest plan opened before the sign-in resolved was read the public way,
  // without its notes, and saves that way. Once the person is known, the store
  // reads it again through the signed-in routes if those answer them, and only
  // when nothing waits to be saved (delta review of #388, B2).
  const openReadWithoutNotes = useEditorStore((s) => s.isPublicPreview && !s.notesIncluded);
  const nothingWaitsToSave = useEditorStore((s) => !s.isDirty && !s.isSaving && s.saveConflict === null);
  useEffect(() => {
    if (!isAuthenticated || storeConfigId === null || !openReadWithoutNotes || !nothingWaitsToSave) return;
    void useEditorStore.getState().readAgainForSignedInRoutes();
  }, [isAuthenticated, authUserId, authRole, authVenueId, storeConfigId, openReadWithoutNotes, nothingWaitsToSave]);

  // The layout this page's own start-up (below) opened at the address it is
  // still on, an address that names no layout; forgotten once one does.
  const openedHere = useRef<string | null>(null);
  useEffect(() => {
    if (urlConfigId !== undefined || requestedEventId !== null) openedHere.current = null;
  }, [requestedEventId, urlConfigId]);
  // Whether the address asks the planner to open a layout (it names no layout
  // and no event), and the history entry the page is at, for the start-up,
  // which outlives renders.
  const opensLayout = urlConfigId === undefined && requestedEventId === null;
  const pageEntry = useRef(location.key);
  useLayoutEffect(() => { pageEntry.current = location.key; }, [location.key]);
  // The layout the page last left (below), and the entry it left it at.
  const leftAt = useRef<{ readonly entry: string; readonly configId: string } | null>(null);
  // Plans the start-up has asked for since the page arrived at this entry.
  const planRequestsThisStay = useRef(0);
  useEffect(() => { planRequestsThisStay.current = 0; }, [location.key]);

  // An address that names no layout and no event asks the planner to open one:
  // /plan, "Start a new plan" (?new=1), a room (?space=), a venue's planner and
  // the slate's room switch (QoL D-X3). The start-up below opens one only when
  // none is open, so a layout still open in this page from an earlier visit
  // stayed on screen under that address, and what the person changed there,
  // believing it new, was saved into it. Such an address therefore shows only
  // the layout its own start-up opened there: any other, and the one a room
  // switch names, is left first, and the start-up then runs. Leaving is the
  // room switch's own: the slate settled the layout's work before navigating
  // and approves that navigation once; any other arrival gives the work its
  // chance to save first. The layout closes once its work is saved or kept on
  // this device (the note about anything left behind survives). Work that
  // could be neither is never dropped unasked: the layout stays open, at the
  // address that names it. In the page that ran the start-up, the ref is
  // current for every render that shows the start-up's layout: it is written as
  // the store opens that layout, before the page renders it (see the start-up).
  // A page mounted again at that entry starts with the ref empty, so it leaves
  // that layout too, and its start-up then opens it again by its address
  // (planStartedAtEntry) rather than asking for another.
  const roomSwitch = roomSwitchFrom(location.state);
  const switchLeaves = roomSwitch?.leavingLayout ?? null;
  const roomSwitchApproval = roomSwitch?.approval ?? "";
  const leavingLayout = opensLayout && storeConfigId !== null
    && (storeConfigId !== openedHere.current || storeConfigId === switchLeaves)
    ? storeConfigId
    : null;
  const leftLayoutSearch = layoutAddressSearch(carriedSearch);
  const entryKey = location.key;
  useEffect(() => {
    if (leavingLayout === null) return;
    const leave = (): void => {
      leftAt.current = { entry: entryKey, configId: leavingLayout };
      closeLayout();
    };
    if (leavingLayout === switchLeaves && takeRoomSwitchApproval({ leavingLayout, approval: roomSwitchApproval })) {
      leave();
      return;
    }
    // A newer leaving of this layout waits on the same answer: it, not one cut
    // short before it, decides what becomes of that answer's note.
    if (leavingCutShort === leavingLayout) leavingCutShort = null;
    let cancelled = false;
    let answered = false;
    void saveBeforeLayoutChange().then((outcome) => {
      answered = true;
      if (cancelled) {
        forgetNoteOfCutShortLeaving(leavingLayout);
        return;
      }
      if (useEditorStore.getState().configId !== leavingLayout) return;
      switch (outcome) {
        // A refused clear's sentence, like kept work, goes in the note the next layout shows.
        case "saved":
        case "clear-refused":
        case "kept":
          leave();
          return;
        case "not-kept":
          // A load error still in the store is another layout's (its address
          // asked for that one); at its own address this layout shows, or the
          // screen for its own failed reload.
          if (useEditorStore.getState().error !== null) useEditorStore.setState({ error: null });
          void navigate({ pathname: `/plan/${leavingLayout}`, search: leftLayoutSearch }, { replace: true });
          return;
        default: {
          const exhausted: never = outcome;
          throw new Error(`Unhandled layout change outcome ${String(exhausted)}`);
        }
      }
    });
    return () => {
      cancelled = true;
      if (!answered) leavingCutShort = leavingLayout;
    };
  }, [entryKey, leavingLayout, leftLayoutSearch, navigate, roomSwitchApproval, switchLeaves]);

  // While the page shows its own start-up's layout at such an address, that
  // layout is this entry's plan. The planner can rewrite its own address in
  // place (the staff timeline writes its query into it), which gives the
  // history entry a new key: noting the entry the page is at keeps the plan
  // for a page that comes back to it. Nothing else can be noted here: a layout
  // open at such an address and not being left is the one the start-up opened
  // (openedHere), and only the start-up's own request, while it still owns the
  // page, writes that.
  // A note already made for the plan keeps the account it was opened for.
  useEffect(() => {
    if (!opensLayout || storeConfigId === null || leavingLayout !== null) return;
    if (planStartedAtEntry.get(entryKey)?.configId !== storeConfigId) {
      planStartedAtEntry.set(entryKey, { configId: storeConfigId, account: authUserId ?? null });
    }
  }, [authUserId, entryKey, leavingLayout, opensLayout, storeConfigId]);

  // DEV-only session-replay bridge (G4 slice 4, the __venPerf pattern):
  // window.__venReplay() replays the open config's audit trail and diffs
  // the reconstruction against the live document. Never in production.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    return registerReplayBridge();
  }, []);

  // Auto-open the requested venue + space on the first render that has no
  // configId anywhere. `/plan` keeps the single-tenant shortcut by choosing the
  // first active venue; `/v/:venueSlug/plan` is explicit and fail-closed.
  useEffect(() => {
    if (urlConfigId !== undefined || storeConfigId !== null || requestedEventId !== null) return;
    if (authLoading) return;
    const bootstrapKey = [
      routeVenueSlug ?? "",
      wantedSpaceSlug,
      isAuthenticated ? authRole ?? "" : "anonymous",
      authVenueId ?? "",
      authUserId ?? "",
    ].join("|");
    if (autoCreateAttemptedFor.current === bootstrapKey) return;
    autoCreateAttemptedFor.current = bootstrapKey;
    let cancelled = false;
    const ownsRoute = (): boolean => bootstrapMounted.current && bootstrapContext.current === bootstrapContextKey
      && !useAuthStore.getState().isLoading
      && useAuthStore.getState().user?.id === (authUserId ?? undefined)
      && (useAuthStore.getState().user?.role ?? null) === authRole
      && (useAuthStore.getState().user?.venueId ?? null) === authVenueId
      && useAuthStore.getState().isAuthenticated === isAuthenticated;
    const isCurrent = (): boolean => !cancelled && ownsRoute();
    // Draft lookups this bootstrap no longer needs are cancelled, not left running.
    const draftLookups = new AbortController();
    // The entry this start-up runs for, and the plan a start-up opened there
    // (planStartedAtEntry), which opens again instead of another: at an entry
    // the router wrote, whatever layout the page has left there (above); at
    // one it did not write, only when the page has just left that very plan.
    const startEntry = pageEntry.current;
    const left = leftAt.current;
    const noted = planStartedAtEntry.get(startEntry);
    const startedHere = noted !== undefined && (noted.account === null || noted.account === (authUserId ?? null)) ? noted.configId : undefined;
    const justLeftIt = left?.entry === startEntry && left.configId === startedHere;
    const reopening = startedHere !== undefined && (startEntry !== ROUTER_UNWRITTEN_KEY || justLeftIt) ? startedHere : null;
    // Preserve generic planner options on the canonical draft route.
    // Event-linked entry is resolved separately above.
    const search = layoutAddressSearch(carriedSearch);
    setAutoCreateBlocker(null);
    setStudioLead(null);
    setOpeningRoomName(null);
    setOpeningSpaceSlug(null);
    setOpeningIsTradesHall(null);
    void (async () => {
      try {
        if (reopening !== null) {
          // This entry's own plan opens by its address, as a reused draft does,
          // made the signed-in person's first; the load then reads who owns it.
          if (isAuthenticated) await claimOwnDraft(reopening);
          if (!isCurrent()) return;
          void navigate({ pathname: `/plan/${reopening}`, search }, { replace: true });
          return;
        }
        // The venue lookup leads the critical path, so it is requested first. The
        // route started both lists as it matched (PlannerRoute); these join them.
        const venuesRequest = spacesApi.listVenues({ shared: true });
        const reusableDrafts = startNew ? [] : probeReusableDrafts(draftLookups.signal, isAuthenticated);
        const venues = await venuesRequest;
        if (!isCurrent()) return;
        const venueResolution = resolvePlannerVenue(venues, routeVenueSlug, venueAccessUser);
        if (venueResolution.status !== "resolved") {
          const blocker: PlannerBootstrapBlocker =
            venueResolution.status === "forbidden"
              ? {
                kind: "forbidden",
                requestedSlug: venueResolution.requestedSlug,
                venueName: venueResolution.venue.name,
              }
              : venueResolution.status === "not_found"
                ? { kind: "not_found", requestedSlug: venueResolution.requestedSlug }
                : { kind: "empty" };
          setAutoCreateBlocker(blocker);
          return;
        }

        // The planner header reads this venue once the room opens; start it now.
        prefetchPlannerVenue(venueResolution.venue.id);
        const spaces = await spacesApi.listSpaces(venueResolution.venue.id, { shared: true });
        if (!isCurrent()) return;
        const space = choosePlannerRoom(spaces, wantedSpaceSlug);
        if (space === undefined) { setAutoCreateBlocker({ kind: "empty" }); return; }
        // Trades Hall by its exact slugs: a slug that merely contains "trades-hall" is another venue's.
        const resolvedTradesHall = isTradesHallVenueSlug(venueResolution.venue.slug);
        setOpeningRoomName(space.name);
        setOpeningSpaceSlug(space.slug);
        setOpeningIsTradesHall(resolvedTradesHall);
        usePlannerArrivalStore.getState().updateArrival({
          roomSlug: space.slug,
          roomName: space.name,
          venueName: venueResolution.venue.name,
          isTradesHall: resolvedTradesHall,
        });
        // Whichever draft opens, it opens in this room; start the room read now.
        prefetchPlannerSpace(space.venueId, space.id);
        // Asked meanwhile: whether a new plan for this room is begun in Trades Hall Studio, or their last one is there.
        const inStudio = studioStart({ venueSlug: venueResolution.venue.slug, spaceSlug: space.slug, another: startNew, isSignedIn: isAuthenticated });
        const asked = inStudio === null || isSettledHere(startEntry) ? null : inStudio.ask();
        const viewerId = isAuthenticated ? authUserId : null;
        let reusable = await findReusableDraft(reusableDrafts, space.id, viewerId, isCurrent);
        const work = inStudio === null ? null : await findWorkHere(reusableDrafts, space.id, viewerId, isCurrent);
        if (!isCurrent()) return;
        // Work that was begun here goes on here, unless they have worked on a plan there since. Anything else is a new plan,
        // and begins there, but not while this page has still to say what became of changes in the layout that was open before.
        const workedThere = inStudio?.workedAt ?? null;
        const goesOnHere = work !== null && (workedThere === null || workedThere <= work.until);
        // Where Studio is not to be had, this start-up opens what it always did, and waits for no answer if that is the same.
        if (inStudio !== null && asked !== null && (!goesOnHere || work.draft !== reusable) && useEditorStore.getState().leftBehind === null) {
          const where = await asked;
          if (!isCurrent()) return;
          if (goesOnHere) {
            if (where !== "here") reusable = work.draft;
          } else if (where !== "here") {
            // From here on that page leads, and says what is wrong if it can't. Nothing is begun here instead, or there would be two.
            setStudioLead({ entry: startEntry, ask: knownFirst(where, inStudio.ask) });
            return;
          }
        }
        if (reusable !== null) {
          const reusableConfig = reusable.config;
          rememberArrivalRoom(reusableConfig.id, {
            roomSlug: space.slug,
            roomName: space.name,
            venueName: venueResolution.venue.name,
            isTradesHall: resolvedTradesHall,
          });
          // A guest's page loads it through the public endpoint just read.
          if (!isAuthenticated) handOffPublicConfiguration(reusableConfig);
          // A signed-in person's page reads and saves through the authenticated
          // routes, which refuse a plan nobody owns to anyone off the venue
          // floor, so a public draft becomes theirs before it opens. An empty
          // plan of their own simply opens.
          else if (reusable.kind === "public") await claimOwnDraft(reusableConfig.id);
          if (!isCurrent()) return;
          void navigate({ pathname: `/plan/${reusableConfig.id}`, search }, { replace: true });
          return;
        }
        // A layout another read opened while the room was being found is the
        // leaving's (above), not this start-up's: it is left first, and the
        // start-up then runs again.
        if (useEditorStore.getState().configId !== null) return;
        if (planRequestsThisStay.current >= MAX_PLAN_REQUESTS_PER_STAY) {
          setAutoCreateBlocker({ kind: "network" });
          return;
        }
        planRequestsThisStay.current += 1;
        // Once the draft is asked for, no earlier read can open a layout in
        // this page (the store's request supersedes them). A layout the store
        // opens while this start-up still owns the page (the same page,
        // mounted, at the same address and for the same account) is therefore
        // this start-up's own: it may stay on screen here until the page moves
        // to its own address (the leaving above). It is noted as the store
        // opens it, before that renders the page: the store calls its
        // listeners in the write, and React (createRoot) only schedules the
        // render from there, so a write inside flushSync would undo this
        // order. The request can outlive its
        // start-up: a page that has gone (Back, an access check standing in),
        // or another address's start-up, sees layouts open meanwhile that are
        // not this start-up's, and none of those is noted.
        const noteOpenedHere = useEditorStore.subscribe((state, previous) => {
          if (state.configId === null || state.configId === previous.configId || !isCurrent()) return;
          openedHere.current = state.configId;
          planStartedAtEntry.set(startEntry, { configId: state.configId, account: authUserId ?? null });
        });
        let newConfigId: string;
        try {
          newConfigId = await useEditorStore.getState().createPublicConfig(space.id, isCurrent);
          rememberArrivalRoom(newConfigId, {
            roomSlug: space.slug,
            roomName: space.name,
            venueName: venueResolution.venue.name,
            isTradesHall: resolvedTradesHall,
          });
        } finally {
          noteOpenedHere();
        }
        // The same for a new plan: created through the public route, it is
        // claimed at once, so it saves to the person's account and is never
        // left ownerless for the preview sweep. A failed claim leaves it a
        // public draft, exactly as before. Committing the draft has already
        // cleaned up this effect, so the guard is the same route and account
        // (ownsRoute), as for the navigation below.
        if (isAuthenticated && ownsRoute() && await claimOwnDraft(newConfigId)
          && ownsRoute() && useEditorStore.getState().configId === newConfigId) {
          useEditorStore.setState({ isPublicPreview: false });
          // The event's answer, given while it was a guest's draft, now belongs with the layout (T-674).
          layoutClaimedEventKind(newConfigId);
        }
        // Committing this draft changes storeConfigId and cleans up the effect.
        // That self-settlement may still navigate, but only for the same route,
        // account and exact created document; superseding contexts cannot.
        if (!ownsRoute() || useEditorStore.getState().configId !== newConfigId) return;
        void navigate({ pathname: `/plan/${newConfigId}`, search }, { replace: true });
      } catch {
        if (isCurrent()) setAutoCreateBlocker({ kind: "network" });
      } finally {
        draftLookups.abort();
      }
    })();
    return () => {
      cancelled = true;
      draftLookups.abort();
      if (autoCreateAttemptedFor.current === bootstrapKey) autoCreateAttemptedFor.current = null;
    };
  }, [
    authLoading,
    authRole,
    authUserId,
    authVenueId,
    bootstrapContextKey,
    carriedSearch,
    isAuthenticated,
    navigate,
    routeVenueSlug,
    requestedEventId,
    startNew,
    startsAgain,
    storeConfigId,
    urlConfigId,
    venueAccessUser,
    wantedSpaceSlug,
  ]);
  const beginsHere = useCallback((): void => {
    settleHere(entryKey);
    setStartsAgain((times) => times + 1);
  }, [entryKey]);

  const isEventBootstrap = urlConfigId === undefined && requestedEventId !== null;
  const isBootstrapBlocker = !isEventBootstrap && autoCreateBlocker !== null && urlConfigId === undefined && storeConfigId === null;
  const isBootstrapPending = !isEventBootstrap && !isBootstrapBlocker && urlConfigId === undefined && (storeConfigId === null || leavingLayout !== null);
  const isConfigLoading = !isEventBootstrap && !isBootstrapBlocker && !isBootstrapPending && (isLoading || requestedConfigIsPending);
  // The read that failed, when that is what the page has to show (T-837).
  const shownFailure = !isEventBootstrap && !isBootstrapBlocker && !isBootstrapPending && !isConfigLoading ? failedHere : null;
  const isConfigError = shownFailure !== null;

  // Synchronize the single persistent Living Threshold with bootstrap/load/error
  // state before paint — never unmounting the threshold or restarting its media.
  useLayoutEffect(() => {
    const store = usePlannerArrivalStore.getState();
    if (isEventBootstrap || isBootstrapBlocker || isConfigError) {
      store.dismissImmediately();
      return;
    }
    if (isBootstrapPending) {
      if (leavingLayout !== null) {
        const patch = {
          stage: "bootstrap" as const,
          roomSlug: null,
          roomName: null,
          venueName: null,
          isTradesHall: null,
          headingOverride: "Opening the planner",
          workingOverride: "Opening…",
        };
        if (store.phase !== "covering") store.beginArrival(patch);
        else store.updateArrival(patch);
        return;
      }
      const heading = openingRoomName !== null ? `Opening the ${openingRoomName} planner` : "Opening the planner";
      const working = openingRoomName !== null ? `Preparing ${openingRoomName}…` : "Opening…";
      const patch = {
        stage: "bootstrap" as const,
        headingOverride: heading,
        workingOverride: working,
        ...(openingSpaceSlug !== null ? { roomSlug: openingSpaceSlug } : {}),
        ...(openingRoomName !== null ? { roomName: openingRoomName } : {}),
        ...(openingIsTradesHall !== null ? { isTradesHall: openingIsTradesHall } : {}),
      };
      if (store.phase !== "covering") store.beginArrival(patch);
      else store.updateArrival(patch);
      return;
    }
    if (isConfigLoading) {
      const remembered = urlConfigId !== undefined ? readRememberedArrivalRoom(urlConfigId) : null;
      const resolvedSlug = openingSpaceSlug ?? remembered?.roomSlug ?? undefined;
      const resolvedName = openingRoomName ?? remembered?.roomName ?? undefined;
      const resolvedTradesHall = openingIsTradesHall ?? remembered?.isTradesHall ?? undefined;
      const patch = {
        stage: "layout" as const,
        headingOverride: "Loading the saved layout",
        workingOverride: "Loading the saved layout…",
        ...(resolvedSlug !== undefined ? { roomSlug: resolvedSlug } : {}),
        ...(resolvedName !== undefined ? { roomName: resolvedName } : {}),
        ...(resolvedTradesHall !== undefined ? { isTradesHall: resolvedTradesHall } : {}),
      };
      if (store.phase !== "covering") store.beginArrival(patch);
      else store.updateArrival(patch);
      return;
    }
    if (store.phase === "covering") {
      store.updateArrival({ headingOverride: null, workingOverride: null });
    }
  }, [
    isBootstrapBlocker,
    isBootstrapPending,
    isConfigError,
    isConfigLoading,
    isEventBootstrap,
    leavingLayout,
    openingIsTradesHall,
    openingRoomName,
    openingSpaceSlug,
    urlConfigId,
  ]);

  if (isEventBootstrap) {
    return <EventLinkedPlannerBootstrap eventId={requestedEventId} venueSlug={routeVenueSlug}
      spaceSlug={searchParams.get("space")} carriedSearch={carriedSearch} />;
  }

  // Auto-create failed → show a minimal retry screen instead of the
  // legacy SpacePicker splash. The SpacePicker was the old entry flow
  // (pick a venue → pick a space); now /plan always drops users
  // straight into a room config (Reception Room by default — CARD A1),
  // so the splash has no role on this route.
  if (isBootstrapBlocker) {
    const copy = plannerBootstrapBlockerCopy(autoCreateBlocker);
    return (
      <div className="vv-route-state">
        <ArrivalCurtainLift />
        <section className="vv-state-panel" role={autoCreateBlocker.kind === "network" ? "alert" : "status"}>
          <h1>{copy.title}</h1>
          {copy.body !== null && <p>{copy.body}</p>}
          <div className="vv-state-actions">
            <button
              type="button"
              className="vv-button primary"
              onClick={() => {
                if (autoCreateBlocker.kind === "not_found" || autoCreateBlocker.kind === "forbidden") {
                  void navigate("/plan", { replace: true });
                  return;
                }
                window.location.reload();
              }}
            >
              {copy.action}
            </button>
          </div>
        </section>
        {/* A layout left on the way here, its work kept on this device: the
            note today's chrome would have shown, as it is and where it docks.
            The other chromes say it on their slate, which this screen lacks. */}
        {plannerChromeRequested(location.search) === "v1" ? <PlannerLeavingNotes /> : null}
      </div>
    );
  }

  // Trades Hall Studio has it: this address leads there (LeadToStudio).
  if (isBootstrapPending && leavingLayout === null && studioLead?.entry === entryKey) {
    return (
      <>
        <LeadToStudio ask={studioLead.ask} onHere={beginsHere} {...PLANNER_STUCK} />
        {!hasOuterArrivalHost && <PlannerThreshold />}
      </>
    );
  }

  // Auto-create or saved-layout load in flight — keep the ONE persistent
  // Living Threshold alive over a dark underlay (zero DOM/video remounts).
  if (isBootstrapPending || isConfigLoading) {
    return (
      <>
        <PlannerSuspenseUnderlay />
        {!hasOuterArrivalHost && <PlannerThreshold />}
      </>
    );
  }

  // The read failed: say so, and offer what can be done about it (T-837).
  if (shownFailure !== null) {
    return (
      <PlanLoadFailure planId={shownFailure.configId} triedAgain={triedAgain} />
    );
  }

  return (
    <>
      {/* Out of reach until the curtain has gone: no Tab stop, nothing read out, no keys (T-866). */}
      <PlannerBehindCurtain>
        <PlannerChrome />
      </PlannerBehindCurtain>
      {/* A plan that did not reach the person's account says so, in any chrome. Beside the curtain's inert
          planner, not in it, so its alert is heard; it waits for the curtain to go (PlannerClaimNotice). */}
      <PlannerClaimNotice />
      {!hasOuterArrivalHost && <PlannerThreshold />}
    </>
  );
}

/** What the failure screen says, by what is known of the device, the person and the plan. */
function planLoadFailureWords({ online, signInKnown, signedIn, ownPlansOnly, wasOpen }: {
  readonly online: boolean;
  readonly signInKnown: boolean;
  readonly signedIn: boolean;
  /** Signed in as a client or a planner, who open their own plans. The venue's team opens other people's too. */
  readonly ownPlansOnly: boolean;
  /** The plan was open in this page before the read: no link is in question, nor whose plan it is. */
  readonly wasOpen: boolean;
}): string {
  if (!online) return "This device is offline. Try again once it is back online.";
  const first = wasOpen ? "Check your connection, then try again." : "Check the link and your connection, then try again.";
  if (signedIn) return ownPlansOnly && !wasOpen ? `${first} If the plan is on another account, it cannot be opened from this one.` : first;
  return signInKnown ? `${first} If the plan is on your account, sign in to open it.` : first;
}

/**
 * A plan's read failed (T-837). The person can read the same plan again, sign
 * in when it may be on their account, or start a new plan.
 *
 * A failed read leaves the layout that was open before it where it was: the
 * one whose reload failed, or the one another plan's link was opened over.
 * Starting a new plan goes to the planner's own address, and the page leaves
 * that layout as it arrives there (above), its unsaved work given its chance
 * first. A layout whose own reload failed has none by then: asking for the
 * saved version let its work go, with the copy this device kept of it.
 *
 * The screen asks something, so it is never left under the arrival curtain.
 */
function PlanLoadFailure({ planId, triedAgain }: {
  /** The plan whose read failed: the one the address names. */
  readonly planId: string;
  /** The plan whose screen last went with the keyboard on it; read when the screen is shown again. */
  readonly triedAgain: { current: string | null };
}): React.ReactElement {
  const navigate = useNavigate();
  const location = useLocation();
  const online = useEditorStore((s) => s.isOnline);
  const wasOpen = useEditorStore((s) => s.configId === planId);
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const signInKnown = useAuthStore((s) => !s.isLoading);
  const ownPlansOnly = useAuthStore((s) => s.user !== null && s.user.platformRole === "none" && hasRole(CLIENT_SIDE_ROLES, s.user.role));

  // The screen is back after it went with the keyboard on it: Try again was
  // pressed here for this plan and failed again, or a sign-in or a sign-out
  // elsewhere had the plan read again. What the keyboard was on went with the
  // screen, so the keyboard goes to the heading that says where things stand.
  // On plain arrival nothing takes it, and another plan's screen is an arrival.
  const heading = useRef<HTMLHeadingElement | null>(null);
  const panel = useRef<HTMLElement | null>(null);
  // As the screen goes, before its elements leave the page: was the keyboard on it?
  useLayoutEffect(() => () => {
    if (panel.current?.contains(document.activeElement) === true) triedAgain.current = planId;
  }, [planId, triedAgain]);
  useEffect(() => {
    if (triedAgain.current === planId) heading.current?.focus();
    triedAgain.current = null;
  }, [planId, triedAgain]);

  const tryAgain = (): void => {
    triedAgain.current = planId;
    void useEditorStore.getState().loadConfiguration(planId, useAuthStore.getState().isAuthenticated);
  };

  // "new" asks for a new plan, never the last draft this browser kept. The
  // failing address stays in the history, so Back reads it again.
  const startNewPlan = (): void => { void navigate({ pathname: "/plan", search: "?new=1" }); };

  // Signing in comes back to the plan that would not open.
  const planAddress = location.pathname + location.search + location.hash;
  return (
    <div className="vv-route-state">
      <ArrivalCurtainLift />
      <section ref={panel} className="vv-state-panel" role="alert">
        <h1 ref={heading} tabIndex={-1}>{wasOpen ? "This plan would not load again" : "This plan would not open"}</h1>
        <p>{planLoadFailureWords({ online, signInKnown, signedIn, ownPlansOnly, wasOpen })}</p>
        <div className="vv-state-actions">
          <button type="button" className="vv-button primary" onClick={tryAgain}>
            Try again
          </button>
          {signInKnown && !signedIn && (
            <Link className="vv-button" to={authRouteWithReturnTo("/login", planAddress)}>
              Sign in
            </Link>
          )}
          <button type="button" className="vv-button" onClick={startNewPlan}>
            Start a new plan
          </button>
        </div>
      </section>
    </div>
  );
}

/**
 * The planner in today's chrome or the new one (T-671), never both: the new
 * chrome is behind `?chrome=v2`, remembered on this device, until slice 21.
 * Either way the planner's keys (A, M, D, V, undo and redo, and the tools'
 * Escapes) are the keymap's, on the one keyboard owner.
 */
function PlannerChrome(): React.ReactElement {
  usePlannerToolKeys();
  const location = useLocation();
  const chrome = useMemo(() => plannerChromeRequested(location.search), [location.search]);
  // The scene asks which chrome is mounted, and this is the one answer: the address and the device's memory can say
  // something else by the time of a click (another tab's flag), and what is on screen has not changed.
  useLayoutEffect(() => {
    setMountedPlannerChrome(chrome);
    return () => { setMountedPlannerChrome(null); };
  }, [chrome]);
  const hasOuterArrivalHost = useHasOuterPlannerArrivalHost();
  if (chrome === "v1") return <PlannerCommsLayer />;
  const media = resolveArrivalMedia({ pathname: location.pathname, search: location.search });
  return (
    <Suspense
      fallback={hasOuterArrivalHost ? (
        <PlannerSuspenseUnderlay />
      ) : (
        <ArrivalArtwork
          isGrandHall={media !== null && media.identifiedRoom && media.id === "grand-hall"}
          media={media}
          heading="Opening the planner"
          working="Opening the planner…"
        />
      )}
    >
      <PlannerWorkContext.Provider value={NO_2D_VIEW}>
        {chrome === "hud" ? <PlannerHud /> : <PlannerChromeV2 />}
      </PlannerWorkContext.Provider>
    </Suspense>
  );
}

/**
 * The new chrome's layout, with no 2D view of it yet.
 * TODO(#219): once lane C wires Plan's Drawing, pass its in-place switch
 * (PlanDrawingSwitch) here so the cards offer "Continue in the drawing".
 */
const NO_2D_VIEW: PlannerWork = { continueIn2d: null };

/** The HUD (13 Nov 2026: the hall as one picture, and one shelf), loaded only behind `?chrome=hud`. */
const PlannerHud = lazy(async () => {
  const module = await import("../components/planner-hud/PlannerHud.js");
  return { default: module.PlannerHud };
});

/** The new chrome (T-671), loaded only behind its flag. */
const PlannerChromeV2 = lazy(async () => {
  const module = await import("../components/planner-chrome/PlannerChromeV2.js");
  return { default: module.PlannerChromeV2 };
});

/**
 * Groups the 3D editor with the planner-authored comms layer:
 *   - ObjectNotePanel: floating input for per-object notes, appears
 *     when a single object is selected
 *   - EventDetailsSheet: modal for event-level instructions, opened
 *     via a top-right button. Only visible when a config is loaded
 *     (configId !== null).
 *
 * Pulled into its own component because the panel open/close state is
 * local — EditorPage above handles URL/store bootstrap and shouldn't
 * re-render on every UI state flip.
 */
function PlannerCommsLayer(): React.ReactElement {
  // The open room's size and doors, kept here for both views. The 3D room keeps
  // them too, but the 2D plan takes its place: opened before the room had been
  // read, the plan left them standing at the Grand Hall's, so the layout's
  // gangway review was never recorded and the layout could not be sent (T-856).
  usePlannerRoomDimensions();
  // What was just taken out of the room is said, with Undo beside it (use-removal-receipts).
  useRemovalReceipts();
  const [eventDetailsOpen, setEventDetailsOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"3d" | "2d">("3d");
  const [searchParams] = useSearchParams();
  const isNarrow = useIsNarrowViewport();
  const isTouch = useIsCoarsePointer();
  const configId = useEditorStore((s) => s.configId);
  const isPublicPreview = useEditorStore((s) => s.isPublicPreview);
  const saveError = useEditorStore((s) => s.saveError);
  const saveClashed = useEditorStore((s) => s.saveConflict !== null);
  const placedObjectCount = useEditorStore((s) => s.objects.length);
  const truthSpaceId = useEditorStore((s) => s.space?.id ?? null);
  const sceneSource = useCockpitStore((s) => s.sceneSource);
  const truthLayerMode = useCockpitStore((s) => s.layerMode);
  const authState = useAuthStore((s) => s.isAuthenticated);
  const timelinePreviewActive = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  const timelinePreviewMode = useLayoutTimelinePreviewStore((state) => state.mode);
  const timelinePreviewPhaseId = useLayoutTimelinePreviewStore((state) => state.activeFrame?.phaseId ?? null);
  const timelinePreviewObjectCount = useLayoutTimelinePreviewStore((state) => state.currentItems.length);
  const truthModeEnabled = isTruthModeUiEnabled(searchParams, import.meta.env.DEV);
  const truthSummary = useMemo(
    () => buildPlannerTruthSummary({
      surface: viewMode === "3d" ? "planner_3d" : "planner_2d",
      placedObjectCount,
      measuredRuntimeAssetsLoaded: false,
      configId, spaceId: truthSpaceId, layerMode: truthLayerMode, sceneSource,
    }),
    [configId, placedObjectCount, sceneSource, truthLayerMode, truthSpaceId, viewMode],
  );
  // The Event Details panel writes to the auth-only PATCH endpoint. Showing
  // it on unclaimed public-preview configs would 401 on every save and
  // discard the planner's work with a generic "Failed to save". Hide until
  // the config is claimed; the panel itself renders a sign-in hint if it
  // ever opens in that state (defense-in-depth).
  const canEditEventDetails = configId !== null && !isPublicPreview;
  const hasLinkedEvent = (searchParams.get("eventId")?.trim().length ?? 0) > 0;
  const mobile = isNarrow || isTouch;
  const showStandaloneTruthIndicator = !timelinePreviewActive
    && truthModeEnabled
    && (mobile || viewMode !== "3d");
  const changeViewMode = useCallback((nextMode: "3d" | "2d"): void => {
    if (timelinePreviewActive && nextMode === "2d") return;
    recordPlannerArrivalChoice();
    if (nextMode === "2d") usePlannerArrivalStore.getState().dismissImmediately();
    setViewMode(nextMode);
  }, [timelinePreviewActive]);
  // A 3D view that cannot draw continues in this layout's 2D view, in place.
  const plannerWork = useMemo<PlannerWork>(() => ({
    continueIn2d: timelinePreviewActive ? null : () => { changeViewMode("2d"); },
  }), [changeViewMode, timelinePreviewActive]);
  return (
    <>
      <EditorBridge />
      {/* Live co-editing v1: presence and other people's live changes. */}
      <LayoutLiveLayer mobile={mobile} />
      {/* T-615: the planner had no <main> and no skip link. The landmark does
          NOT go on this shell: a <main> ancestor strips the implicit
          `banner` role off the room header and `contentinfo` off the event
          schedule dock (HTML only grants those to a <header>/<footer> with no
          sectioning ancestor), which silently removes two landmarks to add
          one. It goes on the scene itself — PlannerCockpit's stage in 3D,
          BlueprintFromStore's body in 2D — where the header and the dock stay
          outside it. Exactly one of those two is mounted at a time, so
          #main-content is unique. */}
      <a className="vv-skip-link" href="#main-content">Skip to the room</a>
      <div
        data-testid="planner-3d-shell"
        data-planner-config-id={configId ?? undefined}
        data-layout-timeline-preview={timelinePreviewMode}
        data-layout-timeline-preview-phase-id={timelinePreviewPhaseId ?? undefined}
        data-layout-timeline-preview-object-count={String(timelinePreviewObjectCount)}
        data-layout-timeline-mutation-locked={String(
          timelinePreviewActive && isLayoutTimelineMutationLocked(),
        )}
        style={{
          height: "100dvh",
          minHeight: "100dvh",
          width: "100vw",
          maxWidth: "100vw",
          overflow: "hidden",
          boxSizing: "border-box",
          paddingTop: "env(safe-area-inset-top)",
          paddingBottom: "env(safe-area-inset-bottom)",
          position: "relative",
        }}
      >
        {viewMode === "3d" ? (
          <PlannerWorkContext.Provider value={plannerWork}>
            <PlannerCockpit mobile={mobile} hasLinkedEvent={hasLinkedEvent} />
          </PlannerWorkContext.Provider>
        ) : (
          <BlueprintPage source="editor-store" />
        )}
      </div>
      {mobile ? (
        <MobilePlannerTopBar mode={viewMode} onModeChange={changeViewMode} />
      ) : (
        <ViewModeToggle
          mode={viewMode}
          onChange={changeViewMode}
          isMobile={mobile}
          previewLocked={timelinePreviewActive}
        />
      )}
      {/* "What are you planning?" on a new layout's first open (T-674). Beside the 3D and 2D views, not in
          either, so the room's name opens it in both; it portals itself into the top layer. */}
      <EventKindPicker eventLinked={hasLinkedEvent} />
      <div className={mobile ? "mobile-planner-utilities" : undefined}>
      {mobile && showStandaloneTruthIndicator && <TruthModeIndicator summary={truthSummary} embedded />}
      {canEditEventDetails && viewMode === "3d" && !timelinePreviewActive && (
        <button
          type="button"
          onClick={() => { setEventDetailsOpen(true); }}
          className={!mobile ? "reference-event-details" : undefined}
          style={{
            position: mobile ? "static" : "fixed",
            top: mobile ? "calc(env(safe-area-inset-top) + 84px)" : 16,
            right: 16,
            zIndex: 30,
            padding: "8px 14px", borderRadius: 8,
            background: "rgba(20,19,17,0.85)",
            backdropFilter: "blur(8px)",
            border: "1px solid rgba(201, 138, 91,0.35)",
            color: "#c98a5b", fontSize: 12, fontWeight: 600,
            cursor: "pointer", fontFamily: "'Inter', system-ui, sans-serif",
            letterSpacing: "0.04em",
          }}
        >
          Event details
        </button>
      )}
      </div>
      <EventDetailsSheet open={eventDetailsOpen} setOpen={setEventDetailsOpen} />
      <ObjectNotePanel embedded={viewMode === "3d" && !mobile} mobile={mobile} viewMode={viewMode} />
      <SaveSendPanel avoidRightDock={viewMode === "3d" && !mobile} embedded={viewMode === "3d" && !mobile} />
      <SubmitForReviewPanel />
      {!mobile && showStandaloneTruthIndicator && <TruthModeIndicator summary={truthSummary} />}
      {saveClashed ? <SaveClashNotice />
        : saveError !== null ? <SaveErrorToast message={saveError} isAuthenticated={authState} />
          : <PlannerLeavingNotes />}
    </>
  );
}

/**
 * Non-destructive save-failure toast. Docks bottom-centre so it doesn't
 * overlap the SaveSendPanel (bottom-right). Provides an inline retry
 * (re-fires saveToServer) and a dismiss. The 3D Canvas above stays
 * mounted — the user's in-progress layout is preserved. A save that met
 * someone else's change is not one to retry: SaveClashNotice asks about it. */
export function SaveErrorToast({
  message,
  isAuthenticated,
}: {
  message: string;
  isAuthenticated: boolean;
}): React.ReactElement | null {
  const timelinePreviewActive = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  const [putAway, setPutAway] = useState(false);
  const retry = (): void => {
    if (isLayoutTimelineMutationLocked()) return;
    useEditorStore.getState().clearSaveError();
    void useEditorStore.getState().saveToServer(isAuthenticated);
  };
  // A save refused because it would change a note this browser is not shown
  // (409 NOTE_HELD), or leave out a piece holding one (409 HELD_PIECE_OMITTED):
  // the API's own words, as they come, before them the piece when the planner
  // can tell which (lib/guest-plan-notes). Retrying sends the same save to the
  // same refusal, so it is not offered.
  const refusedForHeldNote = useEditorStore((s) => refusedOverHeldNote(s.saveErrorCode));
  // Dismissing such a refusal puts this notice away and nothing more. The
  // refusal still stands, so the header, toolbox and slate go on saying it:
  // cleared, they would read "Save layout" and "Saving" with nothing in flight
  // and the same save sure to be refused. The next save starts it afresh (the
  // page mounts this notice per failure). A refused clear of a note, which
  // stands until it is dismissed, goes for good: nothing the person does can
  // make that clear, and the save line then says where saving stands (ruling
  // R1(b) on #388). Any other failure is cleared, and a refused clear's
  // notice beneath it comes back.
  const dismiss = (): void => {
    const editor = useEditorStore.getState();
    if (!refusedForHeldNote) {
      editor.clearSaveError();
      return;
    }
    editor.dismissRefusedClears();
    setPutAway(true);
  };
  const locked = useEditorStore((s) => s.saveErrorCode === CONFIG_LOCKED_CODE);
  const keptOnDevice = useEditorStore((s) => s.keptOnDevice);
  const refusedPiece = useEditorStore((s) => (s.saveErrorCode === NOTE_HELD_CODE ? pieceNamedForRefusedSave(s) : null));
  // The plan was last saved in Trades Hall Studio (409 PLAN_FORMAT_NEWER): the way to where it can be changed.
  const studioPlan = useEditorStore((s) => (s.saveErrorCode === PLAN_FORMAT_NEWER_CODE ? s.configId : null));
  const heldNoteRefusal = studioPlan !== null ? savedInStudioLine(message, keptOnDevice) : refusedPiece === null ? message : `${refusedPiece}: ${message}`;
  // A save refused for a piece outside the room (422 PLACEMENT_OUT_OF_BOUNDS): which piece, by the API's
  // own rule over what this page holds (lib/outside-room-refusal), and Show to select it. Retrying sends
  // the same refusal; the change that brings the piece back inside saves.
  const outsideRoom = useEditorStore((s) => s.saveErrorCode === PLACEMENT_OUT_OF_BOUNDS_CODE);
  const objects = useEditorStore((s) => s.objects);
  const baseObjects = useEditorStore((s) => s.baseObjects);
  const space = useEditorStore((s) => s.space);
  const piecesOutside = useMemo(
    () => (outsideRoom ? piecesOutsideRoom({ objects, baseObjects, space }) : []),
    [outsideRoom, objects, baseObjects, space],
  );
  const outsideLine = outsideRoomLine(piecesOutside, objects);
  // No piece would be refused now, before the next save has landed (moved back inside, undone, removed): the line no
  // longer names a piece or says that one stands outside, and says no more than that the next save can go.
  const backInside = outsideRoom && space !== null && space.floorPlanOutline.length >= 3 && piecesOutside.length === 0;
  const showOutside = (): void => {
    const ids = piecesOutside.map((piece) => piece.id);
    const [first] = ids;
    if (first === undefined) return;
    useSelectionStore.getState().selectMultiple(ids);
    useEditorStore.getState().selectObject(first);
  };
  // Honest about where the changes are (T-635 N5, item 9): nothing keeps
  // them outside this tab, and the next attempt is Retry or the next change
  // (EditorBridge's autosave), not a timer. It used to say "Your layout is
  // safe; we'll try again." The API's sentence ends in its own full stop.
  const failure = outsideLine ?? (backInside
    ? BACK_INSIDE_LINE
    : `Couldn't save — ${endedOnce(message)} Your changes are held in this tab until they save: press Retry, or your next change will try again.`);
  // A save the venue's review lock refused (409 CONFIG_LOCKED): the lock refuses the next one too, so no Retry.
  const body = refusedForHeldNote ? heldNoteRefusal : locked ? lockedLayoutLine(keptOnDevice) : failure;
  if (putAway && refusedForHeldNote) return null;
  return (
    <div className="save-error" role="status" aria-live="polite">
      <span className="save-error__mark" aria-hidden="true">⚠</span>
      <span className="save-error__words">{body}</span>
      <span className="save-error__keys">
        {studioPlan === null ? null : (
          <button type="button" className="save-error__key is-first" onClick={() => { window.location.assign(studioPlanAddress(studioPlan)); }}>{OPEN_THERE}</button>
        )}
        {refusedForHeldNote || locked ? null : outsideLine !== null ? (
          <button type="button" className="save-error__key is-first" onClick={showOutside}>Show</button>
        ) : (
          <button
            type="button"
            className="save-error__key is-first"
            onClick={retry}
            disabled={timelinePreviewActive}
            title={timelinePreviewActive ? "Exit the room timeline preview before retrying this save." : undefined}
          >
            {timelinePreviewActive ? "Exit preview to retry" : "Retry"}
          </button>
        )}
        <button type="button" className="save-error__key" onClick={dismiss} aria-label="Dismiss">✕</button>
      </span>
    </div>
  );
}

function ViewModeToggle({
  mode,
  onChange,
  isMobile,
  previewLocked,
}: {
  mode: "3d" | "2d";
  onChange: (m: "3d" | "2d") => void;
  isMobile: boolean;
  previewLocked: boolean;
}): React.ReactElement {
  const cameraInteractionActive = useCockpitStore((state) => state.cameraInteractionActive);
  const avoidSelectors = isMobile
    ? undefined
    : [
        "[data-testid='planner-toolbar']",
        "[data-testid='truth-mode-indicator']",
      ] as const;
  const btn = (label: string, value: "3d" | "2d"): React.ReactElement => {
    const active = mode === value;
    const disabled = previewLocked && value === "2d";
    return (
      <button
        type="button"
        onClick={() => { if (!disabled) onChange(value); }}
        disabled={disabled}
        title={disabled ? "Exit the room timeline preview to view 2D." : undefined}
        aria-pressed={active}
        style={{
          padding: "6px 14px",
          fontSize: 12,
          fontWeight: 600,
          letterSpacing: 0,
          border: "none",
          borderRadius: 6,
          cursor: disabled ? "default" : "pointer",
          opacity: disabled ? 0.52 : 1,
          background: active ? "#c98a5b" : "transparent",
          color: active ? "#141311" : "#c98a5b",
          fontFamily: "'Inter', system-ui, sans-serif",
        }}
      >
        {label}
      </button>
    );
  };
  if (!isMobile && mode === "3d") return <div className="reference-view-switch" role="group" aria-label="View mode">{btn("3D", "3d")}{btn("2D", "2d")}</div>;
  return (
    <FloatingWidgetFrame
      id="planner-view-mode"
      title="View mode"
      strategy="fixed"
      compactLabel={mode.toUpperCase()}
      defaultPlacement={{
        type: "anchor",
        anchor: "top-left",
        offsetX: isMobile ? 10 : 176,
        offsetY: isMobile ? 10 : 82,
      }}
      avoidSelectors={avoidSelectors}
      avoidPaddingPx={12}
      storageScope={isMobile ? "mobile" : "desktop-cockpit-v3"}
      zIndex={31}
      autoCompact={cameraInteractionActive}
    >
      <div
        role="group"
        aria-label="View mode"
        style={{
          display: "inline-flex",
          gap: 2,
          padding: 3,
          borderRadius: 8,
          background: "rgba(20,19,17,0.62)",
        }}
      >
        {btn("3D", "3d")}
        {btn("2D", "2d")}
      </div>
    </FloatingWidgetFrame>
  );
}
