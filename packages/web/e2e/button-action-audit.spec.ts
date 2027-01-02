import { expect, test, type Page } from "@playwright/test";
import type {
  ChangeFeedItem,
  CreateManagedOnboardingResult,
  EventDayIssue,
  EventDayOpsBoard,
  InviteWorkspaceMembers,
  Notification,
  OnboardingProject,
  OnboardingSummary,
  OpsTask,
  UpdateOnboardingProject,
  VenueDashboardAnalytics,
  ChangeWorkspaceEntitlement,
  WorkspaceEntitlement,
  WorkspaceMembership,
} from "@omnitwin/types";
import { TRADES_HALL_ROOMS, VALID_CONFIGURATION_REVIEW_TRANSITIONS, type ConfigurationReviewStatus } from "@omnitwin/types";
import type { PendingReviewEntry, ReviewHistoryEntry } from "../src/api/configuration-reviews.js";
import type { Activity, FollowUpTask, Opportunity, OpportunityDetail, PipelineSummary } from "../src/api/crm.js";
import type { Loadout, LoadoutDetail, LoadoutDetailPhoto } from "../src/api/loadouts.js";
import type { PricingRule } from "../src/api/pricing.js";
import type { PublicProposal, PublicProposalPayload } from "../src/api/proposals.js";
import type { ProposalCommentRow, ProposalHistoryEntry, StaffProposal, StaffProposalVersion } from "../src/api/proposals.js";
import type { Space } from "../src/api/spaces.js";
import { visibleControlsInPage, type VisibleControlSnapshot } from "../src/test/in-page-controls.js";
import { nobodyNamed } from "./support/numbers-seen.js";

// Installed into the page by exposeFunction("buttonAuditPrintCalled", …) below;
// evaluate() closures read it off window.
declare global {
  interface Window {
    buttonAuditPrintCalled?: () => void;
  }
}

const API = "http://localhost:3001";
const NOW = "2026-06-18T12:00:00.000Z";
const VENUE_ID = "00000000-0000-4000-8000-000000004001";
const SPACE_ID = "00000000-0000-4000-8000-000000004002";
const EVENT_ID = "00000000-0000-4000-8000-000000004003";
const PACK_ID = "00000000-0000-4000-8000-000000004004";
const TASK_ID = "00000000-0000-4000-8000-000000004005";
const CHANGE_ID = "00000000-0000-4000-8000-000000004006";
const CONFIG_ID = "00000000-0000-4000-8000-000000004007";
const SNAPSHOT_ID = "00000000-0000-4000-8000-000000004008";
const NOTIFICATION_ID = "00000000-0000-4000-8000-000000004009";
const ISSUE_ID = "00000000-0000-4000-8000-000000004010";
const PROPOSAL_ID = "00000000-0000-4000-8000-000000004018";
const LOADOUT_ID = "00000000-0000-4000-8000-000000004019";
const PROPOSAL_COMMENT_ID = "00000000-0000-4000-8000-000000004020";
const ONBOARDING_WORKSPACE_ID = "00000000-0000-4000-8000-000000004021";
const OPPORTUNITY_ID = "00000000-0000-4000-8000-000000004050";
const OPPORTUNITY_TASK_ID = "00000000-0000-4000-8000-000000004051";
const ONBOARDING_PROJECT_ID = "00000000-0000-4000-8000-000000004028";
const ONBOARDING_ENTITLEMENT_ID = "00000000-0000-4000-8000-000000004029";
const LOADOUT_PHOTO_ID = "00000000-0000-4000-8000-000000004030";
const LOADOUT_SECOND_PHOTO_ID = "00000000-0000-4000-8000-000000004031";
const UPLOADED_FILE_ID = "00000000-0000-4000-8000-000000004032";
const SHARE_CODE = "abcdef";
const SHARE_TOKEN = "button-audit-share";
const HASH = "b".repeat(64);

interface PageProblems {
  readonly pageErrors: readonly string[];
  readonly consoleErrors: readonly string[];
}

/** The venue's own details, as Venue settings shows and saves them. */
interface VenueDetails {
  readonly name: string;
  readonly address: string;
  readonly logoUrl: string | null;
  readonly brandColour: string | null;
}
const VENUE_DETAIL_FIELDS = ["name", "address", "logoUrl", "brandColour"] as const;

interface DashboardMockState {
  readonly reviewNotes: string[];
  readonly createdLoadouts: string[];
  readonly createdOnboarding: string[];
  readonly proposalReplies: string[];
  readonly proposalShareRequests: string[];
  readonly renamedLoadouts: string[];
  readonly deletedLoadouts: string[];
  readonly uploadedFileNames: string[];
  readonly linkedFileIds: string[];
  readonly photoCaptions: string[];
  readonly photoOrders: string[];
  readonly deletedPhotos: string[];
  readonly invitedStaffEmails: string[];
  readonly savedProjectGates: string[];
  readonly savedProviderGates: string[];
  readonly savedVenueSettings: string[];
  readonly createdAdminVenues: string[];
  readonly createdAdminSpaces: string[];
  readonly createdAdminOutlines: (readonly { readonly x: number; readonly y: number }[])[];
  /** A colleague saves the venue's details on another screen. */
  readonly changeVenueElsewhere: (details: Partial<VenueDetails>) => void;
  readonly createdPricingRules: string[];
  readonly deletedPricingRules: string[];
  readonly restoredPricingRules: string[];
  readonly createdPipelineOpportunities: string[];
  readonly enquiryOpportunityRequests: string[];
  readonly pipelineStageUpdates: string[];
  readonly completedPipelineTasks: string[];
  readonly addedPipelineTasks: string[];
  readonly addedOpportunityNotes: string[];
  readonly createdOpportunityProposalDrafts: string[];
}

interface DashboardMockOptions {
  readonly onboardingPopulated?: boolean;
  readonly failProjectGateOnce?: boolean;
  // Every analytics read fails until the test routes a recovered API.
  readonly failAnalytics?: boolean;
  readonly failPipelineOnce?: boolean;
  readonly failOpportunityDetailOnce?: boolean;
  readonly failProposalHistoryOnce?: boolean;
  readonly failProposalCommentsOnce?: boolean;
  readonly failReviewsListOnce?: boolean;
  readonly failReviewHistoryOnce?: boolean;
  readonly failReviewApproveOnce?: boolean;
  readonly failLoadoutListOnce?: boolean;
  readonly failLoadoutCreateOnce?: boolean;
  readonly failLoadoutDetailOnce?: boolean;
  readonly failLoadoutCaptionOnce?: boolean;
}

function watchPageProblems(page: Page): PageProblems {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource:")) {
      consoleErrors.push(message.text());
    }
  });

  return { pageErrors, consoleErrors };
}

type SeedRole = "staff" | "planner" | "hallkeeper" | "admin" | "platform-admin" | "manager" | "supplier";

async function seedAuthenticatedUser(page: Page, role: SeedRole): Promise<void> {
  await page.addInitScript(({ seedRole, venueId }) => {
    const roleSuffix: Record<string, string> = {
      staff: "91",
      planner: "92",
      hallkeeper: "93",
      admin: "94",
      "platform-admin": "97",
      manager: "95",
      supplier: "96",
    };
    const isPlatformAdmin = seedRole === "platform-admin";
    const venueRole = isPlatformAdmin ? "admin" : seedRole;
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: {
        id: `00000000-0000-4000-8000-0000000040${roleSuffix[seedRole] ?? "99"}`,
        email: `${seedRole}@button-audit.test`,
        role: venueRole,
        platformRole: isPlatformAdmin ? "admin" : "none",
        venueId: isPlatformAdmin ? null : venueId,
        name: `${seedRole[0]?.toUpperCase() ?? "U"}${seedRole.slice(1)} Audit`,
      },
      writable: false,
    });
  }, { seedRole: role, venueId: VENUE_ID });
}

function venueDetailFixture() {
  return {
    id: VENUE_ID,
    name: "Trades Hall Glasgow",
    slug: "trades-hall",
    address: "85 Glassford Street",
    logoUrl: null,
    brandColour: null,
    spaces: [spaceFixture()],
  };
}

/** The Grand Hall as production stores it: the recorded row, which alone the planner draws as the hall (T-773 R3). */
function spaceFixture() {
  return {
    id: SPACE_ID,
    venueId: VENUE_ID,
    name: "Grand Hall",
    slug: "grand-hall",
    widthM: "21.14",
    lengthM: "10.59",
    heightM: "7.5",
    floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline],
  };
}

function dashboardSpaceFixture(): Space {
  return {
    ...spaceFixture(),
    loadoutCount: 1,
  };
}

function pricingRuleFixture(): PricingRule {
  return {
    id: "00000000-0000-4000-8000-000000004038",
    venueId: VENUE_ID,
    spaceId: SPACE_ID,
    name: "Grand Hall Half Day",
    type: "flat_rate",
    amount: "950.00",
    currency: "GBP",
    minHours: null,
    minGuests: null,
    isActive: true,
    validFrom: null,
    validTo: null,
  };
}

function publicConfigurationFixture() {
  return {
    id: CONFIG_ID,
    spaceId: SPACE_ID,
    venueId: VENUE_ID,
    userId: null,
    name: "Button audit Grand Hall",
    isPublicPreview: true,
    revision: 1,
    objects: [],
  };
}

function publicProposalFixture(status: PublicProposal["status"] = "sent"): PublicProposalPayload {
  return {
    title: "Reception Room wedding proposal",
    status,
    sentAt: NOW,
    venueName: "Trades Hall Glasgow",
    clientMessage: "Review this planning draft and send a response to the venue team.",
    capacityNote: "Planning estimate only. Human review required before final operational reliance.",
    roomSummary: "Reception Room",
    layoutSummary: "Dinner layout with guest comfort protected.",
    packageSummary: ["Dinner package", "Late-night extension"],
    quote: {
      quoteId: null,
      currency: "GBP",
      lineItems: [
        {
          description: "Reception Room hire",
          quantity: 1,
          unitAmountMinor: 125_000,
          lineTotalMinor: 125_000,
        },
      ],
      subtotalMinor: 125_000,
      totalMinor: 125_000,
    },
    version: 1,
    comments: [
      { kind: "comment", authorName: "Venue team", body: "We can adjust the arrival time.", createdAt: NOW, from: "venue" },
    ],
    packages: [
      { label: "Dinner package", quantity: 1, totalMinor: 125_000, status: "included" },
    ],
    layoutSnapshot: null,
  };
}

function staffProposalFixture(overrides: Partial<StaffProposal> = {}): StaffProposal {
  return {
    id: PROPOSAL_ID,
    venueId: VENUE_ID,
    opportunityId: null,
    enquiryId: null,
    configurationId: CONFIG_ID,
    title: "Reception Room wedding proposal",
    status: "draft",
    currentVersion: 1,
    shareCode: null,
    sentAt: null,
    createdBy: "00000000-0000-4000-8000-000000004091",
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    ...overrides,
  };
}

function staffProposalVersionFixture(): StaffProposalVersion {
  return {
    id: "00000000-0000-4000-8000-000000004022",
    proposalId: PROPOSAL_ID,
    version: 1,
    payload: {
      schemaVersion: "venviewer.proposal-version.v1",
      title: "Reception Room wedding proposal",
      clientMessage: "Planning-grade proposal prepared for review.",
      configurationId: CONFIG_ID,
      layoutRevision: null,
      capacityNote: "Planning estimate only. Human review required before final operational reliance.",
      quote: null,
    },
    sourceHash: HASH,
    createdBy: "00000000-0000-4000-8000-000000004091",
    createdAt: NOW,
  };
}

function proposalHistoryFixture(): ProposalHistoryEntry {
  return {
    id: "00000000-0000-4000-8000-000000004023",
    proposalId: PROPOSAL_ID,
    fromStatus: "draft",
    toStatus: "draft",
    changedBy: "00000000-0000-4000-8000-000000004091",
    note: "Initial planning-grade proposal draft created.",
    createdAt: NOW,
  };
}

function proposalCommentFixture(authorType: "client" | "staff" = "client"): ProposalCommentRow {
  return {
    id: PROPOSAL_COMMENT_ID,
    kind: "comment",
    authorType,
    authorName: authorType === "client" ? "Elaine Wilson" : "Venue team",
    body: authorType === "client"
      ? "Could we keep a clearer route near the main doors?"
      : "We will review that route with the venue team.",
    isClientVisible: true,
    createdAt: NOW,
  };
}

function opportunityFixture(overrides: Partial<Opportunity> = {}): Opportunity {
  return {
    id: OPPORTUNITY_ID,
    venueId: VENUE_ID,
    clientAccountId: null,
    primaryContactId: null,
    sourceEnquiryId: "enquiry-button-audit",
    ownerUserId: "00000000-0000-4000-8000-000000004091",
    title: "Reception Room wedding enquiry",
    stage: "new",
    eventType: "wedding",
    preferredDate: "2026-09-20",
    guestCount: 120,
    estimatedValueMinor: 125_000,
    currency: "GBP",
    nextAction: "Confirm event basics",
    nextActionDueAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    closedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function pipelineTaskFixture(overrides: Partial<FollowUpTask> = {}): FollowUpTask {
  return {
    id: OPPORTUNITY_TASK_ID,
    opportunityId: OPPORTUNITY_ID,
    assignedTo: "00000000-0000-4000-8000-000000004091",
    title: "Confirm planning assumptions",
    dueAt: null,
    status: "open",
    completedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function opportunityActivityFixture(overrides: Partial<Activity> = {}): Activity {
  return {
    id: "00000000-0000-4000-8000-000000004052",
    opportunityId: OPPORTUNITY_ID,
    type: "note",
    body: "Client asked for a planning-grade quote.",
    createdBy: "00000000-0000-4000-8000-000000004091",
    createdAt: NOW,
    ...overrides,
  };
}

function opportunityDetailFixture(overrides: Partial<OpportunityDetail> = {}): OpportunityDetail {
  return {
    opportunity: opportunityFixture(),
    activities: [opportunityActivityFixture()],
    tasks: [pipelineTaskFixture()],
    proposals: [],
    history: [],
    contact: null,
    room: null,
    latestQuote: null,
    ...overrides,
  };
}

function pipelineSummaryFixture(overrides: Partial<PipelineSummary> = {}): PipelineSummary {
  return {
    opportunities: [{ ...opportunityFixture(), contactName: null }],
    todayTasks: [{ ...pipelineTaskFixture(), opportunityTitle: opportunityFixture().title }],
    stageCounts: { new: 1 },
    ...overrides,
  };
}

function pendingReviewFixture(overrides: Partial<PendingReviewEntry> = {}): PendingReviewEntry {
  return {
    id: CONFIG_ID,
    name: "Reception Room dinner review",
    venueId: VENUE_ID,
    spaceId: SPACE_ID,
    userId: null,
    reviewStatus: "under_review",
    submittedAt: NOW,
    updatedAt: NOW,
    guestCount: 120,
    spaceName: "Reception Room",
    plannerName: null,
    eventStartsAt: null,
    stageSince: NOW,
    stageByName: null,
    ...overrides,
  };
}

function reviewHistoryFixture(): ReviewHistoryEntry {
  return {
    id: "00000000-0000-4000-8000-000000004024",
    configurationId: CONFIG_ID,
    fromStatus: "draft",
    toStatus: "submitted",
    changedByName: "Planner Audit",
    note: "Submitted for venue review.",
    createdAt: NOW,
  };
}

function snapshotEnvelopeFixture() {
  return {
    id: SNAPSHOT_ID,
    configurationId: CONFIG_ID,
    version: 2,
    payload: {},
    diagramUrl: null,
    pdfUrl: null,
    sourceHash: HASH,
    createdAt: NOW,
    createdBy: null,
    approvedAt: NOW,
    approvedBy: null,
  };
}

function loadoutFixture(overrides: Partial<Loadout> = {}): Loadout {
  return {
    id: LOADOUT_ID,
    name: "Ceremony reference setup",
    description: "Room reference for a formal ceremony layout.",
    createdAt: NOW,
    photoCount: 0,
    coverFileKey: null,
    ...overrides,
  };
}

function loadoutDetailFixture(overrides: Partial<LoadoutDetail> = {}): LoadoutDetail {
  return {
    id: LOADOUT_ID,
    spaceId: SPACE_ID,
    venueId: VENUE_ID,
    name: "Ceremony reference setup",
    description: "Room reference for a formal ceremony layout.",
    createdAt: NOW,
    updatedAt: NOW,
    photos: [loadoutPhotoFixture(), loadoutPhotoFixture({
      id: LOADOUT_SECOND_PHOTO_ID,
      fileId: "00000000-0000-4000-8000-000000004033",
      caption: null,
      sortOrder: 1,
      fileKey: "loadouts/ceremony-platform.jpg",
      filename: "ceremony-platform.jpg",
    })],
    ...overrides,
  };
}

function loadoutPhotoFixture(overrides: Partial<LoadoutDetailPhoto> = {}): LoadoutDetailPhoto {
  return {
    id: LOADOUT_PHOTO_ID,
    fileId: "00000000-0000-4000-8000-000000004034",
    caption: "Room entrance",
    sortOrder: 0,
    fileKey: "loadouts/setup-entrance.jpg",
    filename: "setup-entrance.jpg",
    contentType: "image/jpeg",
    // No signed URL, so the card shows its filename, as the baselines expect.
    readUrl: null,
    ...overrides,
  };
}

function onboardingSummaryFixture(): OnboardingSummary {
  return {
    organisations: [],
    workspaces: [],
    venues: [],
    memberships: [],
    projects: [],
    entitlements: [],
    invitations: [],
    auditEvents: [],
  };
}

function onboardingCreateResultFixture(): CreateManagedOnboardingResult {
  const organisationId = "00000000-0000-4000-8000-000000004025";
  const ownerMembershipId = "00000000-0000-4000-8000-000000004026";
  const ownerInvitationId = "00000000-0000-4000-8000-000000004027";

  return {
    organisation: {
      id: organisationId,
      name: "Trades Hall Trust",
      status: "onboarding",
      createdBy: null,
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
    },
    workspace: {
      id: ONBOARDING_WORKSPACE_ID,
      organisationId,
      primaryVenueId: VENUE_ID,
      name: "Trades Hall deployment",
      status: "onboarding",
      createdBy: null,
      createdAt: NOW,
      updatedAt: NOW,
      deletedAt: null,
    },
    venue: {
      id: VENUE_ID,
      name: "Trades Hall Glasgow",
      slug: "trades-hall-glasgow",
      address: "85 Glassford Street, Glasgow G1 1UH",
      logoUrl: null,
      brandColour: null,
      timezone: "Europe/London",
      createdAt: NOW,
      updatedAt: NOW,
    },
    ownerMembership: {
      id: ownerMembershipId,
      workspaceId: ONBOARDING_WORKSPACE_ID,
      userId: null,
      invitationId: ownerInvitationId,
      email: "owner@example.test",
      role: "owner",
      venueRole: "staff",
      status: "invited",
      invitedBy: null,
      acceptedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    staffMemberships: [],
    project: {
      id: ONBOARDING_PROJECT_ID,
      workspaceId: ONBOARDING_WORKSPACE_ID,
      venueId: VENUE_ID,
      status: "admin_invite",
      currentStep: "Workspace owner invitation is pending acceptance.",
      operatorReviewState: "pending_review",
      evidenceNote: "Operator review required before deployment is marked ready.",
      createdBy: null,
      createdAt: NOW,
      updatedAt: NOW,
      completedAt: null,
    },
    entitlement: {
      id: ONBOARDING_ENTITLEMENT_ID,
      workspaceId: ONBOARDING_WORKSPACE_ID,
      planKey: "managed_deployment",
      status: "pending_provider_verification",
      billingProvider: "none",
      providerCustomerRef: null,
      providerEntitlementRef: null,
      providerEvidenceRef: null,
      providerVerificationStatus: "not_required",
      providerVerifiedAt: null,
      accessEnforced: false,
      createdBy: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
  };
}

function onboardingSummaryFromCreate(result: CreateManagedOnboardingResult): OnboardingSummary {
  return {
    organisations: [result.organisation],
    workspaces: [result.workspace],
    venues: [result.venue],
    memberships: [result.ownerMembership, ...result.staffMemberships],
    projects: [result.project],
    entitlements: [result.entitlement],
    invitations: [],
    auditEvents: [],
  };
}

function onboardingPopulatedSummaryFixture(): OnboardingSummary {
  return onboardingSummaryFromCreate(onboardingCreateResultFixture());
}

function syntheticInviteUuid(seed: number): string {
  return `00000000-0000-4000-8000-${String(seed).padStart(12, "0")}`;
}

function notificationFixture(readAt: string | null = null): Notification {
  return {
    id: NOTIFICATION_ID,
    changeId: CHANGE_ID,
    eventId: EVENT_ID,
    venueId: VENUE_ID,
    audienceRole: "staff",
    recipientUserId: null,
    title: "Guest count updated",
    body: "The client updated the guest count. Review the plan before the handoff is used.",
    severity: "attention",
    actionPath: `/ops/events/${EVENT_ID}`,
    createdAt: NOW,
    readAt,
  };
}

function changeFeedFixture(): ChangeFeedItem {
  return {
    id: CHANGE_ID,
    eventId: EVENT_ID,
    venueId: VENUE_ID,
    configurationId: CONFIG_ID,
    proposalId: null,
    handoffPackId: PACK_ID,
    actorUserId: null,
    actorRole: "client",
    actorLabel: "Client",
    sourceKind: "proposal_comment",
    sourceId: "button-audit-comment",
    title: "Guest count changed",
    summary: "Guest count increased from 112 to 120 after the handoff was compiled.",
    beforeSummary: "112 guests",
    afterSummary: "120 guests",
    affectedSurfaces: ["guest_count", "ops_tasks"],
    audienceRoles: ["hallkeeper", "staff"],
    riskLevel: "attention",
    requiresHallkeeperAcknowledgement: true,
    createdAt: NOW,
  };
}

function taskFixture(status: OpsTask["status"] = "todo"): OpsTask {
  return {
    id: TASK_ID,
    handoffPackId: PACK_ID,
    taskGroupId: null,
    phaseId: null,
    kind: "setup",
    title: "Set room tables",
    detail: "Place tables from the latest internal handoff pack.",
    status,
    sortOrder: 0,
    dueLabel: "Before arrival",
    sourceRef: "handoff-pack-v1",
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function eventDayIssueFixture(): EventDayIssue {
  return {
    id: ISSUE_ID,
    eventId: EVENT_ID,
    phaseId: null,
    opsTaskId: null,
    title: "Blocked access door",
    detail: "North service door needs venue team attention.",
    status: "open",
    severity: "attention",
    source: "hallkeeper",
    reportedBy: null,
    assignedTo: null,
    escalationNote: null,
    createdAt: NOW,
    updatedAt: NOW,
    resolvedAt: null,
  };
}

function eventDayBoardFixture(taskStatus: OpsTask["status"] = "todo"): EventDayOpsBoard {
  return {
    event: {
      id: EVENT_ID,
      venueId: VENUE_ID,
      createdBy: null,
      name: "Wilson wedding",
      eventType: "wedding",
      status: "ready_for_ops",
      startsAt: NOW,
      endsAt: null,
      guestCount: 120,
      clientName: "Wilson",
      notes: null,
      createdAt: NOW,
      updatedAt: NOW,
    },
    phases: [
      {
        id: "00000000-0000-4000-8000-000000004011",
        eventId: EVENT_ID,
        spaceId: null,
        templateKey: "arrival",
        name: "Arrival",
        sortOrder: 0,
        startsAt: NOW,
        durationMinutes: 30,
        guestCount: 120,
        opsTasksCount: 1,
        reviewGatesCount: 1,
        densityStatus: "not_checked",
        densityLabel: "Density not checked",
        staffConflictsStatus: "not_checked",
        staffConflictsLabel: "Staff conflicts not checked",
        notes: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    handoffPack: {
      pack: {
        id: PACK_ID,
        eventId: EVENT_ID,
        configId: CONFIG_ID,
        snapshotId: SNAPSHOT_ID,
        snapshotHash: HASH,
        version: 1,
        status: "compiled",
        sourceLabel: "Approved configuration snapshot v1",
        summary: "Internal operations handoff from approved planning data.",
        createdBy: null,
        compiledAt: NOW,
        updatedAt: NOW,
      },
      taskGroups: [],
      opsTasks: [taskFixture(taskStatus)],
      furniturePickList: {
        id: "00000000-0000-4000-8000-000000004012",
        handoffPackId: PACK_ID,
        title: "Pick list",
        totalItems: 12,
        createdAt: NOW,
      },
      pickListItems: [],
      supplierInstructions: [
        {
          id: "00000000-0000-4000-8000-000000004013",
          handoffPackId: PACK_ID,
          supplierId: null,
          category: "catering",
          title: "Catering arrival",
          detail: "Confirm arrival at staff entrance.",
          arrivalWindow: "16:00-16:30",
          sourceRef: "event-notes",
          sortOrder: 0,
          createdAt: NOW,
        },
      ],
      loadInSequence: [],
      breakdownSequence: [],
      roomFlipPlans: [],
      beoDocument: {
        id: "00000000-0000-4000-8000-000000004014",
        handoffPackId: PACK_ID,
        title: "Internal BEO",
        body: "Internal operations handoff.",
        sourceSnapshotHash: HASH,
        safeStatus: "internal_operations_handoff",
        createdAt: NOW,
      },
      snapshotDiff: {
        id: "00000000-0000-4000-8000-000000004015",
        handoffPackId: PACK_ID,
        previousSnapshotHash: null,
        currentSnapshotHash: HASH,
        addedCount: 1,
        removedCount: 0,
        changedCount: 1,
        summary: "Two planning changes since the last handoff.",
        payload: {
          added: ["Additional table"],
          removed: [],
          changed: ["Supplier arrival note updated"],
        },
        createdAt: NOW,
      },
    },
    assignments: [],
    issues: [],
    statusUpdates: [],
    setupProgress: {
      totalTasks: 1,
      doneTasks: taskStatus === "done" ? 1 : 0,
      blockedTasks: taskStatus === "blocked" ? 1 : 0,
      activeTasks: taskStatus === "done" || taskStatus === "blocked" ? 0 : 1,
      percent: taskStatus === "done" ? 100 : 0,
    },
    supplierArrivals: [
      {
        instructionId: "00000000-0000-4000-8000-000000004013",
        title: "Catering arrival",
        category: "catering",
        arrivalWindow: "16:00-16:30",
        detail: "Confirm arrival at staff entrance.",
        statusLabel: "Expected 16:00-16:30",
      },
    ],
    escalationNotes: ["Review staffing for bar queue before doors open."],
    changesSinceLastHandoff: {
      handoffPackId: PACK_ID,
      summary: "Two planning changes since the last handoff.",
      added: ["Additional table"],
      removed: [],
      changed: ["Supplier arrival note updated"],
      currentSnapshotHash: HASH,
      previousSnapshotHash: null,
    },
    sourceStatus: "ready",
  };
}

function missingHandoffEventDayBoardFixture(): EventDayOpsBoard {
  const board = eventDayBoardFixture();
  return {
    ...board,
    handoffPack: null,
    supplierArrivals: [],
    setupProgress: {
      totalTasks: 0,
      doneTasks: 0,
      blockedTasks: 0,
      activeTasks: 0,
      percent: 0,
    },
    changesSinceLastHandoff: {
      handoffPackId: null,
      summary: "No compiled handoff is linked to this event yet.",
      added: [],
      removed: [],
      changed: [],
      currentSnapshotHash: null,
      previousSnapshotHash: null,
    },
    sourceStatus: "missing_handoff",
  };
}

function revenueAnalyticsFixture(): VenueDashboardAnalytics {
  return {
    generatedAt: NOW,
    currency: "GBP",
    pipelineValueMinor: 475_000,
    enquiryConversionPercent: 42,
    proposalStatusCounts: {
      draft: 2,
      sent: 3,
      accepted: 1,
      changes_requested: 1,
    },
    roomUtilisation: [
      {
        spaceId: SPACE_ID,
        roomName: "Grand Hall",
        bookedEvents: 4,
        proposedEvents: 3,
        utilisationPercent: 64,
        reviewBottlenecks: 1,
      },
    ],
    revenueScenarios: [
      {
        id: "00000000-0000-4000-8000-000000004016",
        venueId: VENUE_ID,
        eventId: EVENT_ID,
        configurationId: null,
        quoteId: null,
        name: "Dinner reception planning scenario",
        scenarioKind: "quote_based",
        status: "active",
        currency: "GBP",
        plannedGuestCount: 120,
        estimatedRevenueMinor: 220_000,
        estimatedCostMinor: 70_000,
        estimatedMarginMinor: 150_000,
        comfortStatus: "review_required",
        reviewGateCount: 2,
        createdBy: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    comfortFloorWarnings: ["Bar queue comfort floor requires review."],
    reviewBottlenecks: ["Route clearance gate needs human review."],
    disclosure: "Commercial planning insight - review constraints preserved",
  };
}

async function mockPlannerRoutes(page: Page): Promise<void> {
  await page.route(`${API}/venues/${VENUE_ID}`, (route) => route.fulfill({ json: { data: venueDetailFixture() } }));
  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({ json: { data: publicConfigurationFixture() } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/spaces/${SPACE_ID}`, (route) => {
    void route.fulfill({ json: { data: spaceFixture() } });
  });
  await page.route(`${API}/assets/runtime-packages/latest**`, (route) => {
    void route.fulfill({ json: { data: null } });
  });
}

async function mockProposalRoutes(page: Page): Promise<void> {
  await page.route(`${API}/public/proposals/${SHARE_CODE}`, (route) => {
    void route.fulfill({ json: { data: publicProposalFixture() } });
  });
  await page.route(`${API}/public/proposals/${SHARE_CODE}/respond`, (route) => {
    void route.fulfill({ json: { data: { status: "accepted" } } });
  });
  await page.route(`${API}/proposal-share/${SHARE_TOKEN}`, (route) => {
    void route.fulfill({ json: { data: publicProposalFixture() } });
  });
  await page.route(`${API}/proposal-share/${SHARE_TOKEN}/comment`, (route) => {
    void route.fulfill({
      json: {
        data: {
          kind: "comment",
          authorName: "Client",
          body: "Could we move the arrival time thirty minutes later?",
          createdAt: NOW,
        },
      },
    });
  });
  await page.route(`${API}/proposal-share/${SHARE_TOKEN}/approve`, (route) => {
    void route.fulfill({ json: { data: { status: "accepted" } } });
  });
}

async function mockDashboardRoutes(page: Page, options: DashboardMockOptions = {}): Promise<DashboardMockState> {
  const reviewNotes: string[] = [];
  const createdLoadouts: string[] = [];
  const createdOnboarding: string[] = [];
  const proposalReplies: string[] = [];
  const proposalShareRequests: string[] = [];
  const renamedLoadouts: string[] = [];
  const deletedLoadouts: string[] = [];
  const uploadedFileNames: string[] = [];
  const linkedFileIds: string[] = [];
  const photoCaptions: string[] = [];
  const photoOrders: string[] = [];
  const deletedPhotos: string[] = [];
  const invitedStaffEmails: string[] = [];
  const savedProjectGates: string[] = [];
  const savedProviderGates: string[] = [];
  const savedVenueSettings: string[] = [];
  const createdAdminVenues: string[] = [];
  const createdAdminSpaces: string[] = [];
  const createdAdminOutlines: (readonly { readonly x: number; readonly y: number }[])[] = [];
  const createdPricingRules: string[] = [];
  const deletedPricingRules: string[] = [];
  const restoredPricingRules: string[] = [];
  const createdPipelineOpportunities: string[] = [];
  const enquiryOpportunityRequests: string[] = [];
  const pipelineStageUpdates: string[] = [];
  const completedPipelineTasks: string[] = [];
  const addedPipelineTasks: string[] = [];
  const addedOpportunityNotes: string[] = [];
  const createdOpportunityProposalDrafts: string[] = [];
  let loadoutName = "Ceremony reference setup";
  let loadoutPhotos: LoadoutDetailPhoto[] = [
    loadoutPhotoFixture(),
    loadoutPhotoFixture({
      id: LOADOUT_SECOND_PHOTO_ID,
      fileId: "00000000-0000-4000-8000-000000004033",
      caption: null,
      sortOrder: 1,
      fileKey: "loadouts/ceremony-platform.jpg",
      filename: "ceremony-platform.jpg",
    }),
  ];
  let onboardingSummary = options.onboardingPopulated === true
    ? onboardingPopulatedSummaryFixture()
    : onboardingSummaryFixture();
  let failProjectGateOnce = options.failProjectGateOnce === true;
  const failAnalytics = options.failAnalytics === true;
  let remainingPipelineFailures = options.failPipelineOnce === true ? 2 : 0;
  let failOpportunityDetailOnce = options.failOpportunityDetailOnce === true;
  // The deal's stage as the API holds it: a move is kept, so a re-read after
  // it shows the deal where it moved to.
  let opportunityStage = "new";
  let failProposalHistoryOnce = options.failProposalHistoryOnce === true;
  let failProposalCommentsOnce = options.failProposalCommentsOnce === true;
  let remainingReviewsListFailures = options.failReviewsListOnce === true ? 2 : 0;
  // The desk reads a review's timeline once when it opens it.
  let remainingReviewHistoryFailures = options.failReviewHistoryOnce === true ? 1 : 0;
  // Where the review stands: each accepted move changes it, as the API does.
  let reviewStatus: ConfigurationReviewStatus = "under_review";
  let storedVenue: VenueDetails = { name: "Trades Hall Glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null };
  let failReviewApproveOnce = options.failReviewApproveOnce === true;
  let failLoadoutListOnce = options.failLoadoutListOnce === true;
  let failLoadoutCreateOnce = options.failLoadoutCreateOnce === true;
  let remainingLoadoutDetailFailures = options.failLoadoutDetailOnce === true ? 2 : 0;
  let failLoadoutCaptionOnce = options.failLoadoutCaptionOnce === true;

  await page.route(`${API}/venues`, (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as {
        readonly name?: string;
        readonly slug?: string;
        readonly address?: string;
      };
      createdAdminVenues.push(`${body.name ?? ""}|${body.slug ?? ""}|${body.address ?? ""}`);
      void route.fulfill({
        status: 201,
        json: {
          data: {
            id: "00000000-0000-4000-8000-000000004039",
            name: body.name ?? "New venue",
            slug: body.slug ?? "new-venue",
            address: body.address ?? "",
            logoUrl: null,
            brandColour: null,
          },
        },
      });
      return;
    }
    void route.fulfill({ json: { data: [venueDetailFixture()] } });
  });

  await page.route(`${API}/venues/${VENUE_ID}`, (route) => {
    if (route.request().method() === "PATCH") {
      const { expected, ...changes } = route.request().postDataJSON() as Partial<VenueDetails> & { readonly expected?: Partial<VenueDetails> };
      // As the API does: a field that holds neither what the form showed nor
      // what it sends was changed by someone else, and nothing is saved.
      const changed = VENUE_DETAIL_FIELDS.filter((field) => changes[field] !== undefined && expected?.[field] !== undefined
        && storedVenue[field] !== expected[field] && storedVenue[field] !== changes[field]);
      if (changed.length > 0) {
        void route.fulfill({
          status: 409,
          json: { error: "The venue's details changed after you opened them.", code: "VENUE_CHANGED", details: { changed, ...storedVenue } },
        });
        return;
      }
      savedVenueSettings.push(`${changes.name ?? ""}|${changes.address ?? ""}|${changes.brandColour ?? ""}|${changes.logoUrl ?? ""}`);
      storedVenue = { ...storedVenue, ...changes };
      void route.fulfill({ json: { data: { id: VENUE_ID, slug: "trades-hall", ...storedVenue } } });
      return;
    }
    void route.fulfill({ json: { data: { ...venueDetailFixture(), ...storedVenue } } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/spaces`, (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as {
        readonly name?: string;
        readonly slug?: string;
        readonly heightM?: number;
        readonly floorPlanOutline?: readonly { readonly x: number; readonly y: number }[];
      };
      createdAdminSpaces.push(`${body.name ?? ""}|${body.slug ?? ""}|${String(body.heightM ?? "")}|${String(body.floorPlanOutline?.length ?? 0)}`);
      createdAdminOutlines.push(body.floorPlanOutline ?? []);
      void route.fulfill({
        status: 201,
        json: {
          data: {
            ...spaceFixture(),
            id: "00000000-0000-4000-8000-000000004040",
            name: body.name ?? "New Space",
            slug: body.slug ?? "new-space",
            heightM: String(body.heightM ?? "4"),
            floorPlanOutline: body.floorPlanOutline ?? spaceFixture().floorPlanOutline,
          },
        },
      });
      return;
    }
    void route.fulfill({ json: { data: [dashboardSpaceFixture()] } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/spaces/${SPACE_ID}`, (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as {
        readonly name?: string;
        readonly heightM?: number;
        readonly floorPlanOutline?: readonly unknown[];
      };
      void route.fulfill({
        json: {
          data: {
            ...spaceFixture(),
            name: body.name ?? "Grand Hall",
            heightM: String(body.heightM ?? "7.5"),
            floorPlanOutline: body.floorPlanOutline ?? spaceFixture().floorPlanOutline,
          },
        },
      });
      return;
    }
    if (route.request().method() === "DELETE") {
      void route.fulfill({ status: 204 });
      return;
    }
    void route.fulfill({ json: { data: spaceFixture() } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/pricing`, (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as {
        readonly name?: string;
        readonly type?: string;
        readonly amount?: number;
        readonly spaceId?: string | null;
      };
      createdPricingRules.push(`${body.name ?? ""}|${body.type ?? ""}|${String(body.amount ?? "")}|${body.spaceId ?? "venue-wide"}`);
      void route.fulfill({
        status: 201,
        json: {
          data: {
            ...pricingRuleFixture(),
            id: "00000000-0000-4000-8000-000000004041",
            name: body.name ?? "New rule",
            type: body.type ?? "flat_rate",
            amount: String(body.amount ?? 0),
            spaceId: body.spaceId ?? null,
          },
        },
      });
      return;
    }
    void route.fulfill({ json: { data: [pricingRuleFixture()] } });
  });
  // Venue settings also lists the venue's changeover times (T-637).
  await page.route(`${API}/venues/${VENUE_ID}/turnaround-rules`, (route) => {
    void route.fulfill({ json: { data: { rules: [], rooms: [], eventTypes: [] } } });
  });
  // ...the terms every new agreement is prepared from,
  await page.route(`${API}/venues/${VENUE_ID}/contract-terms`, (route) => {
    void route.fulfill({ json: { data: { terms: null, revision: 0, updatedAt: null, updatedBy: null } } });
  });
  // ...who the venue is on paper, and its VAT (T-1162),
  await page.route(`${API}/venues/${VENUE_ID}/billing-details`, (route) => {
    void route.fulfill({ json: { data: { legalName: null, billingAddress: null, companyNumber: null, billContact: null, vat: null, revision: 0, updatedAt: null, updatedBy: null } } });
  });
  // ...what must be on record before a booking is confirmed (T-1116),
  await page.route(`${API}/venues/${VENUE_ID}/confirm-rule`, (route) => {
    void route.fulfill({ json: { data: { rule: null, revision: 0, changedBy: null, changedAt: null } } });
  });
  // ...what a new hold says of its decision and its next step (T-1157),
  await page.route(`${API}/venues/${VENUE_ID}/hold-rule`, (route) => {
    void route.fulfill({ json: { data: { rule: null, revision: 0, changedBy: null, changedAt: null, timeZone: "Europe/London" } } });
  });
  // ...which departments are told an event's guest numbers (T-1160),
  await page.route(`${API}/venues/${VENUE_ID}/numbers-told`, (route) => {
    void route.fulfill({ json: { data: { rule: null, revision: 0, changedBy: null, changedAt: null } } });
  });
  // ...and which rooms' dates assistants and the website may show.
  await page.route(`${API}/venues/${VENUE_ID}/forward-book`, (route) => {
    void route.fulfill({ json: { data: { rooms: [] } } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/pricing/${pricingRuleFixture().id}`, (route) => {
    deletedPricingRules.push(pricingRuleFixture().id);
    void route.fulfill({ status: 204 });
  });
  await page.route(`${API}/venues/${VENUE_ID}/pricing/${pricingRuleFixture().id}/restore`, (route) => {
    const body = route.request().postDataJSON() as { readonly isActive?: boolean };
    restoredPricingRules.push(`${pricingRuleFixture().id}|${String(body.isActive)}`);
    void route.fulfill({ json: { data: pricingRuleFixture() } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/spaces/${SPACE_ID}/loadouts`, (route) => {
    if (route.request().method() === "POST") {
      if (failLoadoutCreateOnce) {
        failLoadoutCreateOnce = false;
        void route.fulfill({ status: 500, json: { error: "button audit loadout create failure", code: "INTERNAL_ERROR" } });
        return;
      }
      const body = route.request().postDataJSON() as { readonly name?: string; readonly description?: string };
      if (body.name !== undefined) createdLoadouts.push(body.name);
      void route.fulfill({
        json: {
          data: loadoutDetailFixture({
            name: body.name ?? "New loadout",
            description: body.description ?? null,
          }),
        },
      });
      return;
    }
    if (failLoadoutListOnce) {
      failLoadoutListOnce = false;
      void route.fulfill({ status: 500, json: { error: "button audit loadout list failure", code: "INTERNAL_ERROR" } });
      return;
    }
    void route.fulfill({ json: { data: [loadoutFixture()] } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/spaces/${SPACE_ID}/loadouts/${LOADOUT_ID}`, (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as { readonly name?: string; readonly description?: string | null };
      if (body.name !== undefined) {
        loadoutName = body.name;
        renamedLoadouts.push(body.name);
      }
      void route.fulfill({
        json: {
          data: loadoutDetailFixture({
            name: loadoutName,
            description: body.description ?? "Room reference for a formal ceremony layout.",
            photos: loadoutPhotos,
          }),
        },
      });
      return;
    }
    if (route.request().method() === "DELETE") {
      deletedLoadouts.push(LOADOUT_ID);
      void route.fulfill({ status: 204 });
      return;
    }
    if (remainingLoadoutDetailFailures > 0) {
      remainingLoadoutDetailFailures -= 1;
      void route.fulfill({ status: 500, json: { error: "button audit loadout detail failure", code: "INTERNAL_ERROR" } });
      return;
    }
    void route.fulfill({ json: { data: loadoutDetailFixture({ name: loadoutName, photos: loadoutPhotos }) } });
  });
  await page.route(`${API}/uploads/presigned`, (route) => {
    const body = route.request().postDataJSON() as { readonly filename?: string };
    if (body.filename !== undefined) uploadedFileNames.push(body.filename);
    void route.fulfill({
      json: {
        data: {
          uploadUrl: "https://upload.button-audit.test/loadout-photo.jpg",
          fileKey: "loadouts/uploaded/setup-photo.jpg",
          publicUrl: null,
          readUrl: null,
          fileId: UPLOADED_FILE_ID,
          visibility: "private",
        },
      },
    });
  });
  await page.route("https://upload.button-audit.test/**", (route) => {
    void route.fulfill({ status: 200, body: "" });
  });
  await page.route(`${API}/loadouts/${LOADOUT_ID}/photos`, (route) => {
    const body = route.request().postDataJSON() as { readonly fileId?: string };
    if (body.fileId !== undefined) linkedFileIds.push(body.fileId);
    const uploadedPhoto = loadoutPhotoFixture({
      id: "00000000-0000-4000-8000-000000004035",
      fileId: body.fileId ?? UPLOADED_FILE_ID,
      caption: null,
      sortOrder: loadoutPhotos.length,
      fileKey: "loadouts/uploaded/setup-photo.jpg",
      filename: "setup-photo.jpg",
    });
    loadoutPhotos = [...loadoutPhotos, uploadedPhoto];
    void route.fulfill({ json: { data: uploadedPhoto } });
  });
  await page.route(`${API}/loadouts/${LOADOUT_ID}/photos/${LOADOUT_PHOTO_ID}`, (route) => {
    if (route.request().method() === "PATCH") {
      if (failLoadoutCaptionOnce) {
        failLoadoutCaptionOnce = false;
        void route.fulfill({ status: 500, json: { error: "button audit caption failure", code: "INTERNAL_ERROR" } });
        return;
      }
      const body = route.request().postDataJSON() as { readonly caption?: string | null };
      photoCaptions.push(body.caption ?? "");
      loadoutPhotos = loadoutPhotos.map((photo) => (
        photo.id === LOADOUT_PHOTO_ID ? { ...photo, caption: body.caption ?? null } : photo
      ));
      void route.fulfill({ json: { data: loadoutPhotos.find((photo) => photo.id === LOADOUT_PHOTO_ID) ?? loadoutPhotoFixture() } });
      return;
    }
    if (route.request().method() === "DELETE") {
      deletedPhotos.push(LOADOUT_PHOTO_ID);
      loadoutPhotos = loadoutPhotos.filter((photo) => photo.id !== LOADOUT_PHOTO_ID);
      void route.fulfill({ status: 204 });
    }
  });
  await page.route(`${API}/loadouts/${LOADOUT_ID}/photos/reorder`, (route) => {
    const body = route.request().postDataJSON() as { readonly photoIds?: readonly string[] };
    const orderedIds = body.photoIds ?? [];
    photoOrders.push(orderedIds.join(","));
    loadoutPhotos = orderedIds
      .map((id, index) => {
        const photo = loadoutPhotos.find((item) => item.id === id);
        return photo === undefined ? null : { ...photo, sortOrder: index };
      })
      .filter((photo): photo is LoadoutDetailPhoto => photo !== null);
    void route.fulfill({ json: { data: loadoutPhotos } });
  });
  await page.route(`${API}/enquiries**`, (route) => {
    void route.fulfill({ json: { data: [], meta: { total: 0, limit: 20, offset: 0 } } });
  });
  let unreadNotifications = 1;
  await page.route(`${API}/notifications**`, (route) => {
    if (route.request().method() === "PATCH") {
      unreadNotifications = 0;
      void route.fulfill({ json: { data: notificationFixture(NOW) } });
      return;
    }
    // The shell's nav chip reads /notifications/unread-count, as the API serves it.
    if (new URL(route.request().url()).pathname === "/notifications/unread-count") {
      void route.fulfill({ json: { data: { unread: unreadNotifications } } });
      return;
    }
    void route.fulfill({ json: { data: [notificationFixture()] } });
  });
  await page.route(`${API}/analytics/venue-dashboard**`, (route) => {
    if (failAnalytics) {
      void route.fulfill({ status: 500, json: { error: "button audit analytics failure", code: "INTERNAL_ERROR" } });
      return;
    }
    void route.fulfill({ json: { data: revenueAnalyticsFixture() } });
  });
  // The pipeline desk asks with a query (?order=due), so the path is matched.
  await page.route((url) => url.origin === API && url.pathname === "/crm/pipeline", (route) => {
    if (remainingPipelineFailures > 0) {
      remainingPipelineFailures -= 1;
      void route.fulfill({ status: 500, json: { error: "button audit pipeline failure" } });
      return;
    }
    void route.fulfill({ json: { data: pipelineSummaryFixture({
      opportunities: [{ ...opportunityFixture({ stage: opportunityStage }), contactName: null }],
    }) } });
  });
  await page.route(`${API}/crm/from-enquiry/**`, (route) => {
    const enquiryId = decodeURIComponent(route.request().url().split("/").pop() ?? "");
    enquiryOpportunityRequests.push(enquiryId);
    void route.fulfill({
      json: {
        data: {
          created: true,
          opportunity: opportunityFixture({ sourceEnquiryId: enquiryId }),
          clientAccount: null,
          contact: null,
          followUpTask: pipelineTaskFixture(),
        },
      },
    });
  });
  await page.route(`${API}/opportunities`, (route) => {
    const body = route.request().postDataJSON() as {
      readonly title?: string;
      readonly estimatedValueMinor?: number;
      readonly nextAction?: string;
    };
    createdPipelineOpportunities.push(`${body.title ?? ""}|${String(body.estimatedValueMinor ?? "")}`);
    void route.fulfill({
      status: 201,
      json: {
        data: {
          opportunity: opportunityFixture({
            title: body.title ?? "New opportunity",
            estimatedValueMinor: body.estimatedValueMinor ?? 0,
            nextAction: body.nextAction ?? "Qualify the enquiry and prepare the first proposal step.",
          }),
          task: null,
        },
      },
    });
  });
  await page.route(`${API}/opportunities/${OPPORTUNITY_ID}`, (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as { readonly stage?: string; readonly note?: string | null };
      pipelineStageUpdates.push(`${body.stage ?? ""}|${body.note ?? ""}`);
      if (body.stage !== undefined) opportunityStage = body.stage;
      void route.fulfill({ json: { data: opportunityFixture({ stage: opportunityStage }) } });
      return;
    }
    if (failOpportunityDetailOnce) {
      failOpportunityDetailOnce = false;
      void route.fulfill({ status: 500, json: { error: "button audit opportunity detail failure" } });
      return;
    }
    void route.fulfill({ json: { data: opportunityDetailFixture({ opportunity: opportunityFixture({ stage: opportunityStage }) }) } });
  });
  await page.route(`${API}/opportunities/${OPPORTUNITY_ID}/activities`, (route) => {
    const body = route.request().postDataJSON() as { readonly body?: string };
    if (body.body !== undefined) addedOpportunityNotes.push(body.body);
    void route.fulfill({
      status: 201,
      json: { data: opportunityActivityFixture({ body: body.body ?? "Pipeline note." }) },
    });
  });
  await page.route(`${API}/opportunities/${OPPORTUNITY_ID}/tasks`, (route) => {
    const body = route.request().postDataJSON() as { readonly title?: string; readonly dueAt?: string | null };
    if (body.title !== undefined) addedPipelineTasks.push(body.title);
    void route.fulfill({
      status: 201,
      json: { data: pipelineTaskFixture({ id: "00000000-0000-4000-8000-000000004053", title: body.title ?? "Follow up" }) },
    });
  });
  await page.route(`${API}/opportunities/${OPPORTUNITY_ID}/tasks/${OPPORTUNITY_TASK_ID}`, (route) => {
    const body = route.request().postDataJSON() as { readonly status?: string };
    completedPipelineTasks.push(body.status ?? "");
    void route.fulfill({
      json: { data: pipelineTaskFixture({ status: body.status ?? "open", completedAt: body.status === "done" ? NOW : null }) },
    });
  });
  await page.route(`${API}/configurations/reviews/pending`, (route) => {
    if (remainingReviewsListFailures > 0) {
      remainingReviewsListFailures -= 1;
      void route.fulfill({ status: 500, json: { error: "button audit reviews list failure" } });
      return;
    }
    const pending = reviewStatus === "submitted" || reviewStatus === "under_review" || reviewStatus === "changes_requested";
    void route.fulfill({ json: { data: { entries: pending ? [pendingReviewFixture({ reviewStatus })] : [] } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/history`, (route) => {
    if (remainingReviewHistoryFailures > 0) {
      remainingReviewHistoryFailures -= 1;
      void route.fulfill({ status: 500, json: { error: "button audit review history failure", code: "INTERNAL_ERROR" } });
      return;
    }
    void route.fulfill({ json: { data: { configurationId: CONFIG_ID, entries: [reviewHistoryFixture()] } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/available-transitions`, (route) => {
    void route.fulfill({
      json: {
        data: {
          configurationId: CONFIG_ID,
          currentStatus: reviewStatus,
          availableTransitions: VALID_CONFIGURATION_REVIEW_TRANSITIONS[reviewStatus],
        },
      },
    });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/snapshot/latest`, (route) => {
    void route.fulfill({ status: 404, json: { error: "button audit has no submitted plan", code: "NOT_FOUND" } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/gangways`, (route) => {
    void route.fulfill({ json: { data: { snapshotId: SNAPSHOT_ID, version: 2, measured: true, mayDecide: false, withVenue: false, places: [] } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/start-review`, (route) => {
    reviewStatus = "under_review";
    void route.fulfill({ json: { data: { reviewStatus: "under_review" } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/approve`, (route) => {
    if (failReviewApproveOnce) {
      failReviewApproveOnce = false;
      // A refusal: the desk knows that nothing was saved. After a 500 it says that no answer came.
      void route.fulfill({ status: 422, json: { error: "Approval did not save", code: "VALIDATION_ERROR" } });
      return;
    }
    reviewStatus = "approved";
    void route.fulfill({ json: { data: { reviewStatus: "approved", snapshot: snapshotEnvelopeFixture() } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/request-changes`, (route) => {
    const body = route.request().postDataJSON() as { readonly note?: string };
    if (body.note !== undefined) reviewNotes.push(body.note);
    reviewStatus = "changes_requested";
    void route.fulfill({ json: { data: { reviewStatus: "changes_requested" } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/reject`, (route) => {
    const body = route.request().postDataJSON() as { readonly note?: string };
    if (body.note !== undefined) reviewNotes.push(body.note);
    reviewStatus = "rejected";
    void route.fulfill({ json: { data: { reviewStatus: "rejected" } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/viewers/heartbeat`, (route) => {
    void route.fulfill({ json: { data: { ok: true } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/viewers`, (route) => {
    void route.fulfill({ json: { data: { configurationId: CONFIG_ID, viewers: [] } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/viewers/self`, (route) => {
    void route.fulfill({ status: 204 });
  });
  // The list asks for a page (?limit=&offset=); a create posts to the bare path.
  await page.route(new RegExp(`^${API}/proposals(?:\\?.*)?$`, "u"), (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as {
        readonly title?: string;
        readonly opportunityId?: string | null;
      };
      if (body.opportunityId !== undefined && body.opportunityId !== null) {
        createdOpportunityProposalDrafts.push(`${body.opportunityId}|${body.title ?? ""}`);
      }
      void route.fulfill({
        json: {
          data: staffProposalFixture({
            title: body.title ?? "Untitled proposal",
            currentVersion: 0,
            opportunityId: body.opportunityId ?? null,
          }),
        },
      });
      return;
    }
    void route.fulfill({ json: { data: [staffProposalFixture()], meta: { total: 1, limit: 50, offset: 0 } } });
  });
  // The Proposals desk's ledger, with every status's count over the list.
  await page.route(new RegExp(`^${API}/proposals/desk(?:\\?.*)?$`, "u"), (route) => {
    void route.fulfill({ json: { data: [staffProposalFixture()], meta: { total: 1, limit: 50, offset: 0 }, statusCounts: { draft: 1 } } });
  });
  await page.route(`${API}/proposals/${PROPOSAL_ID}`, (route) => {
    void route.fulfill({ json: { data: staffProposalFixture({ currentVersion: 1 }) } });
  });
  await page.route(`${API}/proposals/${PROPOSAL_ID}/history`, (route) => {
    if (failProposalHistoryOnce) {
      failProposalHistoryOnce = false;
      void route.fulfill({ status: 500, json: { error: "button audit proposal history failure" } });
      return;
    }
    void route.fulfill({ json: { data: [proposalHistoryFixture()] } });
  });
  await page.route(`${API}/proposals/${PROPOSAL_ID}/comments`, (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { readonly body?: string };
      if (body.body !== undefined) proposalReplies.push(body.body);
      void route.fulfill({
        json: {
          data: {
            ...proposalCommentFixture("staff"),
            body: body.body ?? "We will review that route with the venue team.",
          },
        },
      });
      return;
    }
    if (failProposalCommentsOnce) {
      failProposalCommentsOnce = false;
      void route.fulfill({ status: 500, json: { error: "button audit proposal comments failure" } });
      return;
    }
    void route.fulfill({ json: { data: [proposalCommentFixture()] } });
  });
  await page.route(`${API}/proposals/${PROPOSAL_ID}/versions/latest`, (route) => {
    void route.fulfill({ json: { data: staffProposalVersionFixture() } });
  });
  await page.route(`${API}/proposals/${PROPOSAL_ID}/versions`, (route) => {
    void route.fulfill({ json: { data: staffProposalVersionFixture() } });
  });
  await page.route(`${API}/proposals/${PROPOSAL_ID}/share-token`, (route) => {
    proposalShareRequests.push(PROPOSAL_ID);
    void route.fulfill({
      json: {
        data: {
          token: SHARE_TOKEN,
          shareUrl: `/proposal-share/${SHARE_TOKEN}`,
          tokenPrefix: "button-a",
          proposal: staffProposalFixture({
            status: "sent",
            currentVersion: 1,
            shareCode: SHARE_CODE,
            sentAt: NOW,
          }),
        },
      },
    });
  });
  await page.route(`${API}/onboarding/summary`, (route) => {
    void route.fulfill({ json: { data: onboardingSummary } });
  });
  await page.route(`${API}/onboarding/managed-workspaces`, (route) => {
    const body = route.request().postDataJSON() as { readonly organisationName?: string };
    if (body.organisationName !== undefined) createdOnboarding.push(body.organisationName);
    const result = onboardingCreateResultFixture();
    onboardingSummary = onboardingSummaryFromCreate(result);
    void route.fulfill({ json: { data: result } });
  });
  await page.route(`${API}/onboarding/workspaces/${ONBOARDING_WORKSPACE_ID}/invitations`, (route) => {
    const body = route.request().postDataJSON() as InviteWorkspaceMembers;
    const memberships: WorkspaceMembership[] = body.staffInvites.map((invite, index) => {
      invitedStaffEmails.push(invite.email);
      return {
        id: syntheticInviteUuid(4_036 + index),
        workspaceId: ONBOARDING_WORKSPACE_ID,
        userId: null,
        invitationId: syntheticInviteUuid(4_046 + index),
        email: invite.email,
        role: invite.workspaceRole,
        venueRole: invite.venueRole,
        status: "invited",
        invitedBy: null,
        acceptedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      };
    });
    onboardingSummary = {
      ...onboardingSummary,
      memberships: [...onboardingSummary.memberships, ...memberships],
    };
    void route.fulfill({ status: 201, json: { data: { memberships } } });
  });
  await page.route(`${API}/onboarding/projects/${ONBOARDING_PROJECT_ID}`, (route) => {
    if (failProjectGateOnce) {
      failProjectGateOnce = false;
      void route.fulfill({ status: 500, json: { error: "button audit project gate failure", code: "INTERNAL_ERROR" } });
      return;
    }

    const body = route.request().postDataJSON() as UpdateOnboardingProject;
    const fallbackProject = onboardingCreateResultFixture().project;
    const currentProject = onboardingSummary.projects.find((project) => project.id === ONBOARDING_PROJECT_ID) ?? fallbackProject;
    const updatedProject: OnboardingProject = {
      ...currentProject,
      status: body.status ?? currentProject.status,
      currentStep: body.currentStep ?? currentProject.currentStep,
      operatorReviewState: body.operatorReviewState ?? currentProject.operatorReviewState,
      evidenceNote: body.evidenceNote === undefined ? currentProject.evidenceNote : body.evidenceNote,
      updatedAt: NOW,
      completedAt: body.status === "ready" ? NOW : currentProject.completedAt,
    };
    savedProjectGates.push(`${updatedProject.status}|${updatedProject.operatorReviewState}|${updatedProject.currentStep}`);
    onboardingSummary = {
      ...onboardingSummary,
      projects: onboardingSummary.projects.some((project) => project.id === ONBOARDING_PROJECT_ID)
        ? onboardingSummary.projects.map((project) => project.id === ONBOARDING_PROJECT_ID ? updatedProject : project)
        : [updatedProject],
    };
    void route.fulfill({ json: { data: updatedProject } });
  });
  await page.route(`${API}/onboarding/entitlements/${ONBOARDING_ENTITLEMENT_ID}/provider-verification`, (route) => {
    const body = route.request().postDataJSON() as ChangeWorkspaceEntitlement;
    const fallbackEntitlement = onboardingCreateResultFixture().entitlement;
    const currentEntitlement = onboardingSummary.entitlements.find((entitlement) => entitlement.id === ONBOARDING_ENTITLEMENT_ID) ?? fallbackEntitlement;
    const providerVerificationStatus = body.providerVerificationStatus ?? currentEntitlement.providerVerificationStatus;
    const providerVerifiedAt = providerVerificationStatus === "provider_verified" ? NOW : null;
    const updatedEntitlement: WorkspaceEntitlement = {
      ...currentEntitlement,
      billingProvider: body.billingProvider ?? currentEntitlement.billingProvider,
      providerCustomerRef: body.providerCustomerRef === undefined ? currentEntitlement.providerCustomerRef : body.providerCustomerRef,
      providerEntitlementRef: body.providerEntitlementRef === undefined ? currentEntitlement.providerEntitlementRef : body.providerEntitlementRef,
      providerEvidenceRef: body.providerEvidenceRef === undefined ? currentEntitlement.providerEvidenceRef : body.providerEvidenceRef,
      providerVerificationStatus,
      providerVerifiedAt,
      accessEnforced: body.accessEnforced ?? currentEntitlement.accessEnforced,
      status: providerVerificationStatus === "provider_verified" ? "active" : "pending_provider_verification",
      updatedAt: NOW,
    };
    savedProviderGates.push(`${updatedEntitlement.billingProvider}|${updatedEntitlement.providerVerificationStatus}|${String(updatedEntitlement.accessEnforced)}`);
    onboardingSummary = {
      ...onboardingSummary,
      entitlements: onboardingSummary.entitlements.some((entitlement) => entitlement.id === ONBOARDING_ENTITLEMENT_ID)
        ? onboardingSummary.entitlements.map((entitlement) => entitlement.id === ONBOARDING_ENTITLEMENT_ID ? updatedEntitlement : entitlement)
        : [updatedEntitlement],
    };
    void route.fulfill({ json: { data: updatedEntitlement } });
  });

  return {
    reviewNotes,
    createdLoadouts,
    createdOnboarding,
    proposalReplies,
    proposalShareRequests,
    renamedLoadouts,
    deletedLoadouts,
    uploadedFileNames,
    linkedFileIds,
    photoCaptions,
    photoOrders,
    deletedPhotos,
    invitedStaffEmails,
    savedProjectGates,
    savedProviderGates,
    savedVenueSettings,
    createdAdminVenues,
    createdAdminSpaces,
    createdAdminOutlines,
    changeVenueElsewhere: (details) => { storedVenue = { ...storedVenue, ...details }; },
    createdPricingRules,
    deletedPricingRules,
    restoredPricingRules,
    createdPipelineOpportunities,
    enquiryOpportunityRequests,
    pipelineStageUpdates,
    completedPipelineTasks,
    addedPipelineTasks,
    addedOpportunityNotes,
    createdOpportunityProposalDrafts,
  };
}

async function mockEventDayRoutes(page: Page): Promise<{
  readonly taskStatuses: OpsTask["status"][];
  readonly acknowledgements: string[];
  readonly issueTitles: string[];
}> {
  const taskStatuses: OpsTask["status"][] = [];
  const acknowledgements: string[] = [];
  const issueTitles: string[] = [];
  await page.route(`${API}/events/${EVENT_ID}/ops-board`, (route) => {
    void route.fulfill({ json: { data: eventDayBoardFixture() } });
  });
  // Who knows its guest numbers.
  await page.route(`${API}/events/${EVENT_ID}/numbers-seen`, (route) => {
    void route.fulfill({ json: { data: nobodyNamed(120) } });
  });
  // Who on the client's side can open the event's page: nobody here, as a colleague on the floor reads it.
  await page.route(`${API}/events/${EVENT_ID}/participants`, (route) => {
    void route.fulfill({ json: { data: { mayChange: false, eventId: EVENT_ID, people: [] } } });
  });
  await page.route(`${API}/events/${EVENT_ID}/change-feed**`, (route) => {
    void route.fulfill({ json: { data: [changeFeedFixture()] } });
  });
  // The board asks for the changes still awaiting acknowledgement.
  await page.route(`${API}/events/${EVENT_ID}/changes-awaiting-acknowledgement`, (route) => {
    void route.fulfill({ json: { data: [changeFeedFixture()] } });
  });
  await page.route(`${API}/events/${EVENT_ID}/change-acknowledgements**`, (route) => {
    // The board reads what the room has already acknowledged: the ones this
    // spec has saved, as the API would list them.
    if (route.request().method() === "GET") {
      void route.fulfill({
        json: {
          data: acknowledgements.map((changeId) => ({
            id: "00000000-0000-4000-8000-000000004017",
            changeId,
            eventId: EVENT_ID,
            acknowledgedBy: "00000000-0000-4000-8000-000000004093",
            acknowledgedByRole: "hallkeeper",
            note: null,
            createdAt: NOW,
          })),
        },
      });
      return;
    }
    const body = route.request().postDataJSON() as { readonly changeId?: string };
    if (body.changeId !== undefined) acknowledgements.push(body.changeId);
    void route.fulfill({
      json: {
        data: {
          id: "00000000-0000-4000-8000-000000004017",
          changeId: CHANGE_ID,
          eventId: EVENT_ID,
          acknowledgedBy: "00000000-0000-4000-8000-000000004093",
          acknowledgedByRole: "hallkeeper",
          note: null,
          createdAt: NOW,
        },
      },
    });
  });
  await page.route(`${API}/ops-tasks/${TASK_ID}/status`, (route) => {
    const body = route.request().postDataJSON() as { readonly status?: OpsTask["status"] };
    if (body.status !== undefined) taskStatuses.push(body.status);
    void route.fulfill({ json: { data: taskFixture(body.status ?? "todo") } });
  });
  await page.route(`${API}/events/${EVENT_ID}/issues`, (route) => {
    const body = route.request().postDataJSON() as { readonly title?: string };
    if (body.title !== undefined) issueTitles.push(body.title);
    void route.fulfill({ json: { data: eventDayIssueFixture() } });
  });
  return { taskStatuses, acknowledgements, issueTitles };
}

async function mockHallkeeperRoutes(page: Page): Promise<{
  readonly progressUpdates: string[];
  readonly pdfDownloads: string[];
}> {
  const progressUpdates: string[] = [];
  const pdfDownloads: string[] = [];
  await page.route(`${API}/configurations/${CONFIG_ID}/review/available-transitions`, (route) => {
    void route.fulfill({
      json: {
        data: {
          configurationId: CONFIG_ID,
          currentStatus: "approved",
          availableTransitions: [],
        },
      },
    });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/snapshot/latest`, (route) => {
    void route.fulfill({
      json: {
        data: snapshotEnvelopeFixture(),
      },
    });
  });
  await page.route(`${API}/hallkeeper/${CONFIG_ID}/v2`, (route) => {
    void route.fulfill({
      json: {
        data: {
          venue: {
            name: "Trades Hall Glasgow",
            address: "85 Glassford Street, Glasgow G1 1UH",
            logoUrl: null,
            timezone: "Europe/London",
          },
          space: { name: "Grand Hall", widthM: 21, lengthM: 10, heightM: 7 },
          config: { id: CONFIG_ID, name: "Button audit gala", layoutStyle: "dinner-banquet", guestCount: 120 },
          timing: null,
          instructions: null,
          phases: [
            {
              phase: "structure",
              zones: [
                {
                  zone: "North wall",
                  rows: [
                    {
                      key: "structure|North wall|Stage Platform|0",
                      name: "Stage Platform",
                      category: "stage",
                      qty: 1,
                      afterDepth: 0,
                      isAccessory: false,
                      notes: "Place before tables",
                      positions: [{ objectId: "00000000-0000-4000-8000-000000004081", x: 3, z: 2, rotationY: 0 }],
                    },
                  ],
                },
              ],
            },
            {
              phase: "furniture",
              zones: [
                {
                  zone: "Centre",
                  rows: [
                    {
                      key: "furniture|Centre|6ft Round Table with 10 chairs|0",
                      name: "6ft Round Table with 10 chairs",
                      category: "table",
                      qty: 10,
                      afterDepth: 0,
                      isAccessory: false,
                      notes: "",
                      positions: [{ objectId: "00000000-0000-4000-8000-000000004082", x: 9, z: 4, rotationY: 0 }],
                    },
                  ],
                },
              ],
            },
          ],
          totals: {
            entries: [
              { name: "6ft Round Table with 10 chairs", category: "table", qty: 10 },
              { name: "Stage Platform", category: "stage", qty: 1 },
            ],
            totalRows: 2,
            totalItems: 11,
          },
          diagramUrl: null,
          webViewUrl: `http://localhost:5173/hallkeeper/${CONFIG_ID}`,
          generatedAt: NOW,
          approval: {
            version: 2,
            approvedAt: NOW,
            approverName: "Venue Operations",
          },
        },
      },
    });
  });
  await page.route(`${API}/hallkeeper/${CONFIG_ID}/progress`, (route) => {
    if (route.request().method() === "GET") {
      void route.fulfill({ json: { data: { configId: CONFIG_ID, checked: {} } } });
      return;
    }
    const body = route.request().postDataJSON() as { readonly rowKey?: string; readonly checked?: boolean };
    if (body.rowKey !== undefined) progressUpdates.push(body.rowKey);
    void route.fulfill({
      json: {
        data: {
          configId: CONFIG_ID,
          rowKey: body.rowKey ?? "unknown",
          checked: body.checked ?? false,
        },
      },
    });
  });
  await page.route(`${API}/hallkeeper/${CONFIG_ID}/sheet?download=true`, (route) => {
    pdfDownloads.push(route.request().url());
    void route.fulfill({
      headers: { "content-type": "application/pdf" },
      body: "%PDF-1.4\n% button audit\n",
    });
  });
  return { progressUpdates, pdfDownloads };
}

async function setupRouteMocks(page: Page, routeName: string): Promise<void> {
  if (routeName === "planner cockpit") {
    await mockPlannerRoutes(page);
    return;
  }
  if (routeName === "internal visual") {
    await page.route(`${API}/assets/runtime-packages/latest**`, (route) => {
      void route.fulfill({ json: { data: null } });
    });
    await page.route(`${API}/ai/status`, (route) => {
      void route.fulfill({ status: 401, json: { error: "authentication required" } });
    });
    await page.route(`${API}/truth-mode/summary**`, (route) => {
      void route.fulfill({ status: 401, json: { error: "authentication required" } });
    });
    return;
  }
  if (routeName === "pricing") {
    // Venviewer's own admins only until billing exists (decided 26 September 2026).
    await seedAuthenticatedUser(page, "platform-admin");
    return;
  }
  if (routeName === "proposal") {
    await mockProposalRoutes(page);
    return;
  }
  if (routeName === "proposal share") {
    await mockProposalRoutes(page);
    return;
  }
  if (routeName === "dashboard") {
    await seedAuthenticatedUser(page, "staff");
    await mockDashboardRoutes(page);
    return;
  }
  if (routeName === "event day ops") {
    await seedAuthenticatedUser(page, "hallkeeper");
    await mockEventDayRoutes(page);
    return;
  }
  if (routeName === "hallkeeper") {
    await seedAuthenticatedUser(page, "planner");
    await mockHallkeeperRoutes(page);
  }
}

async function visibleControls(page: Page): Promise<readonly VisibleControlSnapshot[]> {
  // The reader runs in the page and is unit-tested where it lives.
  return page.evaluate(visibleControlsInPage);
}

function describeControl(control: VisibleControlSnapshot): string {
  const role = control.role === null ? control.tagName : `${control.tagName}[role=${control.role}]`;
  const label = control.label.length === 0 ? "<unnamed>" : control.label;
  return `${role} "${label}" ${String(control.width)}x${String(control.height)}`;
}

async function expectVisibleControlsAreWired(page: Page, routeName: string): Promise<void> {
  const controls = await visibleControls(page);
  await test.info().attach(`${routeName}-visible-controls.json`, {
    body: JSON.stringify(controls, null, 2),
    contentType: "application/json",
  });

  const unnamed = controls.filter((control) => control.label.length === 0);
  const badHref = controls.filter((control) => {
    if (control.rawHref === null) return false;
    const href = control.rawHref.trim().toLowerCase();
    return href === "#" || href.startsWith("javascript:");
  });
  const unusablySmall = controls.filter((control) => {
    if (control.tagName === "input" || control.tagName === "textarea" || control.tagName === "select") return false;
    return control.width < 18 || control.height < 18;
  });

  expect(controls.length, `${routeName} should expose visible controls`).toBeGreaterThan(0);
  expect(unnamed.map(describeControl), `${routeName} unnamed controls`).toEqual([]);
  expect(badHref.map(describeControl), `${routeName} placeholder links`).toEqual([]);
  expect(unusablySmall.map(describeControl), `${routeName} unusably small controls`).toEqual([]);
}

test.describe("SS++ button and action inventory", () => {
  const routes: readonly {
    readonly name: string;
    readonly path: string;
    readonly waitFor: (page: Page) => Promise<void>;
  }[] = [
    {
      name: "landing (fresh)",
      path: "/",
      waitFor: async (page) => {
        await expect(page.getByRole("heading", { level: 1, name: "Grand Hall", exact: true })).toBeVisible();
        // The hall's name stands in the document before the rest of the page is there.
        await expect(page.getByRole("heading", { name: "More rooms", exact: true })).toBeVisible();
      },
    },
    {
      // T-616: /landing forwards to the front door; this audits what a stale
      // link reaches. The name is kept: it names the address.
      name: "the rite (previous landing)",
      path: "/landing",
      waitFor: async (page) => {
        await expect(page.getByRole("heading", { level: 1, name: "Grand Hall", exact: true })).toBeVisible();
      },
    },
    {
      name: "pricing",
      path: "/pricing",
      waitFor: async (page) => {
        await expect(page.getByRole("heading", { level: 1, name: "Pricing", exact: true })).toBeVisible();
      },
    },
    {
      name: "planner cockpit",
      path: `/plan/${CONFIG_ID}`,
      waitFor: async (page) => {
        await page.waitForSelector("[data-testid='cockpit-shell']", { timeout: 20_000 });
      },
    },
    {
      name: "internal visual",
      path: "/dev/trades-hall-visual?venue=trades-hall&room=reception-room",
      waitFor: async (page) => {
        await expect(page.getByRole("heading", { name: "Truth Mode", exact: true })).toBeVisible({ timeout: 20_000 });
      },
    },
    {
      // T-616 retired the room showcase: its address forwards to the front
      // door, whose rail and capacity table now carry every room.
      name: "public room",
      path: "/venues/trades-hall/rooms/reception-room",
      waitFor: async (page) => {
        await expect(page.getByRole("heading", { level: 1, name: "Grand Hall", exact: true })).toBeVisible();
      },
    },
    {
      name: "proposal",
      path: `/proposal/${SHARE_CODE}`,
      waitFor: async (page) => {
        await expect(page.getByRole("heading", { level: 1, name: "Reception Room wedding proposal" })).toBeVisible();
      },
    },
    {
      name: "proposal share",
      path: `/proposal-share/${SHARE_TOKEN}`,
      waitFor: async (page) => {
        await expect(page.getByRole("heading", { level: 1, name: "Reception Room wedding proposal" })).toBeVisible();
      },
    },
    {
      name: "dashboard",
      path: "/dashboard",
      waitFor: async (page) => {
        await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
      },
    },
    {
      name: "event day ops",
      path: `/ops/events/${EVENT_ID}`,
      waitFor: async (page) => {
        await expect(page.getByRole("heading", { level: 1, name: "Wilson wedding" })).toBeVisible();
      },
    },
    {
      name: "hallkeeper",
      path: `/hallkeeper/${CONFIG_ID}`,
      waitFor: async (page) => {
        await expect(page.getByRole("heading", { level: 1, name: "Grand Hall" })).toBeVisible();
    await expect(page.getByText("Button audit gala", { exact: true }).first()).toBeVisible();
      },
    },
  ];

  for (const route of routes) {
    test(`${route.name} has no unnamed, placeholder, or unusable visible controls`, async ({ page }) => {
      test.setTimeout(45_000);
      const problems = watchPageProblems(page);
      await setupRouteMocks(page, route.name);
      await page.goto(route.path);
      await route.waitFor(page);
      await expectVisibleControlsAreWired(page, route.name);
      expect(problems.pageErrors, `${route.name} page errors`).toEqual([]);
      expect(problems.consoleErrors, `${route.name} console errors`).toEqual([]);
    });
  }
});

test.describe("SS++ representative button behavior", () => {
  test("planner cockpit controls update visible state", async ({ page }) => {
    // The shell alone may take 20 s on a busy CPU runner, so 30 s left the seven
    // controls after it ~10 s: runs took 14 s on a quiet runner and timed out at 30 s on a busy one.
    test.setTimeout(45_000);
    await mockPlannerRoutes(page);
    // The cockpit's controls are under test, Flow among them, not who may open
    // which lens: with lensesByRole on, an anonymous visitor sees four lenses.
    await page.goto(`/plan/${CONFIG_ID}?pf=-lensesByRole`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("[data-testid='cockpit-shell']", { timeout: 20_000 });

    // The Grand Hall is drawn as the surveyed room, with its own views and light.
    const hallView = page.getByRole("group", { name: "Grand Hall view" });
    const candlelight = hallView.getByRole("button", { name: "Candlelight", exact: true });
    await candlelight.click();
    await expect(candlelight).toHaveAttribute("aria-pressed", "true");
    const plan = hallView.getByRole("button", { name: "Plan", exact: true });
    await plan.click();
    await expect(plan).toHaveAttribute("aria-pressed", "true");

    await page.locator("[data-testid='cockpit-rail']").getByRole("button", { name: "Flow" }).click();
    await expect(page.locator(".cockpit-stage")).toHaveAttribute("data-cockpit-mode", "flow");
    await page.getByTestId("cockpit-rail").getByRole("button", { name: "Design", exact: true }).click();

    await page.getByRole("button", { name: "More planner tools" }).click();
    await page.getByText("Scene overlays", { exact: true }).click();
    const guestFlowToggle = page.getByRole("checkbox", { name: "Guest flow", exact: true });
    await expect(guestFlowToggle).toBeChecked();
    await guestFlowToggle.click();
    await expect(guestFlowToggle).not.toBeChecked();
  });

  test("internal visual controls switch layer, phase, and command mode", async ({ page }) => {
    await page.route(`${API}/assets/runtime-packages/latest**`, (route) => {
      void route.fulfill({ json: { data: null } });
    });
    await page.goto("/dev/trades-hall-visual?venue=trades-hall&room=reception-room");
    await expect(page.getByRole("heading", { name: "Truth Mode", exact: true })).toBeVisible({ timeout: 20_000 });

    await page.getByRole("button", { name: /Splat/i }).click();
    await expect(page.getByRole("button", { name: /Splat/i })).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: /Bar queue/i }).click();
    await expect(page.getByText(/Reception Room \/ Bar queue/i)).toBeVisible();

    await page.getByRole("button", { name: /Ops Compiler/i }).click();
    await expect(page.getByRole("button", { name: "Ops", exact: true })).toHaveAttribute("aria-pressed", "true");
  });

  // T-616: the room showcase's event buttons retired with it. The occasion
  // is chosen in the enquiry composer on the front door now, and the draft
  // the visitor reads before sending follows every choice.
  test("front door enquiry buttons choose the occasion and keep the draft in step", async ({ page }) => {
    await page.goto("/#enquire");
    const composer = page.getByTestId("enquiry-composer");
    const subject = composer.locator(".fr-enq-subject");
    // Nothing is chosen for the visitor: no occasion is pressed, and the
    // subject names none.
    await expect(subject).toHaveText("Enquiry");
    for (const occasion of ["Wedding", "Dinner", "Conference", "Drinks reception"]) {
      await expect(composer.getByRole("button", { name: occasion })).toHaveAttribute("aria-pressed", "false");
    }

    const conference = composer.getByRole("button", { name: "Conference" });
    await conference.click();
    await expect(conference).toHaveAttribute("aria-pressed", "true");
    await expect(composer.getByRole("button", { name: "Wedding" })).toHaveAttribute("aria-pressed", "false");
    await expect(subject).toHaveText("Enquiry — Conference");

    await composer.getByLabel("Guests").fill("40");
    await expect(subject).toHaveText("Enquiry — Conference for 40");
    await expect(composer.getByRole("button", { name: "Send enquiry" })).toBeEnabled();

    // Pressed again, the occasion comes off, and the number stays.
    await conference.click();
    await expect(conference).toHaveAttribute("aria-pressed", "false");
    await expect(subject).toHaveText("Enquiry — 40 guests");

    // A refusal beside the guests leaves the date where it was.
    const date = composer.getByLabel(/^Date/u);
    const before = await date.boundingBox();
    await composer.getByLabel("Guests").fill("1200");
    await composer.getByRole("button", { name: "Send enquiry" }).click();
    await expect(composer.getByText("Enter a whole number from 2 to 999, or leave it empty.")).toBeVisible();
    expect((await date.boundingBox())?.x).toBe(before?.x);

    // The same form on /fresh takes the room whose window it was asked from,
    // and the keyboard with it.
    await page.goto("/fresh");
    const saloon = page.locator("article").filter({ has: page.getByRole("heading", { level: 3, name: "The Saloon" }) });
    await saloon.getByRole("button", { name: "Open the room" }).press("Enter");
    const dossier = page.getByRole("dialog", { name: "The Saloon" });
    await dossier.getByRole("link", { name: "Ask about this room" }).press("Enter");
    await expect(dossier).toBeHidden();
    const room = composer.getByRole("button", { name: "The Saloon" });
    await expect(room).toHaveAttribute("aria-pressed", "true");
    await expect(room).toBeFocused();
    await expect(room).toBeInViewport();
    await expect(composer.locator(".fr-enq-body")).toContainText("We'd like to ask about the Saloon.");
  });

  test("proposal controls approve, reveal change request, and post token comments", async ({ page }) => {
    await mockProposalRoutes(page);
    await page.goto(`/proposal/${SHARE_CODE}`);
    await page.getByRole("button", { name: "Ask for changes…" }).click();
    const sendRequest = page.getByRole("button", { name: "Send to the venue team" });
    await expect(sendRequest).toBeDisabled();
    await page.getByLabel("What would you like changed?").fill("Can we move speeches earlier?");
    await expect(sendRequest).toBeEnabled();

    await page.getByRole("button", { name: "Accept version 1" }).click();
    await expect(page.getByText("You accepted this version. The venue team has been told.")).toBeVisible();

    await page.goto(`/proposal-share/${SHARE_TOKEN}`);
    await page.getByTestId("comment-input").fill("Could we move the arrival time thirty minutes later?");
    await page.getByTestId("comment-submit").click();
    await expect(page.getByTestId("comment-input")).toHaveValue("");
  });

  test("dashboard navigation and notification controls are live", async ({ page }) => {
    await seedAuthenticatedUser(page, "staff");
    await mockDashboardRoutes(page);
    await page.goto("/dashboard");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });

    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: /unread notification/i }).click();
    await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
    await page.getByRole("button", { name: "Refresh notifications" }).click();
    await page.getByRole("button", { name: "Mark read: Guest count updated" }).click();
    await expect(page.getByText("Nothing waiting on you.")).toBeVisible();

    await page.getByRole("button", { name: "Executive analytics" }).click();
    await expect(page.getByRole("heading", { name: "Executive analytics" })).toBeVisible();
    await expect(page.getByText("Pipeline value")).toBeVisible();
  });

  test("on a phone the header menus open on screen and the bell opens the list", async ({ page }) => {
    // The smallest phone in common use, where the menu is shortest.
    const phone = { width: 375, height: 667 };
    await page.setViewportSize(phone);
    await seedAuthenticatedUser(page, "staff");
    await mockDashboardRoutes(page);
    let listMayCome = (): void => undefined;
    const holdTheList = (): Promise<void> => new Promise((resolve) => { listMayCome = resolve; });
    let held = holdTheList();
    let unread: "nothing" | "one" | "two" = "one";
    await page.route((url) => url.origin === API && url.pathname === "/notifications", async (route) => {
      await held;
      if (unread === "one") await route.fallback();
      else await route.fulfill({ json: { data: unread === "nothing" ? [] : [{ ...notificationFixture(), id: "00000000-0000-4000-8000-000000004019", title: "Room plan changed" }, notificationFixture()] } });
    });
    await page.goto("/dashboard");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });

    // The wrapped row puts the bell and More at its left edge; a menu anchored
    // to More's right edge opened almost entirely off the screen.
    const onScreen = async (id: string | null): Promise<void> => {
      if (id === null) throw new Error("expected the menu's id");
      const box = await page.locator(`[id="${id}"]`).boundingBox();
      if (box === null) throw new Error("expected the menu on screen");
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(phone.width);
      expect(box.y + box.height).toBeLessThanOrEqual(phone.height);
    };
    const bell = page.getByRole("button", { name: "Notifications: 1 unread" });
    await bell.click();
    await onScreen(await bell.getAttribute("aria-controls"));
    // The bell was pressed to read notifications, so they are already showing,
    // brought to the top of the menu rather than left below its links. What is
    // unread comes after the press here, as on a slow line: until then the
    // menu is too short to bring the list up.
    await expect(page.getByText("Loading notifications…")).toBeVisible();
    listMayCome();
    await expect(page.getByRole("heading", { level: 3, name: "Guest count updated" })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "Mark read: Guest count updated" })).toBeInViewport({ ratio: 1 });

    // Somebody who has gone back up to the links stays there when more comes.
    const firstLink = page.locator(`[id="${(await bell.getAttribute("aria-controls")) ?? ""}"]`).getByRole("button").first();
    await expect(firstLink).not.toBeInViewport();
    await page.getByRole("heading", { level: 3, name: "Guest count updated" }).hover();
    await page.mouse.wheel(0, -2_000);
    await expect(firstLink).toBeInViewport({ ratio: 1 });
    unread = "two";
    // Pressed without Playwright's own scroll to the button.
    await page.getByRole("button", { name: "Refresh notifications" }).dispatchEvent("click");
    await expect(page.getByRole("heading", { level: 3, name: "Room plan changed" })).toBeAttached();
    await expect(firstLink).toBeInViewport({ ratio: 1 });

    // One that comes while the open menu says that nothing waits is brought up
    // as well, though the menu had got shorter by then and was pulled back.
    unread = "nothing";
    held = holdTheList();
    await page.reload();
    await bell.click();
    await expect(page.getByText("Loading notifications…")).toBeVisible();
    listMayCome();
    await expect(page.getByText("Nothing waiting on you.")).toBeVisible();
    unread = "one";
    await page.getByRole("button", { name: "Refresh notifications" }).dispatchEvent("click");
    await expect(page.getByRole("heading", { level: 3, name: "Guest count updated" })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("button", { name: "Mark read: Guest count updated" })).toBeInViewport({ ratio: 1 });
    await page.getByRole("button", { name: "Mark read: Guest count updated" }).click();
    await expect(page.getByText("Nothing waiting on you.")).toBeVisible();
    await page.keyboard.press("Escape");

    const account = page.getByRole("button", { name: /, account$/u });
    await account.click();
    await onScreen(await account.getAttribute("aria-controls"));
  });

  test("event-day controls acknowledge changes, update tasks, and log issues", async ({ page }) => {
    await seedAuthenticatedUser(page, "hallkeeper");
    const mock = await mockEventDayRoutes(page);
    await page.goto(`/ops/events/${EVENT_ID}`);
    await expect(page.getByRole("heading", { level: 1, name: "Wilson wedding" })).toBeVisible();

    await page.getByRole("button", { name: /Acknowledge change/i }).click();
    await expect.poll(() => mock.acknowledgements).toContain(CHANGE_ID);
    await expect(page.getByText("Change acknowledged.")).toBeVisible();

    await page.getByRole("button", { name: "Done" }).click();
    await expect.poll(() => mock.taskStatuses).toContain("done");
    await expect(page.getByText("Task status updated.")).toBeVisible();

    await page.getByLabel("Title").fill("Blocked access door");
    await page.getByLabel("Detail").fill("North service door needs venue team attention.");
    await page.getByRole("button", { name: "Log issue" }).click();
    await expect.poll(() => mock.issueTitles).toContain("Blocked access door");
    await expect(page.getByText("Issue logged.")).toBeVisible();

    // A report the server refuses once the next one is being typed over it, on a
    // phone: it is named at the top of the board, out of sight, and the field
    // being typed in stays where it stands on the screen.
    let answerMayCome = (): void => undefined;
    const typedOver = new Promise<void>((resolve) => { answerMayCome = resolve; });
    await page.route(`${API}/events/${EVENT_ID}/issues`, async (route) => {
      await typedOver;
      await route.fulfill({ status: 403, json: { error: "Forbidden", code: "FORBIDDEN" } });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    const title = page.getByLabel("Title");
    await title.fill("Lift unavailable");
    await page.getByLabel("Detail").fill("Use the north stair.");
    await page.getByRole("button", { name: "Log issue" }).click();
    await title.fill("Spill at the bar");
    await title.evaluate((field) => { field.scrollIntoView({ block: "center", behavior: "instant" }); });
    const top = async (): Promise<number> => (await title.boundingBox())?.y ?? Number.NaN;
    const stood = await top();
    answerMayCome();
    await expect(page.getByText("“Lift unavailable” could not be logged: see the top of this page.")).toBeInViewport({ ratio: 1 });
    const refused = page.getByRole("group", { name: "Issue “Lift unavailable” was not accepted" });
    await expect(refused).toBeAttached();
    await expect(refused).not.toBeInViewport();
    await expect(title).toBeFocused();
    await expect(title).toHaveValue("Spill at the bar");
    await expect.poll(async () => Math.abs((await top()) - stood)).toBeLessThan(2);
  });

  test("hallkeeper controls update progress, locate rows, download, and print", async ({ page }) => {
    // The venue's hallkeeper: a layout's planner reads the checklist and ticks
    // nothing (release audit tenancy-f-2, e2e/hallkeeper.spec.ts).
    await seedAuthenticatedUser(page, "hallkeeper");
    const mock = await mockHallkeeperRoutes(page);
    let printCalled = false;
    await page.addInitScript(() => {
      Object.defineProperty(window, "print", { value: () => undefined, writable: true });
    });
    await page.goto(`/hallkeeper/${CONFIG_ID}`);
    await page.evaluate(() => {
      window.print = () => {
        window.dispatchEvent(new Event("button-audit-print"));
      };
    });
    await page.exposeFunction("buttonAuditPrintCalled", () => {
      printCalled = true;
    });
    await page.evaluate(() => {
      window.addEventListener("button-audit-print", () => {
        window.buttonAuditPrintCalled?.();
      });
    });

    await expect(page.getByRole("heading", { level: 1, name: "Grand Hall" })).toBeVisible();
    await expect(page.getByText("Button audit gala", { exact: true }).first()).toBeVisible();
    const row = page.getByRole("checkbox", { name: /Stage Platform/i });
    await row.click();
    await expect(row).toHaveAttribute("aria-checked", "true");
    await expect.poll(() => mock.progressUpdates.length).toBeGreaterThan(0);

    await page.getByRole("button", { name: "Locate Stage Platform on floor plan" }).first().click();
    await expect(page.getByRole("button", { name: "Clear selection" })).toBeVisible();
    await page.getByRole("button", { name: "Clear selection" }).click();
    await expect(page.getByRole("button", { name: "Clear selection" })).toHaveCount(0);

    await page.getByRole("button", { name: "Download PDF" }).click();
    await expect.poll(() => mock.pdfDownloads.length).toBe(1);
    await expect(page.getByRole("status").filter({ hasText: "PDF download started." })).toBeVisible();
    await page.getByRole("button", { name: "Print" }).click();
    await expect.poll(() => printCalled).toBe(true);
  });
});

test.describe("SS++ deep modal, drawer, role, disabled, and error states", () => {
  test("expired proposals expose terminal copy and remove response buttons", async ({ page }) => {
    await page.route(`${API}/public/proposals/${SHARE_CODE}`, (route) => {
      void route.fulfill({ json: { data: publicProposalFixture("expired") } });
    });

    await page.goto(`/proposal/${SHARE_CODE}`);
    await expect(page.getByRole("heading", { level: 1, name: "Reception Room wedding proposal" })).toBeVisible();
    await expect(page.getByTestId("proposal-standing")).toHaveText("This proposal has expired. Ask the venue team for a current one.");
    await expect(page.getByRole("button", { name: /^Accept/u })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Ask for changes…" })).toHaveCount(0);
  });

  test("proposal response and comment failures keep clients informed", async ({ page }) => {
    await page.route(`${API}/public/proposals/${SHARE_CODE}`, (route) => {
      void route.fulfill({ json: { data: publicProposalFixture() } });
    });
    await page.route(`${API}/public/proposals/${SHARE_CODE}/respond`, (route) => {
      void route.fulfill({ status: 500, json: { error: "button audit failure" } });
    });

    await page.goto(`/proposal/${SHARE_CODE}`);
    await page.getByRole("button", { name: "Ask for changes…" }).click();
    const sendRequest = page.getByRole("button", { name: "Send to the venue team" });
    await expect(sendRequest).toBeDisabled();
    await page.getByLabel("What would you like changed?").fill("Please move speeches before dinner.");
    await expect(sendRequest).toBeEnabled();
    await sendRequest.click();
    await expect(page.getByRole("alert")).toContainText("Your request did not reach the venue team.");
    // What was typed is still there to send again.
    await expect(page.getByLabel("What would you like changed?")).toHaveValue("Please move speeches before dinner.");

    await page.route(`${API}/proposal-share/${SHARE_TOKEN}`, (route) => {
      void route.fulfill({ json: { data: publicProposalFixture() } });
    });
    await page.route(`${API}/proposal-share/${SHARE_TOKEN}/comment`, (route) => {
      void route.fulfill({ status: 500, json: { error: "button audit failure" } });
    });

    await page.goto(`/proposal-share/${SHARE_TOKEN}`);
    const sendComment = page.getByTestId("comment-submit");
    await expect(sendComment).toBeDisabled();
    await page.getByTestId("comment-input").fill("Please keep a clear route for a wheelchair user.");
    await expect(sendComment).toBeEnabled();
    await sendComment.click();
    await expect(page.getByRole("alert")).toContainText("Your message was not posted.");
  });

  test("dashboard role restrictions hide staff/admin-only surfaces from hallkeepers", async ({ page }) => {
    await seedAuthenticatedUser(page, "hallkeeper");
    await mockDashboardRoutes(page);

    await page.goto("/dashboard");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByRole("button", { name: "More", exact: true }).click();
    await expect(page.getByRole("button", { name: "Pipeline" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Proposals" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Clients & access" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Admin", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Pending reviews" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Executive analytics" })).toHaveCount(0);
    // A hallkeeper closes the night on the Day Board; looking it through, with what is charged, is the office's.
    await expect(page.getByRole("button", { name: /^Nights/u })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Venue settings" })).toBeVisible();
  });

  test("dashboard direct admin-view URLs fail closed for hallkeepers", async ({ page }) => {
    await seedAuthenticatedUser(page, "hallkeeper");
    await mockDashboardRoutes(page);

    await page.goto("/dashboard?view=onboarding");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: /not available for this role/u })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Clients & access", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Grant venue access", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Open enquiries" }).click();
    await expect(page).toHaveURL(/\/dashboard\?view=enquiries$/u);
  });

  test("managers get the analytics cockpit and the commercial surfaces, and platform-only views fail closed", async ({ page }) => {
    await seedAuthenticatedUser(page, "manager");
    await mockDashboardRoutes(page);

    // Every role opens on Enquiries; the cockpit is asked for by name.
    await page.goto("/dashboard?view=analytics");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Executive analytics" })).toBeVisible();
    await page.getByRole("button", { name: "More", exact: true }).click();
    await expect(page.getByRole("button", { name: "Executive analytics" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Pipeline" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Proposals" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Nights/u })).toBeVisible();
    await expect(page.getByRole("button", { name: "Clients & access" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Admin", exact: true })).toHaveCount(0);

    // What the nav offers, the route opens.
    await page.goto("/dashboard?view=pipeline");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Pipeline" })).toBeVisible();

    // What it withholds stays closed when the URL is typed in.
    await page.goto("/dashboard?view=onboarding");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: /not available for this role/u })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Clients & access", exact: true })).toHaveCount(0);
  });

  test("supplier users are denied internal dashboard routes before any staff data loads", async ({ page }) => {
    await seedAuthenticatedUser(page, "supplier");
    await mockDashboardRoutes(page);

    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { level: 1, name: "Access needed" })).toBeVisible();
    await expect(page.locator("#dashboard-main")).toHaveCount(0);
  });

  test("executive analytics failure exposes a branded retry path", async ({ page }) => {
    await seedAuthenticatedUser(page, "manager");
    await mockDashboardRoutes(page, { failAnalytics: true });

    await page.goto("/dashboard?view=analytics");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Analytics unavailable" })).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("button audit analytics failure");
    // The API recovers before the retry, however many reads the first load
    // sent (StrictMode mounts the view twice, and it cancels the first read).
    await page.route(`${API}/analytics/venue-dashboard**`, (route) => {
      void route.fulfill({ json: { data: revenueAnalyticsFixture() } });
    });
    await page.getByRole("button", { name: "Retry analytics" }).click();
    await expect(page.getByRole("heading", { name: "Executive analytics" })).toBeVisible();
  });

  test("dashboard admin role exposes commercial and deployment controls", async ({ page }) => {
    await seedAuthenticatedUser(page, "platform-admin");
    await mockDashboardRoutes(page);

    await page.goto("/dashboard");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByRole("button", { name: "More", exact: true }).click();
    await expect(page.getByRole("button", { name: "Pipeline" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Proposals" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Clients & access" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Admin", exact: true })).toBeVisible();
  });

  test("admin registry view wires venue, space, and pricing actions", async ({ page }) => {
    await seedAuthenticatedUser(page, "platform-admin");
    const mock = await mockDashboardRoutes(page);

    await page.goto("/dashboard?view=admin");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Venue Registry" })).toBeVisible();

    await page.getByRole("button", { name: /Trades Hall Glasgow/u }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Trades Hall Glasgow" })).toBeVisible();

    await page.getByRole("button", { name: "New Space" }).click();
    await page.getByLabel("Space Name").fill("Reception Room");
    await page.getByLabel("Height (m)").fill("4.2");
    await expect(page.getByRole("button", { name: "Create Space" })).toBeDisabled();
    await page.getByRole("button", { name: "Reset to rectangle" }).click();
    // One corner by its figures, one with the mouse, and one with a finger.
    await page.getByLabel("Corner 2, across").fill("6.25");
    const drawing = page.getByRole("application", { name: "Floor plan drawing" });
    const cornerAt = async (index: number): Promise<{ x: number; y: number }> => {
      const box = await drawing.getByTestId(`polygon-vertex-${String(index)}`).boundingBox();
      if (box === null) throw new Error("the corner is not drawn");
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    await drawing.scrollIntoViewIfNeeded();
    const third = await cornerAt(2);
    await page.mouse.move(third.x, third.y);
    await page.mouse.down();
    await page.mouse.move(third.x - 40, third.y - 30, { steps: 4 });
    await page.mouse.up();
    const fourth = await cornerAt(3);
    const cdp = await page.context().newCDPSession(page);
    const finger = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0): Promise<unknown> =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await finger("touchStart", fourth.x + 12, fourth.y - 12);
    await finger("touchMove", fourth.x + 30, fourth.y - 20);
    await finger("touchMove", fourth.x + 60, fourth.y - 40);
    await finger("touchEnd");
    await page.getByRole("button", { name: "Create Space" }).click();
    await expect.poll(() => mock.createdAdminSpaces)
      .toContain("Reception Room|reception-room|4.2|4");
    const [first, typed, moused, touched] = mock.createdAdminOutlines[0] ?? [];
    expect(first).toEqual({ x: -5, y: -5 });
    expect(typed).toEqual({ x: 6.25, y: -5 });
    // Moved in and up, and no fifth corner left behind by either.
    expect(moused?.x).toBeLessThan(4.5);
    expect(moused?.y).toBeLessThan(4.5);
    expect(touched?.x).toBeGreaterThan(-4.5);
    expect(touched?.y).toBeLessThan(4.5);

    await page.getByRole("button", { name: "New Rule" }).click();
    await page.getByLabel("Rule Name").fill("Reception Room Evening");
    await page.getByLabel("Amount (GBP)").fill("500");
    await page.getByRole("button", { name: "Create Rule" }).click();
    await expect.poll(() => mock.createdPricingRules)
      .toContain("Reception Room Evening|flat_rate|500|venue-wide");

    await page.getByRole("button", { name: "Delete pricing rule Grand Hall Half Day" }).click();
    await expect.poll(() => mock.deletedPricingRules)
      .toContain("00000000-0000-4000-8000-000000004038");
    // A delete only marks the rule, so it can be brought back.
    await page.getByRole("button", { name: "Undo: bring back Grand Hall Half Day" }).click();
    await expect.poll(() => mock.restoredPricingRules)
      .toContain("00000000-0000-4000-8000-000000004038|true");

    await page.getByRole("button", { name: "Back to venues" }).click();
    await page.getByRole("button", { name: "New Venue" }).click();
    await page.getByLabel("Venue Name").fill("New Venue");
    await page.getByLabel("Address").fill("1 Test Street");
    await expect(page.getByText("Slug: new-venue")).toBeVisible();
    await page.getByRole("button", { name: "Create Venue" }).click();
    await expect.poll(() => mock.createdAdminVenues)
      .toContain("New Venue|new-venue|1 Test Street");
  });

  test("venue settings direct route validates, resets, and saves through the venue API", async ({ page }) => {
    await seedAuthenticatedUser(page, "admin");
    const mock = await mockDashboardRoutes(page);

    await page.goto("/dashboard?view=settings");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Venue settings" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();

    const save = page.getByRole("button", { name: "Save changes" });
    await expect(save).toBeDisabled();
    await page.getByLabel("Brand colour").fill("gold");
    await expect(page.getByText(/six-digit colour code/u)).toBeVisible();
    await expect(save).toBeDisabled();

    await page.getByRole("button", { name: "Undo changes" }).click();
    await expect(page.getByText(/six-digit colour code/u)).toHaveCount(0);
    await page.getByLabel("Venue name").fill("Trades Hall Operations");
    await page.getByLabel("Address").fill("85 Glassford Street, Glasgow");
    await page.getByLabel("Brand colour").fill("#68d8d2");
    await page.getByLabel("Logo link").fill("https://assets.example/trades-hall.svg");
    await expect(save).toBeEnabled();
    await save.click();

    await expect.poll(() => mock.savedVenueSettings)
      .toContain("Trades Hall Operations|85 Glassford Street, Glasgow|#68d8d2|https://assets.example/trades-hall.svg");
    await expect(page.getByRole("status").filter({ hasText: /^Saved$/ })).toBeVisible();

    // A colleague gives the address its postcode while this page stands open.
    mock.changeVenueElsewhere({ address: "85 Glassford Street, Glasgow G1 1UH" });
    await page.getByLabel("Address").fill("85 Glassford St, Glasgow");
    await save.click();
    const question = page.getByTestId("saved-or-yours");
    await expect(question).toBeFocused();
    await expect(question).toContainText("85 Glassford Street, Glasgow G1 1UH");
    await expect(question).toContainText("85 Glassford St, Glasgow");
    await expect(save).toBeDisabled();
    await question.getByRole("button", { name: "Use what is saved: Address" }).click();
    await expect(page.getByLabel("Address")).toHaveValue("85 Glassford Street, Glasgow G1 1UH");
    await expect(question).toHaveCount(0);
    expect(mock.savedVenueSettings).toHaveLength(1);
  });

  test("notification drawer view action navigates to the live event-day board", async ({ page }) => {
    await seedAuthenticatedUser(page, "staff");
    await mockDashboardRoutes(page);
    await mockEventDayRoutes(page);

    await page.goto("/dashboard");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: /unread notification/i }).click();
    await page.getByRole("button", { name: "View: Guest count updated" }).click();
    await expect(page).toHaveURL(new RegExp(`/ops/events/${EVENT_ID}$`, "u"));
    await expect(page.getByRole("heading", { level: 1, name: "Wilson wedding" })).toBeVisible();
  });

  test("event-day board surfaces retry and missing-handoff states", async ({ page }) => {
    await seedAuthenticatedUser(page, "hallkeeper");
    let allowOpsBoardSuccess = false;
    await page.route(`${API}/events/${EVENT_ID}/ops-board`, (route) => {
      if (!allowOpsBoardSuccess) {
        void route.fulfill({ status: 500, json: { error: "button audit failure" } });
        return;
      }
      void route.fulfill({ json: { data: missingHandoffEventDayBoardFixture() } });
    });
    await page.route(`${API}/events/${EVENT_ID}/numbers-seen`, (route) => {
      void route.fulfill({ json: { data: nobodyNamed(120) } });
    });
    await page.route(`${API}/events/${EVENT_ID}/participants`, (route) => {
      void route.fulfill({ json: { data: { mayChange: false, eventId: EVENT_ID, people: [] } } });
    });
    await page.route(`${API}/events/${EVENT_ID}/change-feed**`, (route) => {
      void route.fulfill({ json: { data: [] } });
    });
    await page.route(`${API}/events/${EVENT_ID}/changes-awaiting-acknowledgement`, (route) => {
      void route.fulfill({ json: { data: [] } });
    });
    await page.route(`${API}/events/${EVENT_ID}/change-acknowledgements**`, (route) => {
      void route.fulfill({ json: { data: [] } });
    });

    await page.goto(`/ops/events/${EVENT_ID}`);
    await expect(page.getByRole("heading", { level: 1, name: "Event-day board unavailable" })).toBeVisible();
    allowOpsBoardSuccess = true;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Wilson wedding" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "No handoff pack linked" })).toBeVisible();
    await expect(page.getByText("No changes awaiting acknowledgement.")).toBeVisible();
  });

  test("hallkeeper sheet retry and PDF download failure paths are visible", async ({ page }) => {
    await seedAuthenticatedUser(page, "planner");
    const mock = await mockHallkeeperRoutes(page);
    await page.unroute(`${API}/hallkeeper/${CONFIG_ID}/v2`);
    let allowSheetSuccess = false;
    await page.route(`${API}/hallkeeper/${CONFIG_ID}/v2`, (route) => {
      if (!allowSheetSuccess) {
        void route.fulfill({ status: 500, json: { error: "button audit failure" } });
        return;
      }
      void route.fulfill({
        json: {
          data: {
            venue: {
              name: "Trades Hall Glasgow",
              address: "85 Glassford Street, Glasgow G1 1UH",
              logoUrl: null,
              timezone: "Europe/London",
            },
            space: { name: "Grand Hall", widthM: 21, lengthM: 10, heightM: 7 },
            config: { id: CONFIG_ID, name: "Button audit gala", layoutStyle: "dinner-banquet", guestCount: 120 },
            timing: null,
            instructions: null,
            phases: [
              {
                phase: "structure",
                zones: [
                  {
                    zone: "North wall",
                    rows: [
                      {
                        key: "structure|North wall|Stage Platform|0",
                        name: "Stage Platform",
                        category: "stage",
                        qty: 1,
                        afterDepth: 0,
                        isAccessory: false,
                        notes: "Place before tables",
                        positions: [{ objectId: "00000000-0000-4000-8000-000000004081", x: 3, z: 2, rotationY: 0 }],
                      },
                    ],
                  },
                ],
              },
            ],
            totals: {
              entries: [{ name: "Stage Platform", category: "stage", qty: 1 }],
              totalRows: 1,
              totalItems: 1,
            },
            diagramUrl: null,
            webViewUrl: `http://localhost:5173/hallkeeper/${CONFIG_ID}`,
            generatedAt: NOW,
            approval: {
              version: 2,
              approvedAt: NOW,
              approverName: "Venue Operations",
            },
          },
        },
      });
    });
    await page.unroute(`${API}/hallkeeper/${CONFIG_ID}/sheet?download=true`);
    await page.route(`${API}/hallkeeper/${CONFIG_ID}/sheet?download=true`, (route) => {
      mock.pdfDownloads.push(route.request().url());
      void route.fulfill({ status: 500, json: { error: "button audit failure" } });
    });

    await page.goto(`/hallkeeper/${CONFIG_ID}`);
    await expect(page.getByRole("alert")).toHaveText("The sheet could not be opened just now.");
    allowSheetSuccess = true;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Grand Hall" })).toBeVisible();
    await expect(page.getByText("Button audit gala", { exact: true }).first()).toBeVisible();

    await page.getByRole("button", { name: "Download PDF" }).click();
    await expect.poll(() => mock.pdfDownloads.length).toBe(1);
    await expect(page.getByRole("alert")).toContainText("PDF could not be downloaded");
    await expect(page.getByRole("button", { name: "Download PDF" })).toBeEnabled();
  });

  test("hallkeeper mobile denied sheet path stays readable and recovers on retry", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedAuthenticatedUser(page, "planner");
    await mockHallkeeperRoutes(page);
    await page.unroute(`${API}/hallkeeper/${CONFIG_ID}/v2`);
    let allowSheetSuccess = false;
    await page.route(`${API}/hallkeeper/${CONFIG_ID}/v2`, (route) => {
      if (!allowSheetSuccess) {
        void route.fulfill({ status: 403, json: { error: "button audit hallkeeper denied" } });
        return;
      }
      void route.fulfill({
        json: {
          data: {
            venue: {
              name: "Trades Hall Glasgow",
              address: "85 Glassford Street, Glasgow G1 1UH",
              logoUrl: null,
              timezone: "Europe/London",
            },
            space: { name: "Grand Hall", widthM: 21, lengthM: 10, heightM: 7 },
            config: { id: CONFIG_ID, name: "Button audit gala", layoutStyle: "dinner-banquet", guestCount: 120 },
            timing: null,
            instructions: { specialInstructions: "Mobile recovery check" },
            phases: [
              {
                phase: "structure",
                zones: [
                  {
                    zone: "North wall",
                    rows: [
                      {
                        key: "structure|North wall|Stage Platform|0",
                        name: "Stage Platform",
                        category: "stage",
                        qty: 1,
                        afterDepth: 0,
                        isAccessory: false,
                        notes: "Place before tables",
                        positions: [{ objectId: "00000000-0000-4000-8000-000000004081", x: 3, z: 2, rotationY: 0 }],
                      },
                    ],
                  },
                ],
              },
            ],
            totals: {
              entries: [{ name: "Stage Platform", category: "stage", qty: 1 }],
              totalRows: 1,
              totalItems: 1,
            },
            diagramUrl: null,
            webViewUrl: `http://localhost:5173/hallkeeper/${CONFIG_ID}`,
            generatedAt: NOW,
            approval: null,
          },
        },
      });
    });

    await page.goto(`/hallkeeper/${CONFIG_ID}`);
    await expect(page.getByRole("alert")).toContainText("You don't have permission to view this event's sheet.");
    // Trying again cannot grant access (roadmap N4), so none is offered; the
    // sheet's navigation is the way out, and a reload once access is given.
    await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Today's rooms" })).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    allowSheetSuccess = true;
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Grand Hall" })).toBeVisible();
    await expect(page.getByText("Button audit gala", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Download PDF" })).toBeVisible();
  });

  test("review change request asks inline, requires a note and posts the review action", async ({ page }) => {
    await seedAuthenticatedUser(page, "staff");
    const mock = await mockDashboardRoutes(page);

    await page.goto("/dashboard");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Pending reviews" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Pending reviews" })).toBeVisible();

    await page.locator("button[data-review-id]").filter({ has: page.locator(".enq-row__title", { hasText: /^Reception Room dinner review$/u }) }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Reception Room dinner review" })).toBeVisible();
    await page.getByRole("button", { name: "Ask for changes…" }).click();

    const confirm = page.getByRole("group", { name: "Ask for changes on Reception Room dinner review?" });
    await expect(confirm).toBeVisible();
    const send = confirm.getByRole("button", { name: "Record the request" });
    await expect(send).toBeDisabled();
    await confirm.getByLabel("What needs to change").fill("Keep the 1.2m route clearance open beside the main doors.");
    await expect(send).toBeEnabled();
    await send.click();

    await expect.poll(() => mock.reviewNotes).toContain("Keep the 1.2m route clearance open beside the main doors.");
    await expect(confirm).toHaveCount(0);
    await expect(page.getByText("Back with the planner for changes. It returns to To start when it is submitted again.")).toBeVisible();
  });

  test("review list, context, and approve failures remain visible and retryable", async ({ page }) => {
    await seedAuthenticatedUser(page, "staff");
    await mockDashboardRoutes(page, {
      failReviewsListOnce: true,
      failReviewHistoryOnce: true,
      failReviewApproveOnce: true,
    });

    await page.goto("/dashboard?view=reviews");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByTestId("reviews-load-error")).toContainText("The queue could not be read");
    await page.getByTestId("reviews-load-error").getByRole("button", { name: "Try again" }).click();
    await page.locator("button[data-review-id]").filter({ has: page.locator(".enq-row__title", { hasText: /^Reception Room dinner review$/u }) }).click();

    await expect(page.getByTestId("review-context-error")).toContainText("button audit review history failure");
    await expect(page.getByRole("button", { name: "Approve…" })).toHaveCount(0);
    await page.getByTestId("review-context-error").getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("button", { name: "Approve…" })).toBeVisible();

    await page.getByRole("button", { name: "Approve…" }).click();
    const approve = page.getByRole("button", { name: "Approve and email" });
    await approve.click();
    await expect(page.getByTestId("review-action-error")).toContainText("Approval did not save");
    await expect(approve).toBeEnabled();
    await approve.click();
    await expect(page.getByTestId("review-action-error")).toHaveCount(0);
    await expect(page.getByTestId("review-recorded")).toHaveText("Reception Room dinner review");
  });

  test("reference-loadout modal is keyboard-readable and creates a real loadout", async ({ page }) => {
    await seedAuthenticatedUser(page, "staff");
    const mock = await mockDashboardRoutes(page);

    await page.goto("/dashboard");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Reference loadouts" }).click();
    await expect(page.getByRole("heading", { name: "Reference loadouts" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open reference loadout Ceremony reference setup" })).toBeVisible();

    await page.getByRole("button", { name: "New loadout" }).click();
    const dialog = page.getByRole("dialog", { name: "New reference loadout" });
    await expect(dialog).toBeVisible();
    const create = dialog.getByRole("button", { name: "Create" });
    await expect(create).toBeDisabled();
    await dialog.getByLabel("Name *").fill("Dinner reset reference");
    await dialog.getByLabel("Description").fill("Gold chairs, round tables, and main-door route kept clear.");
    await expect(create).toBeEnabled();
    await create.click();

    await expect.poll(() => mock.createdLoadouts).toContain("Dinner reset reference");
    await expect(dialog).toHaveCount(0);
  });

  test("reference-loadout list and create failures keep recovery controls live", async ({ page }) => {
    await seedAuthenticatedUser(page, "staff");
    const mock = await mockDashboardRoutes(page, { failLoadoutListOnce: true, failLoadoutCreateOnce: true });

    await page.goto("/dashboard?view=loadouts");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByTestId("loadouts-list-error")).toContainText("button audit loadout list failure");
    await page.getByRole("button", { name: "Retry loadouts" }).click();
    await expect(page.getByRole("button", { name: "Open reference loadout Ceremony reference setup" })).toBeVisible();

    await page.getByRole("button", { name: "New loadout" }).click();
    const dialog = page.getByRole("dialog", { name: "New reference loadout" });
    await dialog.getByLabel("Name *").fill("Dinner retry reference");
    const create = dialog.getByRole("button", { name: "Create" });
    await create.click();
    // The server failed on the way to an answer, so nobody can tell yet whether it was made: a second press sends it
    // under the same id, so it can only be made once.
    await expect(page.getByTestId("loadout-create-error")).toHaveText("No clear answer came, so “Dinner retry reference” may or may not have been made. Try again: it is never made twice.");
    await expect(dialog).toBeVisible();
    await expect(create).toBeEnabled();
    await create.click();
    await expect.poll(() => mock.createdLoadouts).toEqual(["Dinner retry reference"]);
    await expect(dialog).toHaveCount(0);
  });

  test("reference-loadout detail and caption failures expose drawer-level recovery", async ({ page }) => {
    await seedAuthenticatedUser(page, "staff");
    await mockDashboardRoutes(page, { failLoadoutDetailOnce: true, failLoadoutCaptionOnce: true });

    await page.goto("/dashboard?view=loadouts");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByRole("button", { name: "Open reference loadout Ceremony reference setup" }).click();
    await expect(page.getByTestId("loadout-detail-error")).toContainText("button audit loadout detail failure");
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("heading", { name: "Ceremony reference setup" })).toBeVisible();

    await page.getByRole("button", { name: "Room entrance" }).click();
    await page.getByLabel("Caption for setup-entrance.jpg").fill("Main doors still clear");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByTestId("loadout-action-error")).toContainText("button audit caption failure");
    // Exact: the notice's own dismiss button names the caption that "is not saved".
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  });

  test("a loadout caption fits its card, and saves once on Enter or on leaving the field", async ({ page }) => {
    await seedAuthenticatedUser(page, "staff");
    const mock = await mockDashboardRoutes(page);

    await page.goto("/dashboard");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Reference loadouts" }).click();
    await page.getByRole("button", { name: "Open reference loadout Ceremony reference setup" }).click();
    await expect(page.getByRole("heading", { name: "Ceremony reference setup" })).toBeVisible();

    await page.getByRole("button", { name: "Room entrance" }).click();
    const field = page.getByLabel("Caption for setup-entrance.jpg");
    // At the grid's narrowest column the field gives way, so Save stays
    // inside the card rather than clipped by it.
    const card = page.locator("[draggable='true']").filter({ has: field });
    await card.evaluate((element) => { element.style.width = "200px"; });
    const cardBox = await card.boundingBox();
    const saveBox = await card.getByRole("button", { name: "Save" }).boundingBox();
    expect(cardBox).not.toBeNull();
    expect(saveBox).not.toBeNull();
    if (cardBox !== null && saveBox !== null) {
      expect(saveBox.x + saveBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
    }

    await field.fill("Main doors remain clear");
    await field.press("Enter");
    await expect(page.getByRole("button", { name: "Main doors remain clear" })).toBeVisible();
    // Leaving the field saves what was typed, as Enter does.
    await page.getByRole("button", { name: "Main doors remain clear" }).click();
    await page.getByLabel("Caption for setup-entrance.jpg").fill("Side doors clear");
    await page.getByRole("heading", { name: "Ceremony reference setup" }).click();
    await expect(page.getByRole("button", { name: "Side doors clear" })).toBeVisible();
    // One save each: closing the field after Enter does not save again.
    expect(mock.photoCaptions).toEqual(["Main doors remain clear", "Side doors clear"]);
  });

  test("reference-loadout detail edits, uploads, captions, reorders, and deletes through real controls", async ({ page }) => {
    await seedAuthenticatedUser(page, "staff");
    const mock = await mockDashboardRoutes(page);

    await page.goto("/dashboard");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Reference loadouts" }).click();
    await page.getByRole("button", { name: "Open reference loadout Ceremony reference setup" }).click();
    await expect(page.getByRole("heading", { name: "Ceremony reference setup" })).toBeVisible();

    await page.getByRole("button", { name: "Edit name" }).click();
    await page.getByLabel("Loadout name").fill("Dinner reset master");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => mock.renamedLoadouts).toContain("Dinner reset master");
    await expect(page.getByRole("heading", { name: "Dinner reset master" })).toBeVisible();

    await page.locator("input[type='file']").setInputFiles({
      name: "setup-photo.jpg",
      mimeType: "image/jpeg",
      buffer: Buffer.from("button-audit-photo"),
    });
    await expect.poll(() => mock.uploadedFileNames).toContain("setup-photo.jpg");
    await expect.poll(() => mock.linkedFileIds).toContain(UPLOADED_FILE_ID);
    // The photo's own card, and the upload's line, which stays above it to say that it is done.
    await expect(page.getByRole("button", { name: "Remove setup-photo.jpg" })).toBeVisible();
    await expect(page.locator("[data-upload-row='done']")).toContainText("setup-photo.jpg");

    await page.getByRole("button", { name: "Room entrance" }).click();
    await page.getByLabel("Caption for setup-entrance.jpg").fill("Main doors remain clear");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => mock.photoCaptions).toContain("Main doors remain clear");

    await page.getByRole("button", { name: "Move setup-entrance.jpg down" }).click();
    await expect.poll(() => mock.photoOrders).toContain(`${LOADOUT_SECOND_PHOTO_ID},${LOADOUT_PHOTO_ID},00000000-0000-4000-8000-000000004035`);

    await page.getByRole("button", { name: "Remove setup-entrance.jpg" }).click();
    const removeDialog = page.getByRole("dialog", { name: "Remove Photo" });
    await expect(removeDialog).toBeVisible();
    await removeDialog.getByRole("button", { name: "Remove" }).click();
    await expect.poll(() => mock.deletedPhotos).toContain(LOADOUT_PHOTO_ID);

    await page.getByRole("button", { name: "Delete Loadout" }).click();
    const deleteDialog = page.getByRole("dialog", { name: "Delete Loadout" });
    await expect(deleteDialog).toBeVisible();
    await deleteDialog.getByRole("button", { name: "Delete" }).click();
    await expect.poll(() => mock.deletedLoadouts).toContain(LOADOUT_ID);
    await expect(page.getByRole("heading", { name: "Reference loadouts" })).toBeVisible();
  });

  test("proposal conversation and client-link controls call the staff proposal APIs", async ({ page }) => {
    await seedAuthenticatedUser(page, "staff");
    const mock = await mockDashboardRoutes(page);

    await page.goto("/dashboard");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Proposals" }).click();
    await page.getByTestId(`proposal-row-${PROPOSAL_ID}`).click();
    await expect(page.getByRole("heading", { name: "Reception Room wedding proposal" })).toBeVisible();

    const reply = page.getByTestId("reply-submit");
    await expect(reply).toBeDisabled();
    await page.getByTestId("reply-input").fill("We will re-check the main-door route with operations before sending the next version.");
    await expect(reply).toBeEnabled();
    await reply.click();
    await expect.poll(() => mock.proposalReplies).toContain("We will re-check the main-door route with operations before sending the next version.");

    // Sending asks first, in place, and says it marks the proposal sent.
    await page.getByRole("button", { name: "Send to the client…" }).click();
    await expect(page.getByTestId("send-consequence")).toContainText("marks the proposal Sent");
    await page.getByTestId("send-button").click();
    await expect.poll(() => mock.proposalShareRequests).toContain(PROPOSAL_ID);
    await expect(page.getByTestId("share-link")).toHaveText(new RegExp(`/proposal-share/${SHARE_TOKEN}$`, "u"));

    // It comes back once and is kept nowhere: it is still there to copy after
    // the desk was left for another and opened again.
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Pipeline", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Pipeline" })).toBeVisible();
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Proposals", exact: true }).click();
    await page.getByTestId(`proposal-row-${PROPOSAL_ID}`).click();
    await expect(page.getByTestId("share-link")).toHaveText(new RegExp(`/proposal-share/${SHARE_TOKEN}$`, "u"));
  });

  test("proposal drawer history and conversation failures are retryable", async ({ page }) => {
    await seedAuthenticatedUser(page, "staff");
    await mockDashboardRoutes(page, { failProposalHistoryOnce: true, failProposalCommentsOnce: true });

    await page.goto("/dashboard?view=proposals");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByTestId(`proposal-row-${PROPOSAL_ID}`).click();
    await expect(page.getByRole("heading", { name: "Reception Room wedding proposal" })).toBeVisible();

    await expect(page.getByTestId("conversation-load-error")).toContainText("Couldn't load the client conversation");
    await page.getByRole("button", { name: "Retry conversation" }).click();
    await expect(page.getByText("Could we keep a clearer route near the main doors?")).toBeVisible();

    await expect(page.getByTestId("history-load-error")).toContainText("Couldn't load this proposal's status history");
    await page.getByRole("button", { name: "Retry history" }).click();
    await expect(page.getByText("Initial planning-grade proposal draft created.")).toBeVisible();
  });

  test("commercial pipeline forms and detail actions call the CRM APIs", async ({ page }) => {
    await seedAuthenticatedUser(page, "staff");
    const mock = await mockDashboardRoutes(page);

    await page.goto("/dashboard?view=pipeline");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Pipeline" })).toBeVisible();

    // A new deal: a value it cannot read is refused, never coerced to zero.
    await page.getByRole("button", { name: "New deal" }).click();
    await page.getByTestId("manual-opportunity-title").fill("Winter dinner");
    await page.getByTestId("manual-opportunity-value").fill("-10");
    await page.getByRole("button", { name: "Open the deal" }).click();
    await expect(page.getByTestId("manual-opportunity-error")).toContainText("Enter the value in pounds");
    await expect.poll(() => mock.createdPipelineOpportunities.length).toBe(0);
    await page.getByTestId("manual-opportunity-value").fill("120.50");
    await page.getByRole("button", { name: "Open the deal" }).click();
    await expect.poll(() => mock.createdPipelineOpportunities).toContain("Winter dinner|12050");

    // The deal opens beside the ledger. A New deal is offered only the moves
    // the API accepts from New.
    const panel = page.getByRole("region", { name: "Reception Room wedding enquiry" });
    await expect(panel.getByRole("button", { name: "Mark qualified" })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Mark won…" })).toHaveCount(0);
    await panel.getByRole("button", { name: "Mark qualified" }).click();
    await expect.poll(() => mock.pipelineStageUpdates).toContain("qualified|");

    // Qualified, it drafts a proposal and moves on to Proposal drafting.
    await panel.getByRole("button", { name: "Draft a proposal" }).click();
    await expect.poll(() => mock.createdOpportunityProposalDrafts)
      .toContain(`${OPPORTUNITY_ID}|Reception Room wedding enquiry proposal`);
    await expect.poll(() => mock.pipelineStageUpdates).toContain("proposal_drafting|Proposal draft created");

    await panel.getByRole("button", { name: "Mark “Confirm planning assumptions” done" }).click();
    await expect.poll(() => mock.completedPipelineTasks).toContain("done");

    await panel.getByLabel("A follow-up").fill("Confirm AV arrival");
    await panel.getByRole("button", { name: "Add", exact: true }).click();
    await expect.poll(() => mock.addedPipelineTasks).toContain("Confirm AV arrival");

    await panel.getByLabel("Add a note").fill("Client prefers later speeches.");
    await panel.getByRole("button", { name: "Add the note" }).click();
    await expect.poll(() => mock.addedOpportunityNotes).toContain("Client prefers later speeches.");
  });

  test("commercial pipeline load and detail failures expose recovery paths", async ({ page }) => {
    await seedAuthenticatedUser(page, "staff");
    await mockDashboardRoutes(page, { failPipelineOnce: true, failOpportunityDetailOnce: true });

    await page.goto("/dashboard?view=pipeline");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await expect(page.getByRole("alert")).toContainText("The pipeline could not be read");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByTestId(`opportunity-${OPPORTUNITY_ID}`)).toBeVisible();

    await page.getByTestId(`opportunity-${OPPORTUNITY_ID}`).click();
    await expect(page.getByTestId("opportunity-detail-error")).toContainText("The deal could not be opened");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("region", { name: "Reception Room wedding enquiry" })).toBeVisible();
  });

  test("admin onboarding form enforces required fields and posts the rollout package", async ({ page }) => {
    await seedAuthenticatedUser(page, "platform-admin");
    const mock = await mockDashboardRoutes(page);

    await page.goto("/dashboard");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Clients & access" }).click();
    await expect(page.getByRole("heading", { name: "New client workspace" })).toBeVisible();

    const create = page.getByTestId("create-onboarding-workspace");
    await expect(create).toBeDisabled();
    await page.getByTestId("organisation-name").fill("Trades Hall Trust");
    await page.getByTestId("venue-name").fill("Trades Hall Glasgow");
    await expect(page.getByTestId("venue-slug")).toHaveValue("trades-hall-glasgow");
    await page.getByTestId("venue-address").fill("85 Glassford Street, Glasgow G1 1UH");
    await page.getByTestId("owner-email").fill("owner@example.test");
    await page.getByText("Team, billing and setup options", { exact: true }).click();
    await page.getByTestId("staff-emails").fill("events@example.test\nops@example.test\nevents@example.test");
    await expect(create).toBeEnabled();
    const requestPromise = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/onboarding/managed-workspaces"));
    await create.click();
    const submitted = (await requestPromise).postDataJSON() as { readonly staffInvites: readonly { readonly email: string }[] };
    expect(submitted.staffInvites.map((invite) => invite.email)).toEqual(["events@example.test", "ops@example.test"]);

    await expect.poll(() => mock.createdOnboarding).toContain("Trades Hall Trust");
    await expect(page.getByText("Client workspace created. Access is recorded for owner@example.test; share the account link below.", { exact: true })).toBeVisible();
  });

  test("admin deployment controls invite staff and save reviewed rollout gates", async ({ page }) => {
    await seedAuthenticatedUser(page, "platform-admin");
    const mock = await mockDashboardRoutes(page, { onboardingPopulated: true });

    await page.goto("/dashboard");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Clients & access" }).click();
    await expect(page.getByRole("heading", { name: "People & access" })).toBeVisible();

    const accessForm = page.getByRole("form", { name: "Grant venue access" });
    for (const email of ["planner@example.test", "ops@example.test"]) {
      await accessForm.getByLabel("Email address").fill(email);
      await accessForm.getByLabel("Venue role").selectOption("staff");
      await accessForm.getByRole("button", { name: "Grant venue access", exact: true }).click();
      await expect.poll(() => mock.invitedStaffEmails).toContain(email);
      await expect(page.getByRole("status").filter({ hasText: `Access recorded for ${email}.` })).toBeVisible();
    }
    await page.getByText("Setup review and billing", { exact: true }).click();

    await page.getByLabel("Project status for Trades Hall deployment").selectOption("ready");
    await page.getByLabel("Operator review for Trades Hall deployment").selectOption("approved");
    await page.getByLabel("Current step for Trades Hall deployment").fill("Ready for staff handoff.");
    await page.getByLabel("Evidence note for Trades Hall deployment").fill("Owner accepted and staff invite list reviewed.");
    await page.getByRole("button", { name: "Save setup review for Trades Hall deployment" }).click();
    await expect.poll(() => mock.savedProjectGates).toContain("ready|approved|Ready for staff handoff.");
    await expect(page.getByText("Setup review saved.", { exact: true })).toBeVisible();

    await page.getByLabel("Billing provider for Trades Hall deployment").selectOption("manual_invoice");
    await page.getByLabel("Provider status for Trades Hall deployment").selectOption("provider_verified");
    await page.getByLabel("Provider evidence reference for Trades Hall deployment").fill("invoice-2026-001");
    await page.getByLabel("Managed access agreed for Trades Hall deployment, recorded only").check();
    await page.getByRole("button", { name: "Save billing verification for Trades Hall deployment" }).click();
    await expect.poll(() => mock.savedProviderGates).toContain("manual_invoice|provider_verified|true");
    await expect(page.getByText("Billing verification saved.", { exact: true })).toBeVisible();
  });

  test("admin deployment project-gate failures keep the save control retryable", async ({ page }) => {
    await seedAuthenticatedUser(page, "platform-admin");
    const mock = await mockDashboardRoutes(page, { onboardingPopulated: true, failProjectGateOnce: true });

    await page.goto("/dashboard");
    await page.waitForSelector("#dashboard-main", { timeout: 15_000 });
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("button", { name: "Clients & access" }).click();
    await expect(page.getByRole("heading", { name: "People & access" })).toBeVisible();

    await page.getByText("Setup review and billing", { exact: true }).click();
    const saveProjectGate = page.getByRole("button", { name: "Save setup review for Trades Hall deployment" });
    const currentStep = page.getByLabel("Current step for Trades Hall deployment");
    await currentStep.fill("Owner accepted by telephone.");
    await saveProjectGate.click();
    await expect(page.getByRole("alert")).toContainText("button audit project gate failure");
    await expect(saveProjectGate).toBeEnabled();
    await expect(currentStep).toHaveValue("Owner accepted by telephone.");

    // Called away to another client, the person finds what they typed again.
    await page.getByRole("button", { name: "Add client", exact: true }).click();
    await page.getByRole("button", { name: "Setup review for Trades Hall deployment", exact: true }).click();
    await expect(currentStep).toHaveValue("Owner accepted by telephone.");

    await saveProjectGate.click();
    await expect.poll(() => mock.savedProjectGates).toContain("admin_invite|pending_review|Owner accepted by telephone.");
    await expect(page.getByText("Setup review saved.", { exact: true })).toBeVisible();
  });
});
