import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactElement } from "react";
import { Share2 } from "lucide-react";
import { ActivityIndicator } from "../../shared/Activity.js";
import { ProposalVersionPayloadSchema, TRADES_HALL_DATABASE_VENUE_SLUG, findUnsupportedProposalClaim, isPlannerEditable, isTradesHallRoomSizeWithheld, polygonAreaM2 } from "@omnitwin/types";
import { LensPanel, LensPanelSection, LensPanelMetric } from "./LensPanel.js";
import { SeatShortfallFix } from "./SeatShortfallFix.js";
import { usePlacementStore } from "../../../stores/placement-store.js";
import { useRoomDimensionsStore } from "../../../stores/room-dimensions-store.js";
import { useCockpitStore } from "../../../stores/cockpit-store.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useShareStore, type SharePress } from "../../../stores/share-store.js";
import { usePlannerTruth } from "../../../hooks/use-planner-truth.js";
import { useVenueSlug } from "../../../hooks/use-trades-hall-venue.js";
import { RENDER_SCALE } from "../../../constants/scale.js";
import { plannerLayoutStyle, publishedFormatForStyle } from "../../../lib/planner-truth.js";
import { seatingCountsFromPlacedItems } from "../../../lib/seating-counts.js";
import { occasionPhrase } from "../../../lib/auto-fill.js";
import {
  buildShareProposalDraft,
  buildShareVersionPayloadCandidate,
  coversSourceLabel,
} from "../../../lib/cockpit-share-model.js";
import {
  createProposal,
  createProposalShareToken,
  createProposalVersion,
  transitionProposal,
} from "../../../api/proposals.js";
import { useVisitorPlanPdf } from "../../../hooks/use-visitor-plan-pdf.js";
import { useVisitorPlanLinks } from "../../../hooks/use-visitor-plan-links.js";
import { VisitorPlanPdfActions } from "../VisitorPlanPdfActions.js";
import { VisitorPlanLinkActions } from "../VisitorPlanLinkActions.js";
import { savedAsDrawn } from "../../../lib/saved-as-drawn.js";
import { saveMayHaveLanded } from "../../../lib/unheard-save.js";
import { ApiError } from "../../../api/client.js";
import { CLIENT_SIDE_ROLES, COMMERCIAL_ROLES, hasRole } from "../../../lib/role-capabilities.js";

// ---------------------------------------------------------------------------
// ShareLensPanel — hand this layout off to a client as a shareable proposal
// (Epic 0 Share lens, third real lens panel).
//
// The preview is built LIVE from the placed layout by cockpit-share-model: an
// honest title, room + layout summary, and a capacity note stating the venue's
// published figure for the layout with who stated it and when (never floor
// area ÷ generic spacing). "Create client share link"
// runs the proven proposal chain (createProposal → version → send → share
// token) so the planner gets a real, sendable /proposal-share link — the same
// surface the dashboard uses — without leaving the cockpit. The server captures
// the layout SVG from the linked configuration, so a SAVED layout is required.
// The proposal is the PLAN's venue's, and only someone the API lets make one
// there is offered the button (makesClientLinks). Both are gated honestly.
// SAFE: figures are planning estimates; no quote is attached (the Costs lens's
// example rates are not a client price), and the footer keeps that visible.
//
// VISITORS (fix-first item 11, 16 Oct 2026 brief). An organiser with no venue
// account used to meet "Sign in as venue staff" here: a dead end on the one
// job they came to do, sending the plan to someone. They now get the plan as
// a PDF to send themselves and, beside it, a view-only link of its own
// (VisitorShareLens). The proposal chain stays staff-only, and nothing a
// visitor shares carries the planner address, which is the edit capability
// of an anonymous plan. The visitor's counts are what is placed: a guest
// count is the organiser's hope, not seating, so it is never stated as such.
// ---------------------------------------------------------------------------

interface Person {
  readonly role: string;
  readonly venueId: string | null;
  readonly platformRole: string;
}

/**
 * Who may make a client link for a plan. Every request the button makes
 * (POST /proposals, then the version, the move to sent and the share token in
 * routes/proposals.ts) answers only `canManageCommercial` at the proposal's
 * venue, which is the plan's: a platform administrator at any venue, or the
 * venue's own commercial team (COMMERCIAL_ROLES) at theirs. The move to sent
 * also asks the person's own role, whoever they are (canTransitionProposal,
 * state-machines/proposal.ts): one of the same commercial roles. So a platform
 * administrator needs a commercial role as well. Judged by the plan's venue,
 * never the account's.
 */
export function makesClientLinks(user: Person | null, planVenueId: string | null): boolean {
  if (user === null || planVenueId === null || !hasRole(COMMERCIAL_ROLES, user.role)) return false;
  return user.platformRole === "admin" || user.venueId === planVenueId;
}

/** The step a client link stopped at. */
type ShareStep = "save" | "proposal" | "version" | "sent" | "link";
const LAYOUT_NOT_SAVED = "No link was made: the layout is not confirmed as saved yet. Once it has saved, try again.";
/**
 * What is true after each step stops: when the API refused it (any 4xx but a
 * 408, the rule the planner's saves go by), the step did nothing; when its
 * answer was lost or failed, it is not known whether it was done.
 */
const SHARE_STEP_ERRORS: Readonly<Record<ShareStep, { readonly refused: string; readonly unanswered: string }>> = {
  // Not "did not save": a save whose answer was lost may have landed. The planner itself says why, where it shows saving.
  save: { refused: LAYOUT_NOT_SAVED, unanswered: LAYOUT_NOT_SAVED },
  proposal: {
    refused: "No link was made: the proposal could not be made from this layout.",
    unanswered: "No link was made. It is not known whether a proposal was made: check Proposals before making another.",
  },
  version: {
    refused: "No link was made. The proposal waits in Proposals as a draft, with nothing written in it yet.",
    unanswered: "No link was made. The proposal waits in Proposals as a draft; it is not known whether anything was written in it.",
  },
  sent: {
    refused: "No link was made. The proposal waits in Proposals as a draft: it could not be marked as sent.",
    unanswered: "No link was made. It is not known whether the proposal was marked as sent: check it in Proposals before making another.",
  },
  link: {
    refused: "The proposal is marked as sent, but its link could not be made. Make the link from Proposals.",
    unanswered: "The proposal is marked as sent, but it is not known whether its link was made. Make the link from Proposals.",
  },
};
/**
 * Why the proposal itself was refused, where its route's status says
 * (POST /proposals, and the API's limit of requests a minute): nothing was
 * made, and the same press is offered again.
 */
const PROPOSAL_REFUSED_BECAUSE: Readonly<Record<number, string>> = {
  401: "No link was made: you have been signed out. Sign in again, then make the link.",
  403: "No link was made: this account cannot make client links for this plan.",
  429: "No link was made: Venviewer has had more requests from here in the last minute than it takes. Try again in a minute.",
};

/**
 * Why the proposal's words cannot go to a client, before anything is sent:
 * the field a person can change and the phrase in it, as the venue's other
 * proposal screens say it.
 */
function wordingRefused(title: string, message: string | null): string {
  const inTitle = findUnsupportedProposalClaim(title);
  if (inTitle !== null) return `No link was made: the event title says "${inTitle}", a certainty the venue cannot show a client. Reword it, then make the link.`;
  const inMessage = message === null ? null : findUnsupportedProposalClaim(message);
  if (inMessage !== null) return `No link was made: the message to the client says "${inMessage}", a certainty the venue cannot show a client. Reword it, then make the link.`;
  return "No link was made: this layout's proposal could not be put together. Adjust the title or message and try again.";
}

export function ShareLensPanel(): ReactElement {
  const venueId = useAuthStore((state) => state.user?.venueId ?? null);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const isPublicPreview = useEditorStore((state) => state.isPublicPreview);
  const configId = useEditorStore((state) => state.configId);
  // No venue account, and the plan is a guest plan (or not saved yet).
  const isVisitor = venueId === null && (isPublicPreview || !isAuthenticated);
  // One lens per layout: a request under way, or its error, never shows on
  // the next layout opened in this tab (audit editor-cockpit-2-1).
  return isVisitor ? <VisitorShareLens /> : <StaffShareLens key={configId ?? ""} />;
}

function VisitorShareLens(): ReactElement {
  const placedItems = usePlacementStore((state) => state.placedItems);
  const configId = useEditorStore((state) => state.configId);
  const spaceName = useEditorStore((state) => state.space?.name ?? null);
  const roomName = spaceName ?? "Room";
  const hasSavedObjects = useEditorStore((state) => state.objects.length > 0);
  const pdf = useVisitorPlanPdf(configId, roomName);
  const links = useVisitorPlanLinks(configId);

  // What is placed, as the PDF and the link show it.
  const seating = useMemo(() => seatingCountsFromPlacedItems(placedItems), [placedItems]);
  const totalTables = seating.roundTables + seating.banquetTables;
  const unavailableReason = configId === null
    ? "Your plan saves as you work. Once it has saved, it can be sent as a PDF."
    : !hasSavedObjects
      ? "Place some furniture first; the PDF shows your layout."
      : null;
  const linkUnavailableReason = configId === null
    ? "Once your plan has saved, it can be sent as a view-only link."
    : !hasSavedObjects
      ? "Place some furniture first; the link shows your layout."
      : null;

  return (
    <LensPanel
      title="Share this plan"
      icon={<Share2 size={18} />}
      source="PDF · link"
      testId="share-lens-panel"
      footer="Planning estimates require human review; no safety, occupancy, or compliance approval."
    >
      <LensPanelSection label={spaceName === null ? "Placed in the room" : `Placed in the ${spaceName}`}>
        <LensPanelMetric label="Tables" value={String(totalTables)} />
        <LensPanelMetric label="Chairs" value={String(seating.chairs)} />
      </LensPanelSection>

      <LensPanelSection label="Send it to someone">
        <p className="lens-panel__paragraph" data-testid="visitor-share-explainer">
          A one-page PDF of the room and your layout to scale, for anyone you are planning with. It shows
          no prices, and says it was drawn by a visitor and not reviewed by the venue.
        </p>
        <VisitorPlanPdfActions pdf={pdf} tone="dock" unavailableReason={unavailableReason} />
      </LensPanelSection>

      <LensPanelSection label="Or send a link">
        <VisitorPlanLinkActions links={links} tone="dock" unavailableReason={linkUnavailableReason} />
      </LensPanelSection>

      <LensPanelSection label="Ask the venue">
        <p className="lens-panel__note" data-testid="visitor-share-venue">
          To have the events team look at this plan, use Send to Events Team.
        </p>
      </LensPanelSection>
    </LensPanel>
  );
}

function StaffShareLens(): ReactElement {
  const placedItems = usePlacementStore((state) => state.placedItems);
  const dimensions = useRoomDimensionsStore((state) => state.dimensions);
  const plannedGuestCount = useCockpitStore((state) => state.plannedGuestCount);
  const configId = useEditorStore((state) => state.configId);
  // The plan's venue, as the layout was read: the proposal is that venue's.
  const planVenueId = useEditorStore((state) => state.venueId);
  const user = useAuthStore((state) => state.user);
  const reviewStatus = useEditorStore((state) => state.reviewStatus);
  const hasFurniture = useEditorStore((state) => state.objects.length > 0);

  const eventTitle = useShareStore((state) => state.eventTitle);
  const clientMessage = useShareStore((state) => state.clientMessage);
  const lastShareUrl = useShareStore((state) => state.lastShareUrl);
  const lastShareProposalId = useShareStore((state) => state.lastShareProposalId);
  const setEventTitle = useShareStore((state) => state.setEventTitle);
  const setClientMessage = useShareStore((state) => state.setClientMessage);
  const setLastShareUrl = useShareStore((state) => state.setLastShareUrl);
  // Kept with the layout, not with this lens: opening another lens takes this one down while its link is being made.
  const making = useShareStore((state) => state.making);
  const failure = useShareStore((state) => state.failure);
  const startMaking = useShareStore((state) => state.startMaking);
  const endMaking = useShareStore((state) => state.endMaking);
  const creating = making !== null;
  /** The button's name while it works: the one it had when pressed, so the status beside it is the one news a screen reader hears. */
  const pressedAs = making?.pressedAs;
  // A lens opened again may have news already. Its regions are put in empty and filled after: one put in already
  // holding its words is not reliably read out.
  const [inPage, setInPage] = useState(false);
  useEffect(() => { setInPage(true); }, []);

  const [copied, setCopied] = useState(false);
  const [copyRefused, setCopyRefused] = useState(false);
  const shareUrlField = useRef<HTMLInputElement>(null);
  // The capacity line states the venue's published figure, never a computed one.
  const { published, roomName, ask } = usePlannerTruth();
  // A Trades Hall room whose size is withheld (the Reception Room) gets no size
  // line, keyed by the venue's database slug as the API keys it, and none until
  // the venue read names another venue: this is a preview, and the API decides
  // what a version stores (it stores no room line for that room).
  const roomSlug = useEditorStore((state) => state.space?.slug ?? null);
  const roomVenueId = useEditorStore((state) => state.space?.venueId ?? state.venueId);
  const roomVenue = useVenueSlug(roomVenueId);
  const roomSizeWithheld = roomSlug !== null && isTradesHallRoomSizeWithheld(roomSlug)
    && !(roomVenue.status === "read" && roomVenue.slug !== TRADES_HALL_DATABASE_VENUE_SLUG);
  // When the tables are full and there is no room for another, the shortfall
  // fix names the person to ask; the capacity note above already gives the
  // published figure.
  const shortfallAsk = useMemo(() => {
    if (plannedGuestCount === null) return null;
    const format = publishedFormatForStyle(plannerLayoutStyle(placedItems));
    return ask({
      kind: "layout",
      guests: plannedGuestCount,
      seatsPlaced: seatingCountsFromPlacedItems(placedItems).chairs,
      occasion: format === null ? "our event" : occasionPhrase(format),
    });
  }, [ask, placedItems, plannedGuestCount]);

  // A shaped room's line gives its drawn floor's area, not its bounds' (the
  // Robert Adam Room's two sections are 110 m², its bounds 145 m²).
  const floorAreaM2 = useMemo(() => {
    const floor = dimensions.floor;
    if (floor === undefined) return null;
    return polygonAreaM2(floor.outline.map(([x, z]) => ({ x, y: z }))) / (RENDER_SCALE * RENDER_SCALE);
  }, [dimensions]);

  const about = useMemo(
    () => ({
      roomWidthM: dimensions.width / RENDER_SCALE,
      roomLengthM: dimensions.length / RENDER_SCALE,
      roomFloorAreaM2: floorAreaM2,
      plannedGuestCount,
      titleOverride: eventTitle,
      roomName,
      published,
      roomSizeWithheld,
    }),
    [dimensions, floorAreaM2, plannedGuestCount, eventTitle, roomName, published, roomSizeWithheld],
  );
  const draft = useMemo(() => buildShareProposalDraft({ ...about, placedItems }), [about, placedItems]);

  const canShare = configId !== null && planVenueId !== null && makesClientLinks(user, planVenueId);
  // After a stop that left a proposal (or may have), its own place is the way on, and a press is plainly a new proposal.
  const inProposals = failure?.inProposals === true;
  const createName = inProposals ? "Make a new proposal" : lastShareUrl !== null ? "Create another link" : "Create client share link";
  // Before the plan is saved its room says whose venue it is, so a refusal is not put off until then.
  const judgedVenueId = planVenueId ?? roomVenueId;
  const refusedHere = judgedVenueId !== null && !makesClientLinks(user, judgedVenueId);
  // Refused, an invited planner or the client is shown their own way to the events team.
  const asksTheTeam = refusedHere && hasRole(CLIENT_SIDE_ROLES, user?.role);
  // Held to what the planner offers them now (SubmitForReviewPanel): a plan that is theirs to send, once it holds
  // furniture; with the venue already; or, approved, archived or not yet known, nothing to do here.
  const nextStep = !asksTheTeam || reviewStatus === null ? null
    : reviewStatus === "submitted" || reviewStatus === "under_review" ? "This plan is with them now."
      : isPlannerEditable(reviewStatus) && hasFurniture ? "To have them look at this plan, use Submit for Approval." : null;
  const totalTables = draft.summary.roundTables + draft.summary.banquetTables;
  const features = draft.summary.features.length > 0 ? draft.summary.features.join(", ") : "Open layout";

  const handleCreate = (): void => {
    // Asked of the store, not of this render: two presses in the same moment are one.
    const { making: underWay, failure: lastStop } = useShareStore.getState();
    if (underWay !== null || !canShare) return;
    /** What an earlier press left in Proposals: still there, and still the way on, if this one stops before it makes a proposal of its own. */
    const leftBefore = { inProposals: lastStop?.inProposals === true, proposalId: lastStop?.proposalId ?? null };
    const press: SharePress = { pressedAs: createName };
    startMaking(press);
    setCopied(false);
    setCopyRefused(false);

    const candidate = buildShareVersionPayloadCandidate(draft, configId, clientMessage);
    const parsed = ProposalVersionPayloadSchema.safeParse(candidate);
    if (!parsed.success) {
      // The claim guard runs here, client-side, so unsupported certainty
      // wording in the title/message is explained before anything is posted,
      // in the lens's own words and naming the field: never the schema's.
      endMaking(press, { words: wordingRefused(candidate.title, candidate.clientMessage), ...leftBefore });
      return;
    }

    let step: ShareStep = "save";
    let proposalId: string | null = null;
    const run = async (): Promise<void> => {
      // The server draws the version's layout from the layout as saved
      // (routes/proposals.ts, takenAtSave) and takes its words from the lens.
      // So the layout is saved until nothing on screen is unsaved, as for the
      // PDF and a visitor's link (lib/saved-as-drawn), and nothing is frozen
      // or sent until then. A piece placed meanwhile is in what saved, so the
      // layout's words are read from it, not as they stood at the press.
      if (!await savedAsDrawn()) throw new Error("The layout is not confirmed as saved.");
      const asSaved = buildShareProposalDraft({ ...about, placedItems: usePlacementStore.getState().placedItems });
      const payload = ProposalVersionPayloadSchema.parse(buildShareVersionPayloadCandidate(asSaved, configId, clientMessage));
      step = "proposal";
      const proposal = await createProposal({ venueId: planVenueId, title: payload.title, configurationId: configId });
      proposalId = proposal.id;
      step = "version";
      await createProposalVersion(proposal.id, payload);
      step = "sent";
      await transitionProposal(proposal.id, "sent");
      step = "link";
      const token = await createProposalShareToken(proposal.id);
      const url = token.shareUrl.startsWith("http")
        ? token.shareUrl
        : `${window.location.origin}${token.shareUrl}`;
      // Another layout opened while the link was being made: it is this
      // layout's proposal, kept in Proposals, and never offered on the other.
      if (useEditorStore.getState().configId !== configId) return;
      // Nor is it put beside a newer press, still being made, of someone who left this layout and came back to it.
      const makingNow = useShareStore.getState().making;
      if (makingNow !== null && makingNow !== press) return;
      setLastShareUrl(url, proposal.id);
      endMaking(press, null);
    };

    run().catch((error: unknown) => {
      // Another layout is open now: this one's stop is never said on it.
      if (useEditorStore.getState().configId !== configId) return;
      // Refused, the step did nothing; with its answer lost or failed it may have been done, and nothing says it was not.
      const refused = error instanceof ApiError && !saveMayHaveLanded(error);
      const words = SHARE_STEP_ERRORS[step];
      const because = refused && step === "proposal" ? PROPOSAL_REFUSED_BECAUSE[error.status] : undefined;
      const madeNone = step === "save" || (step === "proposal" && refused);
      endMaking(press, {
        words: !refused ? words.unanswered : because ?? words.refused,
        ...(madeNone ? leftBefore : { inProposals: true, proposalId }),
      });
    });
  };

  // A refused copy (blocked, or no clipboard outside a secure page) selects
  // the link in its box and says so, never leaving "Copy link" as if it had.
  // The box is a field because the planner's shell lets nothing else be
  // selected (user-select: none), so words outside one cannot be copied.
  const handleCopy = (): void => {
    if (lastShareUrl === null) return;
    setCopied(false);
    setCopyRefused(false);
    const refused = (): void => {
      const field = shareUrlField.current;
      if (field !== null) {
        field.focus();
        field.select();
      }
      setCopyRefused(true);
    };
    try {
      void navigator.clipboard.writeText(lastShareUrl).then(() => { setCopied(true); }, refused);
    } catch {
      refused();
    }
  };

  const onTitle = (event: ChangeEvent<HTMLInputElement>): void => { setEventTitle(event.target.value); };
  const onMessage = (event: ChangeEvent<HTMLTextAreaElement>): void => { setClientMessage(event.target.value); };

  const proposalsHref = `/dashboard?view=proposals${failure === null || failure.proposalId === null ? "" : `&proposal=${encodeURIComponent(failure.proposalId)}`}`;

  return (
    <LensPanel
      title="Share this plan"
      icon={<Share2 size={18} />}
      source="Proposal"
      testId="share-lens-panel"
      footer="Planning estimates require human review; no safety, occupancy, or compliance approval."
    >
      {!refusedHere && <LensPanelSection label="Event details">
        <label className="lens-panel__field">
          <span className="lens-panel__field-label">Event title</span>
          <input
            className="lens-panel__input"
            type="text"
            value={eventTitle}
            onChange={onTitle}
            placeholder={draft.title}
            maxLength={200}
            data-testid="share-title"
            aria-label="Event title"
          />
        </label>
        <p className="lens-panel__note" data-testid="share-effective-title">Shared as “{draft.title}”.</p>
        {draft.roomSummary !== null && <p className="lens-panel__paragraph lens-panel__paragraph--muted">{draft.roomSummary}</p>}
      </LensPanelSection>}

      <LensPanelSection label="What the client sees">
        <p className="lens-panel__paragraph" data-testid="share-layout-summary">{draft.layoutSummary}</p>
        {draft.seatingShortfall !== null && (
          <p className="lens-panel__note lens-panel__note--warn" data-testid="share-seating-short">
            {draft.seatingShortfall.next}
          </p>
        )}
        <p className="lens-panel__paragraph lens-panel__paragraph--muted">{draft.capacityNote}</p>
        <SeatShortfallFix statement={false} testId="share-seat-fix" ask={shortfallAsk} />
        {/* Someone who cannot make the link is not given fields that would go nowhere. */}
        {!refusedHere && <label className="lens-panel__field">
          <span className="lens-panel__field-label">Message to the client (optional)</span>
          <textarea
            className="lens-panel__input lens-panel__input--area"
            value={clientMessage}
            onChange={onMessage}
            placeholder="Add a message…"
            maxLength={4000}
            rows={3}
            data-testid="share-message"
            aria-label="Message to the client"
          />
        </label>}
      </LensPanelSection>

      <LensPanelSection label="From the layout">
        <LensPanelMetric label="Covers" value={`${String(draft.summary.covers)} · ${coversSourceLabel(draft.summary.coversSource)}`} />
        <LensPanelMetric label="Tables" value={String(totalTables)} />
        <LensPanelMetric label="Chairs" value={String(draft.summary.chairs)} />
        <LensPanelMetric label="Features" value={features} />
      </LensPanelSection>

      <LensPanelSection label="Client share link">
        {!canShare && (
          <p className="lens-panel__note lens-panel__note--warn" data-testid="share-precondition">
            {refusedHere
              ? "Client links for this plan are made by its venue's events team."
              : "Save this layout first so the shared proposal shows your plan."}
          </p>
        )}
        {nextStep !== null && <p className="lens-panel__note" data-testid="share-next-step">{nextStep}</p>}

        {canShare && (
          <p className="lens-panel__note" data-testid="share-consequence">
            Makes a proposal from this layout and marks it as sent. Nothing is emailed: you send the link.
          </p>
        )}

        {/* One region, there from the start: a notice put in already holding its words is not reliably read out. */}
        {canShare && (
          <p className={failure === null ? "vv-sr-only" : "lens-panel__error"} role="alert" data-testid="share-error">{inPage ? failure?.words ?? "" : ""}</p>
        )}

        {canShare && (
          <div className="lens-panel__actions">
            {inProposals && (
              <a className="lens-panel__button" href={proposalsHref} target="_blank" rel="noopener noreferrer"
                style={{ minHeight: 44, textDecoration: "none" }} data-testid="share-open-proposals">
                Open Proposals
              </a>
            )}
            {/* The button keeps the keyboard and its name while it works; a screen reader hears the work once, below. */}
            <button
              type="button"
              className={inProposals ? "lens-panel__button lens-panel__button--ghost" : "lens-panel__button"}
              onClick={handleCreate}
              aria-disabled={creating}
              aria-busy={creating}
              aria-label={creating ? pressedAs : undefined}
              style={creating ? { minHeight: 44, opacity: 0.45, cursor: "default" } : { minHeight: 44 }}
              data-testid="share-create"
            >
              {creating && <ActivityIndicator size={18} />}
              {creating ? "Creating link…" : createName}
            </button>
          </div>
        )}
        {canShare && <p className="vv-sr-only" role="status" aria-live="polite" data-testid="share-working">{creating && inPage ? "Creating link…" : ""}</p>}

        {canShare && lastShareUrl !== null && (
          <p className="lens-panel__hint" data-testid="share-another-hint">
            Another link starts a new proposal. This one stays in Proposals.
          </p>
        )}

        {lastShareUrl !== null && (
          <div className="lens-panel__share-result" data-testid="share-result">
            {/* Nothing is emailed: the link exists, and staff send it (T-635 N5,
                item 3; it used to read "Client link — sent"). */}
            <span className="lens-panel__share-result-label">Link ready. Not emailed; copy it into your message.</span>
            <input
              className="lens-panel__input"
              type="text"
              readOnly
              value={lastShareUrl}
              aria-label="Client link"
              onFocus={(event) => { event.currentTarget.select(); }}
              ref={shareUrlField}
              style={{ minHeight: 44, fontSize: 14, fontWeight: 500 }}
              data-testid="share-url"
            />
            <div className="lens-panel__share-buttons">
              <button type="button" className="lens-panel__chip-link" onClick={handleCopy} style={{ minHeight: 44 }} data-testid="share-copy">
                {copied ? "Copied" : "Copy link"}
              </button>
              {/* Opening the client's own link would count as the client
                  opening it; the preview shows the same page and stamps nothing. */}
              {lastShareProposalId !== null && (
                <a className="lens-panel__chip-link" href={`/proposal-preview/${encodeURIComponent(lastShareProposalId)}`}
                  target="_blank" rel="noopener noreferrer" style={{ minHeight: 44 }} data-testid="share-preview">
                  Preview as the client
                </a>
              )}
            </div>
            {/* There, empty, from when the link is made, so a refused copy is read out when it is said. */}
            <p className={copyRefused ? "lens-panel__note" : "vv-sr-only"} role="status" data-testid="share-copy-refused">
              {copyRefused ? "The browser did not allow copying. The link is selected: copy it from the box." : ""}
            </p>
          </div>
        )}
      </LensPanelSection>
    </LensPanel>
  );
}
