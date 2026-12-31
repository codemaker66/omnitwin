// ---------------------------------------------------------------------------
// Role capabilities — the one place the web decides what a role may reach
//
// Every set here mirrors a named gate in the API, and the comment above it
// says which. That pairing is the point: a navigation entry the API refuses is
// a dead end, and a route gate wider than its API is a 403 the user walked
// into. role-capabilities.test.ts holds the two together.
//
// Before this module the same matrix lived in five places — DashboardLayout,
// DashboardPage, router.tsx, role-routing.ts and event-access.ts — and had
// already drifted apart in four of them.
//
// Platform administrators are a different axis: `platformRole` is separate
// from the venue role (see packages/types/src/user.ts), so each consumer
// checks it alongside these sets rather than finding it inside them.
// ---------------------------------------------------------------------------

import type { NoteLinkKind } from "@omnitwin/types";
import { CONTRACT_TERMS_EDIT_ROLES, VENUE_ADMINISTRATION_ROLES } from "@omnitwin/types/user";
import { VENUE_TEAM_INVITER_ROLES } from "@omnitwin/types/venue-team";

/** Mirrors `canManageVenue` — the base "works this venue's floor" capability. */
export const VENUE_FLOOR_ROLES = ["admin", "manager", "staff", "hallkeeper"] as const;

/**
 * The Reference loadouts tab: both reads behind it, a room's loadouts and one
 * loadout with its photos (`GET /venues/:venueId/spaces/:spaceId/loadouts[/:id]`),
 * gate on `canManageVenue` (`routes/reference-loadouts.ts`), as every loadout
 * write already did. The venue floor and a platform admin are offered it;
 * sales and planners are not, since a tab the API refuses is a dead end.
 */
export const LOADOUT_ROLES = VENUE_FLOOR_ROLES;

/** Mirrors `canAdministerVenue` — the venue record, its spaces and its
 *  changeover times — from the one list in @omnitwin/types the API reads.
 *  Pricing-rule writes are narrower (`PRICING_WRITE_ROLES` below: admin and
 *  manager). */
export const VENUE_ADMIN_ROLES = VENUE_ADMINISTRATION_ROLES;

/** `canAdministerVenue` itself: a venue administration role at this venue,
 *  or a Venviewer platform administrator at any. */
export function administersVenue(
  user: { readonly role: string; readonly venueId: string | null; readonly platformRole: string } | null,
  venueId: string | null,
): boolean {
  if (user === null || venueId === null) return false;
  if (user.platformRole === "admin") return true;
  return user.venueId === venueId && hasRole(VENUE_ADMIN_ROLES, user.role);
}

/**
 * Mirrors `canManageCommercial` — proposals, quotes, enquiries, revenue.
 *
 * Proposals is `ProposalsDesk` → `api/proposals.js`, and after #19 every
 * proposals route gates on `canManageCommercial` (`routes/proposals.ts`), so
 * the whole set may open the tab. #24 does not narrow it.
 */
export const COMMERCIAL_ROLES = ["admin", "manager", "staff", "sales"] as const;

/** `canSetContractTerms` (`utils/query.ts`): who changes the terms every new
 *  agreement is prepared from. The commercial team reads them. */
export function setsContractTerms(
  user: { readonly role: string; readonly venueId: string | null; readonly platformRole: string } | null,
  venueId: string | null,
): boolean {
  if (user === null || venueId === null) return false;
  if (user.platformRole === "admin") return true;
  return user.venueId === venueId && hasRole(CONTRACT_TERMS_EDIT_ROLES, user.role);
}

/**
 * The Pricing tab: `GET /venues/:venueId/pricing-desk` reads
 * `canManageCommercial` (`routes/pricing-desk.ts`), so the commercial team
 * reads the price list and who changed each rate; the hallkeeper, who does
 * not see prices (goal 18 decision 6b), is not offered it.
 */
export const PRICING_READ_ROLES = COMMERCIAL_ROLES;

/**
 * Who sets a price, sees the desk's edit controls and its suggestions: the
 * API's `PRICING_WRITE_ROLES` (`canWritePricing`), read from the one list in
 * @omnitwin/types so the two cannot drift. Everyone else on the desk is told
 * who can.
 */
export { PRICING_WRITE_ROLES } from "@omnitwin/types/pricing-desk";

/**
 * The Analytics tab. What it opens is `ExecutiveAnalyticsView`, whose only
 * call is `getVenueDashboardAnalytics()` → `GET /analytics/venue-dashboard`,
 * and that route reads `canManageCommercial` (`routes/revenue-analytics.ts`):
 * admin, manager, staff and sales, never the hallkeeper — the priced half of
 * decision 6b. Room utilisation keeps `canManageVenue`, but no web surface
 * calls `/analytics/room-utilisation` on its own; its rows arrive inside the
 * venue-dashboard payload, so it needs no nav gate.
 */
export const ANALYTICS_ROLES = COMMERCIAL_ROLES;

/**
 * The Clients desk. Mirrors `canReadClients` (`utils/query.ts`): its search,
 * recent and upcoming lists and the client and guest profiles admit the venue
 * floor and sales (People Book design §6.7, approved 18 October 2026); planner,
 * client and caterer are refused. The commercial record inside it (contacts,
 * organisations, deals, proposals) is further limited to the roles
 * `canManageCommercial` admits, so a hallkeeper still finds none of it.
 */
export const CLIENT_SEARCH_ROLES = ["admin", "manager", "staff", "hallkeeper", "sales"] as const;

/**
 * The pending-review queue. Mirrors `VENUE_REVIEW_ROLES` in the API's
 * `state-machines/config-review.ts`, which now gates both the ten review
 * transitions and `GET /configurations/reviews/pending` — one set, so a role
 * that may approve a review can also list it. Hallkeeper, planner and sales
 * are refused there and are no longer offered the tab.
 */
export const REVIEW_QUEUE_ROLES = ["admin", "manager", "staff"] as const;

/**
 * Mirrors `canWriteEvents` / `isEventWriteRole` (`utils/query.ts`): creating
 * and changing events, freezing a phase's layout (`routes/phase-layout-
 * snapshots.ts`) and guest-flow replays. Sales sells the room; the venue team
 * runs the day.
 */
export const EVENT_WRITE_ROLES = ["admin", "manager", "staff"] as const;

/**
 * Mirrors `DIARY_WRITE_ROLES` (`services/booking-mutations.ts`, and the
 * booking state machine's transition roles): creating, moving, editing and
 * deciding bookings, on the Diary and on the planner's When ribbon. The
 * hallkeeper reads the Diary but never writes it; a Diary control offered
 * outside this set ends in a 403.
 */
export const DIARY_WRITE_ROLES = ["admin", "staff"] as const;

/** Whether this person reads a venue's proposals, deals and quotes. Mirrors
 *  `canManageCommercial` (`utils/query.ts`), a platform admin's pass included. */
export function managesCommercial(user: { readonly role: string; readonly venueId: string | null; readonly platformRole: string } | null, venueId: string): boolean {
  if (user === null) return false;
  return user.platformRole === "admin" || (user.venueId === venueId && hasRole(COMMERCIAL_ROLES, user.role));
}

/**
 * Who may bring an enquiry's date along with a booking that was moved
 * (`POST /bookings/:id/bring-along`, T-948): whoever may move the booking at
 * that venue, and a platform admin. A deal's is the commercial team's.
 */
export function bringsEnquiry(user: { readonly role: string; readonly venueId: string | null; readonly platformRole: string } | null, venueId: string): boolean {
  if (user === null) return false;
  return user.platformRole === "admin" || (user.venueId === venueId && hasRole(DIARY_WRITE_ROLES, user.role));
}

/** The client's side of an event: the people the venue plans for, admitted to
 *  an event by the venue's own list for it rather than by a venue role (goal 19 D2). */
export const CLIENT_SIDE_ROLES = ["client", "planner"] as const;

/** Who keeps a venue's inventory (its stock, reservations and internal
 *  requests): the server's `INVENTORY_ADJUSTER_ROLES`, held equal by test. */
export const INVENTORY_WRITE_ROLES = ["admin", "manager"] as const;

/** Mirrors `DIARY_READ_ROLES` in `ws/diary-live.ts`. */
export const DIARY_ROLES = ["admin", "manager", "staff", "hallkeeper", "sales"] as const;

/** The hallkeeper's day: `/hallkeeper/today`, the Day Board. */
export const VENUE_DAY_ROLES = ["admin", "manager", "staff", "hallkeeper"] as const;

/** Room plans, walkthrough, hallkeeper sheets, ops handoff. The planner
 *  offers its Sheet buttons by this list too (VerticalToolbox.tsx), so it
 *  never offers a signed-in person a sheet the route refuses them. */
export const VENUE_ROOM_ROLES = ["admin", "manager", "staff", "hallkeeper", "planner"] as const;

/** Who may open the planner corridor. */
export const PLANNER_ROLES = ["admin", "manager", "staff", "planner"] as const;

/** Who may reach `/dashboard` at all. */
export const WORKSPACE_ROLES = ["admin", "manager", "staff", "sales", "hallkeeper", "planner"] as const;

/**
 * The CRM pipeline: `GET /crm/pipeline`, `/crm/pipeline/value`,
 * `POST /crm/from-enquiry/:id` and the `/opportunities` routes all read
 * `canManageCommercial` (`routes/crm.ts`, `routes/opportunities.ts`), so the
 * Pipeline tab, and the Enquiries desk's "Create opportunity", are offered to
 * exactly that set: admin, manager, staff and sales.
 */
export const CRM_PIPELINE_ROLES = COMMERCIAL_ROLES;

/**
 * The Team tab: who has access at the venue, inviting people and cancelling
 * an invitation. Mirrors `canManageVenueTeam` (`utils/query.ts`), which reads
 * the same list from @omnitwin/types (Blake, 24 October 2026: the venue's
 * administrators invite, any role; managers and staff do not). A platform
 * admin passes that gate as it passes every venue gate, so each consumer
 * checks `platformRole` beside this set.
 */
export const TEAM_TAB_ROLES: readonly string[] = VENUE_TEAM_INVITER_ROLES;

/**
 * The office's nights: the list of nights, looking one through and what is
 * charged for each thing used or damaged. Mirrors `canAdministerVenue` on
 * `GET /venues/:venueId/nights` and `POST …/nights/:day/review`
 * (`routes/night-close.ts`). The floor writes and closes a night on the Day
 * Board; a hallkeeper and sales are refused the list, so neither is led to it.
 * A platform admin passes that gate as it passes every venue gate, so each
 * consumer checks `platformRole` beside this set.
 */
export const NIGHTS_ROLES = VENUE_ADMIN_ROLES;

/** A caterer is event-scoped: it reaches an event through a share, never a venue surface. */
export const EVENT_SCOPED_ROLES = ["caterer"] as const;

export function hasRole(roles: readonly string[], role: string | null | undefined): boolean {
  return role !== null && role !== undefined && roles.includes(role);
}

/** The roles that work at a venue: its floor and its commercial team. */
export const VENUE_MEMBER_ROLES: readonly string[] = [...new Set<string>([...VENUE_FLOOR_ROLES, ...COMMERCIAL_ROLES])];

/**
 * An account that works at a venue but is not connected to one yet (an
 * approved domain with no venue, or an invitation that named none). Every
 * venue gate in the API (`canManageVenue`, `canManageCommercial`) refuses it,
 * so the dashboard says so rather than showing a refusal as a failure. A
 * platform admin reads every venue, and customers (planner, client) have no
 * venue by design: neither is waiting for one.
 */
export function awaitsVenue(user: { readonly role: string; readonly venueId: string | null; readonly platformRole: string } | null): boolean {
  return user !== null && user.venueId === null && user.platformRole !== "admin" && hasRole(VENUE_MEMBER_ROLES, user.role);
}

/**
 * Who opens the Diary page (`/diary`): its readers (DIARY_ROLES) and a
 * platform admin, whatever its venue role, as `GET /calendar`'s
 * `canReadDiary` admits them. The staff header's Diary link, Find and the
 * route's guard all read this one rule, so the Diary is never offered to
 * someone the page then refuses.
 */
export function opensDiary(user: { readonly role: string; readonly platformRole: string } | null | undefined): boolean {
  if (user === null || user === undefined) return false;
  return user.platformRole === "admin" || hasRole(DIARY_ROLES, user.role);
}

/**
 * Who opens the dashboard (`/dashboard`): the workspace roles, and a platform
 * admin whatever its venue role. Sign-in sends every platform admin to its
 * onboarding view (`getDefaultRoute`), whose routes ask for the platform role
 * alone (`authorizePlatformAdmin`, `routes/onboarding.ts`), and
 * `canManageVenue` passes one at any venue. A caterer stays event-scoped
 * whatever its platform role: `canOpenDashboardView` and the staff header
 * refuse it every view, so the guard says so first.
 */
export function opensDashboard(user: { readonly role: string; readonly platformRole: string } | null | undefined): boolean {
  if (user === null || user === undefined) return false;
  return hasRole(WORKSPACE_ROLES, user.role)
    || (user.platformRole === "admin" && !hasRole(EVENT_SCOPED_ROLES, user.role));
}

/**
 * The venue whose Diary this person reads from the staff desks: their own, for
 * the Diary's readers and a platform admin; null for anyone else. Find's day
 * answer and the Enquiries desk's Diary fact both follow it, so neither asks
 * for a Diary the API (`canReadDiary`) would refuse.
 */
export function diaryVenueOf(user: { readonly role: string; readonly venueId: string | null; readonly platformRole: string } | null): string | null {
  if (user === null || awaitsVenue(user)) return null;
  return user.platformRole === "admin" || hasRole(DIARY_ROLES, user.role) ? user.venueId : null;
}

/**
 * The venue whose next approved setup sheets this person is shown on the first
 * screen: their own, for its floor and a platform admin connected to it; null
 * for anyone else. Mirrors `canManageVenue`, which `GET /hallkeeper/venues/
 * :venueId/next-sheets` asks, and so everyone shown them is let onto the Day
 * Board that has the rest. Sales open no sheet. A planner opens those of their
 * own plans, but the venue's week is other people's events.
 */
export function setupSheetsVenueOf(user: { readonly role: string; readonly venueId: string | null; readonly platformRole: string } | null): string | null {
  if (user === null || awaitsVenue(user)) return null;
  return user.platformRole === "admin" || hasRole(VENUE_DAY_ROLES, user.role) ? user.venueId : null;
}

/**
 * Who is offered the general AI draft panel (T-656): someone who works at a
 * venue and is connected to it. `POST /ai/drafts` charges every draft to the
 * venue of the person asking and holds it to that venue's monthly AI
 * allowance, so it answers only the venue's floor and commercial team (a
 * platform admin through the venue it is connected to) and refuses everyone
 * else with 403: a planner or client is a customer, and a caterer is
 * event-scoped. Offering them the panel would be offering a refusal.
 */
export function canDraftWithAI(user: { readonly role: string; readonly venueId: string | null; readonly platformRole: string } | null): boolean {
  if (user === null || user.venueId === null) return false;
  return user.platformRole === "admin" || hasRole(VENUE_MEMBER_ROLES, user.role);
}

/**
 * The venue whose enquiries this person records replies to and reads the
 * reply-time alarm for: their own, when they are on its commercial team;
 * null for anyone else. Mirrors `isVenueCommercialMember` (`utils/query.ts`),
 * which `POST /enquiries/:id/first-response` and `GET /enquiries/reply-alarm`
 * both read: the reply time is the team's own measure, so the floor, a
 * customer and a platform admin acting for no venue are refused.
 */
export function replyVenueOf(user: { readonly role: string; readonly venueId: string | null } | null): string | null {
  if (user === null || user.venueId === null) return null;
  return hasRole(COMMERCIAL_ROLES, user.role) ? user.venueId : null;
}

type NotingUser = { readonly role: string; readonly venueId: string | null; readonly platformRole: string } | null;

/**
 * Whether this person writes and reads the notes on a thing of this kind at
 * this venue. Mirrors `NOTE_ON` (`services/note-links.ts`): an event's and a
 * booking's are the floor's (`canManageVenue`), a person's, an organisation's,
 * an enquiry's and a deal's the commercial team's (`canManageCommercial`), and
 * a platform admin's at any venue.
 */
export function mayNoteOn(kind: NoteLinkKind, user: NotingUser, venueId: string): boolean {
  if (user === null) return false;
  if (user.platformRole === "admin") return true;
  return user.venueId === venueId && hasRole(kind === "event" || kind === "booking" ? VENUE_FLOOR_ROLES : COMMERCIAL_ROLES, user.role);
}

/**
 * The venue the staff header's "Write down" keeps a note at: the person's own,
 * for whoever may write on anything there; null for anyone else, a customer
 * and an event-scoped caterer among them.
 */
export function noteVenueOf(user: NotingUser): string | null {
  if (user === null || user.venueId === null || hasRole(EVENT_SCOPED_ROLES, user.role)) return null;
  return user.platformRole === "admin" || hasRole(VENUE_MEMBER_ROLES, user.role) ? user.venueId : null;
}

/**
 * Whether the Ops lens's compile (`POST /ops/handoff-packs/from-configuration/:id`)
 * would be answered for this person on this layout. The route reads
 * `canAccessResource`: the layout's owner, the venue floor at the layout's
 * venue (`canManageVenue`, VENUE_FLOOR_ROLES) or a platform admin. A layout
 * open through the authenticated load passed that same gate; a shared link's
 * public preview names no owner, so there only the floor at its venue and a
 * platform admin compile. Everyone else keeps the lens's setup plan, which the
 * browser works out, and is told who compiles instead of meeting a 403.
 */
export function compilesHandoffPack(
  user: { readonly role: string; readonly venueId: string | null; readonly platformRole: string } | null,
  layout: { readonly venueId: string | null; readonly isPublicPreview: boolean },
): boolean {
  if (user === null) return false;
  if (!layout.isPublicPreview || user.platformRole === "admin") return true;
  return layout.venueId !== null && user.venueId === layout.venueId && hasRole(VENUE_FLOOR_ROLES, user.role);
}

/**
 * Whether this person makes the venue's moves on an enquiry at this venue:
 * starting its review, approving or declining it, marking a request done and
 * reopening it. `PATCH /enquiries/:id/status` makes them only for the venue's
 * triage roles (`canTransition`, state-machines/enquiry.ts: the floor and the
 * commercial team, which are VENUE_MEMBER_ROLES) and, being the venue's moves
 * and not the customer's, only at the enquiry's own venue (`canManageVenue`
 * or `canManageCommercial`), which a platform admin passes everywhere. A
 * planner or client reading their own enquiry is offered none of them.
 */
export function movesEnquiry(
  user: { readonly role: string; readonly venueId: string | null; readonly platformRole: string } | null,
  enquiryVenueId: string,
): boolean {
  if (user === null || !hasRole(VENUE_MEMBER_ROLES, user.role)) return false;
  return user.platformRole === "admin" || user.venueId === enquiryVenueId;
}

/**
 * Whether this person can invite somebody to this venue's team from the Team
 * page (`/dashboard?view=team`). `canManageVenueTeam` (`utils/query.ts`)
 * admits the venue's own administrators and a platform admin, and the page
 * always works on the reader's own venue. So a platform admin at another
 * venue is refused here, though the API would answer them: Team would open on
 * their venue, not on this one. A caterer is event-scoped and the dashboard
 * opens no page for them, whatever their platform role.
 */
export function invitesToVenue(
  user: { readonly role: string; readonly venueId: string | null; readonly platformRole: string } | null,
  venueId: string,
): boolean {
  if (user === null || user.venueId !== venueId || hasRole(EVENT_SCOPED_ROLES, user.role)) return false;
  return user.platformRole === "admin" || hasRole(TEAM_TAB_ROLES, user.role);
}

/**
 * Who records an Event Architect Ops review at their venue: the API's
 * `requireOpsReviewAuthority` (routes/event-architect.ts) answers from this
 * one list in @omnitwin/types, so the two cannot drift. The venue's staff,
 * hallkeepers, managers and administrators each record under their own
 * authority (venue_staff, venue_hallkeeper, venue_manager, venue_admin), and
 * a platform admin at any venue. Managers record reviews too (Blake, 11
 * November 2026: "Yes, managers too").
 */
export { EVENT_ARCHITECT_OPS_REVIEW_ROLES as OPS_REVIEW_ROLES } from "@omnitwin/types/event-architect-ops-reviewers";

// ---------------------------------------------------------------------------
// The staff rota (T-637 slice B). A block of its own, with its own drift test
// (__tests__/rota-capabilities.test.ts), because the rota answers three ways
// and each way mirrors a different gate in `routes/rota.ts`.
// ---------------------------------------------------------------------------

/** Mirrors `canAdministerVenue` on the rota's writes: people, shifts, leave, publishing. */
export const ROTA_MANAGE_ROLES = VENUE_ADMIN_ROLES;

/** Mirrors `canManageVenue` on `GET /venues/:venueId/rota/week`: the published week. */
export const ROTA_READ_ROLES = VENUE_FLOOR_ROLES;

/**
 * Who is offered the Rota tab: the venue's own team, its floor and its
 * commercial side, the API's `isVenueTeamRole`. The API answers every one of
 * them: the floor reads the week, and anyone else in the team reads their own
 * shifts, which is what a person linked to an account always sees. Customers
 * and caterers are not offered it; they are never linked to a person on it.
 */
export const ROTA_TAB_ROLES: readonly string[] = [...new Set<string>([...VENUE_FLOOR_ROLES, ...COMMERCIAL_ROLES])];
