import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_TERMS_EDIT_ROLES,
  EVENT_ARCHITECT_OPS_REVIEW_ROLES,
  INVENTORY_ADJUSTER_ROLES,
  NOTE_LINK_KINDS,
  USER_ROLES,
  VENUE_ADMINISTRATION_ROLES,
  VENUE_TEAM_INVITER_ROLES,
  eventArchitectOpsReviewerAuthorityFor,
} from "@omnitwin/types";
import {
  ANALYTICS_ROLES,
  CLIENT_SEARCH_ROLES,
  CLIENT_SIDE_ROLES,
  COMMERCIAL_ROLES,
  CRM_PIPELINE_ROLES,
  DIARY_ROLES,
  DIARY_WRITE_ROLES,
  EVENT_WRITE_ROLES,
  INVENTORY_WRITE_ROLES,
  LOADOUT_ROLES,
  NIGHTS_ROLES,
  OPS_REVIEW_ROLES,
  PLANNER_ROLES,
  PRICING_READ_ROLES,
  PRICING_WRITE_ROLES,
  REVIEW_QUEUE_ROLES,
  TEAM_TAB_ROLES,
  VENUE_DAY_ROLES,
  VENUE_FLOOR_ROLES,
  VENUE_MEMBER_ROLES,
  VENUE_ROOM_ROLES,
  VENUE_ADMIN_ROLES,
  WORKSPACE_ROLES,
  administersVenue,
  awaitsVenue,
  bringsEnquiry,
  canDraftWithAI,
  compilesHandoffPack,
  diaryVenueOf,
  hasRole,
  invitesToVenue,
  managesCommercial,
  mayNoteOn,
  noteVenueOf,
  opensDashboard,
  opensDiary,
  replyVenueOf,
  setsContractTerms,
  setupSheetsVenueOf,
} from "../role-capabilities.js";
import { NAV_ITEMS, canShowNavItem } from "../../components/dashboard/DashboardLayout.js";
import { canOpenDashboardView, dashboardViewFromSearchValue } from "../../pages/DashboardPage.js";
import { getDefaultRoute } from "../role-routing.js";
import { canReadInternalEventData } from "../event-access.js";

// ---------------------------------------------------------------------------
// The drift guard (goal 18 §2 line 25, review finding I9)
//
// The web used to keep this matrix in five places, and four had drifted apart:
// the Hallkeeper link was offered to sales and /hallkeeper/today refused it;
// the Event Architect link was offered to manager and its guard refused it.
// Both are the same bug — a navigation offer the surface behind it denies.
//
// The rule enforced here: nothing is OFFERED that the thing behind it refuses.
// ---------------------------------------------------------------------------

/** Every role in the vocabulary, plus the shapes a stale token can take. */
const ALL_ROLES: readonly (string | null)[] = [...USER_ROLES, "executive", "supplier", "future_role", null];

describe("nav offers are reachable", () => {
  it("never offers a dashboard tab that canOpenDashboardView then refuses", () => {
    for (const role of ALL_ROLES) {
      for (const platformRole of ["none", "admin"] as const) {
        for (const item of NAV_ITEMS) {
          if (!canShowNavItem(item, role, platformRole)) continue;
          expect(
            canOpenDashboardView(item.view, role, platformRole),
            `${String(role)} (platformRole ${platformRole}) was offered "${item.label}" but cannot open it`,
          ).toBe(true);
        }
      }
    }
  });

  it("offers the Pipeline tab to exactly the roles routes/crm.ts admits", () => {
    // crm.ts and opportunities.ts gate on canManageCommercial, so the venue's
    // own admin, manager and sales work the pipeline alongside staff, and the
    // hallkeeper, planner, client and caterer are not offered a tab that
    // would answer 403.
    expect([...CRM_PIPELINE_ROLES]).toEqual([...COMMERCIAL_ROLES]);
    for (const role of USER_ROLES) {
      expect(canOpenDashboardView("pipeline", role, "none"), `pipeline for ${role}`)
        .toBe(hasRole(COMMERCIAL_ROLES, role));
    }
    expect(canOpenDashboardView("pipeline", "admin", "none")).toBe(true);
    expect(canOpenDashboardView("pipeline", "sales", "none")).toBe(true);
    expect(canOpenDashboardView("pipeline", "hallkeeper", "none")).toBe(false);
  });

  it("offers Proposals to the whole commercial set, because /proposals admits it", () => {
    for (const role of USER_ROLES) {
      expect(canOpenDashboardView("proposals", role, "none"), `proposals for ${role}`)
        .toBe(hasRole(COMMERCIAL_ROLES, role));
    }
  });

  it("offers Analytics to exactly the roles /analytics/venue-dashboard admits", () => {
    // routes/revenue-analytics.ts gates the venue-dashboard payload on
    // canManageCommercial — admin, manager, staff, sales — and refuses the
    // hallkeeper, the priced half of decision 6b.
    expect([...ANALYTICS_ROLES]).toEqual([...COMMERCIAL_ROLES]);
    for (const role of USER_ROLES) {
      expect(canOpenDashboardView("analytics", role, "none"), `analytics for ${role}`)
        .toBe(hasRole(COMMERCIAL_ROLES, role));
    }
    expect(canOpenDashboardView("analytics", "hallkeeper", "none")).toBe(false);
    expect(canOpenDashboardView("analytics", "sales", "none")).toBe(true);
  });

  it("offers the Pricing desk to the commercial team that /pricing-desk admits, and never the hallkeeper", () => {
    // routes/pricing-desk.ts reads the list with canManageCommercial; the
    // hallkeeper does not see prices (decision 6b). Who may change a price
    // is the one list the API's canWritePricing reads.
    expect([...PRICING_READ_ROLES]).toEqual([...COMMERCIAL_ROLES]);
    expect([...PRICING_WRITE_ROLES]).toEqual(["admin", "manager"]);
    for (const role of USER_ROLES) {
      expect(canOpenDashboardView("pricing", role, "none"), `pricing for ${role}`)
        .toBe(hasRole(COMMERCIAL_ROLES, role));
    }
    expect(canOpenDashboardView("pricing", "hallkeeper", "none")).toBe(false);
    expect(canOpenDashboardView("pricing", "sales", "none")).toBe(true);
    const pricingItem = NAV_ITEMS.find((item) => item.view === "pricing");
    expect(pricingItem?.label).toBe("Pricing");
    if (pricingItem === undefined) throw new Error("Pricing tab missing");
    expect(canShowNavItem(pricingItem, "hallkeeper", "none")).toBe(false);
    expect(canShowNavItem(pricingItem, "manager", "none")).toBe(true);
  });

  it("offers the Clients desk to the roles /clients admits, sales included", () => {
    // routes/clients.ts gates on canReadClients: the venue floor and the commercial team (People Book design §6.7).
    expect([...CLIENT_SEARCH_ROLES]).toEqual(["admin", "manager", "staff", "hallkeeper", "sales"]);
    for (const role of USER_ROLES) {
      expect(canOpenDashboardView("search", role, "none"), `search for ${role}`)
        .toBe(hasRole(VENUE_FLOOR_ROLES, role) || hasRole(COMMERCIAL_ROLES, role));
    }
    expect(canOpenDashboardView("search", "sales", "none")).toBe(true);
    expect(canOpenDashboardView("search", "planner", "none")).toBe(false);
  });

  it("offers Pending reviews only to the roles the review queue admits", () => {
    // GET /configurations/reviews/pending now takes its role set from the
    // review state machine itself (VENUE_REVIEW_ROLES: staff, manager,
    // admin), so approving and listing are one gate.
    expect([...REVIEW_QUEUE_ROLES]).toEqual(["admin", "manager", "staff"]);
    for (const role of USER_ROLES) {
      expect(canOpenDashboardView("reviews", role, "none"), `reviews for ${role}`)
        .toBe(hasRole(REVIEW_QUEUE_ROLES, role));
    }
    for (const role of ["hallkeeper", "planner", "sales", "client"]) {
      expect(canOpenDashboardView("reviews", role, "none"), `reviews for ${role}`).toBe(false);
    }
  });

  it("offers venue stock only to the roles canWriteInventory admits", () => {
    for (const role of USER_ROLES) {
      expect(canOpenDashboardView("inventory", role, "none"), `inventory for ${role}`)
        .toBe(hasRole(INVENTORY_WRITE_ROLES, role));
    }
  });

  it("offers inventory to exactly the roles the server lets keep it", () => {
    expect([...INVENTORY_WRITE_ROLES]).toEqual([...INVENTORY_ADJUSTER_ROLES]);
  });

  it("never lets a platform admin inherit venue stock authority", () => {
    // A Venviewer platform admin is not a member of any venue. Consolidating
    // these gates, an early `platformRole === "admin"` shortcut silently
    // granted them the Inventory tab at every venue; the order of the checks
    // is the whole guarantee, so pin it from both entry points.
    expect(canOpenDashboardView("inventory", "staff", "admin")).toBe(false);
    expect(canOpenDashboardView("inventory", "hallkeeper", "admin")).toBe(false);
    expect(canOpenDashboardView("inventory", "planner", "admin")).toBe(false);
    const stock = NAV_ITEMS.find((item) => item.view === "inventory");
    expect(stock).toBeDefined();
    if (stock !== undefined) {
      expect(canShowNavItem(stock, "staff", "admin")).toBe(false);
      expect(canShowNavItem(stock, "admin", "admin")).toBe(true);
    }
  });

  it("offers Reference loadouts to exactly the roles canManageVenue admits", () => {
    // routes/reference-loadouts.ts gates both reads on canManageVenue, as every
    // loadout write already did: the venue floor, and a platform admin at any
    // venue. Sales and planners are refused there, so they are not offered a
    // tab that would answer 403.
    expect(LOADOUT_ROLES).toBe(VENUE_FLOOR_ROLES);
    expect([...LOADOUT_ROLES]).toEqual(["admin", "manager", "staff", "hallkeeper"]);
    const loadouts = NAV_ITEMS.find((item) => item.view === "loadouts");
    expect(loadouts?.label).toBe("Reference loadouts");
    if (loadouts === undefined) throw new Error("Reference loadouts tab missing");

    for (const role of USER_ROLES) {
      const onTheFloor = hasRole(VENUE_FLOOR_ROLES, role);
      expect(canOpenDashboardView("loadouts", role, "none"), `loadouts for ${role}`).toBe(onTheFloor);
      expect(canShowNavItem(loadouts, role, "none"), `${role} is offered loadouts`).toBe(onTheFloor);
    }
    for (const role of ["sales", "planner"]) {
      expect(canShowNavItem(loadouts, role, "none"), `${role} is offered loadouts`).toBe(false);
      expect(canOpenDashboardView("loadouts", role, "none"), `${role} opens loadouts`).toBe(false);
    }
    // canManageVenue admits a platform admin at any venue, whatever its venue role.
    for (const role of ["admin", "sales", "planner"]) {
      expect(canShowNavItem(loadouts, role, "admin"), `${role} as platform admin is offered loadouts`).toBe(true);
      expect(canOpenDashboardView("loadouts", role, "admin"), `${role} as platform admin opens loadouts`).toBe(true);
    }
  });

  it("offers the Team tab to exactly the roles canManageVenueTeam admits", () => {
    // routes/venue-team.ts gates on canManageVenueTeam, which reads the one
    // list in @omnitwin/types (Blake, 24 October 2026: the venue's
    // administrators invite; managers and staff do not). A platform admin
    // passes that gate at any venue.
    expect(TEAM_TAB_ROLES).toBe(VENUE_TEAM_INVITER_ROLES);
    expect([...TEAM_TAB_ROLES]).toEqual(["admin"]);
    expect(dashboardViewFromSearchValue("team")).toBe("team");
    const team = NAV_ITEMS.find((item) => item.view === "team");
    expect(team?.label).toBe("Team");
    if (team === undefined) throw new Error("Team tab missing");

    for (const role of USER_ROLES) {
      expect(canOpenDashboardView("team", role, "none"), `team for ${role}`).toBe(role === "admin");
    }
    expect(canShowNavItem(team, "admin", "none")).toBe(true);
    for (const role of ["manager", "staff", "hallkeeper", "sales"]) {
      expect(canShowNavItem(team, role, "none"), `${role} is offered Team`).toBe(false);
      expect(canOpenDashboardView("team", role, "none"), `${role} opens Team`).toBe(false);
    }
    // A platform admin passes whatever its venue role; an operator does not.
    for (const role of ["admin", "manager", "staff"]) {
      expect(canShowNavItem(team, role, "admin"), `${role} as platform admin`).toBe(true);
    }
    expect(canShowNavItem(team, "staff", "operator")).toBe(false);

    // Offered exactly where it opens, for every role and platform role.
    for (const role of ALL_ROLES) {
      for (const platformRole of ["none", "operator", "admin"] as const) {
        expect(canShowNavItem(team, role, platformRole), `${String(role)} (platformRole ${platformRole})`)
          .toBe(canOpenDashboardView("team", role, platformRole));
      }
    }
  });

  it("offers Nights to exactly the roles canAdministerVenue admits, and to a platform admin", () => {
    // routes/night-close.ts answers the list of nights and takes a look
    // through on canAdministerVenue. The hallkeeper closes the night on the
    // Day Board and is refused the office's list; sales is refused both.
    expect(NIGHTS_ROLES).toBe(VENUE_ADMINISTRATION_ROLES);
    expect(dashboardViewFromSearchValue("nights")).toBe("nights");
    const nights = NAV_ITEMS.find((item) => item.view === "nights");
    expect(nights?.label).toBe("Nights");
    if (nights === undefined) throw new Error("Nights entry missing");
    for (const role of ALL_ROLES) {
      expect(canShowNavItem(nights, role, "none"), `${String(role)} is offered Nights`).toBe(hasRole(VENUE_ADMINISTRATION_ROLES, role));
      for (const platformRole of ["none", "operator", "admin"] as const) {
        expect(canShowNavItem(nights, role, platformRole), `${String(role)} (platformRole ${platformRole})`)
          .toBe(canOpenDashboardView("nights", role, platformRole));
      }
    }
    expect(canShowNavItem(nights, "hallkeeper", "none")).toBe(false);
    expect(canShowNavItem(nights, "sales", "none")).toBe(false);
    expect(canShowNavItem(nights, "sales", "admin")).toBe(true);
  });

  it("offers Stuck work to platform admins alone", () => {
    // routes/admin-jobs.ts answers platform administrators only, so no venue
    // role, at any venue, is led to a refusal.
    const stuckWork = NAV_ITEMS.find((item) => item.view === "stuckWork");
    expect(stuckWork?.label).toBe("Stuck work");
    if (stuckWork === undefined) throw new Error("Stuck work entry missing");
    expect(dashboardViewFromSearchValue("stuckWork")).toBe("stuckWork");
    for (const role of ["admin", "manager", "staff"]) {
      expect(canShowNavItem(stuckWork, role, "admin"), `${role} as platform admin`).toBe(true);
    }
    for (const role of ["admin", "manager", "staff", "sales", "hallkeeper", "planner"]) {
      expect(canShowNavItem(stuckWork, role, "none"), `${role} is offered Stuck work`).toBe(false);
      expect(canOpenDashboardView("stuckWork", role, "none"), `${role} opens Stuck work`).toBe(false);
    }
    expect(canShowNavItem(stuckWork, "admin", "operator")).toBe(false);
    for (const role of ALL_ROLES) {
      for (const platformRole of ["none", "operator", "admin"] as const) {
        expect(canShowNavItem(stuckWork, role, platformRole), `${String(role)} (platformRole ${platformRole})`)
          .toBe(canOpenDashboardView("stuckWork", role, platformRole));
      }
    }
  });

  it("hides the Event Architect entry for R1", () => {
    // Goal 18 §6 decision 8. The route survives; only the way in is closed.
    expect(NAV_ITEMS.some((item) => item.label.includes("Event Architect"))).toBe(false);
  });
});

describe("route gates and their landing surfaces agree", () => {
  it("sends every role to a route that role may open", () => {
    for (const role of USER_ROLES) {
      const route = getDefaultRoute(role);
      if (route === "/dashboard") {
        expect(hasRole(WORKSPACE_ROLES, role), `${role} lands on /dashboard`).toBe(true);
      }
      if (route === "/hallkeeper/today") {
        expect(hasRole(VENUE_DAY_ROLES, role), `${role} lands on the Day Board`).toBe(true);
      }
      if (route === "/events") {
        // The /events route admits exactly the client's side (router.tsx).
        expect(hasRole(CLIENT_SIDE_ROLES, role), `${role} lands on the client's home`).toBe(true);
      }
    }
  });

  it("keeps the diary and the hallkeeper day as separate gates", () => {
    // One boolean for both is what offered sales a Hallkeeper link that
    // /hallkeeper/today refuses.
    expect(hasRole(DIARY_ROLES, "sales")).toBe(true);
    expect(hasRole(VENUE_DAY_ROLES, "sales")).toBe(false);
  });

  it("offers Diary writes to exactly the roles booking-mutations.ts DIARY_WRITE_ROLES admits", () => {
    // Since goal 19 D2 (10 October 2026) only the office inks a time: a
    // manager or sales member reads the Diary the API would refuse them to
    // write; a hallkeeper must never be offered a write.
    expect([...DIARY_WRITE_ROLES]).toEqual(["admin", "staff"]);
    for (const role of DIARY_WRITE_ROLES) expect(hasRole(DIARY_ROLES, role), `${role} writes what it can read`).toBe(true);
    expect(hasRole(DIARY_WRITE_ROLES, "hallkeeper")).toBe(false);
  });

  it("mirrors the API's canAccessInternalEvent for internal event readers", () => {
    for (const role of USER_ROLES) {
      const allowed = canReadInternalEventData({
        isLoading: false,
        isAuthenticated: true,
        user: { role, platformRole: "none", venueId: "venue-1" },
      });
      expect(allowed, `canReadInternalEventData for ${role}`).toBe(hasRole(VENUE_FLOOR_ROLES, role));
    }
  });

  it("mounts no internal reader for an account not connected to a venue, which the API refuses", () => {
    for (const role of VENUE_FLOOR_ROLES) {
      expect(canReadInternalEventData({ isLoading: false, isAuthenticated: true, user: { role, platformRole: "none", venueId: null } }), role)
        .toBe(false);
    }
    // A platform admin reads every venue's events with no venue of its own.
    expect(canReadInternalEventData({ isLoading: false, isAuthenticated: true, user: { role: "admin", platformRole: "admin", venueId: null } }))
      .toBe(true);
  });

  it("refuses an unresolved identity before any role check", () => {
    for (const auth of [
      { isLoading: true, isAuthenticated: true, user: { role: "admin", platformRole: "none" as const, venueId: "venue-1" } },
      { isLoading: false, isAuthenticated: false, user: { role: "admin", platformRole: "none" as const, venueId: "venue-1" } },
      { isLoading: false, isAuthenticated: true, user: null },
    ]) {
      expect(canReadInternalEventData(auth)).toBe(false);
    }
  });
});

describe("who is offered the Event Architect Ops review form", () => {
  // requireOpsReviewAuthority (routes/event-architect.ts) answers from the
  // same list in @omnitwin/types, so the form is offered exactly where the
  // review is recorded. Managers record reviews too (Blake, 11 November 2026).
  it("is the API's one list: the venue's staff, hallkeepers, managers and administrators", () => {
    expect(OPS_REVIEW_ROLES).toBe(EVENT_ARCHITECT_OPS_REVIEW_ROLES);
    expect([...OPS_REVIEW_ROLES].sort()).toEqual(["admin", "hallkeeper", "manager", "staff"]);
    for (const role of ALL_ROLES) {
      expect(hasRole(OPS_REVIEW_ROLES, role), `Ops review for ${String(role)}`)
        .toBe(role !== null && eventArchitectOpsReviewerAuthorityFor(role) !== null);
    }
  });

  it("is offered only to roles that can open the Event Architect page", () => {
    // The page mounts behind the internal event reader (canAccessInternalEvent).
    for (const role of OPS_REVIEW_ROLES) expect(hasRole(VENUE_FLOOR_ROLES, role), role).toBe(true);
  });
});

describe("venue administration (dash-ops-2)", () => {
  it("is the API's one list, from @omnitwin/types: admin, manager and staff, never the hallkeeper or sales", () => {
    expect(VENUE_ADMIN_ROLES).toBe(VENUE_ADMINISTRATION_ROLES);
    expect([...VENUE_ADMIN_ROLES]).toEqual(["admin", "manager", "staff"]);
  });

  it("answers as canAdministerVenue does, a platform administrator at any venue included", () => {
    for (const role of ALL_ROLES) {
      const at = { role: role ?? "", venueId: "venue-1", platformRole: "none" };
      expect(administersVenue(at, "venue-1"), `${String(role)} at its venue`).toBe(hasRole(VENUE_ADMINISTRATION_ROLES, role));
      expect(administersVenue(at, "venue-2"), `${String(role)} elsewhere`).toBe(false);
    }
    expect(administersVenue({ role: "planner", venueId: null, platformRole: "admin" }, "venue-2")).toBe(true);
    expect(administersVenue({ role: "admin", venueId: "venue-1", platformRole: "none" }, null)).toBe(false);
    expect(administersVenue(null, "venue-1")).toBe(false);
  });
});

describe("who sets the venue's own terms for agreements", () => {
  it("is the list the API reads, at their own venue, and a platform administrator at any", () => {
    for (const role of USER_ROLES) {
      const at = { role, venueId: "venue-1", platformRole: "none" };
      expect(setsContractTerms(at, "venue-1"), `${role} at its venue`).toBe(hasRole(CONTRACT_TERMS_EDIT_ROLES, role));
      expect(setsContractTerms(at, "venue-2"), `${role} elsewhere`).toBe(false);
    }
    expect(setsContractTerms({ role: "planner", venueId: null, platformRole: "admin" }, "venue-2")).toBe(true);
    expect(setsContractTerms({ role: "admin", venueId: "venue-1", platformRole: "none" }, null)).toBe(false);
    expect(setsContractTerms(null, "venue-1")).toBe(false);
  });
});

describe("who invites people to a venue's team", () => {
  // The Enquiries desk sends an access request's reader to Team, which works
  // on the reader's own venue: only somebody it opens for, at that venue.
  it("is the venue's own administrators and a platform admin at their own venue, where the Team tab opens for them", () => {
    for (const role of USER_ROLES) {
      for (const platformRole of ["none", "operator", "admin"] as const) {
        const who = `${role} (platformRole ${platformRole})`;
        const user = { role, venueId: "venue-1", platformRole };
        expect(invitesToVenue(user, "venue-1"), `${who} at their own venue`).toBe(canOpenDashboardView("team", role, platformRole));
        expect(invitesToVenue(user, "venue-2"), `${who} at another venue`).toBe(false);
        expect(invitesToVenue({ ...user, venueId: null }, "venue-1"), `${who} with no venue`).toBe(false);
      }
    }
    expect(invitesToVenue(null, "venue-1")).toBe(false);
  });
});

describe("the capability sets themselves", () => {
  it("keeps every administering role on the venue floor", () => {
    for (const role of ["admin", "manager", "staff"]) {
      expect(hasRole(VENUE_FLOOR_ROLES, role), `${role} on the floor`).toBe(true);
    }
  });

  it("keeps caterers out of every venue-wide set", () => {
    for (const set of [
      VENUE_FLOOR_ROLES, COMMERCIAL_ROLES, INVENTORY_WRITE_ROLES,
      DIARY_ROLES, VENUE_DAY_ROLES, PLANNER_ROLES, WORKSPACE_ROLES,
      ANALYTICS_ROLES, CLIENT_SEARCH_ROLES, REVIEW_QUEUE_ROLES,
      EVENT_WRITE_ROLES, DIARY_WRITE_ROLES, TEAM_TAB_ROLES, LOADOUT_ROLES,
    ]) {
      expect(hasRole(set, "caterer")).toBe(false);
    }
  });

  it("admits no role outside the vocabulary", () => {
    const vocabulary = new Set<string>(USER_ROLES);
    for (const set of [
      VENUE_FLOOR_ROLES, COMMERCIAL_ROLES, INVENTORY_WRITE_ROLES, DIARY_ROLES,
      VENUE_DAY_ROLES, PLANNER_ROLES, WORKSPACE_ROLES, CRM_PIPELINE_ROLES,
      ANALYTICS_ROLES, CLIENT_SEARCH_ROLES, REVIEW_QUEUE_ROLES,
      EVENT_WRITE_ROLES, DIARY_WRITE_ROLES, TEAM_TAB_ROLES, LOADOUT_ROLES,
    ]) {
      for (const role of set) {
        expect(vocabulary.has(role), `${role} is not in USER_ROLES`).toBe(true);
      }
    }
  });

  it("lets every Diary writer read the Diary, and keeps the hallkeeper a reader", () => {
    // DIARY_WRITE_ROLES mirrors services/booking-mutations.ts; a writer who
    // could not open the board would hold half a job.
    for (const role of DIARY_WRITE_ROLES) expect(hasRole(DIARY_ROLES, role), role).toBe(true);
    expect(hasRole(DIARY_WRITE_ROLES, "hallkeeper")).toBe(false);
    // Event writers run the day; sales sells the room.
    expect([...EVENT_WRITE_ROLES]).toEqual(["admin", "manager", "staff"]);
  });

  it("treats a null or unknown role as no capability at all", () => {
    for (const set of [VENUE_FLOOR_ROLES, COMMERCIAL_ROLES, WORKSPACE_ROLES]) {
      expect(hasRole(set, null)).toBe(false);
      expect(hasRole(set, undefined)).toBe(false);
      expect(hasRole(set, "executive")).toBe(false);
      expect(hasRole(set, "supplier")).toBe(false);
    }
  });
});

// An account that works at a venue and is not connected to one yet: the API's
// venue gates (canManageVenue, canManageCommercial) refuse every read, so the
// dashboard tells it so. Only the venue's own roles wait for a venue.
describe("an account waiting for its venue", () => {
  const unplaced = { role: "staff", venueId: null, platformRole: "none" };

  it("is every venue role with no venue, and only those", () => {
    expect([...VENUE_MEMBER_ROLES].sort()).toEqual(["admin", "hallkeeper", "manager", "sales", "staff"]);
    for (const role of USER_ROLES) {
      expect(awaitsVenue({ ...unplaced, role }), role).toBe(hasRole(VENUE_MEMBER_ROLES, role));
    }
    // An operator is refused as anyone else is: the API's shortcut is the admin's alone.
    expect(awaitsVenue({ ...unplaced, platformRole: "operator" })).toBe(true);
  });

  it("is never an account with a venue, a platform admin, or nobody", () => {
    expect(awaitsVenue({ ...unplaced, venueId: "venue-1" })).toBe(false);
    expect(awaitsVenue({ ...unplaced, role: "admin", platformRole: "admin" })).toBe(false);
    expect(awaitsVenue(null)).toBe(false);
  });
});

// Whose Diary the staff desks read (Find's day answer, the Enquiries desk's
// Diary fact): never one the API's canReadDiary would refuse.
describe("the Diary a person reads from the desks", () => {
  const PLATFORM_ROLES = ["none", "operator", "admin"] as const;

  it("is their own venue for every Diary reader and a platform admin, and no one else's", () => {
    for (const role of USER_ROLES) {
      for (const platformRole of PLATFORM_ROLES) {
        const reads = platformRole === "admin" || hasRole(DIARY_ROLES, role);
        expect(diaryVenueOf({ role, venueId: "venue-1", platformRole }), `${role} ${platformRole}`).toBe(reads ? "venue-1" : null);
      }
    }
  });

  it("is no venue for an account without one, or for nobody", () => {
    for (const role of USER_ROLES) {
      for (const platformRole of PLATFORM_ROLES) {
        expect(diaryVenueOf({ role, venueId: null, platformRole }), `${role} ${platformRole}`).toBeNull();
      }
    }
    expect(diaryVenueOf(null)).toBeNull();
  });
});

// T-656: POST /ai/drafts charges a draft to the venue of the person asking,
// so it answers the venue's floor and commercial team (canManageVenue or
// canManageCommercial at their own venue) and refuses everyone else with
// 403. The panel is offered to exactly the people the API answers.
describe("who is offered the general AI draft panel", () => {
  const placed = { venueId: "venue-1", platformRole: "none" } as const;

  it("is the venue's own team, and never a customer or an event-scoped role", () => {
    for (const role of USER_ROLES) {
      expect(canDraftWithAI({ ...placed, role }), role).toBe(hasRole(VENUE_MEMBER_ROLES, role));
    }
    for (const role of ["planner", "client", "caterer"]) {
      expect(canDraftWithAI({ ...placed, role }), role).toBe(false);
    }
  });

  it("is nobody without a venue to charge, and a platform admin only through its venue", () => {
    expect(canDraftWithAI({ ...placed, role: "staff", venueId: null })).toBe(false);
    expect(canDraftWithAI({ role: "admin", venueId: null, platformRole: "admin" })).toBe(false);
    expect(canDraftWithAI({ role: "planner", venueId: "venue-1", platformRole: "admin" })).toBe(true);
    expect(canDraftWithAI({ ...placed, role: "planner", platformRole: "operator" })).toBe(false);
    expect(canDraftWithAI(null)).toBe(false);
  });
});

// POST /enquiries/:id/first-response and GET /enquiries/reply-alarm read
// isVenueCommercialMember: admin, manager, staff or sales, at their own venue,
// whatever their platform role. The desk offers "Record a reply" and reads the
// alarm for exactly those people, so neither is a refusal.
describe("who records replies and reads the reply-time alarm", () => {
  it("is the venue's commercial team at its own venue", () => {
    for (const role of USER_ROLES) {
      const commercial = ["admin", "manager", "staff", "sales"].includes(role);
      expect(replyVenueOf({ role, venueId: "venue-1" }), role).toBe(commercial ? "venue-1" : null);
    }
    expect(COMMERCIAL_ROLES).toEqual(["admin", "manager", "staff", "sales"]);
  });

  it("is nobody without a venue, a platform admin acting for none included", () => {
    expect(replyVenueOf({ role: "staff", venueId: null })).toBeNull();
    expect(replyVenueOf({ role: "admin", venueId: null })).toBeNull();
    expect(replyVenueOf({ role: "hallkeeper", venueId: "venue-1" })).toBeNull();
    expect(replyVenueOf(null)).toBeNull();
  });
});

// GET /hallkeeper/venues/:venueId/next-sheets reads canManageVenue: the
// venue's floor at its own venue, and a platform admin. The first screen names
// the sheets for exactly those people, and each of them is let onto the sheet
// and onto the Day Board that has the rest.
describe("whose next setup sheets the first screen names", () => {
  it("is the venue's own floor, each of whom may open the sheet and the Day Board", () => {
    for (const role of USER_ROLES) {
      const floor = ["admin", "manager", "staff", "hallkeeper"].includes(role);
      expect(setupSheetsVenueOf({ role, venueId: "venue-1", platformRole: "none" }), role).toBe(floor ? "venue-1" : null);
      if (floor) expect(hasRole(VENUE_ROOM_ROLES, role) && hasRole(VENUE_DAY_ROLES, role), role).toBe(true);
    }
    expect(setupSheetsVenueOf({ role: "client", venueId: "venue-1", platformRole: "admin" })).toBe("venue-1");
  });

  it("is nobody's without a venue, or signed out", () => {
    expect(setupSheetsVenueOf({ role: "staff", venueId: null, platformRole: "none" })).toBeNull();
    expect(setupSheetsVenueOf({ role: "admin", venueId: null, platformRole: "admin" })).toBeNull();
    expect(setupSheetsVenueOf(null)).toBeNull();
  });
});

// POST /bookings/:id/bring-along (T-948): a deal's date is the commercial
// team's to bring (canManageCommercial), an enquiry's whoever may move the
// booking (canWriteBookings), each at its own venue; a platform admin both.
describe("who brings a date along with a moved booking", () => {
  it("is each record's own team, at its own venue", () => {
    for (const role of USER_ROLES) {
      const user = { role, venueId: "venue-1", platformRole: "none" };
      expect(managesCommercial(user, "venue-1"), role).toBe(["admin", "manager", "staff", "sales"].includes(role));
      expect(bringsEnquiry(user, "venue-1"), role).toBe(["admin", "staff"].includes(role));
      for (const may of [managesCommercial, bringsEnquiry]) {
        expect(may(user, "venue-2"), role).toBe(false);
        expect(may({ ...user, venueId: null, platformRole: "admin" }, "venue-2"), role).toBe(true);
        expect(may(null, "venue-1")).toBe(false);
      }
    }
  });
});

// NOTE_ON (services/note-links.ts): an event's and a booking's notes are the
// floor's (canManageVenue), a person's, an organisation's, an enquiry's and a
// deal's the commercial team's (canManageCommercial), and a platform admin's
// at any venue. "Write down" is offered to whoever may write on anything at
// their own venue.
describe("who writes and reads calls and notes", () => {
  it("is each kind's own team, at its own venue", () => {
    for (const role of USER_ROLES) {
      const commercial = ["admin", "manager", "staff", "sales"].includes(role);
      const floor = ["admin", "manager", "staff", "hallkeeper"].includes(role);
      for (const kind of NOTE_LINK_KINDS) {
        const may = kind === "event" || kind === "booking" ? floor : commercial;
        const user = { role, venueId: "venue-1", platformRole: "none" };
        expect(mayNoteOn(kind, user, "venue-1"), `${role} on a ${kind}`).toBe(may);
        expect(mayNoteOn(kind, user, "venue-2"), `${role} on another venue's ${kind}`).toBe(false);
        expect(mayNoteOn(kind, { ...user, platformRole: "admin" }, "venue-2"), `a platform admin, ${role}, on a ${kind}`).toBe(true);
      }
      expect(noteVenueOf({ role, venueId: "venue-1", platformRole: "none" }), role).toBe(commercial || floor ? "venue-1" : null);
    }
    for (const kind of NOTE_LINK_KINDS) expect(mayNoteOn(kind, null, "venue-1"), kind).toBe(false);
  });

  it("is offered nobody without a venue to write at", () => {
    expect(noteVenueOf(null)).toBeNull();
    expect(noteVenueOf({ role: "staff", venueId: null, platformRole: "none" })).toBeNull();
    expect(noteVenueOf({ role: "admin", venueId: null, platformRole: "admin" })).toBeNull();
    expect(noteVenueOf({ role: "planner", venueId: "venue-1", platformRole: "admin" })).toBe("venue-1");
    expect(noteVenueOf({ role: "caterer", venueId: "venue-1", platformRole: "admin" })).toBeNull();
  });
});

// The Diary page (/diary) is offered by the staff header and Find, and its
// route admits, by one rule: its readers, and a platform admin whatever its
// venue role, as GET /calendar's canReadDiary admits (canManageVenue passes a
// platform admin). The route used to check the role alone, so a platform admin
// holding a customer's role was offered the Diary and then refused it.
describe("who opens the Diary", () => {
  it("is every Diary reader, and a platform admin whatever its role, and nobody else", () => {
    for (const role of USER_ROLES) {
      for (const platformRole of ["none", "operator", "admin"] as const) {
        expect(opensDiary({ role, platformRole }), `${role} (platformRole ${platformRole})`)
          .toBe(platformRole === "admin" || hasRole(DIARY_ROLES, role));
      }
    }
    expect(opensDiary(null)).toBe(false);
    expect(opensDiary(undefined)).toBe(false);
  });

  it("is the rule the /diary route admits by, not a role list of its own", () => {
    const source = readFileSync(resolve("src/router.tsx"), "utf8");
    const route = /staffPage\("\/diary",[\s\S]*?<\/ProtectedRoute>\)/u.exec(source)?.[0] ?? "";
    expect(route).toContain("<ProtectedRoute admits={opensDiary}>");
    expect(route).not.toContain("allowedRoles");
  });
});

// A Venviewer administrator lands on /dashboard?view=onboarding at sign-in
// (getDefaultRoute) whatever their venue role, and the API's onboarding routes
// ask for the platform role alone. The route used to check the venue role, so
// one whose venue role is client was sent there and told "Access needed".
describe("who opens the dashboard", () => {
  // Written out by hand: [platform role none, operator, admin].
  const OPENS: Readonly<Record<(typeof USER_ROLES)[number], readonly [boolean, boolean, boolean]>> = {
    admin: [true, true, true],
    manager: [true, true, true],
    staff: [true, true, true],
    sales: [true, true, true],
    hallkeeper: [true, true, true],
    planner: [true, true, true],
    client: [false, false, true],
    caterer: [false, false, false],
  };

  it.each(USER_ROLES)("gives the %s role its answer beside each platform role", (role) => {
    const [none, operator, admin] = OPENS[role];
    expect(opensDashboard({ role, platformRole: "none" })).toBe(none);
    expect(opensDashboard({ role, platformRole: "operator" })).toBe(operator);
    expect(opensDashboard({ role, platformRole: "admin" })).toBe(admin);
  });

  it("stays shut to a visitor who is not signed in", () => {
    expect(opensDashboard(null)).toBe(false);
    expect(opensDashboard(undefined)).toBe(false);
  });
});

describe("who compiles the Ops lens's handoff pack", () => {
  // POST /ops/handoff-packs/from-configuration/:id reads canAccessResource: the
  // layout's owner, the venue floor at its venue (canManageVenue) or a platform
  // admin. A shared link's public preview names no owner.
  const SHARED_PREVIEW = { venueId: "venue-1", isPublicPreview: true } as const;

  function person(role: string, platformRole = "none", venueId: string | null = "venue-1"): { readonly role: string; readonly platformRole: string; readonly venueId: string | null } {
    return { role, platformRole, venueId };
  }

  it.each([
    { name: "the venue's staff", user: person("staff"), compiles: true },
    { name: "the venue's manager", user: person("manager"), compiles: true },
    { name: "the venue's admin", user: person("admin"), compiles: true },
    { name: "the venue's hallkeeper", user: person("hallkeeper"), compiles: true },
    { name: "a platform admin with no venue", user: person("planner", "admin", null), compiles: true },
    { name: "the venue's sales, who are off its floor", user: person("sales"), compiles: false },
    { name: "another venue's staff", user: person("staff", "none", "venue-2"), compiles: false },
    { name: "another venue's hallkeeper", user: person("hallkeeper", "none", "venue-2"), compiles: false },
    { name: "staff still waiting for a venue", user: person("staff", "none", null), compiles: false },
    { name: "a client", user: person("client", "none", null), compiles: false },
  ])("on a shared link's preview, answers $name: $compiles", ({ user, compiles }) => {
    expect(compilesHandoffPack(user, SHARED_PREVIEW)).toBe(compiles);
  });

  it("answers anyone signed in on a layout open through the authenticated load, which passed the compile's own gate", () => {
    const own = { venueId: "venue-1", isPublicPreview: false } as const;
    for (const user of [person("sales"), person("staff", "none", "venue-2"), person("hallkeeper", "none", null)]) {
      expect(compilesHandoffPack(user, own)).toBe(true);
    }
  });

  it("answers nobody signed out, and no venue's floor on a preview whose venue is unknown", () => {
    expect(compilesHandoffPack(null, { venueId: "venue-1", isPublicPreview: false })).toBe(false);
    expect(compilesHandoffPack(null, SHARED_PREVIEW)).toBe(false);
    expect(compilesHandoffPack(person("staff"), { venueId: null, isPublicPreview: true })).toBe(false);
  });
});
