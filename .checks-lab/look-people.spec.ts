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
  VerifyWorkspaceEntitlement,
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
        void route.fulfill({ status: 500, json: { error: "button audit loadout create failure" } });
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
      void route.fulfill({ status: 500, json: { error: "button audit loadout list failure" } });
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
      void route.fulfill({ status: 500, json: { error: "button audit loadout detail failure" } });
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
        void route.fulfill({ status: 500, json: { error: "button audit caption failure" } });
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
      void route.fulfill({ status: 500, json: { error: "button audit analytics failure" } });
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
      void route.fulfill({ status: 500, json: { error: "button audit review history failure" } });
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
  await page.route(`${API}/configurations/${CONFIG_ID}/review/start-review`, (route) => {
    reviewStatus = "under_review";
    void route.fulfill({ json: { data: { reviewStatus: "under_review" } } });
  });
  await page.route(`${API}/configurations/${CONFIG_ID}/review/approve`, (route) => {
    if (failReviewApproveOnce) {
      failReviewApproveOnce = false;
      void route.fulfill({ status: 500, json: { error: "Approval did not save" } });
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
  // The Proposals desk's list, with every status's count over the list.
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
      void route.fulfill({ status: 500, json: { error: "button audit project gate failure" } });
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
    const body = route.request().postDataJSON() as VerifyWorkspaceEntitlement;
    const fallbackEntitlement = onboardingCreateResultFixture().entitlement;
    const currentEntitlement = onboardingSummary.entitlements.find((entitlement) => entitlement.id === ONBOARDING_ENTITLEMENT_ID) ?? fallbackEntitlement;
    const providerVerifiedAt = body.providerVerificationStatus === "provider_verified" ? NOW : null;
    const updatedEntitlement: WorkspaceEntitlement = {
      ...currentEntitlement,
      billingProvider: body.billingProvider,
      providerCustomerRef: body.providerCustomerRef ?? null,
      providerEntitlementRef: body.providerEntitlementRef ?? null,
      providerEvidenceRef: body.providerEvidenceRef ?? null,
      providerVerificationStatus: body.providerVerificationStatus,
      providerVerifiedAt,
      accessEnforced: body.accessEnforced,
      status: body.providerVerificationStatus === "provider_verified" ? "active" : "pending_provider_verification",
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

const LOOK_OUT = process.env.LAB_OUT ?? ".";
async function shot(page: Page, name: string, on?: import("@playwright/test").Locator): Promise<void> {
  await page.evaluate(async () => { await document.fonts.ready; });
  if (on !== undefined) await on.first().evaluate((element) => { element.scrollIntoView({ block: "center", behavior: "instant" }); });
  await page.screenshot({ path: `${LOOK_OUT}/${name}.png` });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 0) console.log(`  ${name}: SIDEWAYS ${String(wide)} px`);
}
const ID = (n: number): string => `00000000-0000-4000-8000-0000000061${String(n).padStart(2, "0")}`;
const NOTE = "Load in by the service lift on the Virginia Street side; the main stair is for guests from 17:30. The trolley must not cross the ballroom floor without boards.\n"
  + "Power: two 32 A supplies stage left, one 16 A at the back of the gallery. Nothing is taped to the panelling, the fireplace or the gilding.\n"
  + "Sound check 15:30 to 16:15. Doors at 18:00, first dance 20:30, last song 23:45, van clear by 00:45.\n"
  + "Mrs Fraser is paying the balance of £1,450 on the night: ring 0141 496 0199 if she is not at the desk by 19:00.";
const passBoard = {
  eventId: EVENT_ID, venueName: "Trades Hall Glasgow", venueAddress: "85 Glassford Street, Glasgow G1 1UH", venueTimeZone: "Europe/London",
  eventStartsAt: "2027-06-12T17:00:00.000Z", eventLastMomentAt: "2027-06-13T00:00:00.000Z", rooms: ["Grand Hall"],
  defaultExpiresAt: "2027-06-19T22:59:59.000Z", latestExpiresAt: "2027-07-12T22:59:59.000Z", canIssue: true,
  handoff: { id: ID(1), compiledAt: "2026-12-20T09:00:00.000Z" }, issuer: { name: "Moira Brown", phone: "0141 496 0100" },
  scope: [
    { instructionId: ID(2), supplierId: ID(3), category: "music", title: "Band load-in and the evening's times", detail: NOTE, arrivalWindow: "15:00-15:30" },
    { instructionId: ID(4), supplierId: null, category: "logistics", title: "Load-in access notes", detail: "Side door; clear the pavement by 08:30.", arrivalWindow: null },
  ],
  suppliers: [{ id: ID(3), name: "The Ceilidh Collective", category: "music", contactName: "Ali", email: null, phone: null }],
  passes: [],
};
const enquiryRow = (n: number, userId: string | null, name: string): Record<string, unknown> => ({
  id: ID(20 + n), venueId: VENUE_ID, spaceId: SPACE_ID, configurationId: null, userId, guestEmail: userId === null ? "ailsa@example.test" : null, guestPhone: null, guestName: userId === null ? name : null,
  state: "submitted", name, email: "ailsa@example.test", preferredDate: "2027-06-12", eventType: "wedding", estimatedGuests: 120, message: "A June wedding for about 120, with a ceilidh after dinner.",
  createdAt: "2026-12-22T10:00:00.000Z", updatedAt: "2026-12-22T10:00:00.000Z",
});

for (const [size, width, height] of [["390", 390, 844], ["1440", 1440, 900]] as const) {
  test(`${size}: a supplier's pass is read whole before it is made`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await seedAuthenticatedUser(page, "manager");
    await mockEventDayRoutes(page);
    await page.route(`${API}/supplier-coordination/events/${EVENT_ID}/passes`, (route) => route.fulfill({ json: { data: passBoard } }));
    await page.goto(`/ops/events/${EVENT_ID}`);
    await page.getByRole("button", { name: "Issue pass" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Issue pass" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/Mrs Fraser is paying/u)).toBeVisible();
    // The sheet comes in over the page: the picture is of it at rest.
    await page.waitForTimeout(900);
    await shot(page, `${size}-p1-the-whole-note`, dialog.getByText("Band load-in and the evening's times"));
    const note = await dialog.locator(".issue-pass-part-detail").first().evaluate((el) => ({ shown: el.clientHeight, all: el.scrollHeight }));
    console.log(`  ${size}: the note shows ${String(note.shown)} of ${String(note.all)} px`);
    expect(note.all).toBeLessThanOrEqual(note.shown + 1);
    await shot(page, `${size}-p2-what-they-will-see`, dialog.getByRole("heading", { name: "What they will see" }));
  });

  test(`${size}: who learns that a review has started`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await seedAuthenticatedUser(page, "manager");
    await mockDashboardRoutes(page);
    const rows = [enquiryRow(1, "00000000-0000-4000-8000-000000006199", "Ailsa Grant"), enquiryRow(2, null, "Rhona Fraser")];
    await page.route((url) => url.origin === API && url.pathname.startsWith("/enquiries"), (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/enquiries") return route.fulfill({ json: { data: rows, meta: { total: rows.length, limit: 20, offset: 0, order: "created_desc" } } });
      if (path.endsWith("/history")) return route.fulfill({ json: { data: [] } });
      const row = rows.find((each) => path === `/enquiries/${String(each["id"])}`);
      return row === undefined ? route.fulfill({ status: 404, json: { error: "Not found", code: "NOT_FOUND" } }) : route.fulfill({ json: { data: row } });
    });
    for (const [n, name] of [[1, "Ailsa Grant"], [2, "Rhona Fraser"]] as const) {
      await page.goto("/dashboard?view=enquiries");
      await page.getByRole("button", { name: new RegExp(`^${name},`, "u") }).click();
      const start = page.getByRole("button", { name: "Start review", exact: true });
      await expect(start).toBeVisible();
      await shot(page, `${size}-q${String(n)}a-the-stage`, start);
      await page.getByRole("button", { name: "Start review with a note" }).click();
      const group = page.getByRole("group", { name: `Start reviewing ${name}’s enquiry?` });
      await expect(group).toBeVisible();
      await shot(page, `${size}-q${String(n)}b-the-note`, group);
    }
  });

  test(`${size}: Venviewer's own pages, opened by a venue's administrator`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await seedAuthenticatedUser(page, "admin");
    await mockDashboardRoutes(page);
    for (const [name, path, heading] of [
      ["r1-pricing", "/pricing", "Venviewer subscriptions are not yet public"],
      ["r2-the-deck", "/demo", "Platform access needed"],
      ["r3-the-walkthrough", "/dev/hallkeeper-walkthrough", "Platform access needed"],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      await shot(page, `${size}-${name}`);
    }
  });

  test(`${size}: the email to the fallback address`, async ({ page }) => {
    await page.setViewportSize({ width: size === "390" ? 390 : 800, height });
    await page.goto(`file://${LOOK_OUT}/fallback-email.html`);
    await shot(page, `${size}-t1-the-email`);
  });
}
