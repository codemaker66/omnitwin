import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { FIRST_WAITING_REQUEST, NightDaySchema, dayBoardRequestPath } from "@omnitwin/types";
import {
  ANALYTICS_ROLES, awaitsVenue, canDraftWithAI, CLIENT_SEARCH_ROLES, COMMERCIAL_ROLES, CRM_PIPELINE_ROLES,
  DIARY_WRITE_ROLES, diaryVenueOf, EVENT_SCOPED_ROLES, hasRole, INVENTORY_WRITE_ROLES, LOADOUT_ROLES, NIGHTS_ROLES, PRICING_READ_ROLES, REVIEW_QUEUE_ROLES,
  replyVenueOf, ROTA_TAB_ROLES, setupSheetsVenueOf, TEAM_TAB_ROLES, VENUE_DAY_ROLES, WORKSPACE_ROLES,
} from "../lib/role-capabilities.js";
import { DashboardLayout, NAV_ITEMS, type DashboardView } from "../components/dashboard/DashboardLayout.js";
import { VenueNotConnected } from "../components/dashboard/VenueNotConnected.js";
import { EnquiriesView } from "../components/dashboard/EnquiriesView.js";
import { ReviewsView } from "../components/dashboard/ReviewsView.js";
import { NightsDesk } from "../components/dashboard/NightsDesk.js";
import { ClientsDesk } from "../components/dashboard/ClientsDesk.js";
import { clientRefFromSearchValue, clientRefToSearchValue, type ClientRef } from "../components/dashboard/clients/clients-desk-format.js";
import { LoadoutsView } from "../components/dashboard/LoadoutsView.js";
import { VenueSettings } from "../components/dashboard/VenueSettings.js";
import { AdminPanel } from "../components/dashboard/AdminPanel.js";
import { StuckWork } from "../components/dashboard/StuckWork.js";
import { InventoryPanel } from "../components/dashboard/inventory/InventoryPanel.js";
import { ExecutiveAnalyticsView } from "../components/dashboard/ExecutiveAnalyticsView.js";
import { ProposalsDesk } from "../components/dashboard/ProposalsDesk.js";
import { arrivalIn, arrivalState } from "../components/dashboard/proposals/proposal-arrival.js";
import type { ProposalArrival } from "../components/dashboard/proposals/start-from-enquiry.js";
import { PipelineDesk } from "../components/dashboard/PipelineDesk.js";
import { OnboardingView } from "../components/dashboard/OnboardingView.js";
import { PricingDesk } from "../components/dashboard/pricing/PricingDesk.js";
import { RotaView } from "../components/dashboard/rota/RotaView.js";
import { TeamView } from "../components/dashboard/TeamView.js";
import { useAuthStore } from "../stores/auth-store.js";

// ---------------------------------------------------------------------------
// DashboardPage — hallkeeper management interface
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Punch list #34 — cross-view enquiry navigation with return context
//
// When the user opens an enquiry from a client on the Clients desk, the
// enquiry id is kept and the view switches to "enquiries" with it selected.
// The address keeps the Clients desk's own state (?q= and ?client=), so the
// detail's "Back to profile" returns to the client exactly as it was left,
// rather than to the top of the unfiltered enquiry list.
// ---------------------------------------------------------------------------

interface EnquiryReturnContext {
  readonly enquiryId: string;
}

const DASHBOARD_VIEW_VALUES: readonly DashboardView[] = [
  "enquiries",
  "pipeline",
  "reviews",
  "nights",
  "analytics",
  "proposals",
  "pricing",
  "search",
  "loadouts",
  "settings",
  "team",
  "inventory",
  "rota",
  "onboarding",
  "admin",
  "stuckWork",
];

// Pipeline is PipelineDesk, which reads api/crm.js (routes/crm.ts
// and routes/opportunities.ts); Proposals reads api/proposals.js. Both routes
// gate on canManageCommercial today, but each view keeps its own set so each
// tab names the gate it mirrors. See lib/role-capabilities.ts
// CRM_PIPELINE_ROLES and COMMERCIAL_ROLES.
const CRM_PIPELINE_VIEWS = new Set<DashboardView>(["pipeline"]);
const COMMERCIAL_VIEWS = new Set<DashboardView>(["proposals"]);
// Analytics, Client Search and the review queue each answer to their own API
// gate: the analytics tab mirrors GET /analytics/venue-dashboard
// (canManageCommercial), /clients gates on canManageVenue, and the
// pending-review queue takes the review state machine's own role set. See
// lib/role-capabilities.ts for each mirror.
const ANALYTICS_VIEWS = new Set<DashboardView>(["analytics"]);
const CLIENT_SEARCH_VIEWS = new Set<DashboardView>(["search"]);
const REVIEW_QUEUE_VIEWS = new Set<DashboardView>(["reviews"]);
// Nights mirrors the list and the look through of routes/night-close.ts
// (canAdministerVenue). See lib/role-capabilities.ts NIGHTS_ROLES.
const NIGHTS_VIEWS = new Set<DashboardView>(["nights"]);
// The Rota mirrors routes/rota.ts: the venue's whole team is answered (the
// week for the floor, their own shifts for everyone else in it). See
// lib/role-capabilities.ts ROTA_TAB_ROLES.
const ROTA_VIEWS = new Set<DashboardView>(["rota"]);
// Pricing mirrors routes/pricing-desk.ts: the commercial team reads the
// price list; the desk itself shows edit controls only to those who set
// prices. See lib/role-capabilities.ts PRICING_READ_ROLES.
const PRICING_VIEWS = new Set<DashboardView>(["pricing"]);
// The Team mirrors routes/venue-team.ts (canManageVenueTeam): the venue's
// administrators, and platform admins through the shortcut above. See
// lib/role-capabilities.ts TEAM_TAB_ROLES.
const TEAM_VIEWS = new Set<DashboardView>(["team"]);
// Reference loadouts mirror routes/reference-loadouts.ts, whose reads gate on
// canManageVenue: the venue floor, and platform admins through the shortcut
// above. See lib/role-capabilities.ts LOADOUT_ROLES.
const LOADOUT_VIEWS = new Set<DashboardView>(["loadouts"]);
const ADMIN_ONLY_VIEWS = new Set<DashboardView>(["onboarding", "admin", "stuckWork"]);
/** The views of one venue's work: all but the platform's own. */
type VenueView = Exclude<DashboardView, "onboarding" | "admin" | "stuckWork">;
function isVenueView(view: DashboardView): view is VenueView {
  return !ADMIN_ONLY_VIEWS.has(view);
}
/** What each venue view means to an account not connected to a venue yet:
 *  it is shown this, in the view's name, and no venue read is made. Every
 *  venue view has its line, so a view added later cannot skip the notice. */
const NOT_CONNECTED: Readonly<Record<VenueView, string>> = {
  enquiries: "there is no enquiry inbox to show",
  pipeline: "there is no pipeline to show",
  reviews: "there are no layouts to review",
  nights: "there are no nights to show",
  analytics: "there are no figures to show",
  proposals: "there are no proposals to show",
  pricing: "there is no price list to show",
  search: "there are no clients to show",
  loadouts: "there are no reference loadouts to show",
  settings: "there are no venue settings to show",
  team: "there is no team to show",
  inventory: "there is no inventory to show",
  rota: "there is no rota to show",
};
/** The views set as desks, full-bleed on the sage ground. */
const DESK_VIEWS = new Set<DashboardView>(["enquiries", "reviews", "nights", "search", "pipeline", "proposals", "pricing"]);
/** The Proposals desk on the accepted ones with no whole deposit on record. */
const DEPOSITS_TO_COME_HREF = "/dashboard?view=proposals&deposit=to_come";
/** The Proposals desk on the accepted ones whose agreement nobody has signed. */
const AGREEMENTS_UNSIGNED_HREF = "/dashboard?view=proposals&agreement=unsigned";
/** The Day Board, open on the request to answer first. */
const REQUESTS_WAITING_HREF = dayBoardRequestPath(FIRST_WAITING_REQUEST);
type PlatformRole = "none" | "operator" | "admin";

export function dashboardViewFromSearchValue(value: string | null): DashboardView | null {
  if (value === null) return null;
  return DASHBOARD_VIEW_VALUES.find((candidate) => candidate === value) ?? null;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** The `config` deep-link parameter, validated. A view that pre-selects a
 *  record from a URL must not accept arbitrary text: an id the list cannot
 *  match is simply no selection, not an error state for the reviewer. */
export function configIdFromSearchValue(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return UUID_PATTERN.test(trimmed) ? trimmed : null;
}

/** The night the Nights desk opens from the address (?night=2026-11-14): a day a night can be kept for, or none. */
export function nightFromSearchValue(value: string | null): string | null {
  const day = NightDaySchema.safeParse(value);
  return day.success ? day.data : null;
}

/** The deal the pipeline opens from the address (?opportunity=): a uuid, or none. */
export function opportunityIdFromSearchValue(value: string | null): string | null {
  return configIdFromSearchValue(value);
}

export function canOpenDashboardView(view: DashboardView, role: string | null, platformRole: PlatformRole = "none"): boolean {
  if (role === null) return false;
  // Caterers are event-scoped: they reach an event through a share, never the
  // venue dashboard (goal 18 §6 decision 6a).
  if (hasRole(EVENT_SCOPED_ROLES, role)) return false;
  if (ADMIN_ONLY_VIEWS.has(view)) return platformRole === "admin";
  // Venue stock is checked BEFORE the platform-admin shortcut: a Venviewer
  // platform admin is not a member of this venue and holds no stock
  // authority over it. Putting the shortcut first silently granted it.
  if (view === "inventory") return hasRole(INVENTORY_WRITE_ROLES, role);
  if (platformRole === "admin") return true;
  if (CRM_PIPELINE_VIEWS.has(view)) return hasRole(CRM_PIPELINE_ROLES, role);
  if (COMMERCIAL_VIEWS.has(view)) return hasRole(COMMERCIAL_ROLES, role);
  if (ANALYTICS_VIEWS.has(view)) return hasRole(ANALYTICS_ROLES, role);
  if (CLIENT_SEARCH_VIEWS.has(view)) return hasRole(CLIENT_SEARCH_ROLES, role);
  if (REVIEW_QUEUE_VIEWS.has(view)) return hasRole(REVIEW_QUEUE_ROLES, role);
  if (NIGHTS_VIEWS.has(view)) return hasRole(NIGHTS_ROLES, role);
  if (ROTA_VIEWS.has(view)) return hasRole(ROTA_TAB_ROLES, role);
  if (PRICING_VIEWS.has(view)) return hasRole(PRICING_READ_ROLES, role);
  if (TEAM_VIEWS.has(view)) return hasRole(TEAM_TAB_ROLES, role);
  if (LOADOUT_VIEWS.has(view)) return hasRole(LOADOUT_ROLES, role);
  return hasRole(WORKSPACE_ROLES, role);
}

export function defaultDashboardViewForRole(_role: string | null): DashboardView {
  return "enquiries";
}

export function initialDashboardViewForRole(
  requestedView: DashboardView | null,
  role: string | null,
  platformRole: PlatformRole = "none",
): DashboardView {
  if (requestedView !== null && canOpenDashboardView(requestedView, role, platformRole)) return requestedView;
  const defaultView = defaultDashboardViewForRole(role);
  return canOpenDashboardView(defaultView, role, platformRole) ? defaultView : "enquiries";
}

function DashboardAccessDenied({
  requestedView,
  onOpenDefault,
  defaultView,
}: {
  readonly requestedView: DashboardView;
  readonly onOpenDefault: () => void;
  readonly defaultView: DashboardView;
}): React.ReactElement {
  const defaultLabel = defaultView === "analytics" ? "Open analytics" : "Open enquiries";
  return (
    <section className="vv-state-panel" role="alert">
      <p className="vv-state-kicker">Role restricted</p>
      <h1>That dashboard surface is not available for this role</h1>
      <p>
        The requested view "{requestedView}" is held back because it can change commercial, deployment, or admin records.
        Open a permitted dashboard view or ask an admin to update your workspace role.
      </p>
      <button type="button" className="vv-button primary" onClick={onOpenDefault}>
        {defaultLabel}
      </button>
    </section>
  );
}

export function DashboardPage(): React.ReactElement {
  const [searchParams, setSearchParams] = useSearchParams();
  const userRole = useAuthStore((state) => state.user?.role ?? null);
  const userPlatformRole = useAuthStore((state) => state.user?.platformRole ?? "none");
  const notConnected = useAuthStore((state) => awaitsVenue(state.user));
  const diaryVenueId = useAuthStore((state) => diaryVenueOf(state.user));
  // The general AI drafts answer only the venue's own team (T-656).
  const canDraft = useAuthStore((state) => canDraftWithAI(state.user));
  const replyVenueId = useAuthStore((state) => replyVenueOf(state.user));
  const setupSheetsVenueId = useAuthStore((state) => setupSheetsVenueOf(state.user));
  const requestedView = useMemo(
    () => dashboardViewFromSearchValue(searchParams.get("view")),
    [searchParams],
  );
  // The review open on the reviews desk is in the address as ?review=:id, so
  // a reload or a shared link returns to it. The reviewer email's "Open
  // Review" button still links here as ?config=:id. Anything that is not a
  // uuid is ignored rather than handed to the desk as a selection.
  const requestedReviewId = useMemo(
    () => configIdFromSearchValue(searchParams.get("review")) ?? configIdFromSearchValue(searchParams.get("config")),
    [searchParams],
  );
  // The night open on the Nights desk, which is also where last night's line
  // on the Day Board leads: /dashboard?view=nights&night=2026-11-14.
  const requestedNight = useMemo(
    () => nightFromSearchValue(searchParams.get("night")),
    [searchParams],
  );
  // Create opportunity on the Enquiries desk lands on its deal as
  // /dashboard?view=pipeline&opportunity=:id, and the address then follows
  // the deal that is open.
  const requestedOpportunityId = useMemo(
    () => opportunityIdFromSearchValue(searchParams.get("opportunity")),
    [searchParams],
  );
  // A proposal opened from the Clients desk: /dashboard?view=proposals&proposal=:id.
  const requestedProposalId = useMemo(
    () => opportunityIdFromSearchValue(searchParams.get("proposal")),
    [searchParams],
  );
  // Opened by Write the proposal on an enquiry: said beside the address, and
  // taken out of the browser's history as the desk reads it, so a reload, Back
  // or a link shared opens the proposal and starts nothing.
  const { state: routerState } = useLocation() as { readonly state: unknown };
  const arrival = useMemo(() => arrivalIn(routerState), [routerState]);
  const handleArrivalTaken = useCallback((): void => {
    setSearchParams((previous) => previous, { replace: true, state: null });
  }, [setSearchParams]);
  // The accepted proposals with no whole deposit on record (DEPOSITS_TO_COME_HREF).
  const depositsAsked = searchParams.get("deposit") === "to_come";
  // Those whose agreement nobody has signed (AGREEMENTS_UNSIGNED_HREF).
  const agreementsAsked = searchParams.get("agreement") === "unsigned";
  // The enquiry the team's email about it opens, behind their sign-in:
  // /dashboard?view=enquiries&enquiry=:id (the API's enquiryDeskUrl). The
  // enquiry carries the layout a guest sent with it.
  const requestedEnquiryId = useMemo(
    () => configIdFromSearchValue(searchParams.get("enquiry")),
    [searchParams],
  );
  const requestedClientQuery = (searchParams.get("q") ?? "").trim();
  const requestedClient = useMemo(
    () => clientRefFromSearchValue(searchParams.get("client")),
    [searchParams],
  );
  const [view, setView] = useState<DashboardView>(() => initialDashboardViewForRole(requestedView, userRole, userPlatformRole));
  const [enquiryReturnContext, setEnquiryReturnContext] = useState<EnquiryReturnContext | null>(null);

  useEffect(() => {
    if (requestedView !== null) {
      if (!canOpenDashboardView(requestedView, userRole, userPlatformRole)) return;
      setView(requestedView);
      setEnquiryReturnContext(null);
      return;
    }

    const defaultView = defaultDashboardViewForRole(userRole);
    if (!canOpenDashboardView(defaultView, userRole, userPlatformRole)) return;
    setView(defaultView);
    setEnquiryReturnContext(null);
  }, [requestedView, userPlatformRole, userRole]);

  const deniedRequestedView = requestedView !== null && userRole !== null && !canOpenDashboardView(requestedView, userRole, userPlatformRole)
    ? requestedView
    : null;

  const handleViewChange = (newView: DashboardView): void => {
    // Inventory may hold this router transition while a correction is dirty.
    // Its accepted URL effect must own unmounting the editor. Other subviews
    // retain their existing local profile/return-context navigation behaviour.
    if (view !== "inventory" || newView === "inventory") {
      setView(newView);
      setEnquiryReturnContext(null);
    }
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("view", newView);
    if (newView !== "pipeline") nextParams.delete("opportunity");
    if (newView !== "reviews") { nextParams.delete("review"); nextParams.delete("config"); }
    if (newView !== "nights") nextParams.delete("night");
    if (newView !== "proposals") { nextParams.delete("proposal"); nextParams.delete("deposit"); nextParams.delete("agreement"); }
    if (newView !== "search") { nextParams.delete("q"); nextParams.delete("client"); }
    nextParams.delete("enquiry");
    nextParams.delete("call");
    setSearchParams(nextParams);
  };

  /** Opens another view on one record, as a step the browser's Back undoes. */
  const openRecord = (target: DashboardView, param: "opportunity" | "proposal" | "client", id: string, state: unknown = null): void => {
    setView(target);
    setEnquiryReturnContext(null);
    const nextParams = new URLSearchParams(searchParams);
    for (const stale of ["opportunity", "proposal", "deposit", "agreement", "q", "client", "enquiry", "night"]) nextParams.delete(stale);
    nextParams.set("view", target);
    nextParams.set(param, id);
    setSearchParams(nextParams, { state });
  };

  const handleOpenOpportunity = (opportunityId: string): void => { openRecord("pipeline", "opportunity", opportunityId); };
  const handleOpenProposal = (proposalId: string): void => { openRecord("proposals", "proposal", proposalId); };
  const handleProposalFromEnquiry = (opened: ProposalArrival): void => {
    openRecord("proposals", "proposal", opened.proposalId, arrivalState(opened));
  };
  const handleOpenContact = (contactId: string): void => {
    openRecord("search", "client", clientRefToSearchValue({ kind: "contact", id: contactId }));
  };

  const handleProposalShown = useCallback((proposalId: string | null): void => {
    setSearchParams((previous) => {
      if ((previous.get("proposal") ?? null) === proposalId) return previous;
      const nextParams = new URLSearchParams(previous);
      if (proposalId === null) nextParams.delete("proposal");
      else nextParams.set("proposal", proposalId);
      return nextParams;
    }, { replace: true });
  }, [setSearchParams]);

  // One list at a time: each of the two takes the other's place in the
  // address, in one step (two changes in one press do not build on each other).
  const handleDepositsShown = useCallback((shown: boolean): void => {
    setSearchParams((previous) => {
      if ((previous.get("deposit") === "to_come") === shown) return previous;
      const nextParams = new URLSearchParams(previous);
      if (shown) { nextParams.set("deposit", "to_come"); nextParams.delete("agreement"); }
      else nextParams.delete("deposit");
      return nextParams;
    }, { replace: true });
  }, [setSearchParams]);

  const handleAgreementsShown = useCallback((shown: boolean): void => {
    setSearchParams((previous) => {
      if ((previous.get("agreement") === "unsigned") === shown) return previous;
      const nextParams = new URLSearchParams(previous);
      if (shown) { nextParams.set("agreement", "unsigned"); nextParams.delete("deposit"); }
      else nextParams.delete("agreement");
      return nextParams;
    }, { replace: true });
  }, [setSearchParams]);

  // The Clients desk keeps what was typed (?q=, replaced as it is typed) and
  // the client open (?client=, a step of its own), so a reload returns to
  // both and the browser's Back closes the client onto the results.
  const handleClientQueryChange = useCallback((query: string): void => {
    setSearchParams((previous) => {
      const trimmed = query.trim();
      if ((previous.get("q") ?? "") === trimmed) return previous;
      const nextParams = new URLSearchParams(previous);
      if (trimmed === "") nextParams.delete("q");
      else nextParams.set("q", trimmed);
      return nextParams;
    }, { replace: true });
  }, [setSearchParams]);

  const handleClientChange = useCallback((client: ClientRef | null): void => {
    setSearchParams((previous) => {
      const value = client === null ? null : clientRefToSearchValue(client);
      if ((previous.get("client") ?? null) === value) return previous;
      const nextParams = new URLSearchParams(previous);
      if (value === null) nextParams.delete("client");
      else nextParams.set("client", value);
      return nextParams;
    });
  }, [setSearchParams]);

  const handleOpportunityShown = useCallback((opportunityId: string | null): void => {
    setSearchParams((previous) => {
      if ((previous.get("opportunity") ?? null) === opportunityId) return previous;
      const nextParams = new URLSearchParams(previous);
      if (opportunityId === null) nextParams.delete("opportunity");
      else nextParams.set("opportunity", opportunityId);
      return nextParams;
    }, { replace: true });
  }, [setSearchParams]);

  const handleReviewShown = useCallback((reviewId: string | null): void => {
    setSearchParams((previous) => {
      if ((previous.get("review") ?? null) === reviewId && !previous.has("config")) return previous;
      const nextParams = new URLSearchParams(previous);
      nextParams.delete("config");
      if (reviewId === null) nextParams.delete("review");
      else nextParams.set("review", reviewId);
      return nextParams;
    }, { replace: true });
  }, [setSearchParams]);

  const handleNightShown = useCallback((day: string | null): void => {
    setSearchParams((previous) => {
      if ((previous.get("night") ?? null) === day) return previous;
      const nextParams = new URLSearchParams(previous);
      if (day === null) nextParams.delete("night");
      else nextParams.set("night", day);
      return nextParams;
    }, { replace: true });
  }, [setSearchParams]);

  const callAsked = searchParams.get("call");
  const logCallAsked = callAsked === null || callAsked === "new" ? callAsked === "new" : callAsked;
  const handleLogCallShown = useCallback((): void => {
    setSearchParams((previous) => {
      const nextParams = new URLSearchParams(previous);
      nextParams.delete("call");
      return nextParams;
    }, { replace: true });
  }, [setSearchParams]);

  const handleOpenDefaultView = (): void => {
    handleViewChange(defaultDashboardViewForRole(userRole));
  };

  // From a client on the Clients desk: the enquiry opens on the Enquiries
  // desk. The address still names the client, so closing the enquiry (or a
  // reload) returns to it.
  const handleViewEnquiryFromClient = (enquiryId: string): void => {
    setEnquiryReturnContext({ enquiryId });
    setView("enquiries");
  };

  // Called by EnquiriesView when its detail "Back" is clicked AND a return
  // context is in scope: back to the client it was opened from.
  const handleEnquiryDetailClose = (): void => {
    if (enquiryReturnContext === null) return;
    setEnquiryReturnContext(null);
    setView("search");
  };

  // An account that works at a venue but is not connected to one yet is told
  // so in the view's own name, and the view, whose reads would each be
  // refused, is never opened.
  const notConnectedConsequence = notConnected && deniedRequestedView === null && isVenueView(view) ? NOT_CONNECTED[view] : undefined;

  const renderContent = (): React.ReactElement => {
    if (deniedRequestedView !== null) {
      return (
        <DashboardAccessDenied
          requestedView={deniedRequestedView}
          defaultView={defaultDashboardViewForRole(userRole)}
          onOpenDefault={handleOpenDefaultView}
        />
      );
    }
    if (notConnectedConsequence !== undefined) {
      const title = NAV_ITEMS.find((item) => item.view === view)?.label ?? "Dashboard";
      return <VenueNotConnected title={title} consequence={notConnectedConsequence} />;
    }

    switch (view) {
      case "enquiries":
        return (
          <EnquiriesView
            initialSelectedId={enquiryReturnContext?.enquiryId ?? requestedEnquiryId}
            onDetailClose={enquiryReturnContext !== null ? handleEnquiryDetailClose : undefined}
            // The commercial API refuses anyone outside the venue's commercial
            // team, and "pipeline" is the view that capability already gates,
            // so the button and the tab agree by construction.
            canCreateOpportunity={canOpenDashboardView("pipeline", userRole, userPlatformRole)}
            onOpenOpportunity={handleOpenOpportunity}
            onOpenProposal={handleProposalFromEnquiry}
            // The Diary's own write rule, so the link and the drawer agree.
            canHoldDate={hasRole(DIARY_WRITE_ROLES, userRole)}
            // Find's rule for whose Diary is read, so neither is refused.
            diaryVenueId={diaryVenueId}
            // POST /ai/drafts's own rule, so no one is offered a refusal.
            canDraftWithAI={canDraft}
            // The first-response report's and the reply alarm's own rule.
            replyVenueId={replyVenueId}
            // The same team reads the proposals (canManageCommercial).
            depositsHref={DEPOSITS_TO_COME_HREF}
            agreementsHref={AGREEMENTS_UNSIGNED_HREF}
            // Whoever may answer a request is let onto the Day Board; sales is neither.
            requestsHref={hasRole(VENUE_DAY_ROLES, userRole) ? REQUESTS_WAITING_HREF : null}
            // Whoever may open a setup sheet of the venue's: its floor, never sales.
            setupSheetsVenueId={setupSheetsVenueId}
            // The same people say on an event's day that a department knows its numbers.
            passesNumbersOn={hasRole(VENUE_DAY_ROLES, userRole)}
            // Find's "Log a call", /dashboard?view=enquiries&call=new, or the record of one begun in Write down.
            logCallAsked={logCallAsked}
            onLogCallShown={handleLogCallShown}
          />
        );
      case "pipeline":
        return (
          // "Open in Clients" only for those Clients admits: sales works the
          // pipeline but not the Clients desk (Blake's C2), and was led to a
          // refusal.
          <PipelineDesk opportunityId={requestedOpportunityId} onOpportunityShown={handleOpportunityShown}
            onOpenProposal={handleOpenProposal}
            onOpenClient={canOpenDashboardView("search", userRole, userPlatformRole) ? handleOpenContact : undefined} />
        );
      case "reviews":
        return <ReviewsView reviewId={requestedReviewId} onReviewShown={handleReviewShown} />;
      case "nights":
        return <NightsDesk nightDay={requestedNight} onNightShown={handleNightShown} />;
      case "analytics":
        return <ExecutiveAnalyticsView />;
      case "proposals":
        return (
          <ProposalsDesk proposalId={requestedProposalId} onProposalShown={handleProposalShown} onOpenDeal={handleOpenOpportunity}
            arrival={arrival} onArrivalTaken={handleArrivalTaken}
            depositsAsked={depositsAsked} onDepositsShown={handleDepositsShown} agreementsAsked={agreementsAsked} onAgreementsShown={handleAgreementsShown} />
        );
      case "pricing":
        return <PricingDesk />;
      case "search":
        return (
          <ClientsDesk
            query={requestedClientQuery}
            client={requestedClient}
            onQueryChange={handleClientQueryChange}
            onClientChange={handleClientChange}
            // The contact, organisation, deal and proposal results are the
            // commercial record; the pipeline is the view that gates it.
            canSeeCommercial={canOpenDashboardView("pipeline", userRole, userPlatformRole)}
            onOpenDeal={handleOpenOpportunity}
            onOpenProposal={handleOpenProposal}
            onViewEnquiry={handleViewEnquiryFromClient}
          />
        );
      case "loadouts":
        return <LoadoutsView />;
      case "settings":
        return <VenueSettings />;
      case "team":
        return <TeamView />;
      case "inventory":
        return <InventoryPanel />;
      case "rota":
        return <RotaView />;
      case "onboarding":
        return <OnboardingView />;
      case "admin":
        return <AdminPanel />;
      case "stuckWork":
        return <StuckWork />;
    }
  };

  // The Team draws its own ivory sheet on the Rota's sage ground.
  const surface = deniedRequestedView !== null ? undefined
    : notConnectedConsequence !== undefined || view === "rota" || view === "team" ? "rota" as const
    : DESK_VIEWS.has(view) ? "desk" as const : undefined;

  return (
    <DashboardLayout activeView={view} onViewChange={handleViewChange} surface={surface}>
      {renderContent()}
    </DashboardLayout>
  );
}
