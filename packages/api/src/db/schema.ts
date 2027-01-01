import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  varchar,
  char,
  text,
  timestamp,
  numeric,
  real,
  doublePrecision,
  jsonb,
  integer,
  bigint,
  bigserial,
  smallint,
  boolean,
  date,
  time,
  index,
  uniqueIndex,
  unique,
  foreignKey,
  primaryKey,
  customType,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type {
  AcceptedByHandWay,
  DecisionActionClass,
  DecisionBody,
  DecisionEventKind,
  DecisionReceipt,
  DecisionStatus,
  AIUsageAttempt,
  AIUsageFeature,
  AIUsageOutcome,
  AcquisitionChannel,
  AgentTrajectory,
  BookingLostReason,
  EngagementEventKind,
  GangwayDecision,
  WebVitalDeviceClass,
  WebVitalName,
  FirstResponseChannel,
  CaptureInclude,
  CaptureSourceKind,
  CompetitorTier,
  PageCheckOutcome,
  PaymentDirection,
  PaymentMethod,
  PaymentReversalReason,
  PriceBasis,
  SignatureWithdrawalReason,
  SignedByHandWay,
  VatStatement,
  AnalyticsSnapshotPayload,
  BookingKind,
  BookingLiveness,
  BookingState,
  CanonicalLayoutSnapshotV0,
  ComfortConstraintInput,
  ConfirmBasis,
  CaptureControlSourceRecord,
  DensityHeatmapCell,
  GuestFlowAssumption,
  GuestFlowNavmeshArtifact,
  GuestFlowPoint,
  GuestFlowReplayInput,
  GuestFlowReplayMetrics,
  IntegrationConfig,
  InventoryHire,
  InventoryReservationRelease,
  InventoryRemedy,
  VenueInventoryReceipt,
  EventPlanAudienceRole,
  EventPlanChangeSurface,
  EventPlanRiskLevel,
  EventPlanSourceKind,
  EventPlanNotificationSeverity,
  EventMissionBaseline,
  EventMissionEventKind,
  EventMissionEventPayload,
  EventMissionEntityType,
  EventMissionIncidentSeverity,
  EventMissionIncidentStatus,
  EventMissionPhaseStatus,
  EventMissionPresence,
  EventMissionSpatialAnchor,
  EventMissionStatus,
  EventMissionTask,
  EventArchitectCandidate,
  EventArchitectOpsEvidenceWitness,
  EventArchitectOpsReviewDecision,
  EventArchitectOpsReviewerAuthority,
  EventArchitectRequest,
  EventArchitectRun,
  EventArchitectStrategy,
  LayoutValidatorRun,
  MergeUndoReport,
  NoteDirection,
  PricingAssumptionInput,
  ProposalCommentAuthorType,
  ProposalVersionPayload,
  RecordMergeMove,
  RecordMergeSnapshot,
  ReconstructionQaReport,
  ReconstructionReleaseArtifactRef,
  ReconstructionReleaseManifest,
  ReconstructionVisualEvidence,
  RequestKind,
  RequestOutcome,
  RequestState,
  RequestUrgency,
  MessageKind,
  NightItemKind,
  ObservationKind,
  ThreadAudience,
  ThreadSubject,
  RuntimePackageManifestJson,
  RuntimePackageRevisionIdentityKind,
  RuntimeQaRecordV0,
  TransformArtifactV0,
} from "@omnitwin/types";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});
// Keep the runtime schema self-contained so drizzle-kit can load this .ts file
// directly. The type-only imports preserve the canonical coordinate contract
// without leaving a runtime `./coordinate-space.js` require for drizzle-kit.
type LayoutCoordinateSpace = import("./coordinate-space.js").LayoutCoordinateSpace;
type RealMetreCoordinateSpace = typeof import("./coordinate-space.js").REAL_METRE_COORDINATE_SPACE;
const REAL_METRE_COORDINATE_SPACE: RealMetreCoordinateSpace = "real_m_v1";

// ---------------------------------------------------------------------------
// The migrations are what PostgreSQL does; this file is what the product knows
// of it. schema-says-the-database-postgres.test.ts holds the two together:
// every key and what a delete does, every index and unique constraint, every
// column, every table. It leaves out the CHECK constraints: the migrations hold
// several hundred, and this file names those it needs.
// ---------------------------------------------------------------------------

/**
 * Keys of two columns whose delete empties one of them alone
 * (`ON DELETE SET NULL (event_id)`): the row stays with its venue. Drizzle 0.45
 * cannot say that, so these keys are declared below without an action, and
 * this says which column goes, by the key's name.
 */
export const EMPTIED_ALONE: Readonly<Record<string, string>> = {
  activities_account_venue_fk: "client_account_id",
  activities_booking_venue_fk: "booking_id",
  activities_contact_venue_fk: "contact_id",
  activities_enquiry_venue_fk: "enquiry_id",
  activities_event_venue_fk: "event_id",
  event_scenarios_event_phase_fk: "phase_id",
  events_client_account_venue_fk: "client_account_id",
  proposal_deposit_requests_event_venue_fk: "event_id",
  rota_shifts_event_venue_fk: "event_id",
  rota_shifts_space_venue_fk: "space_id",
  venue_night_items_booking: "booking_id",
  venue_night_items_space: "space_id",
};

// ---------------------------------------------------------------------------
// 1. venues
// ---------------------------------------------------------------------------

export const venues = pgTable("venues", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 200 }).notNull(),
  slug: varchar("slug", { length: 100 }).notNull().unique(),
  address: varchar("address", { length: 500 }).notNull(),
  logoUrl: text("logo_url"),
  brandColour: varchar("brand_colour", { length: 7 }),
  // IANA timezone — e.g. "Europe/London", "America/New_York". Drives
  // audit-timestamp rendering (approval stamp, PDF footer) in the
  // venue's operational clock rather than the server's process locale.
  timezone: varchar("timezone", { length: 100 }).notNull().default("Europe/London"),
  // Kept for billing by subscription, which was never built: nothing reads
  // or writes these two columns, and nothing is allowed or refused by them.
  // A client's plan and access stand in workspace_entitlements.
  subscriptionStatus: varchar("subscription_status", { length: 30 }).notNull().default("none"),
  planTier: varchar("plan_tier", { length: 30 }),
  // Where the venue stands (WGS84 decimal degrees, both or neither;
  // migration 0086, T-647). The venue sky asks the Met Office for the
  // weather here; a venue without a location has no sky.
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  // Migration 0116: set, this is a test venue, and the only address its email
  // goes to (services/test-venue.ts). Written when the venue is made and never
  // changed: a trigger refuses it. Only a platform admin is ever shown it.
  testMailTo: varchar("test_mail_to", { length: 255 }),
}, (table) => [
  check("venues_test_mail_to_check", sql`${table.testMailTo} IS NULL OR ${table.testMailTo} ~ '^[A-Za-z0-9._%+''-]+@[A-Za-z0-9-]+([.][A-Za-z0-9-]+)+$'`),
  check("venues_location_check", sql`(${table.latitude} IS NULL AND ${table.longitude} IS NULL) OR (${table.latitude} IS NOT NULL AND ${table.longitude} IS NOT NULL AND ${table.latitude} BETWEEN -90 AND 90 AND ${table.longitude} BETWEEN -180 AND 180)`),
]);

// ---------------------------------------------------------------------------
// 2. spaces
//
// Shape invariant (enforced by routes/spaces.ts on every write, backfilled
// once by migration 0007_polygon_bbox_invariant):
//
//   width_m  = MAX(p.x) - MIN(p.x) over floor_plan_outline
//   length_m = MAX(p.y) - MIN(p.y) over floor_plan_outline
//
// `floor_plan_outline` is the authoritative shape. `width_m` / `length_m` are
// denormalised bounding-box values kept because hot-path readers
// (spatial-classifier, hallkeeper-sheet, manifest-generator) want the box
// dimensions without iterating the polygon each call. `height_m` is
// orthogonal — ceiling height, not a floor-plan concept.
//
// Never write width_m / length_m independently of floor_plan_outline. Routes
// run everything through `polygonBoundingBox` (@omnitwin/types) on insert
// and update; seed data is polygon-first.
// ---------------------------------------------------------------------------

export const spaces = pgTable("spaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  name: varchar("name", { length: 200 }).notNull(),
  slug: varchar("slug", { length: 100 }).notNull(),
  description: text("description").default(""),
  widthM: numeric("width_m", { precision: 6, scale: 2 }).notNull(),
  lengthM: numeric("length_m", { precision: 6, scale: 2 }).notNull(),
  heightM: numeric("height_m", { precision: 6, scale: 2 }).notNull(),
  floorPlanOutline: jsonb("floor_plan_outline").notNull(),
  meshUrl: text("mesh_url"),
  thumbnailUrl: text("thumbnail_url"),
  sortOrder: integer("sort_order").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  unique("spaces_venue_slug_unique").on(table.venueId, table.slug),
  // Composite identity for tenant-integrity FKs (bookings_space_venue_fk) —
  // the same move migration 0046 made on events. Added by migration 0050.
  unique("spaces_id_venue_unique").on(table.id, table.venueId),
]);

// ---------------------------------------------------------------------------
// 3. users
// ---------------------------------------------------------------------------

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  clerkId: text("clerk_id").unique(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  name: varchar("name", { length: 200 }).notNull(),
  displayName: text("display_name"),
  phone: text("phone"),
  organizationName: text("organization_name"),
  role: varchar("role", { length: 20 }).notNull(),
  platformRole: varchar("platform_role", { length: 20 }).notNull().default("none"),
  venueId: uuid("venue_id").references(() => venues.id),
  // URL-safe handle for the `/<username>/<slug>` namespace URLs.
  // Mirrored from Clerk's username field via the clerk-webhook. Nullable
  // during backfill; the UsernameGate component prompts legacy users on
  // next sign-in. Shape (3-30 chars, lowercase alphanumeric with
  // single-hyphen) is enforced by the DB CHECK constraint
  // `users_username_shape` — see migration 0017_layout_urls.sql.
  username: varchar("username", { length: 30 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  // The role vocabulary, added by migration 0073. USER_ROLES in
  // @omnitwin/types is the source; a role added there without this list is
  // rejected by the database rather than stored as an unknown string.
  check("users_role_check", sql`${table.role} IN ('client', 'planner', 'staff', 'hallkeeper', 'admin', 'caterer', 'sales', 'manager')`),
  uniqueIndex("users_username_unique_idx").on(sql`lower(${table.username})`).where(sql`${table.username} IS NOT NULL`),
  index("users_platform_role_idx").on(table.platformRole),
]);

// ---------------------------------------------------------------------------
// 3b. user_invitations
//
// Clerk authentication is not authorization. A new Clerk identity can only
// become a local Venviewer user when it matches a pending invitation record
// (email or approved domain) or an explicitly configured approved-domain
// policy in the auth middleware. The accepted* columns are the audit marker
// that closes the invitation loop.
// ---------------------------------------------------------------------------

export const userInvitations = pgTable("user_invitations", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: varchar("email", { length: 255 }),
  domain: varchar("domain", { length: 255 }),
  role: varchar("role", { length: 20 }).notNull().default("planner"),
  venueId: uuid("venue_id").references(() => venues.id),
  tokenHash: text("token_hash").unique(),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  acceptedBy: uuid("accepted_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("user_invitations_email_status_idx").on(table.email, table.status),
  index("user_invitations_domain_status_idx").on(table.domain, table.status),
  index("user_invitations_venue_status_idx").on(table.venueId, table.status),
  // One open invitation to an address; one to a domain for each venue and role.
  uniqueIndex("user_invitations_pending_email_unique").on(sql`lower(${table.email})`).where(sql`${table.email} IS NOT NULL AND ${table.status} = 'pending'`),
  uniqueIndex("user_invitations_pending_domain_unique").on(sql`lower(${table.domain})`, table.venueId, table.role).where(sql`${table.domain} IS NOT NULL AND ${table.status} = 'pending'`),
]);

// ---------------------------------------------------------------------------
// 3c. onboarding foundation — organisation/workspace shell around venues.
//
// Venue remains the v1 authorization boundary. These tables model the sales
// handoff and managed rollout state around a venue: organisation, workspace,
// invited owner/staff membership, entitlement provider verification, and
// operator review gates. Access enforcement is coherence-checked in migration
// 0037 so billing/invoice state cannot gate access until provider verified.
// ---------------------------------------------------------------------------

export const organisations = pgTable("organisations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 200 }).notNull(),
  status: varchar("status", { length: 30 }).notNull().default("onboarding"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  index("organisations_status_idx").on(table.status),
  index("organisations_name_idx").on(table.name),
]);

export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  organisationId: uuid("organisation_id").notNull().references(() => organisations.id, { onDelete: "cascade" }),
  primaryVenueId: uuid("primary_venue_id").notNull().references(() => venues.id),
  name: varchar("name", { length: 200 }).notNull(),
  status: varchar("status", { length: 30 }).notNull().default("onboarding"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  index("workspaces_org_status_idx").on(table.organisationId, table.status),
  index("workspaces_primary_venue_idx").on(table.primaryVenueId),
  unique("workspaces_org_name_unique").on(table.organisationId, table.name),
]);

export const workspaceMemberships = pgTable("workspace_memberships", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  invitationId: uuid("invitation_id").references(() => userInvitations.id, { onDelete: "set null" }),
  email: varchar("email", { length: 255 }).notNull(),
  role: varchar("role", { length: 30 }).notNull(),
  venueRole: varchar("venue_role", { length: 20 }).notNull(),
  status: varchar("status", { length: 30 }).notNull().default("invited"),
  invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("workspace_memberships_workspace_email_unique").on(table.workspaceId, table.email),
  index("workspace_memberships_workspace_status_idx").on(table.workspaceId, table.status),
  index("workspace_memberships_invitation_idx").on(table.invitationId),
  index("workspace_memberships_user_idx").on(table.userId),
]);

export const onboardingProjects = pgTable("onboarding_projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  status: varchar("status", { length: 40 }).notNull().default("admin_invite"),
  currentStep: varchar("current_step", { length: 240 }).notNull(),
  operatorReviewState: varchar("operator_review_state", { length: 40 }).notNull().default("pending_review"),
  evidenceNote: text("evidence_note"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
}, (table) => [
  index("onboarding_projects_workspace_status_idx").on(table.workspaceId, table.status),
  index("onboarding_projects_venue_idx").on(table.venueId),
  index("onboarding_projects_operator_review_idx").on(table.operatorReviewState),
]);

export const workspaceEntitlements = pgTable("workspace_entitlements", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  planKey: varchar("plan_key", { length: 80 }).notNull(),
  status: varchar("status", { length: 40 }).notNull().default("pending_provider_verification"),
  billingProvider: varchar("billing_provider", { length: 40 }).notNull().default("none"),
  providerCustomerRef: varchar("provider_customer_ref", { length: 240 }),
  providerEntitlementRef: varchar("provider_entitlement_ref", { length: 240 }),
  providerEvidenceRef: varchar("provider_evidence_ref", { length: 240 }),
  providerVerificationStatus: varchar("provider_verification_status", { length: 40 }).notNull().default("pending"),
  providerVerifiedAt: timestamp("provider_verified_at", { withTimezone: true }),
  accessEnforced: boolean("access_enforced").notNull().default(false),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("workspace_entitlements_workspace_unique").on(table.workspaceId),
  index("workspace_entitlements_status_idx").on(table.status),
  index("workspace_entitlements_provider_status_idx").on(table.billingProvider, table.providerVerificationStatus),
]);

export const onboardingAuditEvents = pgTable("onboarding_audit_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  projectId: uuid("project_id").references(() => onboardingProjects.id, { onDelete: "set null" }),
  eventType: varchar("event_type", { length: 60 }).notNull(),
  summary: varchar("summary", { length: 500 }).notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("onboarding_audit_events_workspace_created_idx").on(table.workspaceId, table.createdAt),
  index("onboarding_audit_events_project_idx").on(table.projectId),
]);

// ---------------------------------------------------------------------------
// 4. asset_definitions (global furniture catalogue — no venue_id)
// ---------------------------------------------------------------------------

export const assetDefinitions = pgTable("asset_definitions", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 200 }).notNull(),
  category: varchar("category", { length: 50 }).notNull(),
  thumbnailUrl: text("thumbnail_url"),
  meshUrl: text("mesh_url"),
  widthM: numeric("width_m", { precision: 5, scale: 3 }).notNull(),
  depthM: numeric("depth_m", { precision: 5, scale: 3 }).notNull(),
  heightM: numeric("height_m", { precision: 5, scale: 3 }).notNull(),
  seatCount: integer("seat_count"),
  collisionType: varchar("collision_type", { length: 20 }).default("box").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// Venue-owned physical stock remains separate from the global visual catalogue.
export const venueInventoryStock = pgTable("venue_inventory_stock", {
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  assetDefinitionId: uuid("asset_definition_id").notNull().references(() => assetDefinitions.id),
  revision: bigint("revision", { mode: "number" }).notNull(),
  ownedQuantity: bigint("owned_quantity", { mode: "number" }).notNull(),
  damagedQuantity: bigint("damaged_quantity", { mode: "number" }).notNull(),
  unavailableQuantity: bigint("unavailable_quantity", { mode: "number" }).notNull(),
  hires: jsonb("hires").$type<InventoryHire[]>().notNull(),
  storageLocation: varchar("storage_location", { length: 240 }),
  status: varchar("status", { length: 20 }).notNull(),
  effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
  updatedBy: uuid("updated_by").notNull().references(() => users.id),
}, (table) => [
  primaryKey({ columns: [table.venueId, table.assetDefinitionId] }),
  check("venue_inventory_stock_revision", sql`${table.revision} BETWEEN 1 AND 9007199254740991`),
  check("venue_inventory_stock_counts", sql`${table.ownedQuantity} BETWEEN 0 AND 9007199254740991 AND ${table.damagedQuantity} >= 0 AND ${table.unavailableQuantity} >= 0 AND ${table.damagedQuantity} <= ${table.ownedQuantity} AND ${table.unavailableQuantity} <= ${table.ownedQuantity} - ${table.damagedQuantity}`),
  check("venue_inventory_stock_status", sql`${table.status} IN ('active', 'retired')`),
  check("venue_inventory_stock_storage", sql`${table.storageLocation} IS NULL OR length(btrim(${table.storageLocation})) > 0`),
  check("venue_inventory_stock_hires", sql`jsonb_typeof(${table.hires}) = 'array' AND jsonb_array_length(${table.hires}) <= 2000`),
]);

export const venueInventoryReceipts = pgTable("venue_inventory_receipts", {
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  commandId: uuid("command_id").notNull(),
  assetDefinitionId: uuid("asset_definition_id").notNull().references(() => assetDefinitions.id),
  actorUserId: uuid("actor_user_id").notNull().references(() => users.id),
  revision: bigint("revision", { mode: "number" }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
  payload: jsonb("payload").$type<VenueInventoryReceipt>().notNull(),
}, (table) => [
  primaryKey({ columns: [table.venueId, table.commandId] }),
  foreignKey({ columns: [table.venueId, table.assetDefinitionId], foreignColumns: [venueInventoryStock.venueId, venueInventoryStock.assetDefinitionId] }),
  uniqueIndex("venue_inventory_receipts_revision_unique").on(table.venueId, table.assetDefinitionId, table.revision),
  check("venue_inventory_receipts_revision", sql`${table.revision} BETWEEN 1 AND 9007199254740991`),
  check("venue_inventory_receipts_object", sql`jsonb_typeof(${table.payload}) = 'object'`),
]);

// ---------------------------------------------------------------------------
// Inventory decision facts do not reference pruneable snapshot rows. Their
// immutable payloads retain the exact approved catalogue mapping and timing.
export const inventoryReservationReleases = pgTable("inventory_reservation_releases", {
  id: uuid("id").primaryKey(), venueId: uuid("venue_id").notNull().references(() => venues.id),
  eventId: uuid("event_id").notNull(), spaceId: uuid("space_id").notNull(),
  revision: bigint("revision", { mode: "number" }).notNull(),
  actorUserId: uuid("actor_user_id").notNull().references(() => users.id),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
  payload: jsonb("payload").$type<InventoryReservationRelease>().notNull(),
}, (table) => [
  uniqueIndex("inventory_release_scope_revision").on(table.venueId, table.eventId, table.spaceId, table.revision),
  foreignKey({ columns: [table.eventId, table.venueId], foreignColumns: [events.id, events.venueId], name: "inventory_release_event_venue" }),
  foreignKey({ columns: [table.spaceId, table.venueId], foreignColumns: [spaces.id, spaces.venueId], name: "inventory_release_space_venue" }),
  check("inventory_release_revision", sql`${table.revision} BETWEEN 1 AND 9007199254740991`),
  check("inventory_release_payload", sql`jsonb_typeof(${table.payload}) = 'object'`),
]);
export const inventoryRemedyRequests = pgTable("inventory_remedy_requests", {
  id: uuid("id").primaryKey(), venueId: uuid("venue_id").notNull().references(() => venues.id),
  preparedBy: uuid("prepared_by").notNull().references(() => users.id),
  preparedAt: timestamp("prepared_at", { withTimezone: true }).notNull(),
  payload: jsonb("payload").$type<InventoryRemedy>().notNull(),
}, (table) => [index("inventory_remedy_venue").on(table.venueId, table.preparedAt),
  check("inventory_remedy_payload", sql`jsonb_typeof(${table.payload}) = 'object'`)]);
export const inventoryDecisionCommands = pgTable("inventory_decision_commands", {
  venueId: uuid("venue_id").notNull().references(() => venues.id), commandId: uuid("command_id").notNull(),
  actorUserId: uuid("actor_user_id").notNull().references(() => users.id), operation: varchar("operation", { length: 40 }).notNull(),
  command: jsonb("command").$type<Record<string, unknown>>().notNull(),
  result: jsonb("result").$type<Record<string, unknown>>().notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
}, (table) => [primaryKey({ columns: [table.venueId, table.commandId] }),
  check("inventory_decision_operation", sql`${table.operation} IN ('reservation_approve', 'reservation_revoke', 'remedy_prepare', 'remedy_approve')`),
  check("inventory_decision_objects", sql`jsonb_typeof(${table.command}) = 'object' AND jsonb_typeof(${table.result}) = 'object'`)]);

// 4b. asset_accessories — implied items for the hallkeeper sheet
//
// When a 6ft Round Table is placed, the hallkeeper needs to set up a
// tablecloth, a runner, a centrepiece, candles, and an acrylic number
// card. This table stores those rules so the manifest generator can
// expand placed items into the full setup list.
//
// Keyed on parent_asset_id (FK → asset_definitions). The hallkeeper
// sheet JOINs this table once per config to expand all accessories.
// ---------------------------------------------------------------------------

export const assetAccessories = pgTable("asset_accessories", {
  id: uuid("id").primaryKey().defaultRandom(),
  parentAssetId: uuid("parent_asset_id").notNull().references(() => assetDefinitions.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 200 }).notNull(),
  category: varchar("category", { length: 50 }).notNull(),
  quantityPerParent: integer("quantity_per_parent").notNull().default(1),
  phase: varchar("phase", { length: 20 }).notNull(),
  afterDepth: integer("after_depth").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("asset_accessories_parent_idx").on(table.parentAssetId),
]);

// ---------------------------------------------------------------------------
// 4c. hallkeeper_progress — per-row checkbox state for the events sheet
//
// When a hallkeeper ticks off "Ivory Tablecloth × 5" on their tablet,
// this table records that tick. Multiple hallkeepers (and the events
// manager's dashboard) all read from the same rows — no localStorage
// isolation. The row_key matches the stable manifest key
// (phase|zone|name|afterDepth) so checkbox state survives config
// re-saves without resetting.
//
// A tick belongs to the event the room was set for: a layout can serve more
// than one event, and ticks keyed on the layout alone opened a reused layout
// with the last event's ticks (migration 0101). event_id is null only for
// ticks stored before that, and for a layout with no single event to hold
// them (lib/hallkeeper-progress.ts progressEventFor); those are never counted
// towards an event.
//
// Unique on (config_id, event_id, row_key), nulls not distinct — one tick
// per manifest row per layout per event, and one per row in the eventless
// scope. The checked_by / checked_at fields are audit — who ticked what when.
//
// quantity is the number the row stood at when it was pressed (migration
// 0127). The row's key does not carry its number, so a layout that goes from
// 2 round tables to 12 keeps the tick; the number says it was for 2, and the
// row is open again (@omnitwin/types tickStandsFor). Null for ticks from
// before that, and from a page that does not send it: they stand whatever the
// row says.
// ---------------------------------------------------------------------------

export const hallkeeperProgress = pgTable("hallkeeper_progress", {
  id: uuid("id").primaryKey().defaultRandom(),
  configId: uuid("config_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").references(() => events.id, { onDelete: "cascade" }),
  rowKey: varchar("row_key", { length: 300 }).notNull(),
  checkedBy: uuid("checked_by").references(() => users.id),
  checkedAt: timestamp("checked_at", { withTimezone: true }).defaultNow().notNull(),
  /** What the row read when it was pressed; null counts as set whatever it reads now. */
  quantity: integer("quantity"),
}, (table) => [
  unique("hallkeeper_progress_config_event_row_unique").on(table.configId, table.eventId, table.rowKey).nullsNotDistinct(),
  index("hallkeeper_progress_config_idx").on(table.configId),
  index("hallkeeper_progress_event_idx").on(table.eventId),
]);

// ---------------------------------------------------------------------------
// hallkeeper_unticks — the last time a row's tick was taken off (migration 0127)
//
// Taking a tick off deletes it, so a tick that waited for hours on a tablet
// found an open row and set it again over a colleague's correction. This is
// what it is held against: when the row was last taken off, and by whom
// (lib/hallkeeper-progress.ts tickedBeforeUntick). One row for each sheet row
// in each place its ticks are kept, on the tick's own key, written in the
// transaction that deletes the tick. Staff's own act on the room: it names no
// guest, and keeps the account's id alone, as the tick does.
// ---------------------------------------------------------------------------

export const hallkeeperUnticks = pgTable("hallkeeper_unticks", {
  id: uuid("id").primaryKey().defaultRandom(),
  configId: uuid("config_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").references(() => events.id, { onDelete: "cascade" }),
  rowKey: varchar("row_key", { length: 300 }).notNull(),
  untickedBy: uuid("unticked_by").references(() => users.id, { onDelete: "set null" }),
  /** The person's own moment, by the corrected clock; recordedAt is the server's. */
  untickedAt: timestamp("unticked_at", { withTimezone: true }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("hallkeeper_unticks_config_event_row_unique").on(table.configId, table.eventId, table.rowKey).nullsNotDistinct(),
  index("hallkeeper_unticks_event_idx").on(table.eventId),
]);

// ---------------------------------------------------------------------------
// 5. configurations
// ---------------------------------------------------------------------------

export const configurations = pgTable("configurations", {
  id: uuid("id").primaryKey().defaultRandom(),
  spaceId: uuid("space_id").notNull().references(() => spaces.id),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  userId: uuid("user_id").references(() => users.id),
  name: varchar("name", { length: 200 }).notNull(),
  state: varchar("state", { length: 20 }).notNull().default("draft"),
  /**
   * Review lifecycle — ORTHOGONAL to `state` (draft/published).
   * Values are the 8 statuses in CONFIGURATION_REVIEW_STATUSES from
   * @omnitwin/types. See state-machines/config-review.ts for the
   * role-gated transition matrix.
   */
  reviewStatus: varchar("review_status", { length: 30 }).notNull().default("draft"),
  /** Set when `reviewStatus` first becomes "submitted". */
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  /** Set together with `approvedBy` when `reviewStatus` becomes "approved". */
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  approvedBy: uuid("approved_by").references(() => users.id),
  /** Optional context — required only for reject / changes_requested transitions. */
  reviewNote: text("review_note"),
  layoutStyle: varchar("layout_style", { length: 50 }).notNull(),
  isPublicPreview: boolean("is_public_preview").notNull().default(false),
  guestCount: integer("guest_count").notNull().default(0),
  isTemplate: boolean("is_template").notNull().default(false),
  visibility: varchar("visibility", { length: 20 }).notNull().default("private"),
  /**
   * Optimistic-concurrency token for full-layout saves. Every successful
   * full-sync batch increments this value atomically before replacing the
   * placed_objects set. Clients must send the revision they loaded; stale
   * saves return 409 instead of silently overwriting another tab.
   */
  revision: integer("revision").notNull().default(1),
  thumbnailUrl: text("thumbnail_url"),
  lightmapUrl: text("lightmap_url"),
  /**
   * Planner-authored context that isn't captured by placed-object
   * geometry: special instructions, day-of contact, per-phase deadlines,
   * access notes, accessibility requirements, dietary summary, door
   * schedule. Shape defined in @omnitwin/types hallkeeper-instructions.ts
   * (ConfigurationMetadataSchema). Nullable — the hallkeeper sheet
   * renderer falls through cleanly when unset.
   */
  metadata: jsonb("metadata"),
  // URL-path identifier. Exactly one of `slug` or `shortCode` is set per
  // live row: user-owned configs get a slug (unique per user), guest
  // configs get a nanoid-6 shortCode (globally unique). Both nullable
  // during the 0017 → 0018 backfill window. Uniqueness is enforced via
  // the partial indexes `configurations_user_slug_unique` and
  // `configurations_short_code_unique` defined in migration 0017.
  slug: varchar("slug", { length: 60 }),
  shortCode: varchar("short_code", { length: 12 }),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  /**
   * How the plan is kept (migration 0115; docs/engineering/studio-bridge.md
   * 8.1): 1, a row plan, its pieces on placed_objects; 2, a document plan
   * (admitted by migration plan_format_two), its record in plan_documents and
   * its pieces' rows written from that. The document's own tables are in
   * ./plan-schema.ts.
   */
  planFormat: integer("plan_format").notNull().default(1),
  /** A count that goes up each time words are taken out of any copy of the plan. Starts at 1. */
  removals: integer("removals").notNull().default(1),
  /** The removals count at the note-keeping pass's last removal. Starts at 1. */
  notesRemovedAt: integer("notes_removed_at").notNull().default(1),
}, (table) => [
  index("configurations_space_state_idx").on(table.spaceId, table.state),
  index("configurations_venue_visibility_idx").on(table.venueId, table.visibility),
  index("configurations_venue_review_status_idx").on(table.venueId, table.reviewStatus),
  // The layouts of one person: their own list, and whether they are a client of the venue.
  index("configurations_user_idx").on(table.userId).where(sql`${table.userId} IS NOT NULL`),
  uniqueIndex("configurations_user_slug_unique").on(table.userId, sql`lower(${table.slug})`).where(sql`${table.deletedAt} IS NULL AND ${table.userId} IS NOT NULL AND ${table.slug} IS NOT NULL`),
  uniqueIndex("configurations_short_code_unique").on(table.shortCode).where(sql`${table.deletedAt} IS NULL AND ${table.shortCode} IS NOT NULL`),
  // Vocabularies added by migration 0073. The unions live in
  // @omnitwin/types (CONFIGURATION_STATUSES, CONFIGURATION_REVIEW_STATUSES,
  // VISIBILITY_OPTIONS, LAYOUT_STYLES); these keep the column from holding
  // a value the application would then have to interpret at read time.
  check("configurations_state_check", sql`${table.state} IN ('draft', 'published')`),
  check("configurations_review_status_check", sql`${table.reviewStatus} IN ('draft', 'submitted', 'under_review', 'approved', 'rejected', 'changes_requested', 'withdrawn', 'archived')`),
  check("configurations_visibility_check", sql`${table.visibility} IN ('private', 'staff', 'public')`),
  check("configurations_layout_style_check", sql`${table.layoutStyle} IN ('ceremony', 'dinner-rounds', 'dinner-banquet', 'theatre', 'boardroom', 'cabaret', 'cocktail', 'custom')`),
  check("configurations_plan_format_check", sql`${table.planFormat} IN (1, 2)`),
]);

// ---------------------------------------------------------------------------
// 5b. configuration_layout_revisions — immutable layout-save history
//
// Full-sync planner saves replace the placed_objects set. This table records
// each accepted revision so a conflict can be explained and a future layout
// history UI has a real source of truth. It is not the approved hallkeeper
// snapshot table; this is draft/edit history.
// ---------------------------------------------------------------------------

export const configurationLayoutRevisions = pgTable("configuration_layout_revisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull(),
  source: varchar("source", { length: 40 }).notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id),
  payload: jsonb("payload").notNull(),
  coordinateSpace: varchar("coordinate_space", { length: 32 })
    .$type<LayoutCoordinateSpace>()
    .default(REAL_METRE_COORDINATE_SPACE)
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("configuration_layout_revisions_config_revision_unique").on(table.configurationId, table.revision),
  index("configuration_layout_revisions_config_created_idx").on(table.configurationId, table.createdAt),
]);

// ---------------------------------------------------------------------------
// 5c. configuration_review_history — audit trail for review transitions
//
// Shape parallels `enquiry_status_history` so the web timeline component
// renders both. ON DELETE CASCADE from configurations cleans the trail
// when a config is hard-deleted. `changed_by` is nullable for
// system-automatic transitions (migration backfill, scheduled archive).
// ---------------------------------------------------------------------------

export const configurationReviewHistory = pgTable("configuration_review_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  fromStatus: varchar("from_status", { length: 30 }).notNull(),
  toStatus: varchar("to_status", { length: 30 }).notNull(),
  changedBy: uuid("changed_by").references(() => users.id),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("config_review_history_config_idx").on(table.configurationId),
]);

// ---------------------------------------------------------------------------
// 5d. review_sessions — presence tracking (who is viewing a review)
//
// Polling-based presence: viewer client heartbeats every ~10s while
// the review detail is open, server upserts `last_seen_at = now()`.
// The UI renders "Catherine is viewing" badges from rows whose
// last_seen_at falls within the 30-second active window. See
// migration 0016 for design rationale.
// ---------------------------------------------------------------------------

export const reviewSessions = pgTable("review_sessions", {
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  primaryKey({ columns: [table.configurationId, table.userId] }),
  index("review_sessions_config_last_seen_idx").on(table.configurationId, table.lastSeenAt),
]);

// ---------------------------------------------------------------------------
// 5e. configuration_sheet_snapshots — immutable hallkeeper-sheet artifacts
//
// The freeze boundary between the live config (edit-forever) and what
// the hallkeeper sees (frozen at approval). See 0013 migration comment
// for full semantics. Key invariants enforced at the DB level via CHECKs
// declared in the SQL migration (not replicated in the Drizzle DSL):
//   - version is a positive integer, gapless within a configuration
//   - version is unique per configuration (UNIQUE constraint)
//   - source_hash is 64 lowercase hex characters (CHECK regex)
//   - approval columns are both-or-neither populated (CHECK)
// ---------------------------------------------------------------------------

export const configurationSheetSnapshots = pgTable("configuration_sheet_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  payload: jsonb("payload").notNull(),
  coordinateSpace: varchar("coordinate_space", { length: 32 })
    .$type<LayoutCoordinateSpace>()
    .default(REAL_METRE_COORDINATE_SPACE)
    .notNull(),
  diagramUrl: text("diagram_url"),
  /** Retired: inserted as null, never set to a URL and never served. Sheet
   *  PDFs can carry health notes and are served only by the signed-in
   *  /hallkeeper/:configId/sheet route. The nullable column stays so this
   *  change needs no migration; legacy values in it are ignored. */
  pdfUrl: text("pdf_url"),
  sourceHash: varchar("source_hash", { length: 64 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  approvedBy: uuid("approved_by").references(() => users.id),
}, (table) => [
  unique("config_sheet_snapshot_version_unique").on(table.configurationId, table.version),
  index("config_sheet_snapshots_config_idx").on(table.configurationId),
  index("config_sheet_snapshots_source_hash_idx").on(table.configurationId, table.sourceHash),
  index("config_sheet_snapshots_approved_idx").on(table.configurationId, table.version.desc()).where(sql`${table.approvedAt} IS NOT NULL`),
]);

// ---------------------------------------------------------------------------
// 5e. remembered_dietary_notes — "ask once, then remember" (migration 0094)
//
// A client who ticks "Remember these for our next event?" beside a layout's
// allergy note keeps that note with their own account, one per venue, and
// their next layout there is filled in from it. Each row is also the consent
// record: who (user_id), when (consented_at) and the exact words beside the
// box (consent_wording). Removing the note — by the client, by the unused
// period, or because the wording changed and the client agreed again —
// clears the note and keeps the record, so the venue can show what was
// agreed and when it ended without still holding the health information.
// Only the owner reads or removes it (routes/dietary-memory.ts).
// ---------------------------------------------------------------------------

export const rememberedDietaryNotes = pgTable("remembered_dietary_notes", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  /** The note, exactly as the layout carried it. Null once removed. */
  note: text("note"),
  consentWording: text("consent_wording").notNull(),
  consentedAt: timestamp("consented_at", { withTimezone: true }).defaultNow().notNull(),
  /** The layout the note was last saved from. */
  sourceConfigurationId: uuid("source_configuration_id").references(() => configurations.id, { onDelete: "set null" }),
  /** When the note was last saved with a layout: the unused period runs from here. */
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  removedBy: varchar("removed_by", { length: 20 }),
}, (table) => [
  uniqueIndex("remembered_dietary_notes_one_per_venue").on(table.userId, table.venueId).where(sql`${table.removedAt} IS NULL`),
  index("remembered_dietary_notes_source_configuration_idx").on(table.sourceConfigurationId),
  check("remembered_dietary_notes_note_length", sql`${table.note} IS NULL OR char_length(${table.note}) BETWEEN 1 AND 1000`),
  check("remembered_dietary_notes_removal", sql`(${table.removedAt} IS NULL AND ${table.note} IS NOT NULL AND ${table.removedBy} IS NULL)
    OR (${table.removedAt} IS NOT NULL AND ${table.note} IS NULL AND ${table.removedBy} IN ('client', 'retention', 'reworded'))`),
]);

// ---------------------------------------------------------------------------
// 6. placed_objects
// ---------------------------------------------------------------------------

export const placedObjects = pgTable("placed_objects", {
  id: uuid("id").primaryKey().defaultRandom(),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  assetDefinitionId: uuid("asset_definition_id").notNull().references(() => assetDefinitions.id),
  positionX: numeric("position_x", { precision: 8, scale: 3 }).notNull(),
  positionY: numeric("position_y", { precision: 8, scale: 3 }).notNull(),
  positionZ: numeric("position_z", { precision: 8, scale: 3 }).notNull(),
  rotationX: numeric("rotation_x", { precision: 8, scale: 5 }).notNull().default("0"),
  rotationY: numeric("rotation_y", { precision: 8, scale: 5 }).notNull().default("0"),
  rotationZ: numeric("rotation_z", { precision: 8, scale: 5 }).notNull().default("0"),
  scale: numeric("scale", { precision: 5, scale: 3 }).notNull().default("1.000"),
  sortOrder: integer("sort_order").notNull().default(0),
  metadata: jsonb("metadata"),
  coordinateSpace: varchar("coordinate_space", { length: 32 })
    .$type<LayoutCoordinateSpace>()
    .default(REAL_METRE_COORDINATE_SPACE)
    .notNull(),
  // Application-generated on every X/Z write. Migration 0044's trigger uses
  // this nonce to reject stale render-space writers during a rolling deploy.
  coordinateWriteToken: uuid("coordinate_write_token").notNull(),
}, (table) => [
  index("placed_objects_configuration_id_idx").on(table.configurationId),
  // "Is this catalogue item still in use anywhere?" — asked by the planner
  // and by migration 0074 before it retires a legacy asset row (0073).
  index("placed_objects_asset_definition_idx").on(table.assetDefinitionId),
]);

// ---------------------------------------------------------------------------
// 7. enquiries
// ---------------------------------------------------------------------------

export const enquiries = pgTable("enquiries", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  spaceId: uuid("space_id").notNull().references(() => spaces.id),
  configurationId: uuid("configuration_id").references(() => configurations.id),
  userId: uuid("user_id").references(() => users.id),
  guestEmail: text("guest_email"),
  guestPhone: text("guest_phone"),
  guestName: text("guest_name"),
  state: varchar("state", { length: 20 }).notNull().default("draft"),
  name: varchar("name", { length: 200 }).notNull(),
  // Migration 0120: NULL for a caller who gave only a phone number. A guest's
  // own form always gives one (GuestEnquirySchema).
  email: varchar("email", { length: 255 }),
  preferredDate: date("preferred_date"),
  eventType: varchar("event_type", { length: 100 }),
  estimatedGuests: integer("estimated_guests"),
  message: text("message"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  // Seed fixtures only; see events.fixtureSource (0073).
  fixtureSource: varchar("fixture_source", { length: 40 }),
  // Migration 0079: how the enquiry reached the venue (ENQUIRY_SOURCES in
  // @omnitwin/types), NULL where that is not known; and whether the guest
  // chose the room it is filed under. A venue-path enquiry that names no room
  // is filed against the venue's first room with roomChosen false.
  source: varchar("source", { length: 20 }),
  roomChosen: boolean("room_chosen").notNull().default(true),
  // Migration 0098: the People Book's person this enquiry came from. The
  // previous release wrote none; create-from-enquiry links one when worked.
  contactId: uuid("contact_id").references((): AnyPgColumn => contacts.id, { onDelete: "set null" }),
  // Migration 0100 (the enquiry funnel): the earliest reply Venviewer knows
  // of — when, who, how, and when Venviewer learned of it — written only by
  // services/enquiry-funnel.ts, which only ever moves it earlier.
  firstResponseAt: timestamp("first_response_at", { withTimezone: true }),
  firstResponseBy: uuid("first_response_by"),
  firstResponseChannel: varchar("first_response_channel", { length: 20 }).$type<FirstResponseChannel>(),
  firstResponseRecordedAt: timestamp("first_response_recorded_at", { withTimezone: true }),
  // Migration 0100: where the person found the venue — the referring site's
  // host and three cleaned UTM tags only (never term or content, where email
  // tools put per-recipient ids), and the channel worked out from them
  // (attributeEnquiry in @omnitwin/types). NULL channel: nothing captured.
  referrerHost: varchar("referrer_host", { length: 253 }),
  utmSource: varchar("utm_source", { length: 100 }),
  utmMedium: varchar("utm_medium", { length: 100 }),
  utmCampaign: varchar("utm_campaign", { length: 100 }),
  acquisitionChannel: varchar("acquisition_channel", { length: 20 }).$type<AcquisitionChannel>(),
  // The spine's links migration (`*_event_spine_links`): the event this enquiry is for, at its own
  // venue. Moved, never emptied (trigger enquiries_event_link_kept); withheld
  // from the enquiry's customer (routes/enquiries.ts asSeenBy).
  eventId: uuid("event_id"),
  // Migration 0120: the member of the venue's team who wrote the call down,
  // NULL for what guests send themselves; and the press that logged it, so a
  // second one after a lost answer finds the first (services/enquiry-intake.ts).
  loggedByUserId: uuid("logged_by_user_id"),
  idempotencyKey: uuid("idempotency_key"),
}, (table) => [
  // Migration 0100: the key an engagement event pins itself to its venue by.
  unique("enquiries_id_venue_unique").on(table.id, table.venueId),
  foreignKey({ columns: [table.eventId, table.venueId], foreignColumns: [events.id, events.venueId], name: "enquiries_event_venue_fk" })
    .onDelete("restrict"),
  index("enquiries_event_idx").on(table.eventId).where(sql`${table.eventId} IS NOT NULL`),
  foreignKey({ columns: [table.firstResponseBy], foreignColumns: [users.id], name: "enquiries_first_response_by_fk" })
    .onDelete("set null"),
  check(
    "enquiries_first_response_channel_check",
    sql`${table.firstResponseChannel} IS NULL OR ${table.firstResponseChannel} IN ('email', 'phone', 'in_person', 'video_call', 'text_message', 'proposal', 'decision')`,
  ),
  check(
    "enquiries_first_response_whole",
    sql`(${table.firstResponseAt} IS NULL) = (${table.firstResponseChannel} IS NULL) AND (${table.firstResponseAt} IS NULL) = (${table.firstResponseRecordedAt} IS NULL) AND (${table.firstResponseBy} IS NULL OR ${table.firstResponseAt} IS NOT NULL)`,
  ),
  check(
    "enquiries_first_response_order",
    sql`${table.firstResponseAt} IS NULL OR (${table.firstResponseAt} >= ${table.createdAt} AND ${table.firstResponseAt} <= ${table.firstResponseRecordedAt})`,
  ),
  check(
    "enquiries_acquisition_channel_check",
    sql`${table.acquisitionChannel} IS NULL OR ${table.acquisitionChannel} IN ('assistant', 'listing', 'paid', 'email', 'social', 'search', 'venue_website', 'referral', 'other', 'direct')`,
  ),
  check(
    "enquiries_referrer_host_shape",
    // `\\.` here cooks to `\.` in the SQL: a literal dot, as in migration 0100.
    sql`${table.referrerHost} IS NULL OR ${table.referrerHost} ~ '^[a-z0-9_-]+(\\.[a-z0-9_-]+)+$'`,
  ),
  check(
    "enquiries_attribution_whole",
    sql`${table.acquisitionChannel} IS NOT NULL OR (${table.referrerHost} IS NULL AND ${table.utmSource} IS NULL AND ${table.utmMedium} IS NULL AND ${table.utmCampaign} IS NULL)`,
  ),
  foreignKey({ columns: [table.loggedByUserId], foreignColumns: [users.id], name: "enquiries_logged_by_user_fk" })
    .onDelete("set null"),
  // Migration 0120: whoever asks can be answered. A blank counts as neither.
  check(
    "enquiries_reachable_check",
    sql`btrim(coalesce(${table.email}, '')) <> '' OR btrim(coalesce(${table.guestPhone}, '')) <> ''`,
  ),
  uniqueIndex("enquiries_idempotency_idx").on(table.venueId, table.idempotencyKey),
  index("enquiries_venue_state_idx").on(table.venueId, table.state),
  index("enquiries_user_id_idx").on(table.userId),
  // Migration 0071: latest enquiry per configuration, and the FK check when
  // a configuration row is deleted.
  index("enquiries_configuration_created_idx").on(table.configurationId, table.createdAt),
  // Migration 0072: a venue's enquiries newest first (created_at DESC, id
  // DESC), for every status or one, without reading the whole venue.
  index("enquiries_venue_created_idx").on(table.venueId, table.createdAt, table.id),
  index("enquiries_venue_state_created_idx").on(table.venueId, table.state, table.createdAt, table.id),
  // Migration 0073: seed fixtures and the state vocabulary.
  index("enquiries_fixture_source_idx").on(table.fixtureSource).where(sql`${table.fixtureSource} IS NOT NULL`),
  check("enquiries_state_check", sql`${table.state} IN ('draft', 'submitted', 'under_review', 'approved', 'rejected', 'withdrawn', 'archived')`),
  check("enquiries_source_check", sql`${table.source} IS NULL OR ${table.source} IN ('website', 'walkthrough', 'planner', 'phone', 'email', 'listing', 'assistant')`),
  index("enquiries_contact_idx").on(table.contactId).where(sql`${table.contactId} IS NOT NULL`),
  // The enquiries under one guest's address, asked once for each guest lead shown or searched.
  index("enquiries_guest_email_idx").on(table.guestEmail).where(sql`${table.guestEmail} IS NOT NULL`),
]);

// ---------------------------------------------------------------------------
// 7b. enquiry_status_history
// ---------------------------------------------------------------------------

export const enquiryStatusHistory = pgTable("enquiry_status_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  enquiryId: uuid("enquiry_id").notNull().references(() => enquiries.id, { onDelete: "cascade" }),
  fromStatus: varchar("from_status", { length: 20 }).notNull(),
  toStatus: varchar("to_status", { length: 20 }).notNull(),
  changedBy: uuid("changed_by").references(() => users.id),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("enquiry_history_enquiry_id_idx").on(table.enquiryId),
]);

// ---------------------------------------------------------------------------
// 7b-2. enquiry_replies (migration 0126, T-1025): the letters the venue's team
// sent an enquirer from the desk. A row is written before its letter is handed
// to the email service; whether it went is its email_sends row's to say, under
// the key 'enquiry-reply:<enquiry id>:<reply id>'. It goes with its enquiry.
// ---------------------------------------------------------------------------

export const enquiryReplies = pgTable("enquiry_replies", {
  id: uuid("id").primaryKey().defaultRandom(),
  enquiryId: uuid("enquiry_id").notNull(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  sentByUserId: uuid("sent_by_user_id").references(() => users.id, { onDelete: "set null" }),
  toAddress: text("to_address").notNull(),
  subject: varchar("subject", { length: 200 }).notNull(),
  body: text("body").notNull(),
  /** The press that sent it: the same key again finds this letter. */
  clientKey: uuid("client_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({ columns: [table.enquiryId, table.venueId], foreignColumns: [enquiries.id, enquiries.venueId], name: "enquiry_replies_enquiry_venue_fk" }).onDelete("cascade"),
  unique("enquiry_replies_press").on(table.venueId, table.clientKey),
  index("enquiry_replies_enquiry_idx").on(table.enquiryId, table.createdAt),
  index("enquiry_replies_venue_created_idx").on(table.venueId, table.createdAt),
  check("enquiry_replies_whole", sql`btrim(${table.toAddress}) <> '' AND btrim(${table.subject}) <> '' AND btrim(${table.body}) <> ''`),
]);

// ---------------------------------------------------------------------------
// 7c. commercial spine — client accounts, contacts, opportunities.
//
// These tables turn an enquiry into a managed commercial record without
// changing the visual-planning truth boundary. They store customer pipeline
// state, follow-up work, and proposal linkage; they do not imply venue,
// capacity, safety, or operational approval.
// ---------------------------------------------------------------------------

export const clientAccounts = pgTable("client_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  name: varchar("name", { length: 200 }).notNull(),
  accountType: varchar("account_type", { length: 60 }).notNull().default("event_client"),
  primaryContactId: uuid("primary_contact_id").references((): AnyPgColumn => contacts.id, { onDelete: "set null" }),
  // Typed as AnyPgColumn: enquiries -> events -> client_accounts -> enquiries
  // is a cycle of keys since the spine's links migration (`*_event_spine_links`), which TypeScript cannot infer through.
  sourceEnquiryId: uuid("source_enquiry_id").references((): AnyPgColumn => enquiries.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  // Migration 0098, the People Book: an organisation or a household
  // (CLIENT_ACCOUNT_KINDS in @omnitwin/types). The previous release writes no
  // kind, so a new account it makes is a household by default.
  kind: varchar("kind", { length: 20 }).notNull().default("household"),
  address: text("address"),
  website: varchar("website", { length: 255 }),
  vatNumber: varchar("vat_number", { length: 40 }),
  notes: text("notes"),
  ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),
  // Where an imported record came from; both or neither.
  sourceSystem: varchar("source_system", { length: 40 }),
  sourceId: varchar("source_id", { length: 255 }),
  // Set when merged into another account, which then speaks for it.
  mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => clientAccounts.id, { onDelete: "restrict" }),
}, (table) => [
  index("client_accounts_venue_name_idx").on(table.venueId, table.name),
  index("client_accounts_source_enquiry_idx").on(table.sourceEnquiryId),
  // Composite identity for the People Book's tenant-integrity keys
  // (account_memberships_account_venue_fk), as events_id_venue_unique.
  unique("client_accounts_id_venue_unique").on(table.id, table.venueId),
  uniqueIndex("client_accounts_venue_source_unique").on(table.venueId, table.sourceSystem, table.sourceId)
    .where(sql`${table.sourceId} IS NOT NULL`),
  index("client_accounts_merged_into_idx").on(table.mergedIntoId).where(sql`${table.mergedIntoId} IS NOT NULL`),
  index("client_accounts_owner_idx").on(table.ownerUserId).where(sql`${table.ownerUserId} IS NOT NULL`),
  check("client_accounts_source_pair_check", sql`(${table.sourceSystem} IS NULL) = (${table.sourceId} IS NULL)`),
  check("client_accounts_not_merged_into_self", sql`${table.mergedIntoId} <> ${table.id}`),
  check("client_accounts_kind_check", sql`${table.kind} IN ('organisation', 'household')`),
]);

export const contacts = pgTable("contacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  clientAccountId: uuid("client_account_id").references(() => clientAccounts.id, { onDelete: "set null" }),
  name: varchar("name", { length: 200 }).notNull(),
  // email, phone and clientAccountId mirror the primary email point, the
  // primary phone point and the primary membership (0098). A person may
  // have no email.
  email: varchar("email", { length: 255 }),
  phone: varchar("phone", { length: 50 }),
  roleLabel: varchar("role_label", { length: 120 }),
  sourceEnquiryId: uuid("source_enquiry_id").references(() => enquiries.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  // Migration 0098, the People Book.
  givenName: varchar("given_name", { length: 100 }),
  familyName: varchar("family_name", { length: 100 }),
  jobTitle: varchar("job_title", { length: 120 }),
  postalAddress: text("postal_address"),
  notes: text("notes"),
  ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),
  // The last time an enquiry was linked to this person, a deal was made from
  // their enquiry, or a call with them was kept. Migration 0098 filled it once
  // from the records there were. A deal opened by hand, a proposal sent or a
  // note of another kind does not move it: when somebody was last in touch is
  // read from the records themselves (lastInTouch, services/people-erasure.ts).
  lastContactAt: timestamp("last_contact_at", { withTimezone: true }),
  // Where an imported record came from; both or neither.
  sourceSystem: varchar("source_system", { length: 40 }),
  sourceId: varchar("source_id", { length: 255 }),
  // A merged person is a tombstone: merged_into_id and deleted_at set together.
  mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => contacts.id, { onDelete: "restrict" }),
  erasedAt: timestamp("erased_at", { withTimezone: true }),
}, (table) => [
  index("contacts_venue_email_idx").on(table.venueId, table.email),
  index("contacts_account_idx").on(table.clientAccountId),
  index("contacts_source_enquiry_idx").on(table.sourceEnquiryId),
  // Composite identity for the People Book's tenant-integrity keys
  // (contact_points, account_memberships, contact_kept_apart), as
  // events_id_venue_unique.
  unique("contacts_id_venue_unique").on(table.id, table.venueId),
  uniqueIndex("contacts_venue_source_unique").on(table.venueId, table.sourceSystem, table.sourceId)
    .where(sql`${table.sourceId} IS NOT NULL`),
  index("contacts_merged_into_idx").on(table.mergedIntoId).where(sql`${table.mergedIntoId} IS NOT NULL`),
  index("contacts_owner_idx").on(table.ownerUserId).where(sql`${table.ownerUserId} IS NOT NULL`),
  check("contacts_source_pair_check", sql`(${table.sourceSystem} IS NULL) = (${table.sourceId} IS NULL)`),
  check("contacts_not_merged_into_self", sql`${table.mergedIntoId} <> ${table.id}`),
  // A non-null email is a real one (0098). The phone has no such rule yet.
  check("contacts_email_not_blank", sql`${table.email} IS NULL OR ${table.email} ~ '[^[:space:]]'`),
]);

// ---------------------------------------------------------------------------
// 7d. The People Book (0098): a person's emails and phones, their
// organisations, and the pairs a person has decided are two people. Each row
// is in its person's venue, held by a composite key onto contacts(id,
// venue_id), and goes with the person.
// ---------------------------------------------------------------------------

export const contactPoints = pgTable("contact_points", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  contactId: uuid("contact_id").notNull(),
  // CONTACT_POINT_KINDS. value is the normalised key (normaliseEmail,
  // normalisePhone); displayValue is what was written.
  kind: varchar("kind", { length: 10 }).notNull(),
  value: varchar("value", { length: 255 }).notNull(),
  displayValue: varchar("display_value", { length: 255 }).notNull(),
  label: varchar("label", { length: 20 }).notNull().default("other"),
  isPrimary: boolean("is_primary").notNull().default(false),
  sourceSystem: varchar("source_system", { length: 40 }),
  sourceId: varchar("source_id", { length: 255 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [table.contactId, table.venueId],
    foreignColumns: [contacts.id, contacts.venueId],
    name: "contact_points_contact_venue_fk",
  }).onDelete("cascade"),
  unique("contact_points_contact_kind_value_unique").on(table.contactId, table.kind, table.value),
  uniqueIndex("contact_points_one_primary_unique").on(table.contactId, table.kind).where(sql`${table.isPrimary}`),
  index("contact_points_venue_kind_value_idx").on(table.venueId, table.kind, table.value),
  check("contact_points_kind_check", sql`${table.kind} IN ('email', 'phone')`),
  check("contact_points_label_check", sql`${table.label} IN ('work', 'personal', 'mobile', 'other')`),
  check("contact_points_value_check", sql`${table.value} <> '' AND ${table.displayValue} <> ''`),
  check("contact_points_source_pair_check", sql`(${table.sourceSystem} IS NULL) = (${table.sourceId} IS NULL)`),
]);

export const accountMemberships = pgTable("account_memberships", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  contactId: uuid("contact_id").notNull(),
  clientAccountId: uuid("client_account_id").notNull(),
  roleLabel: varchar("role_label", { length: 120 }),
  isPrimary: boolean("is_primary").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [table.contactId, table.venueId],
    foreignColumns: [contacts.id, contacts.venueId],
    name: "account_memberships_contact_venue_fk",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.clientAccountId, table.venueId],
    foreignColumns: [clientAccounts.id, clientAccounts.venueId],
    name: "account_memberships_account_venue_fk",
  }).onDelete("cascade"),
  unique("account_memberships_pair_unique").on(table.contactId, table.clientAccountId),
  uniqueIndex("account_memberships_one_primary_unique").on(table.contactId).where(sql`${table.isPrimary}`),
  index("account_memberships_account_idx").on(table.clientAccountId),
]);

export const contactKeptApart = pgTable("contact_kept_apart", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  // The lower id first, so one pair has one key.
  lowContactId: uuid("low_contact_id").notNull(),
  highContactId: uuid("high_contact_id").notNull(),
  decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }).defaultNow().notNull(),
  // A withdrawn mark stays as history.
  withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  withdrawnBy: uuid("withdrawn_by").references(() => users.id, { onDelete: "set null" }),
}, (table) => [
  foreignKey({
    columns: [table.lowContactId, table.venueId],
    foreignColumns: [contacts.id, contacts.venueId],
    name: "contact_kept_apart_low_venue_fk",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.highContactId, table.venueId],
    foreignColumns: [contacts.id, contacts.venueId],
    name: "contact_kept_apart_high_venue_fk",
  }).onDelete("cascade"),
  check("contact_kept_apart_order_check", sql`${table.lowContactId} < ${table.highContactId}`),
  uniqueIndex("contact_kept_apart_live_pair_unique").on(table.lowContactId, table.highContactId)
    .where(sql`${table.withdrawnAt} IS NULL`),
  index("contact_kept_apart_high_idx").on(table.highContactId),
]);

export const opportunities = pgTable("opportunities", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  // Typed as AnyPgColumn: opportunities -> events -> client_accounts is a
  // cycle of keys since the spine's links migration (`*_event_spine_links`), which TypeScript cannot infer through.
  clientAccountId: uuid("client_account_id").references((): AnyPgColumn => clientAccounts.id, { onDelete: "set null" }),
  primaryContactId: uuid("primary_contact_id").references(() => contacts.id, { onDelete: "set null" }),
  sourceEnquiryId: uuid("source_enquiry_id").references(() => enquiries.id, { onDelete: "set null" }),
  ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),
  title: varchar("title", { length: 200 }).notNull(),
  stage: varchar("stage", { length: 40 }).notNull().default("new"),
  eventType: varchar("event_type", { length: 100 }),
  preferredDate: date("preferred_date"),
  guestCount: integer("guest_count"),
  estimatedValueMinor: integer("estimated_value_minor").notNull().default(0),
  currency: varchar("currency", { length: 3 }).notNull().default("GBP"),
  nextAction: varchar("next_action", { length: 500 }).notNull().default("Confirm the next planning step with the client."),
  nextActionDueAt: timestamp("next_action_due_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  // The spine's links migration (`*_event_spine_links`): the event this deal is for, at its own venue.
  // Moved, never emptied (trigger opportunities_event_link_kept).
  eventId: uuid("event_id"),
}, (table) => [
  index("opportunities_venue_stage_idx").on(table.venueId, table.stage),
  index("opportunities_account_idx").on(table.clientAccountId),
  index("opportunities_source_enquiry_idx").on(table.sourceEnquiryId),
  // The deals of one person.
  index("opportunities_primary_contact_idx").on(table.primaryContactId).where(sql`${table.primaryContactId} IS NOT NULL`),
  index("opportunities_next_action_idx").on(table.venueId, table.nextActionDueAt),
  unique("opportunities_id_venue_unique").on(table.id, table.venueId),
  foreignKey({ columns: [table.eventId, table.venueId], foreignColumns: [events.id, events.venueId], name: "opportunities_event_venue_fk" })
    .onDelete("restrict"),
  index("opportunities_event_idx").on(table.eventId).where(sql`${table.eventId} IS NOT NULL`),
  // An event has one open deal; a lost or archived one may stand beside it.
  uniqueIndex("opportunities_one_open_per_event").on(table.eventId)
    .where(sql`${table.eventId} IS NOT NULL AND ${table.deletedAt} IS NULL AND ${table.stage} NOT IN ('lost', 'archived')`),
]);

export const opportunityStatusHistory = pgTable("opportunity_status_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
  fromStage: varchar("from_stage", { length: 40 }).notNull(),
  toStage: varchar("to_stage", { length: 40 }).notNull(),
  changedBy: uuid("changed_by").references(() => users.id, { onDelete: "set null" }),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("opportunity_status_history_opportunity_idx").on(table.opportunityId),
]);

// The venue's calls and notes (T-1023): on a deal, as they have been since
// 0034, or on a person, an organisation, an enquiry, an event or a booking,
// or on several of them. What somebody writes goes in through
// services/notes.ts. Every row names its venue and at least one thing it is on,
// and each link is at that venue, by the composite keys below. A deal's notes go
// with the deal; any other thing that is deleted leaves the note its other links.
export const activities = pgTable("activities", {
  id: uuid("id").primaryKey().defaultRandom(),
  opportunityId: uuid("opportunity_id").references(() => opportunities.id, { onDelete: "cascade" }),
  // ACTIVITY_TYPES in @omnitwin/types.
  type: varchar("type", { length: 30 }).notNull().default("note"),
  body: text("body").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  // Migration activity_notes_anywhere added the rest, so they come last. A
  // trigger there fills the venue from the deal for an insert that leaves it
  // out: the release before this one writes deal notes that way.
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  contactId: uuid("contact_id"),
  clientAccountId: uuid("client_account_id"),
  enquiryId: uuid("enquiry_id"),
  eventId: uuid("event_id"),
  bookingId: uuid("booking_id"),
  // A call they made to us, or one we made to them; null for everything else,
  // and for a call kept before this was asked.
  direction: varchar("direction", { length: 3 }).$type<NoteDirection>(),
  // The press that wrote it, so that a second one finds it.
  idempotencyKey: uuid("idempotency_key"),
}, (table) => [
  check(
    "activities_linked_check",
    sql`num_nonnulls(${table.opportunityId}, ${table.contactId}, ${table.clientAccountId}, ${table.enquiryId}, ${table.eventId}, ${table.bookingId}) > 0`,
  ),
  check("activities_direction_check", sql`${table.direction} IS NULL OR (${table.type} = 'call' AND ${table.direction} IN ('in', 'out'))`),
  foreignKey({ columns: [table.opportunityId, table.venueId], foreignColumns: [opportunities.id, opportunities.venueId], name: "activities_opportunity_venue_fk" }).onDelete("cascade"),
  // For the rest that migration applies PostgreSQL's column-targeted `ON DELETE
  // SET NULL (contact_id)`, and so on for each. Drizzle 0.45 cannot encode the
  // target column list, so the migration is authoritative for that delete action.
  foreignKey({ columns: [table.contactId, table.venueId], foreignColumns: [contacts.id, contacts.venueId], name: "activities_contact_venue_fk" }),
  foreignKey({ columns: [table.clientAccountId, table.venueId], foreignColumns: [clientAccounts.id, clientAccounts.venueId], name: "activities_account_venue_fk" }),
  foreignKey({ columns: [table.enquiryId, table.venueId], foreignColumns: [enquiries.id, enquiries.venueId], name: "activities_enquiry_venue_fk" }),
  foreignKey({ columns: [table.eventId, table.venueId], foreignColumns: [events.id, events.venueId], name: "activities_event_venue_fk" }),
  foreignKey({ columns: [table.bookingId, table.venueId], foreignColumns: [bookings.id, bookings.venueId], name: "activities_booking_venue_fk" }),
  index("activities_opportunity_created_idx").on(table.opportunityId, table.createdAt),
  index("activities_contact_created_idx").on(table.contactId, table.createdAt).where(sql`${table.contactId} IS NOT NULL`),
  index("activities_account_created_idx").on(table.clientAccountId, table.createdAt).where(sql`${table.clientAccountId} IS NOT NULL`),
  index("activities_enquiry_created_idx").on(table.enquiryId, table.createdAt).where(sql`${table.enquiryId} IS NOT NULL`),
  index("activities_event_created_idx").on(table.eventId, table.createdAt).where(sql`${table.eventId} IS NOT NULL`),
  index("activities_booking_created_idx").on(table.bookingId, table.createdAt).where(sql`${table.bookingId} IS NOT NULL`),
  uniqueIndex("activities_idempotency_idx").on(table.venueId, table.idempotencyKey),
]);

export const followUpTasks = pgTable("follow_up_tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
  assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
  title: varchar("title", { length: 200 }).notNull(),
  dueAt: timestamp("due_at", { withTimezone: true }),
  status: varchar("status", { length: 20 }).notNull().default("open"),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("follow_up_tasks_opportunity_idx").on(table.opportunityId),
  index("follow_up_tasks_assigned_status_idx").on(table.assignedTo, table.status),
  index("follow_up_tasks_status_due_idx").on(table.status, table.dueAt),
]);

// ---------------------------------------------------------------------------
// 7e. record_merges (0098) — every merge of two people or two organisations,
// with what it moved, so that it can be undone. survivorId and mergedId name
// contacts or client accounts, by kind (MERGE_KINDS). Never deleted.
// ---------------------------------------------------------------------------

export const recordMerges = pgTable("record_merges", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  kind: varchar("kind", { length: 20 }).notNull(),
  survivorId: uuid("survivor_id").notNull(),
  mergedId: uuid("merged_id").notNull(),
  snapshot: jsonb("snapshot").$type<RecordMergeSnapshot>().notNull(),
  moves: jsonb("moves").$type<RecordMergeMove[]>().notNull(),
  mergedBy: uuid("merged_by").references(() => users.id, { onDelete: "set null" }),
  mergedAt: timestamp("merged_at", { withTimezone: true }).defaultNow().notNull(),
  // Undone and its report, both or neither.
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  undoneBy: uuid("undone_by").references(() => users.id, { onDelete: "set null" }),
  undoReport: jsonb("undo_report").$type<MergeUndoReport>(),
}, (table) => [
  check("record_merges_kind_check", sql`${table.kind} IN ('person', 'organisation')`),
  check("record_merges_distinct_check", sql`${table.survivorId} <> ${table.mergedId}`),
  check("record_merges_shape_check", sql`jsonb_typeof(${table.moves}) = 'array' AND jsonb_typeof(${table.snapshot}) = 'object'`),
  check("record_merges_undo_pair_check", sql`(${table.undoneAt} IS NULL) = (${table.undoReport} IS NULL)`),
  index("record_merges_merged_idx").on(table.venueId, table.kind, table.mergedId, table.mergedAt.desc()),
  index("record_merges_survivor_idx").on(table.venueId, table.kind, table.survivorId),
]);

// ---------------------------------------------------------------------------
// 8. photo_references
// ---------------------------------------------------------------------------

export const photoReferences = pgTable("photo_references", {
  id: uuid("id").primaryKey().defaultRandom(),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  userId: uuid("user_id").notNull().references(() => users.id),
  imageUrl: text("image_url").notNull(),
  thumbnailUrl: text("thumbnail_url"),
  tags: jsonb("tags").default([]),
  visibility: varchar("visibility", { length: 20 }).notNull().default("staff"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// 9. pricing_rules
// ---------------------------------------------------------------------------

export const pricingRules = pgTable("pricing_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  spaceId: uuid("space_id").references(() => spaces.id),
  name: varchar("name", { length: 200 }).notNull(),
  // The table fills both in ('flat_rate', 0) where an insert leaves them out.
  // They are not declared as filling themselves in, so that TypeScript refuses
  // a price without its amount.
  type: varchar("type", { length: 20 }).notNull(),
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("GBP"),
  minHours: integer("min_hours"),
  minGuests: integer("min_guests"),
  tiers: jsonb("tiers"),
  dayOfWeekModifiers: jsonb("day_of_week_modifiers"),
  seasonalModifiers: jsonb("seasonal_modifiers"),
  validFrom: date("valid_from"),
  validTo: date("valid_to"),
  isActive: boolean("is_active").notNull().default(true),
  // The time of day the rule is for, as the venue's price sheet states it
  // ("Half Day (09:00–13:00)", "Evening Event (19:00–00:30)"); an until
  // not after its from runs past midnight. Both or neither (0089). A rule
  // with no window applies at any time, as every rule did before 0089.
  appliesFrom: time("applies_from"),
  appliesUntil: time("applies_until"),
  /** How this price stands with VAT (VAT_TREATMENTS); null is the venue's usual. Nothing writes it yet (*_venue_billing). */
  vatTreatment: varchar("vat_treatment", { length: 20 }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  // Quoting reads the live rules for a space; the soft-deleted ones are
  // history and stay out of the index (0073).
  index("pricing_rules_venue_space_live_idx").on(table.venueId, table.spaceId)
    .where(sql`${table.deletedAt} IS NULL`),
  check("pricing_rules_window_pair_check", sql`(${table.appliesFrom} IS NULL) = (${table.appliesUntil} IS NULL)`),
]);

// ---------------------------------------------------------------------------
// 10. files — tracks uploaded files (S3/R2)
// ---------------------------------------------------------------------------

export const files = pgTable("files", {
  id: uuid("id").primaryKey().defaultRandom(),
  fileKey: text("file_key").notNull().unique(),
  filename: varchar("filename", { length: 500 }).notNull(),
  contentType: varchar("content_type", { length: 100 }).notNull(),
  contentLengthBytes: integer("content_length_bytes"),
  sha256: varchar("sha256", { length: 64 }),
  context: varchar("context", { length: 50 }).notNull(),
  contextId: uuid("context_id").notNull(),
  visibility: varchar("visibility", { length: 20 }).notNull().default("private"),
  uploadedBy: uuid("uploaded_by").notNull().references(() => users.id),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("files_context_idx").on(table.context, table.contextId),
  index("files_visibility_idx").on(table.visibility),
]);

// ---------------------------------------------------------------------------
// 11. guest_leads — tracks anonymous visitors who submit enquiries
// ---------------------------------------------------------------------------

export const guestLeads = pgTable("guest_leads", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  phone: text("phone"),
  name: text("name"),
  firstEnquiryId: uuid("first_enquiry_id"),
  convertedToUserId: uuid("converted_to_user_id").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("guest_leads_email_idx").on(table.email),
  // The guest leads that became one account.
  index("guest_leads_converted_user_idx").on(table.convertedToUserId).where(sql`${table.convertedToUserId} IS NOT NULL`),
]);

// ---------------------------------------------------------------------------
// 12. reference_loadouts — hallkeeper photo documentation of room setups
// ---------------------------------------------------------------------------

export const referenceLoadouts = pgTable("reference_loadouts", {
  id: uuid("id").primaryKey().defaultRandom(),
  spaceId: uuid("space_id").notNull().references(() => spaces.id),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  name: text("name").notNull(),
  description: text("description"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  index("reference_loadouts_space_idx").on(table.spaceId),
]);

// ---------------------------------------------------------------------------
// 12. reference_photos — photos linked to a reference loadout
// ---------------------------------------------------------------------------

export const referencePhotos = pgTable("reference_photos", {
  id: uuid("id").primaryKey().defaultRandom(),
  loadoutId: uuid("loadout_id").notNull().references(() => referenceLoadouts.id, { onDelete: "cascade" }),
  fileId: uuid("file_id").notNull().references(() => files.id),
  caption: text("caption"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("reference_photos_loadout_idx").on(table.loadoutId),
]);

// ---------------------------------------------------------------------------
// 13. email_sends — audit log + idempotency store for every transactional
// email the API attempts to deliver.
//
// `idempotency_key` has a UNIQUE constraint. Callers insert this row BEFORE
// calling Resend; a duplicate key is a PostgreSQL unique-violation that
// the email service catches and treats as "already sent" — this is the
// primary dedup mechanism and survives process restarts (in-memory LRUs
// would not). `provider_message_id` is populated on success. `attempt_count`
// + `last_error` support post-mortem of transient failures during the
// bounded-retry loop in services/email.ts.
// ---------------------------------------------------------------------------

export const emailSends = pgTable("email_sends", {
  id: uuid("id").primaryKey().defaultRandom(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  recipient: text("recipient").notNull(),
  subject: text("subject").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  providerMessageId: text("provider_message_id"),
  lastError: text("last_error"),
  attemptCount: integer("attempt_count").notNull().default(0),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  // T-702, migration 0111: what a queued send needs. Unused until the next
  // piece, but for first_tried_at: when a send that goes once was begun
  // (OnceOnlySend in services/email.ts). A send names the venue it belongs to,
  // and an event or enquiry only under that same venue. Each link column has a
  // partial index, so removing an event or enquiry checks its sends (the keys
  // are RESTRICT) by index.
  venueId: uuid("venue_id").references(() => venues.id),
  eventId: uuid("event_id"),
  enquiryId: uuid("enquiry_id"),
  fromHeader: text("from_header"),
  replyTo: text("reply_to"),
  html: text("html"),
  firstTriedAt: timestamp("first_tried_at", { withTimezone: true }),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  attemptEpoch: integer("attempt_epoch").notNull().default(0),
}, (table) => [
  index("email_sends_status_idx").on(table.status),
  index("email_sends_created_at_idx").on(table.createdAt),
  index("email_sends_venue_created_idx").on(table.venueId, table.createdAt).where(sql`${table.venueId} IS NOT NULL`),
  index("email_sends_event_idx").on(table.eventId).where(sql`${table.eventId} IS NOT NULL`),
  index("email_sends_enquiry_idx").on(table.enquiryId).where(sql`${table.enquiryId} IS NOT NULL`),
  foreignKey({ columns: [table.eventId, table.venueId], foreignColumns: [events.id, events.venueId], name: "email_sends_event_venue_fk" }).onDelete("restrict"),
  foreignKey({ columns: [table.enquiryId, table.venueId], foreignColumns: [enquiries.id, enquiries.venueId], name: "email_sends_enquiry_venue_fk" }).onDelete("restrict"),
  check("email_sends_link_needs_venue", sql`(${table.eventId} IS NULL AND ${table.enquiryId} IS NULL) OR ${table.venueId} IS NOT NULL`),
  check("email_sends_status", sql`${table.status} IN ('pending', 'sent', 'failed', 'suppressed', 'dev_mode', 'queued', 'not_sent', 'bounced', 'complained')`),
]);

// ---------------------------------------------------------------------------
// 14. layout_aliases — every URL a configuration has ever resolved under.
//
// The URL resolver (services/layout-resolver.ts, Phase 2) normalises any
// incoming layout URL to a `path_key` and looks it up here. Rows with
// `retired_at IS NULL` are the current canonical address; non-null rows
// are redirect-only historical records that 301 to the canonical form.
//
// `kind` distinguishes the three URL families: legacy UUID paths
// (`/plan/<uuid>`), guest short codes (`/plan/<short_code>`), and
// authenticated user slugs (`/<username>/<slug>`). `path_key` encodes
// the full identifier with a one-letter prefix so a single index
// handles all three lookups: `uuid:<id>` / `sc:<code>` / `u:<username>/<slug>`.
//
// FK ON DELETE CASCADE: when a configuration is hard-deleted, all its
// aliases go with it — no dangling redirects. Soft-deletes
// (configurations.deletedAt) leave aliases untouched so the row can be
// restored without rebuilding URL history.
// ---------------------------------------------------------------------------

export const layoutAliases = pgTable("layout_aliases", {
  id: uuid("id").primaryKey().defaultRandom(),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  kind: varchar("kind", { length: 20 }).notNull(),
  pathKey: text("path_key").notNull(),
  retiredAt: timestamp("retired_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("layout_aliases_path_unique").on(table.pathKey),
  index("layout_aliases_config_idx").on(table.configurationId),
]);

// ---------------------------------------------------------------------------
// configuration_view_tokens — view-only links to a visitor's plan (migration
// configuration_view_tokens, fix-first item 11 of the 16 Oct 2026 brief).
//
// The token is shown to the organiser once and stored only as its SHA-256;
// the configuration id (an anonymous plan's edit capability) never leaves in
// a link. Every link expires, and a working link keeps its plan out of the
// 72-hour sweep (services/cleanup.ts). services/plan-view-links.ts owns it.
// ---------------------------------------------------------------------------

export const configurationViewTokens = pgTable("configuration_view_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  tokenPrefix: varchar("token_prefix", { length: 16 }).notNull(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (table) => [
  unique("configuration_view_tokens_token_hash_unique").on(table.tokenHash),
  check("configuration_view_tokens_token_hash_shape", sql`${table.tokenHash} ~ '^[a-f0-9]{64}$'`),
  check("configuration_view_tokens_expires_after_created", sql`${table.expiresAt} > ${table.createdAt}`),
  index("configuration_view_tokens_configuration_idx").on(table.configurationId),
]);

// ---------------------------------------------------------------------------
// configuration_claim_secrets — proof that a browser created a public plan
// (migration 0102, release audit public-surface-1).
//
// POST /public/configurations returns the secret once, to the browser that
// made the plan; only its SHA-256 is stored, beside the plan rather than on
// it, so no configuration read can return it. Claiming the plan into an
// account requires the secret and consumes it, so a plan whose id was shared
// (/plan/<id>) cannot be taken by whoever opens the link. A plan with no row
// (made before 0102, or already claimed) can never be claimed.
// routes/claim-config.ts owns it.
// ---------------------------------------------------------------------------

export const configurationClaimSecrets = pgTable("configuration_claim_secrets", {
  configurationId: uuid("configuration_id").primaryKey().references(() => configurations.id, { onDelete: "cascade" }),
  secretHash: varchar("secret_hash", { length: 64 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check("configuration_claim_secrets_secret_hash_shape", sql`${table.secretHash} ~ '^[a-f0-9]{64}$'`),
]);

// ---------------------------------------------------------------------------
// 15. subscriptions: made for one row per Stripe subscription.
//
// Billing by subscription was never built: nothing reads or writes this
// table, and the Stripe webhook (routes/stripe-webhook.ts) is about
// clients' deposits. A client's plan and access stand in
// workspace_entitlements.
// ---------------------------------------------------------------------------

export const subscriptions = pgTable("subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").references(() => venues.id),
  stripeCustomerId: text("stripe_customer_id").notNull(),
  stripeSubscriptionId: text("stripe_subscription_id"),
  stripeCheckoutSessionId: text("stripe_checkout_session_id"),
  planTier: varchar("plan_tier", { length: 30 }).notNull(),
  status: varchar("status", { length: 30 }).notNull(),
  currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
  trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("subscriptions_venue_idx").on(table.venueId),
  index("subscriptions_status_idx").on(table.status),
  uniqueIndex("subscriptions_stripe_subscription_id_unique").on(table.stripeSubscriptionId).where(sql`${table.stripeSubscriptionId} IS NOT NULL`),
  uniqueIndex("subscriptions_stripe_checkout_session_id_unique").on(table.stripeCheckoutSessionId).where(sql`${table.stripeCheckoutSessionId} IS NOT NULL`),
]);

// ---------------------------------------------------------------------------
// 16. stripe_events — idempotency log for Stripe webhooks.
//
// Mirror of the email_sends pattern: insert-first by unique event_id,
// catch PG 23505, treat duplicates as already-processed. Stripe retries
// webhooks on any non-2xx for up to 3 days, so every handler MUST be
// idempotent — storing the event_id here is how we distinguish a genuine
// retry from first delivery.
// ---------------------------------------------------------------------------

export const stripeEvents = pgTable("stripe_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: text("event_id").notNull().unique(),
  type: varchar("type", { length: 100 }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("stripe_events_type_idx").on(table.type),
]);

// ---------------------------------------------------------------------------
// 17. capture_sessions — raw or processed room/master capture events.
//
// Slug-based scoping is deliberate for this foundation: XGRIDS or RunPod
// outputs can be registered before a room has a fully managed `spaces` row.
// ---------------------------------------------------------------------------

export const captureSessions = pgTable("capture_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  roomSlug: varchar("room_slug", { length: 100 }),
  captureSource: varchar("capture_source", { length: 30 }).notNull(),
  captureDevice: text("capture_device"),
  captureDate: date("capture_date"),
  operatorName: text("operator_name"),
  sourceProjectName: text("source_project_name"),
  notes: text("notes"),
  status: varchar("status", { length: 30 }).notNull().default("captured"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("capture_sessions_venue_room_idx").on(table.venueSlug, table.roomSlug),
  index("capture_sessions_status_idx").on(table.status),
]);

// ---------------------------------------------------------------------------
// 18. asset_versions — provenance record for one stored runtime/capture asset.
// ---------------------------------------------------------------------------

export const assetVersions = pgTable("asset_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  roomSlug: varchar("room_slug", { length: 100 }),
  captureSessionId: uuid("capture_session_id").references(() => captureSessions.id, { onDelete: "set null" }),
  assetKind: varchar("asset_kind", { length: 30 }).notNull(),
  sourceType: varchar("source_type", { length: 30 }).notNull(),
  fileName: text("file_name").notNull(),
  fileExt: varchar("file_ext", { length: 16 }).notNull(),
  r2Key: text("r2_key"),
  externalUrl: text("external_url"),
  mimeType: text("mime_type"),
  sha256: varchar("sha256", { length: 64 }),
  sizeBytes: bigint("size_bytes", { mode: "number" }),
  evidenceStatus: varchar("evidence_status", { length: 20 }).notNull().default("unverified"),
  runtimeStatus: varchar("runtime_status", { length: 20 }).notNull().default("staged"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("asset_versions_r2_key_unique").on(table.r2Key),
  unique("asset_versions_external_url_unique").on(table.externalUrl),
  index("asset_versions_venue_room_idx").on(table.venueSlug, table.roomSlug),
  index("asset_versions_capture_session_idx").on(table.captureSessionId),
  index("asset_versions_runtime_status_idx").on(table.runtimeStatus),
]);

// ---------------------------------------------------------------------------
// 19. room_manifests — room registry and alignment state for captured rooms.
// ---------------------------------------------------------------------------

export const roomManifests = pgTable("room_manifests", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  roomSlug: varchar("room_slug", { length: 100 }).notNull(),
  displayName: text("display_name").notNull(),
  matterportMasterReference: text("matterport_master_reference"),
  alignmentStatus: varchar("alignment_status", { length: 20 }).notNull().default("unaligned"),
  primaryCaptureSource: text("primary_capture_source"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("room_manifests_venue_room_unique").on(table.venueSlug, table.roomSlug),
  index("room_manifests_alignment_idx").on(table.alignmentStatus),
]);

// ---------------------------------------------------------------------------
// 20. runtime_packages — room-scoped runtime manifest and asset pointers.
// ---------------------------------------------------------------------------

export const runtimePackages = pgTable("runtime_packages", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  roomSlug: varchar("room_slug", { length: 100 }).notNull(),
  revision: integer("revision").notNull(),
  identityKind: varchar("identity_kind", { length: 24 })
    .$type<RuntimePackageRevisionIdentityKind>()
    .notNull(),
  contentDigest: varchar("content_digest", { length: 64 }),
  primaryVisualAssetVersionId: uuid("primary_visual_asset_version_id").references(() => assetVersions.id, { onDelete: "set null" }),
  semanticMeshAssetVersionId: uuid("semantic_mesh_asset_version_id").references(() => assetVersions.id, { onDelete: "set null" }),
  collisionAssetVersionId: uuid("collision_asset_version_id").references(() => assetVersions.id, { onDelete: "set null" }),
  pointCloudAssetVersionId: uuid("point_cloud_asset_version_id").references(() => assetVersions.id, { onDelete: "set null" }),
  manifestJson: jsonb("manifest_json").$type<RuntimePackageManifestJson>().notNull(),
  evidenceStatus: varchar("evidence_status", { length: 20 }).notNull().default("unverified"),
  runtimeStatus: varchar("runtime_status", { length: 20 }).notNull().default("draft"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("runtime_packages_venue_room_revision_unique").on(
    table.venueSlug,
    table.roomSlug,
    table.revision,
  ),
  unique("runtime_packages_venue_room_digest_unique").on(
    table.venueSlug,
    table.roomSlug,
    table.contentDigest,
  ),
  index("runtime_packages_venue_room_status_idx").on(table.venueSlug, table.roomSlug, table.runtimeStatus),
  index("runtime_packages_primary_visual_idx").on(table.primaryVisualAssetVersionId),
  index("runtime_packages_point_cloud_idx").on(table.pointCloudAssetVersionId),
]);

// ---------------------------------------------------------------------------
// 21. runtime_transform_artifacts — reviewed metric transforms for packages.
// ---------------------------------------------------------------------------

export const runtimeTransformArtifacts = pgTable("runtime_transform_artifacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  runtimePackageId: uuid("runtime_package_id").notNull().references(() => runtimePackages.id, { onDelete: "cascade" }),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  roomSlug: varchar("room_slug", { length: 100 }).notNull(),
  transformArtifactId: varchar("transform_artifact_id", { length: 120 }).notNull(),
  transformArtifact: jsonb("transform_artifact").$type<TransformArtifactV0>().notNull(),
  reviewNote: text("review_note"),
  registeredBy: uuid("registered_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("runtime_transform_artifacts_package_artifact_unique").on(table.runtimePackageId, table.transformArtifactId),
  index("runtime_transform_artifacts_package_idx").on(table.runtimePackageId),
  index("runtime_transform_artifacts_venue_room_idx").on(table.venueSlug, table.roomSlug),
]);

// ---------------------------------------------------------------------------
// 22. runtime_qa_records — reviewed QA/exposure records for runtime packages.
// ---------------------------------------------------------------------------

export const runtimeQaRecords = pgTable("runtime_qa_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  runtimePackageId: uuid("runtime_package_id").notNull().references(() => runtimePackages.id, { onDelete: "cascade" }),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  roomSlug: varchar("room_slug", { length: 100 }).notNull(),
  recordId: varchar("record_id", { length: 120 }).notNull(),
  recordJson: jsonb("record_json").$type<RuntimeQaRecordV0>().notNull(),
  signedTransformArtifactId: varchar("signed_transform_artifact_id", { length: 120 }),
  publicExposureDecision: varchar("public_exposure_decision", { length: 40 }).notNull(),
  assetEvidenceStatus: varchar("asset_evidence_status", { length: 20 }).notNull(),
  runtimeStatus: varchar("runtime_status", { length: 20 }).notNull(),
  reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("runtime_qa_records_package_record_unique").on(table.runtimePackageId, table.recordId),
  index("runtime_qa_records_package_idx").on(table.runtimePackageId),
  index("runtime_qa_records_venue_room_idx").on(table.venueSlug, table.roomSlug),
  index("runtime_qa_records_signed_transform_idx").on(table.runtimePackageId, table.signedTransformArtifactId),
  index("runtime_qa_records_public_exposure_idx").on(table.publicExposureDecision),
  foreignKey({ columns: [table.runtimePackageId, table.signedTransformArtifactId], foreignColumns: [runtimeTransformArtifacts.runtimePackageId, runtimeTransformArtifacts.transformArtifactId], name: "runtime_qa_records_signed_transform_artifact_fk" }).onDelete("restrict"),
]);

// ---------------------------------------------------------------------------
// 23. capture_control_source_records — pose/control evidence for transforms.
// ---------------------------------------------------------------------------

export const captureControlSourceRecords = pgTable("capture_control_source_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  roomSlug: varchar("room_slug", { length: 100 }).notNull(),
  runtimePackageId: uuid("runtime_package_id").references(() => runtimePackages.id, { onDelete: "set null" }),
  transformArtifactId: varchar("transform_artifact_id", { length: 120 }),
  sourceId: varchar("source_id", { length: 160 }).notNull(),
  sourceClass: varchar("source_class", { length: 50 }).notNull(),
  poseAuthorityLevel: varchar("pose_authority_level", { length: 50 }).notNull(),
  qaStatus: varchar("qa_status", { length: 40 }).notNull(),
  sourceRecord: jsonb("source_record").$type<CaptureControlSourceRecord>().notNull(),
  reviewNote: text("review_note"),
  registeredBy: uuid("registered_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("capture_control_sources_venue_room_source_unique").on(table.venueSlug, table.roomSlug, table.sourceId),
  index("capture_control_sources_venue_room_idx").on(table.venueSlug, table.roomSlug),
  index("capture_control_sources_runtime_package_idx").on(table.runtimePackageId),
  index("capture_control_sources_transform_idx").on(table.runtimePackageId, table.transformArtifactId),
  index("capture_control_sources_qa_status_idx").on(table.qaStatus),
  foreignKey({ columns: [table.runtimePackageId, table.transformArtifactId], foreignColumns: [runtimeTransformArtifacts.runtimePackageId, runtimeTransformArtifacts.transformArtifactId], name: "capture_control_sources_transform_artifact_fk" }).onDelete("set null"),
]);

// ---------------------------------------------------------------------------
// 24. processing_jobs — optional lineage/processing tracker for capture assets.
// ---------------------------------------------------------------------------

export const processingJobs = pgTable("processing_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  roomSlug: varchar("room_slug", { length: 100 }),
  sourceAssetVersionId: uuid("source_asset_version_id").references(() => assetVersions.id, { onDelete: "set null" }),
  targetRoomSlug: varchar("target_room_slug", { length: 100 }),
  processor: varchar("processor", { length: 30 }).notNull(),
  machineType: text("machine_type"),
  requiredRamGb: numeric("required_ram_gb", { precision: 6, scale: 2 }),
  status: varchar("status", { length: 30 }).notNull().default("planned"),
  outputNotes: text("output_notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("processing_jobs_venue_room_idx").on(table.venueSlug, table.roomSlug),
  index("processing_jobs_source_asset_idx").on(table.sourceAssetVersionId),
  index("processing_jobs_status_idx").on(table.status),
]);

// ---------------------------------------------------------------------------
// 21b. events — first-class event records for the Event Phase Graph.
//
// Events are venue-scoped and creator-linked. They do not replace
// configurations: configurations remain editable layout canvases, while events
// organize phases, scenarios, variants, and snapshot links around an actual
// planning lifecycle. Status vocabulary is CHECK-enforced in migration 0027.
// ---------------------------------------------------------------------------

export const events = pgTable("events", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  createdBy: uuid("created_by").references(() => users.id),
  name: varchar("name", { length: 200 }).notNull(),
  eventType: varchar("event_type", { length: 80 }),
  status: varchar("status", { length: 30 }).notNull().default("draft"),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  guestCount: integer("guest_count").notNull().default(0),
  clientName: varchar("client_name", { length: 200 }),
  // CRM spine linkage (Canon §2.4, T-487) — events join the Sell→Hold journey
  // instead of floating free of the pipeline. clientName stays as the legacy
  // denormalised label; these FKs are authoritative where present. Since
  // the spine's links migration (`*_event_spine_links`) the account must be the event's own venue's
  // (events_client_account_venue_fk below; its ON DELETE SET NULL
  // ("client_account_id") lives in the migration).
  clientAccountId: uuid("client_account_id"),
  // Typed as AnyPgColumn: opportunities and enquiries name events in their
  // keys since the spine's links migration (`*_event_spine_links`), a cycle TypeScript cannot infer through.
  opportunityId: uuid("opportunity_id").references((): AnyPgColumn => opportunities.id, { onDelete: "set null" }),
  // Headcount triple (Canon §2.4, R2): guaranteed = contract floor, expected
  // = working number, setFor = what the room is physically set for. The
  // legacy single guestCount remains for existing consumers.
  headcountGuaranteed: integer("headcount_guaranteed"),
  headcountExpected: integer("headcount_expected"),
  headcountSetFor: integer("headcount_set_for"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  // Set only by the seed (migration 0073). A real event has no fixture
  // source, which is what makes a demo week identifiable without matching
  // titles that a real client could also have.
  fixtureSource: varchar("fixture_source", { length: 40 }),
  // What a live writer made the event for (migration *_event_made_for): an
  // enquiry, a deal or a proposal, by id, written in the INSERT that makes it
  // (createEventFor), NULL otherwise. No key: the record outlives an enquiry
  // that is removed, as the join's own record (event_link_joins) does. Read
  // only through eventsMadeFor (services/events-made-for.ts).
  madeForKind: varchar("made_for_kind", { length: 20 }),
  madeForId: uuid("made_for_id"),
}, (table) => [
  unique("events_id_venue_unique").on(table.id, table.venueId),
  check("events_made_for_check", sql`(${table.madeForKind} IS NULL) = (${table.madeForId} IS NULL)
    AND (${table.madeForKind} IS NULL OR ${table.madeForKind} IN ('enquiry', 'opportunity', 'proposal'))`),
  index("events_made_for_idx").on(table.madeForId).where(sql`${table.madeForId} IS NOT NULL`),
  foreignKey({ columns: [table.clientAccountId, table.venueId], foreignColumns: [clientAccounts.id, clientAccounts.venueId], name: "events_client_account_venue_fk" }),
  index("events_venue_status_idx").on(table.venueId, table.status),
  index("events_created_by_idx").on(table.createdBy),
  index("events_client_account_idx").on(table.clientAccountId),
  index("events_opportunity_idx").on(table.opportunityId),
  // The diary reads a venue window on every calendar paint (0073).
  index("events_venue_starts_idx").on(table.venueId, table.startsAt),
  index("events_venue_ends_idx").on(table.venueId, table.endsAt),
  index("events_fixture_source_idx").on(table.fixtureSource).where(sql`${table.fixtureSource} IS NOT NULL`),
]);

// ---------------------------------------------------------------------------
// 21c. event_phases — ordered phase graph nodes.
//
// Density and staff-conflict fields are explicit placeholders until a later
// Guest Flow Replay implementation writes simulated output. This prevents the
// command shell from implying a check has happened when no replay exists.
// ---------------------------------------------------------------------------

export const eventPhases = pgTable("event_phases", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  // Keystone Diary migration (Canon §2.3, T-487): phases become room-scoped —
  // the Occupancy Footprint. Nullable: existing rows stay venue-global and
  // are excluded from room lanes until scoped.
  spaceId: uuid("space_id").references(() => spaces.id, { onDelete: "set null" }),
  templateKey: varchar("template_key", { length: 40 }),
  name: varchar("name", { length: 100 }).notNull(),
  sortOrder: integer("sort_order").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  durationMinutes: integer("duration_minutes").notNull().default(0),
  guestCount: integer("guest_count"),
  opsTasksCount: integer("ops_tasks_count").notNull().default(0),
  reviewGatesCount: integer("review_gates_count").notNull().default(0),
  densityStatus: varchar("density_status", { length: 30 }).notNull().default("not_checked"),
  densityLabel: varchar("density_label", { length: 120 }).notNull().default("Density not checked"),
  staffConflictsStatus: varchar("staff_conflicts_status", { length: 30 }).notNull().default("not_checked"),
  staffConflictsLabel: varchar("staff_conflicts_label", { length: 120 }).notNull().default("Staff conflicts not checked"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("event_phases_event_template_unique").on(table.eventId, table.templateKey),
  unique("event_phases_event_id_id_unique").on(table.eventId, table.id),
  index("event_phases_event_order_idx").on(table.eventId, table.sortOrder),
  index("event_phases_space_idx").on(table.spaceId),
]);

// ---------------------------------------------------------------------------
// 21d. event_scenarios — scenario records, not simulation results.
// ---------------------------------------------------------------------------

export const eventScenarios = pgTable("event_scenarios", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  phaseId: uuid("phase_id").references(() => eventPhases.id, { onDelete: "set null" }),
  name: varchar("name", { length: 160 }).notNull(),
  status: varchar("status", { length: 30 }).notNull().default("draft"),
  assumptions: jsonb("assumptions").$type<Record<string, unknown>>().notNull(),
  seed: integer("seed"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  // Migration 0045 applies PostgreSQL's column-targeted
  // `ON DELETE SET NULL (phase_id)`. Drizzle 0.45 cannot encode the target
  // column list, so the migration is authoritative for that delete action.
  foreignKey({
    columns: [table.eventId, table.phaseId],
    foreignColumns: [eventPhases.eventId, eventPhases.id],
    name: "event_scenarios_event_phase_fk",
  }),
  index("event_scenarios_event_idx").on(table.eventId),
  index("event_scenarios_phase_idx").on(table.phaseId),
]);

// ---------------------------------------------------------------------------
// 21e. layout_variants — named candidate layouts attached to an event.
// ---------------------------------------------------------------------------

export const layoutVariants = pgTable("layout_variants", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  configurationId: uuid("configuration_id").references(() => configurations.id, { onDelete: "set null" }),
  name: varchar("name", { length: 160 }).notNull(),
  status: varchar("status", { length: 30 }).notNull().default("draft"),
  guestCount: integer("guest_count"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("layout_variants_event_status_idx").on(table.eventId, table.status),
  index("layout_variants_configuration_idx").on(table.configurationId),
]);

// ---------------------------------------------------------------------------
// 21f. event_configuration_links — event/configuration join with intent.
// ---------------------------------------------------------------------------

export const eventConfigurationLinks = pgTable("event_configuration_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  layoutVariantId: uuid("layout_variant_id").references(() => layoutVariants.id, { onDelete: "set null" }),
  linkType: varchar("link_type", { length: 40 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("event_configuration_links_unique").on(table.eventId, table.configurationId, table.linkType),
  index("event_configuration_links_event_idx").on(table.eventId),
  index("event_configuration_links_config_idx").on(table.configurationId),
]);

// ---------------------------------------------------------------------------
// 21f-2. event_participants: who on the client's side may see an event. A
// colleague lets them in by an address, and whoever proves the address takes
// the row up. One question of this table is the whole rule: services/
// event-participation.ts. Its columns are told in migration
// *_event_participants, which also holds the shape checks.
// ---------------------------------------------------------------------------

export const eventParticipants = pgTable("event_participants", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  /** Trimmed and in small letters, as users.email is kept. */
  email: varchar("email", { length: 255 }).notNull(),
  name: varchar("name", { length: 200 }),
  part: varchar("part", { length: 20 }).$type<"client" | "planner">().notNull(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  takenUpAt: timestamp("taken_up_at", { withTimezone: true }),
  origin: varchar("origin", { length: 20 }).$type<"staff" | "migration">().notNull().default("staff"),
  addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
  addedAt: timestamp("added_at", { withTimezone: true }).defaultNow().notNull(),
  removedAt: timestamp("removed_at", { withTimezone: true }),
  removedBy: uuid("removed_by").references(() => users.id, { onDelete: "set null" }),
}, (table) => [
  foreignKey({ columns: [table.eventId, table.venueId], foreignColumns: [events.id, events.venueId], name: "event_participants_event_venue_fk" }).onDelete("cascade"),
  uniqueIndex("event_participants_one_address").on(table.eventId, table.email).where(sql`${table.removedAt} IS NULL`),
  uniqueIndex("event_participants_one_account").on(table.eventId, table.userId).where(sql`${table.removedAt} IS NULL AND ${table.userId} IS NOT NULL`),
  index("event_participants_account_idx").on(table.userId).where(sql`${table.userId} IS NOT NULL`),
  index("event_participants_email_idx").on(table.email),
]);

// ---------------------------------------------------------------------------
// 21g. phase_layout_snapshots — phase-specific frozen or draft layout refs.
// ---------------------------------------------------------------------------

export const phaseLayoutSnapshots = pgTable("phase_layout_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventPhaseId: uuid("event_phase_id").notNull().references(() => eventPhases.id, { onDelete: "cascade" }),
  layoutVariantId: uuid("layout_variant_id").references(() => layoutVariants.id, { onDelete: "set null" }),
  configurationId: uuid("configuration_id").references(() => configurations.id, { onDelete: "set null" }),
  canonicalSnapshotId: uuid("canonical_snapshot_id"),
  proofDigest: varchar("proof_digest", { length: 64 }),
  supersedesSnapshotId: uuid("supersedes_snapshot_id"),
  frozenBy: uuid("frozen_by").references(() => users.id, { onDelete: "restrict" }),
  snapshotHash: varchar("snapshot_hash", { length: 64 }),
  status: varchar("status", { length: 30 }).notNull().default("draft"),
  objectCount: integer("object_count").notNull().default(0),
  guestCount: integer("guest_count"),
  payload: jsonb("payload").$type<Record<string, unknown> | null>(),
  coordinateSpace: varchar("coordinate_space", { length: 32 })
    .$type<LayoutCoordinateSpace>()
    .default(REAL_METRE_COORDINATE_SPACE)
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  frozenAt: timestamp("frozen_at", { withTimezone: true }),
}, (table) => [
  index("phase_layout_snapshots_phase_idx").on(table.eventPhaseId),
  index("phase_layout_snapshots_variant_idx").on(table.layoutVariantId),
  index("phase_layout_snapshots_config_idx").on(table.configurationId),
  index("phase_layout_snapshots_canonical_idx").on(table.canonicalSnapshotId),
  index("phase_layout_snapshots_supersedes_idx").on(table.supersedesSnapshotId),
  foreignKey({ columns: [table.canonicalSnapshotId], foreignColumns: [canonicalLayoutSnapshots.id], name: "phase_layout_snapshots_canonical_snapshot_fk" }).onDelete("restrict"),
  foreignKey({ columns: [table.proofDigest], foreignColumns: [layoutValidationRuns.proofDigest], name: "phase_layout_snapshots_proof_digest_fk" }).onDelete("restrict"),
  foreignKey({ columns: [table.supersedesSnapshotId], foreignColumns: [table.id], name: "phase_layout_snapshots_supersedes_fk" }).onDelete("restrict"),
]);

// ---------------------------------------------------------------------------
// 21h. evidence_items — runtime Truth Mode evidence atoms.
//
// These rows explain what is known, missing, stale, or not checked for a
// target. They are planning evidence records only; they do not imply legal,
// fire, occupancy, accessibility, or survey approval.
// ---------------------------------------------------------------------------

export const evidenceItems = pgTable("evidence_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  configId: uuid("config_id").references(() => configurations.id, { onDelete: "cascade" }),
  targetType: varchar("target_type", { length: 40 }).notNull(),
  targetId: varchar("target_id", { length: 160 }).notNull(),
  itemType: varchar("item_type", { length: 40 }).notNull(),
  sourceType: varchar("source_type", { length: 40 }).notNull(),
  sourceLabel: varchar("source_label", { length: 200 }).notNull(),
  confidence: varchar("confidence", { length: 20 }).notNull().default("unknown"),
  status: varchar("status", { length: 20 }).notNull().default("not_checked"),
  staleState: varchar("stale_state", { length: 20 }).notNull().default("unknown"),
  wording: text("wording").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown> | null>(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("evidence_items_config_idx").on(table.configId),
  index("evidence_items_target_idx").on(table.targetType, table.targetId),
  index("evidence_items_status_idx").on(table.status, table.staleState),
]);

export const checkResults = pgTable("check_results", {
  id: uuid("id").primaryKey().defaultRandom(),
  evidenceItemId: uuid("evidence_item_id").references(() => evidenceItems.id, { onDelete: "set null" }),
  configId: uuid("config_id").references(() => configurations.id, { onDelete: "cascade" }),
  targetType: varchar("target_type", { length: 40 }).notNull(),
  targetId: varchar("target_id", { length: 160 }).notNull(),
  checkType: varchar("check_type", { length: 40 }).notNull(),
  status: varchar("status", { length: 30 }).notNull(),
  severity: varchar("severity", { length: 20 }).notNull().default("info"),
  message: text("message").notNull(),
  measuredValue: numeric("measured_value", { precision: 12, scale: 4 }),
  thresholdValue: numeric("threshold_value", { precision: 12, scale: 4 }),
  unit: varchar("unit", { length: 40 }),
  sourceLabel: varchar("source_label", { length: 200 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("check_results_config_idx").on(table.configId),
  index("check_results_target_idx").on(table.targetType, table.targetId),
  index("check_results_type_status_idx").on(table.checkType, table.status),
]);

export const assumptionRecords = pgTable("assumption_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  configId: uuid("config_id").references(() => configurations.id, { onDelete: "cascade" }),
  targetType: varchar("target_type", { length: 40 }).notNull(),
  targetId: varchar("target_id", { length: 160 }).notNull(),
  assumptionType: varchar("assumption_type", { length: 80 }).notNull(),
  value: jsonb("value").$type<unknown>().notNull(),
  sourceLabel: varchar("source_label", { length: 200 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("assumption_records_config_idx").on(table.configId),
  index("assumption_records_target_idx").on(table.targetType, table.targetId),
]);

export const reviewGates = pgTable("review_gates", {
  id: uuid("id").primaryKey().defaultRandom(),
  configId: uuid("config_id").references(() => configurations.id, { onDelete: "cascade" }),
  targetType: varchar("target_type", { length: 40 }).notNull(),
  targetId: varchar("target_id", { length: 160 }).notNull(),
  gateType: varchar("gate_type", { length: 60 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("open"),
  title: varchar("title", { length: 200 }).notNull(),
  description: text("description").notNull(),
  requiredRole: varchar("required_role", { length: 80 }),
  decisionBy: uuid("decision_by").references(() => users.id),
  decisionAt: timestamp("decision_at", { withTimezone: true }),
  decisionNote: text("decision_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("review_gates_config_idx").on(table.configId),
  index("review_gates_target_idx").on(table.targetType, table.targetId),
  index("review_gates_status_idx").on(table.status),
]);

export const claimStates = pgTable("claim_states", {
  id: uuid("id").primaryKey().defaultRandom(),
  configId: uuid("config_id").references(() => configurations.id, { onDelete: "cascade" }),
  targetType: varchar("target_type", { length: 40 }).notNull(),
  targetId: varchar("target_id", { length: 160 }).notNull(),
  claimKey: varchar("claim_key", { length: 120 }).notNull(),
  status: varchar("status", { length: 40 }).notNull(),
  safeWording: text("safe_wording").notNull(),
  evidencePackId: uuid("evidence_pack_id").references((): AnyPgColumn => evidencePacks.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("claim_states_target_key_unique").on(table.targetType, table.targetId, table.claimKey),
  index("claim_states_config_idx").on(table.configId),
  index("claim_states_pack_idx").on(table.evidencePackId),
]);

export const evidencePacks = pgTable("evidence_packs", {
  id: uuid("id").primaryKey().defaultRandom(),
  configId: uuid("config_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  snapshotId: uuid("snapshot_id").notNull().references(() => configurationSheetSnapshots.id, { onDelete: "cascade" }),
  snapshotHash: varchar("snapshot_hash", { length: 64 }).notNull(),
  payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("generated"),
  humanReviewRequired: boolean("human_review_required").notNull().default(true),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  generatedBy: uuid("generated_by").references(() => users.id),
  generatedAt: timestamp("generated_at", { withTimezone: true }).defaultNow().notNull(),
  staleAt: timestamp("stale_at", { withTimezone: true }),
}, (table) => [
  unique("evidence_packs_snapshot_hash_unique").on(table.snapshotId, table.payloadHash),
  index("evidence_packs_config_idx").on(table.configId),
  index("evidence_packs_snapshot_idx").on(table.snapshotId),
  index("evidence_packs_status_idx").on(table.status),
]);

export const evidencePackItems = pgTable("evidence_pack_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  evidencePackId: uuid("evidence_pack_id").notNull().references(() => evidencePacks.id, { onDelete: "cascade" }),
  evidenceItemId: uuid("evidence_item_id").notNull().references(() => evidenceItems.id, { onDelete: "cascade" }),
  itemRole: varchar("item_role", { length: 40 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("evidence_pack_items_unique").on(table.evidencePackId, table.evidenceItemId, table.itemRole),
  index("evidence_pack_items_pack_idx").on(table.evidencePackId),
]);

export const staleEvidenceEvents = pgTable("stale_evidence_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  configId: uuid("config_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  targetType: varchar("target_type", { length: 40 }).notNull(),
  targetId: varchar("target_id", { length: 160 }).notNull(),
  evidencePackId: uuid("evidence_pack_id").references(() => evidencePacks.id, { onDelete: "set null" }),
  reason: varchar("reason", { length: 200 }).notNull(),
  previousHash: varchar("previous_hash", { length: 64 }),
  newHash: varchar("new_hash", { length: 64 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("stale_evidence_events_config_idx").on(table.configId),
  index("stale_evidence_events_target_idx").on(table.targetType, table.targetId),
  index("stale_evidence_events_pack_idx").on(table.evidencePackId),
]);

export const generalAuditLog = pgTable("general_audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  actorUserId: uuid("actor_user_id").references(() => users.id),
  action: varchar("action", { length: 120 }).notNull(),
  targetType: varchar("target_type", { length: 80 }).notNull(),
  targetId: varchar("target_id", { length: 160 }).notNull(),
  summary: text("summary").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown> | null>(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("general_audit_log_target_idx").on(table.targetType, table.targetId),
  index("general_audit_log_actor_idx").on(table.actorUserId),
  index("general_audit_log_action_idx").on(table.action),
]);

// ---------------------------------------------------------------------------
// 22. ops compiler — frozen handoff artifacts from approved snapshots.
//
// These rows are internal operations handoffs. They are compiled from a frozen
// hallkeeper snapshot and optional event phase context. They do not represent
// event-day live task state; that belongs to the later mobile ops board.
// ---------------------------------------------------------------------------

export const handoffPacks = pgTable("handoff_packs", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
  configId: uuid("config_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  snapshotId: uuid("snapshot_id").notNull().references(() => configurationSheetSnapshots.id, { onDelete: "cascade" }),
  snapshotHash: varchar("snapshot_hash", { length: 64 }).notNull(),
  version: integer("version").notNull().default(1),
  status: varchar("status", { length: 20 }).notNull().default("compiled"),
  sourceLabel: varchar("source_label", { length: 200 }).notNull(),
  summary: text("summary").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  compiledAt: timestamp("compiled_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("handoff_packs_snapshot_version_unique").on(table.snapshotId, table.version),
  unique("handoff_packs_event_id_id_unique").on(table.eventId, table.id),
  index("handoff_packs_config_idx").on(table.configId),
  index("handoff_packs_event_idx").on(table.eventId),
  index("handoff_packs_status_idx").on(table.status),
]);

export const taskGroups = pgTable("task_groups", {
  id: uuid("id").primaryKey().defaultRandom(),
  handoffPackId: uuid("handoff_pack_id").notNull().references(() => handoffPacks.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 200 }).notNull(),
  kind: varchar("kind", { length: 30 }).notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("task_groups_pack_order_idx").on(table.handoffPackId, table.sortOrder),
]);

export const opsTasks = pgTable("ops_tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  handoffPackId: uuid("handoff_pack_id").notNull().references(() => handoffPacks.id, { onDelete: "cascade" }),
  taskGroupId: uuid("task_group_id").references(() => taskGroups.id, { onDelete: "set null" }),
  phaseId: uuid("phase_id").references(() => eventPhases.id, { onDelete: "set null" }),
  kind: varchar("kind", { length: 30 }).notNull(),
  title: varchar("title", { length: 240 }).notNull(),
  detail: text("detail").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("todo"),
  sortOrder: integer("sort_order").notNull().default(0),
  dueLabel: varchar("due_label", { length: 120 }),
  sourceRef: varchar("source_ref", { length: 300 }),
  spatialAnchors: jsonb("spatial_anchors").$type<EventMissionSpatialAnchor[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("ops_tasks_handoff_id_unique").on(table.handoffPackId, table.id),
  index("ops_tasks_pack_order_idx").on(table.handoffPackId, table.sortOrder),
  index("ops_tasks_group_idx").on(table.taskGroupId),
  index("ops_tasks_status_idx").on(table.status),
]);

export const furniturePickLists = pgTable("furniture_pick_lists", {
  id: uuid("id").primaryKey().defaultRandom(),
  handoffPackId: uuid("handoff_pack_id").notNull().references(() => handoffPacks.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 200 }).notNull(),
  totalItems: integer("total_items").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("furniture_pick_lists_pack_unique").on(table.handoffPackId),
]);

export const pickListItems = pgTable("pick_list_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  pickListId: uuid("pick_list_id").notNull().references(() => furniturePickLists.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 200 }).notNull(),
  category: varchar("category", { length: 80 }).notNull(),
  quantity: integer("quantity").notNull().default(0),
  sourcePhase: varchar("source_phase", { length: 80 }),
  sourceZone: varchar("source_zone", { length: 80 }),
  notes: text("notes"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("pick_list_items_list_order_idx").on(table.pickListId, table.sortOrder),
]);

export const suppliers = pgTable("suppliers", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").references(() => venues.id, { onDelete: "set null" }),
  name: varchar("name", { length: 200 }).notNull(),
  category: varchar("category", { length: 80 }).notNull(),
  contactName: varchar("contact_name", { length: 160 }),
  email: varchar("email", { length: 255 }),
  phone: varchar("phone", { length: 40 }),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  index("suppliers_venue_category_idx").on(table.venueId, table.category),
]);

export const supplierInstructions = pgTable("supplier_instructions", {
  id: uuid("id").primaryKey().defaultRandom(),
  handoffPackId: uuid("handoff_pack_id").notNull().references(() => handoffPacks.id, { onDelete: "cascade" }),
  supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
  category: varchar("category", { length: 80 }).notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  detail: text("detail").notNull(),
  arrivalWindow: varchar("arrival_window", { length: 120 }),
  sourceRef: varchar("source_ref", { length: 300 }),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("supplier_instructions_pack_order_idx").on(table.handoffPackId, table.sortOrder),
  index("supplier_instructions_supplier_idx").on(table.supplierId),
]);

// ---------------------------------------------------------------------------
// 22a. supplier_coordination_* — supplier-safe external handoff packs.
//
// These rows are capability-shareable extracts from frozen ops handoff packs.
// Public supplier views resolve through hashed bearer tokens and expose only
// supplier-scoped instructions, contact fields, and source provenance.
//
// What a supplier was told and what they confirmed is kept by the database
// (0095): a pass RESTRICTs deleting its handoff pack, and an acknowledgement
// RESTRICTs deleting its pass, so no cascade from a configuration, snapshot
// or handoff pack can erase them. Passes are withdrawn, never deleted.
// ---------------------------------------------------------------------------

export const supplierCoordinationPacks = pgTable("supplier_coordination_packs", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  handoffPackId: uuid("handoff_pack_id").notNull().references(() => handoffPacks.id, { onDelete: "restrict" }),
  eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
  supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
  title: varchar("title", { length: 200 }).notNull(),
  contactName: varchar("contact_name", { length: 160 }),
  contactEmail: varchar("contact_email", { length: 255 }),
  contactPhone: varchar("contact_phone", { length: 40 }),
  status: varchar("status", { length: 30 }).notNull().default("draft"),
  sourceSnapshotHash: varchar("source_snapshot_hash", { length: 64 }).notNull(),
  sourceDigest: varchar("source_digest", { length: 64 }).notNull(),
  sourceLabel: varchar("source_label", { length: 200 }).notNull(),
  safeStatus: varchar("safe_status", { length: 80 }).notNull().default("supplier_safe_operations_handoff"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  issuedAt: timestamp("issued_at", { withTimezone: true }),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("supplier_coordination_packs_venue_status_idx").on(table.venueId, table.status),
  index("supplier_coordination_packs_handoff_idx").on(table.handoffPackId),
  index("supplier_coordination_packs_supplier_idx").on(table.supplierId),
]);

export const supplierCoordinationPackItems = pgTable("supplier_coordination_pack_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  packId: uuid("pack_id").notNull().references(() => supplierCoordinationPacks.id, { onDelete: "cascade" }),
  supplierInstructionId: uuid("supplier_instruction_id").references(() => supplierInstructions.id, { onDelete: "set null" }),
  kind: varchar("kind", { length: 30 }).notNull().default("requirement"),
  title: varchar("title", { length: 200 }).notNull(),
  detail: text("detail").notNull(),
  arrivalWindow: varchar("arrival_window", { length: 120 }),
  sourceRef: varchar("source_ref", { length: 300 }),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("supplier_coordination_items_pack_order_idx").on(table.packId, table.sortOrder),
  index("supplier_coordination_items_instruction_idx").on(table.supplierInstructionId),
]);

export const supplierCoordinationShareTokens = pgTable("supplier_coordination_share_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  packId: uuid("pack_id").notNull().references(() => supplierCoordinationPacks.id, { onDelete: "cascade" }),
  tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
  tokenPrefix: varchar("token_prefix", { length: 16 }).notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
}, (table) => [
  index("supplier_coordination_tokens_pack_idx").on(table.packId),
  index("supplier_coordination_tokens_hash_idx").on(table.tokenHash),
]);

export const supplierAcknowledgements = pgTable("supplier_acknowledgements", {
  id: uuid("id").primaryKey().defaultRandom(),
  packId: uuid("pack_id").notNull().references(() => supplierCoordinationPacks.id, { onDelete: "restrict" }),
  shareTokenId: uuid("share_token_id").references(() => supplierCoordinationShareTokens.id, { onDelete: "set null" }),
  status: varchar("status", { length: 30 }).notNull().default("acknowledged"),
  acknowledgedByName: varchar("acknowledged_by_name", { length: 160 }),
  acknowledgedByEmail: varchar("acknowledged_by_email", { length: 255 }),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("supplier_acknowledgements_pack_created_idx").on(table.packId, table.createdAt),
  index("supplier_acknowledgements_share_token_idx").on(table.shareTokenId),
]);

export const loadInSequences = pgTable("load_in_sequences", {
  id: uuid("id").primaryKey().defaultRandom(),
  handoffPackId: uuid("handoff_pack_id").notNull().references(() => handoffPacks.id, { onDelete: "cascade" }),
  stepNumber: integer("step_number").notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  detail: text("detail").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("load_in_sequences_pack_order_idx").on(table.handoffPackId, table.sortOrder),
]);

export const breakdownSequences = pgTable("breakdown_sequences", {
  id: uuid("id").primaryKey().defaultRandom(),
  handoffPackId: uuid("handoff_pack_id").notNull().references(() => handoffPacks.id, { onDelete: "cascade" }),
  stepNumber: integer("step_number").notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  detail: text("detail").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("breakdown_sequences_pack_order_idx").on(table.handoffPackId, table.sortOrder),
]);

export const roomFlipPlans = pgTable("room_flip_plans", {
  id: uuid("id").primaryKey().defaultRandom(),
  handoffPackId: uuid("handoff_pack_id").notNull().references(() => handoffPacks.id, { onDelete: "cascade" }),
  phaseId: uuid("phase_id").references(() => eventPhases.id, { onDelete: "set null" }),
  fromPhaseLabel: varchar("from_phase_label", { length: 120 }),
  toPhaseLabel: varchar("to_phase_label", { length: 120 }),
  durationMinutes: integer("duration_minutes").notNull().default(0),
  taskCount: integer("task_count").notNull().default(0),
  reviewGateCount: integer("review_gate_count").notNull().default(0),
  notes: text("notes").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("room_flip_plans_pack_idx").on(table.handoffPackId),
  index("room_flip_plans_phase_idx").on(table.phaseId),
]);

export const beoDocuments = pgTable("beo_documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  handoffPackId: uuid("handoff_pack_id").notNull().references(() => handoffPacks.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 200 }).notNull(),
  body: text("body").notNull(),
  sourceSnapshotHash: varchar("source_snapshot_hash", { length: 64 }).notNull(),
  safeStatus: varchar("safe_status", { length: 60 }).notNull().default("internal_operations_handoff"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("beo_documents_pack_unique").on(table.handoffPackId),
]);

export const snapshotDiffs = pgTable("snapshot_diffs", {
  id: uuid("id").primaryKey().defaultRandom(),
  handoffPackId: uuid("handoff_pack_id").notNull().references(() => handoffPacks.id, { onDelete: "cascade" }),
  previousSnapshotHash: varchar("previous_snapshot_hash", { length: 64 }),
  currentSnapshotHash: varchar("current_snapshot_hash", { length: 64 }).notNull(),
  addedCount: integer("added_count").notNull().default(0),
  removedCount: integer("removed_count").notNull().default(0),
  changedCount: integer("changed_count").notNull().default(0),
  summary: text("summary").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("snapshot_diffs_pack_unique").on(table.handoffPackId),
]);

// ---------------------------------------------------------------------------
// 22b. event-day ops — live mobile execution state.
//
// These rows record day-of progress and issues for hallkeepers and operations
// staff. They do not mutate the frozen handoff pack beyond task status, and
// they do not imply compliance, safety, or certification.
// ---------------------------------------------------------------------------

export const eventDayIssues = pgTable("event_day_issues", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  phaseId: uuid("phase_id").references(() => eventPhases.id, { onDelete: "set null" }),
  opsTaskId: uuid("ops_task_id").references(() => opsTasks.id, { onDelete: "set null" }),
  title: varchar("title", { length: 180 }).notNull(),
  detail: text("detail").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("open"),
  severity: varchar("severity", { length: 20 }).notNull().default("attention"),
  source: varchar("source", { length: 20 }).notNull().default("hallkeeper"),
  reportedBy: uuid("reported_by").references(() => users.id),
  assignedTo: uuid("assigned_to").references(() => users.id),
  escalationNote: text("escalation_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
}, (table) => [
  index("event_day_issues_event_status_idx").on(table.eventId, table.status),
  index("event_day_issues_phase_idx").on(table.phaseId),
  index("event_day_issues_task_idx").on(table.opsTaskId),
]);

export const taskAssignments = pgTable("task_assignments", {
  id: uuid("id").primaryKey().defaultRandom(),
  opsTaskId: uuid("ops_task_id").notNull().references(() => opsTasks.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  assignedTo: uuid("assigned_to").references(() => users.id),
  assigneeLabel: varchar("assignee_label", { length: 160 }),
  roleLabel: varchar("role_label", { length: 80 }),
  status: varchar("status", { length: 20 }).notNull().default("assigned"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("task_assignments_event_idx").on(table.eventId),
  index("task_assignments_task_idx").on(table.opsTaskId),
  index("task_assignments_assignee_idx").on(table.assignedTo),
]);

export const taskCompletionEvents = pgTable("task_completion_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  opsTaskId: uuid("ops_task_id").notNull().references(() => opsTasks.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  actorUserId: uuid("actor_user_id").references(() => users.id),
  fromStatus: varchar("from_status", { length: 20 }).notNull(),
  toStatus: varchar("to_status", { length: 20 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 160 }),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("task_completion_events_event_idx").on(table.eventId, table.createdAt),
  index("task_completion_events_task_idx").on(table.opsTaskId, table.createdAt),
  uniqueIndex("task_completion_events_idempotency_unique").on(table.opsTaskId, table.idempotencyKey).where(sql`${table.idempotencyKey} IS NOT NULL`),
]);

export const opsStatusUpdates = pgTable("ops_status_updates", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  phaseId: uuid("phase_id").references(() => eventPhases.id, { onDelete: "set null" }),
  kind: varchar("kind", { length: 20 }).notNull().default("general"),
  message: text("message").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("ops_status_updates_event_idx").on(table.eventId, table.createdAt),
  index("ops_status_updates_phase_idx").on(table.phaseId),
]);

// ---------------------------------------------------------------------------
// 22c. guest flow replay — deterministic simulated planning artifacts.
//
// V0 stores custom Venviewer replay outputs as inspectable planning support:
// scenarios, navmesh versions, trajectories, density cells, route conflicts,
// queue zones, and staff lanes.
// It does not assert legal, safety, accessibility, egress, or occupancy status.
// ---------------------------------------------------------------------------

export const guestFlowScenarios = pgTable("guest_flow_scenarios", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
  phaseId: uuid("phase_id").references(() => eventPhases.id, { onDelete: "set null" }),
  configurationId: uuid("configuration_id").references(() => configurations.id, { onDelete: "set null" }),
  name: varchar("name", { length: 180 }).notNull(),
  scenarioType: varchar("scenario_type", { length: 60 }).notNull(),
  status: varchar("status", { length: 40 }).notNull().default("draft"),
  seed: integer("seed").notNull(),
  assumptions: jsonb("assumptions").$type<GuestFlowAssumption[]>().notNull(),
  inputPayload: jsonb("input_payload").$type<GuestFlowReplayInput>().notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("guest_flow_scenarios_event_idx").on(table.eventId, table.createdAt),
  index("guest_flow_scenarios_phase_idx").on(table.phaseId),
  index("guest_flow_scenarios_config_idx").on(table.configurationId),
]);

export const navmeshVersions = pgTable("navmesh_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
  phaseId: uuid("phase_id").references(() => eventPhases.id, { onDelete: "set null" }),
  configurationId: uuid("configuration_id").references(() => configurations.id, { onDelete: "set null" }),
  scenarioId: uuid("scenario_id").references(() => guestFlowScenarios.id, { onDelete: "set null" }),
  navmeshHash: varchar("navmesh_hash", { length: 64 }).notNull(),
  inputHash: varchar("input_hash", { length: 64 }).notNull(),
  algorithm: varchar("algorithm", { length: 80 }).notNull().default("grid_navmesh_fallback_v0"),
  cellSizeM: numeric("cell_size_m", { precision: 8, scale: 3 }).notNull(),
  agentRadiusM: numeric("agent_radius_m", { precision: 8, scale: 3 }).notNull(),
  walkableCellCount: integer("walkable_cell_count").notNull(),
  blockedCellCount: integer("blocked_cell_count").notNull(),
  payload: jsonb("payload").$type<GuestFlowNavmeshArtifact>().notNull(),
  limitations: jsonb("limitations").$type<string[]>().notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("navmesh_versions_event_idx").on(table.eventId, table.createdAt),
  index("navmesh_versions_phase_idx").on(table.phaseId),
  index("navmesh_versions_config_idx").on(table.configurationId),
  index("navmesh_versions_scenario_idx").on(table.scenarioId),
  unique("navmesh_versions_hash_unique").on(table.navmeshHash),
]);

export const guestFlowReplays = pgTable("guest_flow_replays", {
  id: uuid("id").primaryKey().defaultRandom(),
  scenarioId: uuid("scenario_id").references(() => guestFlowScenarios.id, { onDelete: "set null" }),
  navmeshVersionId: uuid("navmesh_version_id").references(() => navmeshVersions.id, { onDelete: "set null" }),
  eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
  phaseId: uuid("phase_id").references(() => eventPhases.id, { onDelete: "set null" }),
  configurationId: uuid("configuration_id").references(() => configurations.id, { onDelete: "set null" }),
  scenarioType: varchar("scenario_type", { length: 60 }).notNull(),
  status: varchar("status", { length: 40 }).notNull().default("simulated_planning_support"),
  simulatorSource: varchar("simulator_source", { length: 60 }).notNull().default("custom_venviewer_v0"),
  seed: integer("seed").notNull(),
  inputHash: varchar("input_hash", { length: 64 }).notNull(),
  artifactHash: varchar("artifact_hash", { length: 64 }).notNull(),
  snapshotHash: varchar("snapshot_hash", { length: 64 }),
  assumptions: jsonb("assumptions").$type<GuestFlowAssumption[]>().notNull(),
  inputPayload: jsonb("input_payload").$type<GuestFlowReplayInput>().notNull(),
  metrics: jsonb("metrics").$type<GuestFlowReplayMetrics>().notNull(),
  disclosureLabel: varchar("disclosure_label", { length: 160 }).notNull().default("Simulated guest flow - planning support"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("guest_flow_replays_event_idx").on(table.eventId, table.createdAt),
  index("guest_flow_replays_phase_idx").on(table.phaseId),
  index("guest_flow_replays_config_idx").on(table.configurationId),
  index("guest_flow_replays_scenario_idx").on(table.scenarioId),
  index("guest_flow_replays_navmesh_idx").on(table.navmeshVersionId),
  unique("guest_flow_replays_artifact_hash_unique").on(table.artifactHash),
]);

export const agentTrajectories = pgTable("agent_trajectories", {
  id: uuid("id").primaryKey().defaultRandom(),
  replayId: uuid("replay_id").notNull().references(() => guestFlowReplays.id, { onDelete: "cascade" }),
  agentId: varchar("agent_id", { length: 80 }).notNull(),
  profile: varchar("profile", { length: 40 }).notNull(),
  spawnId: varchar("spawn_id", { length: 120 }).notNull(),
  destinationId: varchar("destination_id", { length: 120 }).notNull(),
  points: jsonb("points").$type<AgentTrajectory["points"]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("agent_trajectories_replay_idx").on(table.replayId, table.agentId),
]);

export const densityHeatmaps = pgTable("density_heatmaps", {
  id: uuid("id").primaryKey().defaultRandom(),
  replayId: uuid("replay_id").notNull().references(() => guestFlowReplays.id, { onDelete: "cascade" }),
  cellSizeM: numeric("cell_size_m", { precision: 8, scale: 3 }).notNull(),
  maxDensity: numeric("max_density", { precision: 10, scale: 3 }).notNull(),
  cells: jsonb("cells").$type<DensityHeatmapCell[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("density_heatmaps_replay_unique").on(table.replayId),
]);

export const routeConflicts = pgTable("route_conflicts", {
  id: uuid("id").primaryKey().defaultRandom(),
  replayId: uuid("replay_id").notNull().references(() => guestFlowReplays.id, { onDelete: "cascade" }),
  conflictKey: varchar("conflict_key", { length: 120 }).notNull(),
  conflictType: varchar("conflict_type", { length: 40 }).notNull(),
  severity: varchar("severity", { length: 20 }).notNull(),
  point: jsonb("point").$type<GuestFlowPoint>().notNull(),
  involvedAgentIds: jsonb("involved_agent_ids").$type<string[]>().notNull(),
  message: text("message").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("route_conflicts_replay_idx").on(table.replayId, table.severity),
]);

export const queueZones = pgTable("queue_zones", {
  id: uuid("id").primaryKey().defaultRandom(),
  replayId: uuid("replay_id").notNull().references(() => guestFlowReplays.id, { onDelete: "cascade" }),
  zoneKey: varchar("zone_key", { length: 120 }).notNull(),
  destinationId: varchar("destination_id", { length: 120 }).notNull(),
  label: varchar("label", { length: 160 }).notNull(),
  centre: jsonb("centre").$type<GuestFlowPoint>().notNull(),
  estimatedAgents: integer("estimated_agents").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("queue_zones_replay_idx").on(table.replayId),
]);

export const staffLanes = pgTable("staff_lanes", {
  id: uuid("id").primaryKey().defaultRandom(),
  replayId: uuid("replay_id").notNull().references(() => guestFlowReplays.id, { onDelete: "cascade" }),
  laneKey: varchar("lane_key", { length: 120 }).notNull(),
  label: varchar("label", { length: 160 }).notNull(),
  line: jsonb("line").$type<GuestFlowPoint[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("staff_lanes_replay_idx").on(table.replayId),
]);

// ---------------------------------------------------------------------------
// 23. proposals — client-facing commercial documents (T-427 phase 1).
//
// House patterns: venue scoping (venue_id FK + venue/status index), soft
// delete (deleted_at), status history in 22c, immutable version snapshots in
// 22b. `current_version` is 0 until the first snapshot exists. `share_code`
// is the house nanoid-6 shortcode, set when the proposal is first shared.
// Status vocabulary and the sent_at coherence rule live in
// @omnitwin/types proposal.ts; the CHECK constraints are declared in
// migration 0026 (not replicated in the Drizzle DSL, matching 0024's style).
// ---------------------------------------------------------------------------

export const proposals = pgTable("proposals", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  opportunityId: uuid("opportunity_id").references(() => opportunities.id, { onDelete: "set null" }),
  enquiryId: uuid("enquiry_id").references(() => enquiries.id, { onDelete: "set null" }),
  configurationId: uuid("configuration_id").references(() => configurations.id, { onDelete: "set null" }),
  title: varchar("title", { length: 200 }).notNull(),
  status: varchar("status", { length: 30 }).notNull().default("draft"),
  currentVersion: integer("current_version").notNull().default(0),
  shareCode: varchar("share_code", { length: 12 }),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  // Migration 0082: the version the client's link shows, set by every send,
  // so a version saved since is never shown before it is sent.
  sentVersion: integer("sent_version"),
  // Migration 0082: the name the client gave as they accepted, if any.
  acceptedName: varchar("accepted_name", { length: 200 }),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  // The spine's links migration (`*_event_spine_links`): the event this proposal is for, at its own
  // venue. Moved, never emptied (trigger proposals_event_link_kept).
  eventId: uuid("event_id"),
}, (table) => [
  unique("proposals_share_code_unique").on(table.shareCode),
  // Migration 0100: the key an engagement event pins itself to its venue by.
  unique("proposals_id_venue_unique").on(table.id, table.venueId),
  foreignKey({ columns: [table.eventId, table.venueId], foreignColumns: [events.id, events.venueId], name: "proposals_event_venue_fk" })
    .onDelete("restrict"),
  index("proposals_event_idx").on(table.eventId).where(sql`${table.eventId} IS NOT NULL`),
  index("proposals_venue_status_idx").on(table.venueId, table.status),
  index("proposals_opportunity_idx").on(table.opportunityId),
  index("proposals_enquiry_idx").on(table.enquiryId),
  // Migration 0071: the ON DELETE SET NULL action of a configuration delete.
  index("proposals_configuration_idx").on(table.configurationId),
]);

// ---------------------------------------------------------------------------
// 22b. proposal_versions — immutable client-facing content snapshots.
//
// Mirrors configuration_sheet_snapshots: version is a positive integer,
// gapless and unique per proposal; source_hash is the domain-prefixed
// SHA-256 of the payload's stable canonical JSON (64 lowercase hex,
// CHECK-enforced in migration 0026).
// ---------------------------------------------------------------------------

export const proposalVersions = pgTable("proposal_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  proposalId: uuid("proposal_id").notNull().references(() => proposals.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  payload: jsonb("payload").$type<ProposalVersionPayload>().notNull(),
  coordinateSpace: varchar("coordinate_space", { length: 32 })
    .$type<LayoutCoordinateSpace>()
    .default(REAL_METRE_COORDINATE_SPACE)
    .notNull(),
  sourceHash: varchar("source_hash", { length: 64 }).notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("proposal_versions_proposal_version_unique").on(table.proposalId, table.version),
  index("proposal_versions_proposal_created_idx").on(table.proposalId, table.createdAt),
]);

// ---------------------------------------------------------------------------
// 22c. proposal_status_history — audit trail for proposal transitions.
//
// Shape parallels enquiry_status_history / configuration_review_history so
// the web timeline component renders all three. `changed_by` is nullable for
// system-automatic transitions (expiry sweeps).
// ---------------------------------------------------------------------------

export const proposalStatusHistory = pgTable("proposal_status_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  proposalId: uuid("proposal_id").notNull().references(() => proposals.id, { onDelete: "cascade" }),
  fromStatus: varchar("from_status", { length: 30 }).notNull(),
  toStatus: varchar("to_status", { length: 30 }).notNull(),
  changedBy: uuid("changed_by").references(() => users.id),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  // Migration 0128: how, and on which day of the venue's calendar, a client
  // told the venue that they accept, on a line the venue wrote. Empty on
  // every other line, the client's own press included.
  acceptedHow: varchar("accepted_how", { length: 10 }).$type<AcceptedByHandWay>(),
  acceptedOn: date("accepted_on"),
}, (table) => [
  index("proposal_status_history_proposal_idx").on(table.proposalId),
]);

// ---------------------------------------------------------------------------
// 22d. proposal_share_tokens / proposal_comments.
//
// `proposal_share_tokens` stores a SHA-256 hash of the bearer token, never the
// token itself. The client URL receives the raw token once when staff generate
// a link. Public reads resolve through the hash and return a client-safe shape.
// ---------------------------------------------------------------------------

export const proposalShareTokens = pgTable("proposal_share_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  proposalId: uuid("proposal_id").notNull().references(() => proposals.id, { onDelete: "cascade" }),
  tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
  tokenPrefix: varchar("token_prefix", { length: 16 }).notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
  // Migration 0100: the first visit and the visits since (an opening at least
  // PROPOSAL_VIEW_VISIT_GAP_MINUTES after the last). Both NULL for a link
  // opened before counting began: its first visit is not known.
  firstViewedAt: timestamp("first_viewed_at", { withTimezone: true }),
  viewCount: integer("view_count").default(0),
}, (table) => [
  index("proposal_share_tokens_proposal_idx").on(table.proposalId),
  index("proposal_share_tokens_hash_idx").on(table.tokenHash),
  check(
    "proposal_share_tokens_views_known",
    sql`(${table.viewCount} IS NULL AND ${table.firstViewedAt} IS NULL) OR (${table.viewCount} = 0 AND ${table.firstViewedAt} IS NULL) OR (${table.viewCount} > 0 AND ${table.firstViewedAt} IS NOT NULL)`,
  ),
]);

export const proposalComments = pgTable("proposal_comments", {
  id: uuid("id").primaryKey().defaultRandom(),
  proposalId: uuid("proposal_id").notNull().references(() => proposals.id, { onDelete: "cascade" }),
  shareTokenId: uuid("share_token_id").references(() => proposalShareTokens.id, { onDelete: "set null" }),
  kind: varchar("kind", { length: 30 }).notNull().default("comment"),
  authorName: varchar("author_name", { length: 200 }),
  authorEmail: varchar("author_email", { length: 255 }),
  body: text("body").notNull(),
  isClientVisible: boolean("is_client_visible").notNull().default(true),
  // Who wrote it, named on every write (0084). Never read from the link: a
  // deleted link sets share_token_id to null, and the client's words would
  // read as the venue team's.
  authorType: varchar("author_type", { length: 10 }).$type<ProposalCommentAuthorType>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("proposal_comments_proposal_created_idx").on(table.proposalId, table.createdAt),
  index("proposal_comments_share_token_idx").on(table.shareTokenId),
  check("proposal_comments_author_type_check", sql`${table.authorType} IN ('client', 'staff')`),
  check("proposal_comments_staff_without_link", sql`${table.authorType} = 'client' OR ${table.shareTokenId} IS NULL`),
]);

// ---------------------------------------------------------------------------
// proposal_templates — a venue's proposal words and quote lines, kept by room
// (or any room) and occasion (or any occasion) so the next proposal starts
// from them (T-635, roadmap X1; migration 0085).
//
// A template holds no price: a price-list line is a reference priced from the
// live list each time it is used, and a typed line asks for its price. The
// lines are unknown here on purpose: the API validates them on every write
// and read, and a stored row that no longer parses is listed as unreadable.
// Removed templates are kept so Remove can be undone; one live template per
// name at a venue, whatever its case.
// ---------------------------------------------------------------------------

export const proposalTemplates = pgTable("proposal_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  spaceId: uuid("space_id"),
  occasion: varchar("occasion", { length: 100 }),
  name: varchar("name", { length: 120 }).notNull(),
  message: text("message").notNull().default(""),
  lines: jsonb("lines").$type<unknown>().notNull().default(sql`'[]'::jsonb`),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  deletedBy: uuid("deleted_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  foreignKey({ columns: [table.spaceId, table.venueId], foreignColumns: [spaces.id, spaces.venueId], name: "proposal_templates_space_venue_fk" }),
  check("proposal_templates_name_shape", sql`${table.name} = btrim(${table.name}) AND ${table.name} <> ''`),
  check("proposal_templates_occasion_shape", sql`${table.occasion} IS NULL OR (${table.occasion} = lower(btrim(${table.occasion})) AND ${table.occasion} <> '')`),
  check("proposal_templates_message_length", sql`char_length(${table.message}) <= 4000`),
  check("proposal_templates_lines_shape", sql`CASE WHEN jsonb_typeof(${table.lines}) = 'array' THEN jsonb_array_length(${table.lines}) <= 40 ELSE false END`),
  check("proposal_templates_not_empty", sql`${table.message} <> '' OR CASE WHEN jsonb_typeof(${table.lines}) = 'array' THEN jsonb_array_length(${table.lines}) > 0 ELSE false END`),
  check("proposal_templates_removal", sql`${table.deletedBy} IS NULL OR ${table.deletedAt} IS NOT NULL`),
  uniqueIndex("proposal_templates_live_name")
    .on(table.venueId, sql`lower(${table.name})`)
    .where(sql`${table.deletedAt} IS NULL`),
]);

// ---------------------------------------------------------------------------
// 23. quotes — priced component of a proposal (T-427 phase 1).
//
// Money is integer minor units (pence) ONLY — the services/money.ts exact
// arithmetic contract. No floating-point money columns. A replaced quote is
// marked `superseded` and points at its successor via superseded_by_quote_id
// (coherence CHECK in migration 0026). Venue-scoped, soft-deleted.
// ---------------------------------------------------------------------------

export const quotes = pgTable("quotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  opportunityId: uuid("opportunity_id").references(() => opportunities.id, { onDelete: "set null" }),
  proposalId: uuid("proposal_id").references(() => proposals.id, { onDelete: "set null" }),
  enquiryId: uuid("enquiry_id").references(() => enquiries.id, { onDelete: "set null" }),
  spaceId: uuid("space_id").references(() => spaces.id, { onDelete: "set null" }),
  name: varchar("name", { length: 200 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("draft"),
  currency: varchar("currency", { length: 3 }).notNull().default("GBP"),
  subtotalMinor: integer("subtotal_minor").notNull().default(0),
  totalMinor: integer("total_minor").notNull().default(0),
  /** How its lines are written (VAT_BASES) and what of its total is VAT: both, or neither where it says nothing of VAT. */
  vatBasis: varchar("vat_basis", { length: 20 }),
  vatMinor: integer("vat_minor"),
  validUntil: date("valid_until"),
  supersededByQuoteId: uuid("superseded_by_quote_id").references((): AnyPgColumn => quotes.id, { onDelete: "set null" }),
  notes: text("notes"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
}, (table) => [
  index("quotes_venue_status_idx").on(table.venueId, table.status),
  index("quotes_opportunity_idx").on(table.opportunityId),
  index("quotes_proposal_idx").on(table.proposalId),
  // The undeleted quotes by enquiry: the join of old records' test of a worked enquiry (migration *_event_made_for).
  index("quotes_enquiry_idx").on(table.enquiryId).where(sql`${table.deletedAt} IS NULL`),
]);

// ---------------------------------------------------------------------------
// 23b. quote_line_items — exact-money line rows.
//
// quantity is an integer so unit × quantity is exact in minor units;
// line_total_minor = unit_amount_minor * quantity is CHECK-enforced in
// migration 0026 (no hidden rounding can be persisted). pricing_rule_id is
// optional provenance back to the pricing engine rule that produced the line.
// ---------------------------------------------------------------------------

export const quoteLineItems = pgTable("quote_line_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  quoteId: uuid("quote_id").notNull().references(() => quotes.id, { onDelete: "cascade" }),
  pricingRuleId: uuid("pricing_rule_id").references(() => pricingRules.id, { onDelete: "set null" }),
  description: text("description").notNull(),
  quantity: integer("quantity").notNull().default(1),
  unitAmountMinor: integer("unit_amount_minor").notNull(),
  lineTotalMinor: integer("line_total_minor").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  /** The line's VAT as it was on the day, the rate in hundredths of a percent: all three, or none. */
  vatTreatment: varchar("vat_treatment", { length: 20 }),
  vatRateBp: integer("vat_rate_bp"),
  vatMinor: integer("vat_minor"),
}, (table) => [
  index("quote_line_items_quote_idx").on(table.quoteId, table.sortOrder),
]);

// ---------------------------------------------------------------------------
// 23c. package_selections — commercial package rows surfaced in proposals.
// ---------------------------------------------------------------------------

export const packageSelections = pgTable("package_selections", {
  id: uuid("id").primaryKey().defaultRandom(),
  opportunityId: uuid("opportunity_id").references(() => opportunities.id, { onDelete: "set null" }),
  proposalId: uuid("proposal_id").references(() => proposals.id, { onDelete: "set null" }),
  quoteId: uuid("quote_id").references(() => quotes.id, { onDelete: "set null" }),
  packageKey: varchar("package_key", { length: 120 }).notNull(),
  label: varchar("label", { length: 200 }).notNull(),
  quantity: integer("quantity").notNull().default(1),
  unitAmountMinor: integer("unit_amount_minor").notNull().default(0),
  totalMinor: integer("total_minor").notNull().default(0),
  status: varchar("status", { length: 30 }).notNull().default("draft"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("package_selections_opportunity_idx").on(table.opportunityId),
  index("package_selections_proposal_idx").on(table.proposalId),
  index("package_selections_quote_idx").on(table.quoteId),
]);

// ---------------------------------------------------------------------------
// 23c-ii. Deposits and the contract's signature (Plan 19 L5; migration 0104).
//
// A deposit request is figured from the accepted proposal version, named by
// number and content hash; each Stripe Checkout Session opened for it is a
// deposit_payments row holding the facts Stripe reported, from which its
// state is derived (@omnitwin/types deposits.ts). `livemode` is CHECKed false:
// this lane takes no real money. Contract versions and signatures are
// immutable (a trigger refuses UPDATE, DELETE and TRUNCATE); actors in them
// are ids without keys and labels, so no account change rewrites them. The
// CHECK constraints live in the migration.
// ---------------------------------------------------------------------------

export const proposalDepositRequests = pgTable("proposal_deposit_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  proposalId: uuid("proposal_id").notNull(),
  eventId: uuid("event_id"),
  proposalVersion: integer("proposal_version").notNull(),
  proposalVersionHash: varchar("proposal_version_hash", { length: 64 }).notNull(),
  basis: varchar("basis", { length: 10 }).$type<"amount" | "percent">().notNull(),
  percentBasisPoints: integer("percent_basis_points"),
  quoteTotalMinor: integer("quote_total_minor").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  requestedBy: uuid("requested_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  cancelledBy: uuid("cancelled_by").references(() => users.id, { onDelete: "set null" }),
}, (table) => [
  foreignKey({ columns: [table.proposalId, table.venueId], foreignColumns: [proposals.id, proposals.venueId], name: "proposal_deposit_requests_proposal_venue_fk" }),
  foreignKey({ columns: [table.eventId, table.venueId], foreignColumns: [events.id, events.venueId], name: "proposal_deposit_requests_event_venue_fk" }),
  unique("proposal_deposit_requests_id_venue_unique").on(table.id, table.venueId),
  uniqueIndex("proposal_deposit_requests_one_in_force").on(table.proposalId).where(sql`${table.cancelledAt} IS NULL`),
  index("proposal_deposit_requests_proposal_idx").on(table.proposalId, table.createdAt),
  index("proposal_deposit_requests_event_idx").on(table.eventId).where(sql`${table.eventId} IS NOT NULL`),
  uniqueIndex("proposal_deposit_requests_id_proposal_venue_idx").on(table.id, table.proposalId, table.venueId),
]);

export const depositPayments = pgTable("deposit_payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull(),
  depositRequestId: uuid("deposit_request_id").notNull(),
  stripeCheckoutSessionId: text("stripe_checkout_session_id").notNull(),
  stripePaymentIntentId: text("stripe_payment_intent_id"),
  checkoutUrl: text("checkout_url").notNull(),
  sessionExpiresAt: timestamp("session_expires_at", { withTimezone: true }).notNull(),
  livemode: boolean("livemode").notNull().default(false),
  amountMinor: integer("amount_minor").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  amountReceivedMinor: integer("amount_received_minor"),
  currencyReceived: varchar("currency_received", { length: 3 }),
  amountRefundedMinor: integer("amount_refunded_minor").notNull().default(0),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  processingAt: timestamp("processing_at", { withTimezone: true }),
  declinedAt: timestamp("declined_at", { withTimezone: true }),
  failureMessage: varchar("failure_message", { length: 500 }),
  failedAt: timestamp("failed_at", { withTimezone: true }),
  expiredAt: timestamp("expired_at", { withTimezone: true }),
  lastEventAt: timestamp("last_event_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({ columns: [table.depositRequestId, table.venueId], foreignColumns: [proposalDepositRequests.id, proposalDepositRequests.venueId], name: "deposit_payments_request_venue_fk" }),
  unique("deposit_payments_session_unique").on(table.stripeCheckoutSessionId),
  unique("deposit_payments_payment_intent_unique").on(table.stripePaymentIntentId),
  index("deposit_payments_request_idx").on(table.depositRequestId, table.createdAt),
]);

/**
 * What the venue's own people wrote down of money taken by bank, card, cash
 * or cheque, and of money given back (T-943). Append-only: triggers refuse
 * every delete and truncate, and every update but the one that takes the free
 * words out. A mistake is taken back by a `reversal` row, which one key holds
 * to the same venue, proposal, kind, amount and currency as the row it names,
 * once per row. The CHECKs and the triggers live in the migration.
 */
export const payments = pgTable("payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  proposalId: uuid("proposal_id").notNull(),
  kind: varchar("kind", { length: 20 }).$type<PaymentDirection | "reversal">().notNull(),
  amountMinor: integer("amount_minor").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  method: varchar("method", { length: 20 }).$type<PaymentMethod>(),
  paidOn: date("paid_on"),
  depositRequestId: uuid("deposit_request_id"),
  reference: varchar("reference", { length: 140 }),
  note: varchar("note", { length: 500 }),
  wordsRemovedAt: timestamp("words_removed_at", { withTimezone: true }),
  reversesId: uuid("reverses_id"),
  reversesKind: varchar("reverses_kind", { length: 20 }).$type<PaymentDirection>(),
  reason: varchar("reason", { length: 20 }).$type<PaymentReversalReason>(),
  idempotencyKey: uuid("idempotency_key").notNull(),
  /** An id without a key, as a contract's writer is. */
  recordedBy: uuid("recorded_by").notNull(),
  /** The clock at the write, not at the transaction's start: the rows' order is the order they were let through. */
  recordedAt: timestamp("recorded_at", { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
}, (table) => [
  foreignKey({ columns: [table.proposalId, table.venueId], foreignColumns: [proposals.id, proposals.venueId], name: "payments_proposal_venue_fk" }),
  foreignKey({ columns: [table.depositRequestId, table.proposalId, table.venueId], foreignColumns: [proposalDepositRequests.id, proposalDepositRequests.proposalId, proposalDepositRequests.venueId], name: "payments_deposit_request_fk" }),
  unique("payments_reversal_target_unique").on(table.id, table.venueId, table.proposalId, table.kind, table.amountMinor, table.currency),
  foreignKey({
    columns: [table.reversesId, table.venueId, table.proposalId, table.reversesKind, table.amountMinor, table.currency],
    foreignColumns: [table.id, table.venueId, table.proposalId, table.kind, table.amountMinor, table.currency],
    name: "payments_reverses_fk",
  }),
  unique("payments_reversed_once").on(table.reversesId),
  unique("payments_one_press").on(table.venueId, table.idempotencyKey),
  index("payments_proposal_idx").on(table.proposalId, table.recordedAt),
  index("payments_deposit_request_idx").on(table.depositRequestId).where(sql`${table.depositRequestId} IS NOT NULL`),
]);

export const proposalContractVersions = pgTable("proposal_contract_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  proposalId: uuid("proposal_id").notNull(),
  version: integer("version").notNull(),
  proposalVersion: integer("proposal_version").notNull(),
  proposalVersionHash: varchar("proposal_version_hash", { length: 64 }).notNull(),
  document: jsonb("document").$type<unknown>().notNull(),
  documentHash: varchar("document_hash", { length: 64 }).notNull(),
  createdBy: uuid("created_by"),
  createdByLabel: varchar("created_by_label", { length: 255 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({ columns: [table.proposalId, table.venueId], foreignColumns: [proposals.id, proposals.venueId], name: "proposal_contract_versions_proposal_venue_fk" }),
  unique("proposal_contract_versions_proposal_version_unique").on(table.proposalId, table.version),
  unique("proposal_contract_versions_id_hash_unique").on(table.id, table.documentHash),
  unique("proposal_contract_versions_id_venue_unique").on(table.id, table.venueId),
]);

/**
 * A signature on one contract version: the client's own, given on their link,
 * or one the venue wrote down (given: "recorded", migration 0128), which has
 * the way, the day, who recorded it and the press that did, and neither an
 * email address nor words agreed to. Never changed or removed.
 *
 * Only services/contract-signatures.ts reads this table: a recorded signature
 * can be taken back, and whoever asked the table alone would call it signed.
 *
 * At most one stands on a version. The first of a version follows none; every
 * other names, in `followsId`, the one taken back before it, by a key to the
 * row that took it back (declared in the migration alone: the two tables name
 * each other). The CHECKs live there too.
 */
export const proposalContractSignatures = pgTable("proposal_contract_signatures", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull(),
  contractVersionId: uuid("contract_version_id").notNull(),
  documentHash: varchar("document_hash", { length: 64 }).notNull(),
  signerName: varchar("signer_name", { length: 200 }).notNull(),
  signerEmail: varchar("signer_email", { length: 255 }),
  consentStatement: text("consent_statement"),
  userAgent: varchar("user_agent", { length: 512 }),
  shareTokenId: uuid("share_token_id"),
  shareTokenPrefix: varchar("share_token_prefix", { length: 16 }),
  /** When the client pressed Sign, or when the venue wrote the signature down. */
  signedAt: timestamp("signed_at", { withTimezone: true }).defaultNow().notNull(),
  given: varchar("given", { length: 10 }).$type<"link" | "recorded">().default("link").notNull(),
  how: varchar("how", { length: 10 }).$type<SignedByHandWay>(),
  signedOn: date("signed_on"),
  /** An id without a key, as a contract's writer is. */
  recordedBy: uuid("recorded_by"),
  idempotencyKey: uuid("idempotency_key"),
  followsId: uuid("follows_id"),
}, (table) => [
  foreignKey({ columns: [table.contractVersionId, table.documentHash], foreignColumns: [proposalContractVersions.id, proposalContractVersions.documentHash], name: "proposal_contract_signatures_version_hash_fk" }),
  foreignKey({ columns: [table.contractVersionId, table.venueId], foreignColumns: [proposalContractVersions.id, proposalContractVersions.venueId], name: "proposal_contract_signatures_version_venue_fk" }),
  unique("proposal_contract_signatures_one_press").on(table.venueId, table.idempotencyKey),
  unique("proposal_contract_signatures_withdrawal_target").on(table.id, table.contractVersionId, table.venueId, table.given),
  uniqueIndex("proposal_contract_signatures_first_of_version").on(table.contractVersionId).where(sql`${table.followsId} IS NULL`),
  uniqueIndex("proposal_contract_signatures_one_after").on(table.followsId).where(sql`${table.followsId} IS NOT NULL`),
  // It comes after a signature that was taken back, never after one that stands.
  foreignKey({ columns: [table.followsId, table.contractVersionId], foreignColumns: takenBack(), name: "proposal_contract_signatures_follows_fk" }),
]);

/** Typed by itself: the signatures and the withdrawals name each other. */
function takenBack(): [AnyPgColumn, AnyPgColumn] {
  return [proposalContractSignatureWithdrawals.signatureId, proposalContractSignatureWithdrawals.contractVersionId];
}

/**
 * A recorded signature taken back, once, with the reason (migration 0128). A
 * client's own signature never can be: `given` is always "recorded", and one
 * key holds it to the signature's. Never changed but for its note, which can
 * be taken out, and never removed; the triggers live in the migration.
 */
export const proposalContractSignatureWithdrawals = pgTable("proposal_contract_signature_withdrawals", {
  signatureId: uuid("signature_id").primaryKey(),
  contractVersionId: uuid("contract_version_id").notNull(),
  venueId: uuid("venue_id").notNull(),
  given: varchar("given", { length: 10 }).$type<"recorded">().default("recorded").notNull(),
  reason: varchar("reason", { length: 20 }).$type<SignatureWithdrawalReason>().notNull(),
  note: varchar("note", { length: 500 }),
  wordsRemovedAt: timestamp("words_removed_at", { withTimezone: true }),
  recordedBy: uuid("recorded_by").notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
  idempotencyKey: uuid("idempotency_key").notNull(),
}, (table) => [
  foreignKey({
    columns: [table.signatureId, table.contractVersionId, table.venueId, table.given],
    foreignColumns: [proposalContractSignatures.id, proposalContractSignatures.contractVersionId, proposalContractSignatures.venueId, proposalContractSignatures.given],
    name: "proposal_contract_signature_withdrawals_signature_fk",
  }),
  unique("proposal_contract_signature_withdrawals_followed").on(table.signatureId, table.contractVersionId),
  unique("proposal_contract_signature_withdrawals_one_press").on(table.venueId, table.idempotencyKey),
]);

/**
 * The free words written beside a recorded signature (migration 0128), in a
 * row of their own: the signature is never changed, and words that name
 * somebody have to be able to go. No row where nothing was written.
 */
export const proposalContractSignatureNotes = pgTable("proposal_contract_signature_notes", {
  signatureId: uuid("signature_id").primaryKey(),
  contractVersionId: uuid("contract_version_id").notNull(),
  venueId: uuid("venue_id").notNull(),
  given: varchar("given", { length: 10 }).$type<"recorded">().default("recorded").notNull(),
  note: varchar("note", { length: 500 }),
  wordsRemovedAt: timestamp("words_removed_at", { withTimezone: true }),
}, (table) => [
  foreignKey({
    columns: [table.signatureId, table.contractVersionId, table.venueId, table.given],
    foreignColumns: [proposalContractSignatures.id, proposalContractSignatures.contractVersionId, proposalContractSignatures.venueId, proposalContractSignatures.given],
    name: "proposal_contract_signature_notes_signature_fk",
  }),
]);

/**
 * The venue's own terms, kept once: every agreement that prepares itself when
 * a client accepts takes them (migration 0128). Null terms: the venue keeps
 * none, and none prepares itself. `revision` goes up with each save.
 */
export const venueContractTerms = pgTable("venue_contract_terms", {
  venueId: uuid("venue_id").primaryKey().references(() => venues.id),
  terms: text("terms"),
  revision: integer("revision").notNull().default(1),
  /** An id without a key, as a contract's writer is. */
  updatedBy: uuid("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Who the venue is on paper, and how its prices stand with VAT (T-1162;
 * migration *_venue_billing), kept once. A null basis is a venue that has not
 * said, which is not "not registered". `revision` goes up with each save. The
 * CHECKs that keep a registered venue's answers whole live in the migration.
 */
export const venueBillingDetails = pgTable("venue_billing_details", {
  venueId: uuid("venue_id").primaryKey().references(() => venues.id, { onDelete: "cascade" }),
  legalName: varchar("legal_name", { length: 200 }),
  billingAddress: varchar("billing_address", { length: 500 }),
  companyNumber: varchar("company_number", { length: 20 }),
  billContact: varchar("bill_contact", { length: 200 }),
  vatBasis: varchar("vat_basis", { length: 20 }),
  vatNumber: varchar("vat_number", { length: 14 }),
  usualVatTreatment: varchar("usual_vat_treatment", { length: 20 }),
  wholeBookingOccasions: text("whole_booking_occasions").array().notNull().default(sql`'{}'`),
  /** When a stated basis last became another; null after the first statement. */
  vatBasisChangedAt: timestamp("vat_basis_changed_at", { withTimezone: true }),
  revision: integer("revision").notNull().default(1),
  /** An id without a key, as the terms' is. */
  updatedBy: uuid("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// 23d. event-plan lifecycle — cross-role change feed and notifications.
//
// These rows connect client proposal activity, planner edits, ops handoff
// changes, and event-day acknowledgement state. They are planning operations
// records only and do not imply safety, legal, accessibility, or occupancy
// approval.
// ---------------------------------------------------------------------------

export const eventPlanChanges = pgTable("event_plan_changes", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  configurationId: uuid("configuration_id").references(() => configurations.id, { onDelete: "set null" }),
  proposalId: uuid("proposal_id").references(() => proposals.id, { onDelete: "set null" }),
  handoffPackId: uuid("handoff_pack_id").references(() => handoffPacks.id, { onDelete: "set null" }),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  actorRole: varchar("actor_role", { length: 30 }).$type<EventPlanAudienceRole>().notNull(),
  actorLabel: varchar("actor_label", { length: 160 }).notNull(),
  sourceKind: varchar("source_kind", { length: 40 }).$type<EventPlanSourceKind>().notNull(),
  sourceId: varchar("source_id", { length: 160 }).notNull(),
  title: varchar("title", { length: 180 }).notNull(),
  summary: text("summary").notNull(),
  beforeSummary: text("before_summary"),
  afterSummary: text("after_summary"),
  affectedSurfaces: jsonb("affected_surfaces").$type<EventPlanChangeSurface[]>().notNull(),
  audienceRoles: jsonb("audience_roles").$type<EventPlanAudienceRole[]>().notNull(),
  riskLevel: varchar("risk_level", { length: 20 }).$type<EventPlanRiskLevel>().notNull().default("attention"),
  requiresHallkeeperAcknowledgement: boolean("requires_hallkeeper_acknowledgement").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  // A Diary move's places (services/booking-move-feed.ts; migration
  // floor_change_move_places), kept as data so the next move is compared by
  // room id and instant, never by reading the words back: where the floor last
  // knew the booking (before the first move nobody has acknowledged), where
  // this move put it, the run of unacknowledged moves it belongs to, and
  // whether the floor was told of it (a move into the past is kept, told to no
  // one, so the next move is compared with the place the floor last knew).
  // NULL together on every other change. The rooms carry no key: the record
  // stays true if a room is later removed.
  moveKnownSpaceId: uuid("move_known_space_id"),
  moveKnownStartsAt: timestamp("move_known_starts_at", { withTimezone: true }),
  moveKnownEndsAt: timestamp("move_known_ends_at", { withTimezone: true }),
  moveToSpaceId: uuid("move_to_space_id"),
  moveToStartsAt: timestamp("move_to_starts_at", { withTimezone: true }),
  moveToEndsAt: timestamp("move_to_ends_at", { withTimezone: true }),
  moveChainId: uuid("move_chain_id"),
  moveTold: boolean("move_told"),
}, (table) => [
  index("event_plan_changes_event_created_idx").on(table.eventId, table.createdAt),
  index("event_plan_changes_venue_created_idx").on(table.venueId, table.createdAt),
  index("event_plan_changes_config_idx").on(table.configurationId),
  index("event_plan_changes_proposal_idx").on(table.proposalId),
  index("event_plan_changes_handoff_idx").on(table.handoffPackId),
  index("event_plan_changes_booking_move_idx").on(table.sourceId, table.createdAt).where(sql`${table.moveChainId} IS NOT NULL`),
  check("event_plan_changes_booking_move_places", sql`num_nonnulls(${table.moveKnownSpaceId}, ${table.moveKnownStartsAt}, ${table.moveKnownEndsAt}, ${table.moveToSpaceId}, ${table.moveToStartsAt}, ${table.moveToEndsAt}, ${table.moveChainId}, ${table.moveTold}) = 0 OR (num_nulls(${table.moveKnownSpaceId}, ${table.moveKnownStartsAt}, ${table.moveKnownEndsAt}, ${table.moveToSpaceId}, ${table.moveToStartsAt}, ${table.moveToEndsAt}, ${table.moveChainId}, ${table.moveTold}) = 0 AND ${table.moveKnownEndsAt} > ${table.moveKnownStartsAt} AND ${table.moveToEndsAt} > ${table.moveToStartsAt} AND ${table.sourceKind} = 'event')`),
]);

export const eventPlanNotifications = pgTable("event_plan_notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  changeId: uuid("change_id").references(() => eventPlanChanges.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").references(() => events.id, { onDelete: "cascade" }),
  venueId: uuid("venue_id").references(() => venues.id, { onDelete: "cascade" }),
  audienceRole: varchar("audience_role", { length: 30 }).$type<EventPlanAudienceRole>().notNull(),
  recipientUserId: uuid("recipient_user_id").references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 180 }).notNull(),
  body: text("body").notNull(),
  severity: varchar("severity", { length: 20 }).$type<EventPlanNotificationSeverity>().notNull().default("attention"),
  actionPath: varchar("action_path", { length: 500 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("event_plan_notifications_change_idx").on(table.changeId),
  index("event_plan_notifications_venue_role_created_idx").on(table.venueId, table.audienceRole, table.createdAt),
  index("event_plan_notifications_recipient_created_idx").on(table.recipientUserId, table.createdAt),
]);

export const eventPlanNotificationReads = pgTable("event_plan_notification_reads", {
  id: uuid("id").primaryKey().defaultRandom(),
  notificationId: uuid("notification_id").notNull().references(() => eventPlanNotifications.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  readAt: timestamp("read_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("event_plan_notification_reads_unique").on(table.notificationId, table.userId),
  index("event_plan_notification_reads_user_idx").on(table.userId),
]);

export const eventPlanChangeAcknowledgements = pgTable("event_plan_change_acknowledgements", {
  id: uuid("id").primaryKey().defaultRandom(),
  changeId: uuid("change_id").notNull().references(() => eventPlanChanges.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  acknowledgedBy: uuid("acknowledged_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  acknowledgedByRole: varchar("acknowledged_by_role", { length: 30 }).$type<EventPlanAudienceRole>().notNull(),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("event_plan_change_ack_user_unique").on(table.changeId, table.acknowledgedBy),
  index("event_plan_change_ack_event_idx").on(table.eventId, table.createdAt),
]);

// ---------------------------------------------------------------------------
// 24. revenue analytics — commercial planning insight.
//
// Money is exact integer minor units. Comfort constraints and review gates are
// persisted alongside scenarios so commercial dashboards cannot hide planning
// limitations or review bottlenecks.
// ---------------------------------------------------------------------------

export const revenueScenarios = pgTable("revenue_scenarios", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
  configurationId: uuid("configuration_id").references(() => configurations.id, { onDelete: "set null" }),
  quoteId: uuid("quote_id").references(() => quotes.id, { onDelete: "set null" }),
  name: varchar("name", { length: 500 }).notNull(),
  scenarioKind: varchar("scenario_kind", { length: 40 }).notNull().default("manual"),
  status: varchar("status", { length: 20 }).notNull().default("draft"),
  currency: varchar("currency", { length: 3 }).notNull().default("GBP"),
  plannedGuestCount: integer("planned_guest_count").notNull().default(0),
  estimatedRevenueMinor: integer("estimated_revenue_minor").notNull().default(0),
  estimatedCostMinor: integer("estimated_cost_minor").notNull().default(0),
  estimatedMarginMinor: integer("estimated_margin_minor").notNull().default(0),
  comfortStatus: varchar("comfort_status", { length: 30 }).notNull().default("not_checked"),
  reviewGateCount: integer("review_gate_count").notNull().default(0),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("revenue_scenarios_venue_status_idx").on(table.venueId, table.status),
  index("revenue_scenarios_event_idx").on(table.eventId),
  index("revenue_scenarios_quote_idx").on(table.quoteId),
]);

export const pricingAssumptions = pgTable("pricing_assumptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  revenueScenarioId: uuid("revenue_scenario_id").notNull().references(() => revenueScenarios.id, { onDelete: "cascade" }),
  key: varchar("key", { length: 120 }).notNull(),
  label: varchar("label", { length: 500 }).notNull(),
  valueMinor: integer("value_minor"),
  valueNumber: numeric("value_number", { precision: 14, scale: 4 }),
  valueText: varchar("value_text", { length: 500 }),
  source: varchar("source", { length: 500 }).notNull(),
  payload: jsonb("payload").$type<PricingAssumptionInput>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("pricing_assumptions_scenario_idx").on(table.revenueScenarioId),
]);

export const comfortConstraints = pgTable("comfort_constraints", {
  id: uuid("id").primaryKey().defaultRandom(),
  revenueScenarioId: uuid("revenue_scenario_id").notNull().references(() => revenueScenarios.id, { onDelete: "cascade" }),
  constraintType: varchar("constraint_type", { length: 40 }).notNull(),
  label: varchar("label", { length: 500 }).notNull(),
  threshold: numeric("threshold", { precision: 14, scale: 4 }),
  actualValue: numeric("actual_value", { precision: 14, scale: 4 }),
  status: varchar("status", { length: 30 }).notNull(),
  reviewRequired: boolean("review_required").notNull().default(false),
  note: varchar("note", { length: 500 }),
  payload: jsonb("payload").$type<ComfortConstraintInput>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("comfort_constraints_scenario_status_idx").on(table.revenueScenarioId, table.status),
]);

export const scenarioComparisons = pgTable("scenario_comparisons", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
  leftScenarioId: uuid("left_scenario_id").notNull().references(() => revenueScenarios.id, { onDelete: "cascade" }),
  rightScenarioId: uuid("right_scenario_id").notNull().references(() => revenueScenarios.id, { onDelete: "cascade" }),
  currency: varchar("currency", { length: 3 }).notNull().default("GBP"),
  revenueDeltaMinor: integer("revenue_delta_minor").notNull().default(0),
  marginDeltaMinor: integer("margin_delta_minor").notNull().default(0),
  comfortDeltaLabel: varchar("comfort_delta_label", { length: 500 }).notNull(),
  reviewGateDelta: integer("review_gate_delta").notNull().default(0),
  recommendationStatus: varchar("recommendation_status", { length: 30 }).notNull().default("not_checked"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("scenario_comparisons_venue_idx").on(table.venueId, table.createdAt),
  index("scenario_comparisons_event_idx").on(table.eventId),
]);

export const analyticsSnapshots = pgTable("analytics_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  snapshotType: varchar("snapshot_type", { length: 40 }).notNull(),
  payload: jsonb("payload").$type<AnalyticsSnapshotPayload>().notNull(),
  generatedAt: timestamp("generated_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("analytics_snapshots_venue_type_idx").on(table.venueId, table.snapshotType, table.createdAt),
]);

// ---------------------------------------------------------------------------
// 25. integration layer — guarded external-system metadata.
//
// These records deliberately store credential references, not credential
// values. Live external calls are out of scope for v0; routes expose redacted
// connection state, safe website embeds, managed email-template metadata, and
// webhook signing stubs.
// ---------------------------------------------------------------------------

export const integrationConnections = pgTable("integration_connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  provider: varchar("provider", { length: 40 }).notNull(),
  label: varchar("label", { length: 500 }).notNull(),
  status: varchar("status", { length: 30 }).notNull().default("pending_setup"),
  credentialMode: varchar("credential_mode", { length: 30 }).notNull().default("not_configured"),
  credentialRef: varchar("credential_ref", { length: 200 }),
  config: jsonb("config").$type<IntegrationConfig>().notNull().default({}),
  healthStatus: varchar("health_status", { length: 500 }).notNull().default("Not connected"),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("integration_connections_venue_provider_idx").on(table.venueId, table.provider),
  index("integration_connections_venue_status_idx").on(table.venueId, table.status),
]);

export const webhookEndpoints = pgTable("webhook_endpoints", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  integrationConnectionId: uuid("integration_connection_id").references(() => integrationConnections.id, { onDelete: "set null" }),
  label: varchar("label", { length: 500 }).notNull(),
  url: text("url").notNull(),
  eventTypes: jsonb("event_types").$type<string[]>().notNull(),
  status: varchar("status", { length: 30 }).notNull().default("test_only"),
  signingSecretRef: varchar("signing_secret_ref", { length: 200 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("webhook_endpoints_venue_status_idx").on(table.venueId, table.status),
  index("webhook_endpoints_connection_idx").on(table.integrationConnectionId),
]);

export const externalCalendarLinks = pgTable("external_calendar_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  integrationConnectionId: uuid("integration_connection_id").references(() => integrationConnections.id, { onDelete: "set null" }),
  calendarLabel: varchar("calendar_label", { length: 500 }).notNull(),
  externalCalendarId: varchar("external_calendar_id", { length: 240 }).notNull(),
  syncDirection: varchar("sync_direction", { length: 30 }).notNull().default("read_only"),
  status: varchar("status", { length: 30 }).notNull().default("pending_setup"),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("external_calendar_links_venue_idx").on(table.venueId, table.status),
  index("external_calendar_links_connection_idx").on(table.integrationConnectionId),
]);

export const websiteEmbedConfigs = pgTable("website_embed_configs", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  roomId: uuid("room_id").references(() => spaces.id, { onDelete: "set null" }),
  embedKey: varchar("embed_key", { length: 80 }).notNull().unique(),
  venueName: varchar("venue_name", { length: 500 }).notNull(),
  roomName: varchar("room_name", { length: 500 }),
  ctaLabel: varchar("cta_label", { length: 500 }).notNull(),
  ctaUrl: text("cta_url").notNull(),
  safeMode: boolean("safe_mode").notNull().default(true),
  analyticsMode: varchar("analytics_mode", { length: 20 }).notNull().default("stub"),
  status: varchar("status", { length: 20 }).notNull().default("draft"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("website_embed_configs_venue_status_idx").on(table.venueId, table.status),
  index("website_embed_configs_room_idx").on(table.roomId),
]);

export const emailTemplates = pgTable("email_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").references(() => venues.id, { onDelete: "set null" }),
  templateKey: varchar("template_key", { length: 120 }).notNull(),
  label: varchar("label", { length: 500 }).notNull(),
  subjectTemplate: varchar("subject_template", { length: 500 }).notNull(),
  bodyTemplate: text("body_template").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("draft"),
  managedByCode: boolean("managed_by_code").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("email_templates_venue_key_unique").on(table.venueId, table.templateKey),
  index("email_templates_venue_status_idx").on(table.venueId, table.status),
]);

export const integrationEvents = pgTable("integration_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  integrationConnectionId: uuid("integration_connection_id").references(() => integrationConnections.id, { onDelete: "set null" }),
  direction: varchar("direction", { length: 20 }).notNull(),
  eventType: varchar("event_type", { length: 120 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("stubbed"),
  payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
  summary: varchar("summary", { length: 500 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("integration_events_venue_created_idx").on(table.venueId, table.createdAt),
  index("integration_events_connection_idx").on(table.integrationConnectionId),
]);

// ---------------------------------------------------------------------------
// 26. event mission control — authoritative event-day execution and replay.
//
// The compiled handoff remains immutable. Mission phase/task rows are mutable
// read projections guarded by entity revisions; event_mission_events is the
// append-only audit/replay source. Presence rows are advisory and deliberately
// excluded from replay.
// ---------------------------------------------------------------------------

export const eventMissions = pgTable("event_missions", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  handoffPackId: uuid("handoff_pack_id").notNull().references(() => handoffPacks.id),
  sourceSnapshotHash: varchar("source_snapshot_hash", { length: 64 }).notNull(),
  status: varchar("status", { length: 20 }).$type<EventMissionStatus>().notNull().default("live"),
  baseline: jsonb("baseline").$type<EventMissionBaseline>().notNull(),
  baselineHash: varchar("baseline_hash", { length: 64 }).notNull(),
  lastSequence: bigint("last_sequence", { mode: "number" }).notNull().default(0),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("event_missions_id_event_unique").on(table.id, table.eventId),
  unique("event_missions_id_event_handoff_unique").on(table.id, table.eventId, table.handoffPackId),
  index("event_missions_event_created_idx").on(table.eventId, table.createdAt),
  index("event_missions_venue_status_idx").on(table.venueId, table.status),
  uniqueIndex("event_missions_one_live_per_event").on(table.eventId).where(sql`${table.status} = 'live'`),
  foreignKey({
    columns: [table.eventId, table.venueId],
    foreignColumns: [events.id, events.venueId],
    name: "event_missions_event_venue_fk",
  }),
  foreignKey({
    columns: [table.eventId, table.handoffPackId],
    foreignColumns: [handoffPacks.eventId, handoffPacks.id],
    name: "event_missions_event_handoff_fk",
  }),
]);

export const eventMissionPhases = pgTable("event_mission_phases", {
  id: uuid("id").primaryKey().defaultRandom(),
  missionId: uuid("mission_id").notNull().references(() => eventMissions.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  phaseId: uuid("phase_id").notNull().references(() => eventPhases.id),
  name: varchar("name", { length: 100 }).notNull(),
  sortOrder: integer("sort_order").notNull(),
  status: varchar("status", { length: 20 }).$type<EventMissionPhaseStatus>().notNull().default("pending"),
  revision: integer("revision").notNull().default(1),
  actualStartedAt: timestamp("actual_started_at", { withTimezone: true }),
  actualEndedAt: timestamp("actual_ended_at", { withTimezone: true }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("event_mission_phases_mission_phase_unique").on(table.missionId, table.phaseId),
  unique("event_mission_phases_mission_id_unique").on(table.missionId, table.id),
  index("event_mission_phases_mission_order_idx").on(table.missionId, table.sortOrder),
  uniqueIndex("event_mission_phases_one_active").on(table.missionId).where(sql`${table.status} = 'active'`),
  foreignKey({
    columns: [table.missionId, table.eventId],
    foreignColumns: [eventMissions.id, eventMissions.eventId],
    name: "event_mission_phases_mission_event_fk",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.eventId, table.phaseId],
    foreignColumns: [eventPhases.eventId, eventPhases.id],
    name: "event_mission_phases_event_phase_fk",
  }),
]);

export const eventMissionTasks = pgTable("event_mission_tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  missionId: uuid("mission_id").notNull().references(() => eventMissions.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  handoffPackId: uuid("handoff_pack_id").notNull().references(() => handoffPacks.id),
  opsTaskId: uuid("ops_task_id").notNull().references(() => opsTasks.id),
  phaseId: uuid("phase_id").references(() => eventPhases.id, { onDelete: "set null" }),
  kind: varchar("kind", { length: 30 }).$type<EventMissionTask["kind"]>().notNull(),
  title: varchar("title", { length: 240 }).notNull(),
  detail: text("detail").notNull(),
  status: varchar("status", { length: 20 }).$type<EventMissionTask["status"]>().notNull().default("todo"),
  revision: integer("revision").notNull().default(1),
  assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
  assigneeLabel: varchar("assignee_label", { length: 160 }),
  spatialAnchors: jsonb("spatial_anchors").$type<EventMissionSpatialAnchor[]>().notNull().default([]),
  actualStartedAt: timestamp("actual_started_at", { withTimezone: true }),
  actualEndedAt: timestamp("actual_ended_at", { withTimezone: true }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("event_mission_tasks_mission_task_unique").on(table.missionId, table.opsTaskId),
  unique("event_mission_tasks_mission_id_unique").on(table.missionId, table.id),
  index("event_mission_tasks_mission_status_idx").on(table.missionId, table.status),
  index("event_mission_tasks_assignee_idx").on(table.assignedTo),
  foreignKey({
    columns: [table.missionId, table.eventId, table.handoffPackId],
    foreignColumns: [eventMissions.id, eventMissions.eventId, eventMissions.handoffPackId],
    name: "event_mission_tasks_mission_scope_fk",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.handoffPackId, table.opsTaskId],
    foreignColumns: [opsTasks.handoffPackId, opsTasks.id],
    name: "event_mission_tasks_handoff_task_fk",
  }),
  foreignKey({
    columns: [table.eventId, table.phaseId],
    foreignColumns: [eventPhases.eventId, eventPhases.id],
    name: "event_mission_tasks_event_phase_fk",
  }),
]);

export const eventMissionIncidents = pgTable("event_mission_incidents", {
  id: uuid("id").primaryKey().defaultRandom(),
  missionId: uuid("mission_id").notNull().references(() => eventMissions.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  phaseId: uuid("phase_id").references(() => eventPhases.id, { onDelete: "set null" }),
  missionTaskId: uuid("mission_task_id").references(() => eventMissionTasks.id, { onDelete: "set null" }),
  title: varchar("title", { length: 180 }).notNull(),
  detail: text("detail").notNull(),
  status: varchar("status", { length: 20 }).$type<EventMissionIncidentStatus>().notNull().default("open"),
  severity: varchar("severity", { length: 20 }).$type<EventMissionIncidentSeverity>().notNull().default("attention"),
  spatialAnchor: jsonb("spatial_anchor").$type<EventMissionSpatialAnchor | null>(),
  assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
  reportedBy: uuid("reported_by").references(() => users.id, { onDelete: "set null" }),
  revision: integer("revision").notNull().default(1),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("event_mission_incidents_mission_id_unique").on(table.missionId, table.id),
  index("event_mission_incidents_mission_status_idx").on(table.missionId, table.status),
  foreignKey({
    columns: [table.missionId, table.eventId],
    foreignColumns: [eventMissions.id, eventMissions.eventId],
    name: "event_mission_incidents_mission_event_fk",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.missionId, table.missionTaskId],
    foreignColumns: [eventMissionTasks.missionId, eventMissionTasks.id],
    name: "event_mission_incidents_mission_task_fk",
  }),
  foreignKey({
    columns: [table.eventId, table.phaseId],
    foreignColumns: [eventPhases.eventId, eventPhases.id],
    name: "event_mission_incidents_event_phase_fk",
  }),
]);

export const eventMissionEvents = pgTable("event_mission_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  missionId: uuid("mission_id").notNull().references(() => eventMissions.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  sequence: bigint("sequence", { mode: "number" }).notNull(),
  kind: varchar("kind", { length: 40 }).$type<EventMissionEventKind>().notNull(),
  entityType: varchar("entity_type", { length: 30 }).$type<EventMissionEntityType>().notNull(),
  entityId: uuid("entity_id"),
  entityRevision: integer("entity_revision"),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  actorRole: varchar("actor_role", { length: 30 }).$type<EventPlanAudienceRole>().notNull(),
  actorLabel: varchar("actor_label", { length: 160 }).notNull(),
  actorKey: varchar("actor_key", { length: 200 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requiresAcknowledgement: boolean("requires_acknowledgement").notNull().default(false),
  payload: jsonb("payload").$type<EventMissionEventPayload>().notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("event_mission_events_mission_sequence_unique").on(table.missionId, table.sequence),
  unique("event_mission_events_mission_id_unique").on(table.missionId, table.id),
  unique("event_mission_events_idempotency_unique").on(table.missionId, table.actorKey, table.idempotencyKey),
  index("event_mission_events_mission_created_idx").on(table.missionId, table.createdAt),
  index("event_mission_events_entity_idx").on(table.entityType, table.entityId),
  foreignKey({
    columns: [table.missionId, table.eventId],
    foreignColumns: [eventMissions.id, eventMissions.eventId],
    name: "event_mission_events_mission_event_fk",
  }).onDelete("cascade"),
]);

export const eventMissionAcknowledgements = pgTable("event_mission_acknowledgements", {
  id: uuid("id").primaryKey().defaultRandom(),
  missionId: uuid("mission_id").notNull().references(() => eventMissions.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  acknowledgedEventId: uuid("acknowledged_event_id").notNull().references(() => eventMissionEvents.id, { onDelete: "cascade" }),
  acknowledgedBy: uuid("acknowledged_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  acknowledgedByRole: varchar("acknowledged_by_role", { length: 30 }).$type<EventPlanAudienceRole>().notNull(),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("event_mission_ack_event_user_unique").on(table.missionId, table.acknowledgedEventId, table.acknowledgedBy),
  index("event_mission_ack_mission_created_idx").on(table.missionId, table.createdAt),
  foreignKey({
    columns: [table.missionId, table.eventId],
    foreignColumns: [eventMissions.id, eventMissions.eventId],
    name: "event_mission_ack_mission_event_fk",
  }).onDelete("cascade"),
  foreignKey({
    columns: [table.missionId, table.acknowledgedEventId],
    foreignColumns: [eventMissionEvents.missionId, eventMissionEvents.id],
    name: "event_mission_ack_target_fk",
  }).onDelete("cascade"),
]);

export const eventMissionSessions = pgTable("event_mission_sessions", {
  missionId: uuid("mission_id").notNull().references(() => eventMissions.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  displayName: varchar("display_name", { length: 160 }).notNull(),
  role: varchar("role", { length: 30 }).$type<EventPlanAudienceRole>().notNull(),
  activePhaseId: uuid("active_phase_id").references(() => eventPhases.id, { onDelete: "set null" }),
  activeTaskId: uuid("active_task_id").references(() => eventMissionTasks.id, { onDelete: "set null" }),
  view: varchar("view", { length: 20 }).$type<EventMissionPresence["view"]>().notNull().default("board"),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  primaryKey({ columns: [table.missionId, table.sessionId, table.userId] }),
  index("event_mission_sessions_active_idx").on(table.missionId, table.lastSeenAt),
  foreignKey({
    columns: [table.missionId, table.activeTaskId],
    foreignColumns: [eventMissionTasks.missionId, eventMissionTasks.id],
    name: "event_mission_sessions_mission_task_fk",
  }),
]);

// ---------------------------------------------------------------------------
// 27. proof-carrying Event Architect.
//
// Every generated candidate is materialised as a real private draft
// configuration in the same transaction as its canonical snapshot and
// validator run. The browser never supplies frozen geometry, timestamps,
// policy references, or evidence digests.
// ---------------------------------------------------------------------------

export const canonicalLayoutSnapshots = pgTable("canonical_layout_snapshots", {
  id: uuid("id").primaryKey(),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  spaceId: uuid("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
  schemaVersion: varchar("schema_version", { length: 60 }).notNull(),
  snapshotDigest: varchar("snapshot_digest", { length: 64 }).notNull(),
  sourceKind: varchar("source_kind", { length: 40 }).notNull().default("event_architect_candidate"),
  payload: jsonb("payload").$type<CanonicalLayoutSnapshotV0>().notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("canonical_layout_snapshots_config_created_idx").on(table.configurationId, table.createdAt, table.id),
  unique("canonical_layout_snapshots_digest_unique").on(table.snapshotDigest),
  index("canonical_layout_snapshots_venue_created_idx").on(table.venueId, table.createdAt),
  index("canonical_layout_snapshots_space_created_idx").on(table.spaceId, table.createdAt),
]);

export const layoutValidationRuns = pgTable("layout_validation_runs", {
  id: uuid("id").primaryKey(),
  snapshotId: uuid("snapshot_id").notNull().references(() => canonicalLayoutSnapshots.id, { onDelete: "cascade" }),
  snapshotDigest: varchar("snapshot_digest", { length: 64 }).notNull(),
  validatorVersion: varchar("validator_version", { length: 40 }).notNull(),
  validatorDigest: varchar("validator_digest", { length: 64 }).notNull(),
  contextDigest: varchar("context_digest", { length: 64 }).notNull(),
  proofDigest: varchar("proof_digest", { length: 64 }).notNull(),
  payload: jsonb("payload").$type<LayoutValidatorRun>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("layout_validation_runs_snapshot_unique").on(table.snapshotId),
  unique("layout_validation_runs_proof_unique").on(table.proofDigest),
  index("layout_validation_runs_snapshot_digest_idx").on(table.snapshotDigest),
]);

export const eventArchitectRuns = pgTable("event_architect_runs", {
  id: uuid("id").primaryKey(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  spaceId: uuid("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 64 }).notNull(),
  engineVersion: varchar("engine_version", { length: 40 }).notNull(),
  engineDigest: varchar("engine_digest", { length: 64 }).notNull(),
  requestPayload: jsonb("request_payload").$type<EventArchitectRequest>().notNull(),
  runPayload: jsonb("run_payload").$type<EventArchitectRun>().notNull(),
  selectedCandidateId: uuid("selected_candidate_id"),
  selectedConfigurationId: uuid("selected_configuration_id").references(() => configurations.id, { onDelete: "set null" }),
  selectedSnapshotDigest: varchar("selected_snapshot_digest", { length: 64 }),
  selectedProofDigest: varchar("selected_proof_digest", { length: 64 }),
  selectionIdempotencyKey: varchar("selection_idempotency_key", { length: 160 }),
  selectedBy: uuid("selected_by").references(() => users.id, { onDelete: "set null" }),
  selectedAt: timestamp("selected_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("event_architect_runs_actor_idempotency_unique").on(table.createdBy, table.idempotencyKey),
  index("event_architect_runs_venue_created_idx").on(table.venueId, table.createdAt),
  index("event_architect_runs_space_created_idx").on(table.spaceId, table.createdAt),
]);

export const eventArchitectCandidates = pgTable("event_architect_candidates", {
  id: uuid("id").primaryKey(),
  runId: uuid("run_id").notNull().references(() => eventArchitectRuns.id, { onDelete: "cascade" }),
  rank: integer("rank").notNull(),
  strategy: varchar("strategy", { length: 40 }).$type<EventArchitectStrategy>().notNull(),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  snapshotId: uuid("snapshot_id").notNull().references(() => canonicalLayoutSnapshots.id, { onDelete: "cascade" }),
  validationRunId: uuid("validation_run_id").notNull().references(() => layoutValidationRuns.id, { onDelete: "cascade" }),
  snapshotDigest: varchar("snapshot_digest", { length: 64 }).notNull(),
  proofDigest: varchar("proof_digest", { length: 64 }).notNull(),
  payload: jsonb("payload").$type<EventArchitectCandidate>().notNull(),
  selectedBy: uuid("selected_by").references(() => users.id, { onDelete: "set null" }),
  selectedAt: timestamp("selected_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("event_architect_candidates_id_run_unique").on(table.id, table.runId),
  unique("event_architect_candidates_run_rank_unique").on(table.runId, table.rank),
  unique("event_architect_candidates_configuration_unique").on(table.configurationId),
  unique("event_architect_candidates_snapshot_unique").on(table.snapshotId),
  unique("event_architect_candidates_validation_unique").on(table.validationRunId),
  index("event_architect_candidates_run_strategy_idx").on(table.runId, table.strategy),
]);

// Append-only venue review evidence that can resolve the Event Architect
// guest-flow gate at the Ops Compiler boundary. Application code never updates
// or deletes these rows; migration 0048 enforces the same rule with triggers.
export const eventArchitectOpsReviews = pgTable("event_architect_ops_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  candidateId: uuid("candidate_id").notNull(),
  runId: uuid("run_id").notNull(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "restrict" }),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "restrict" }),
  reviewerUserId: uuid("reviewer_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  reviewerAuthority: varchar("reviewer_authority", { length: 40 }).$type<EventArchitectOpsReviewerAuthority>().notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  decision: varchar("decision", { length: 20 }).$type<EventArchitectOpsReviewDecision>().notNull(),
  requestDigest: varchar("request_digest", { length: 64 }).notNull(),
  snapshotDigest: varchar("snapshot_digest", { length: 64 }).notNull(),
  proofDigest: varchar("proof_digest", { length: 64 }).notNull(),
  guestFlowArtifactHash: varchar("guest_flow_artifact_hash", { length: 64 }).notNull(),
  artifactDigest: varchar("artifact_digest", { length: 64 }).notNull(),
  witnesses: jsonb("witnesses").$type<readonly EventArchitectOpsEvidenceWitness[]>().notNull(),
  note: text("note").notNull(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }).notNull(),
  validUntil: timestamp("valid_until", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("event_architect_ops_reviews_artifact_digest_unique").on(table.artifactDigest),
  unique("event_architect_ops_reviews_reviewer_idempotency_unique").on(
    table.candidateId,
    table.reviewerUserId,
    table.idempotencyKey,
  ),
  index("event_architect_ops_reviews_candidate_reviewed_idx").on(table.candidateId, table.reviewedAt),
  index("event_architect_ops_reviews_valid_until_idx").on(table.validUntil),
  foreignKey({
    columns: [table.candidateId, table.runId],
    foreignColumns: [eventArchitectCandidates.id, eventArchitectCandidates.runId],
    name: "event_architect_ops_reviews_candidate_run_fk",
  }).onDelete("restrict"),
]);

// Evidence-to-Runtime Reconstruction Foundry. All records below except the
// channel pointer are made append-only by migration 0049.
export const reconstructionReleases = pgTable("reconstruction_releases", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  releaseKind: varchar("release_kind", { length: 40 }).$type<"venue_twin_v1">().notNull(),
  releaseDigest: varchar("release_digest", { length: 64 }).notNull(),
  sourceManifestSha256: varchar("source_manifest_sha256", { length: 64 }).notNull(),
  releaseManifestSha256: varchar("release_manifest_sha256", { length: 64 }).notNull(),
  candidateBucket: varchar("candidate_bucket", { length: 255 }).notNull(),
  candidatePrefix: text("candidate_prefix").notNull(),
  releaseManifestKey: text("release_manifest_key").notNull(),
  fileCount: integer("file_count").notNull(),
  totalBytes: bigint("total_bytes", { mode: "number" }).notNull(),
  manifestJson: jsonb("manifest_json").$type<ReconstructionReleaseManifest>().notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 64 }).notNull(),
  createdBy: uuid("created_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("reconstruction_releases_venue_kind_digest_unique").on(table.venueSlug, table.releaseKind, table.releaseDigest),
  unique("reconstruction_releases_manifest_key_unique").on(table.candidateBucket, table.releaseManifestKey),
  unique("reconstruction_releases_actor_idempotency_unique").on(table.createdBy, table.idempotencyKey),
  unique("reconstruction_releases_id_venue_kind_unique").on(table.id, table.venueSlug, table.releaseKind),
  unique("reconstruction_releases_id_scope_digest_unique").on(table.id, table.venueSlug, table.releaseKind, table.releaseDigest),
  unique("reconstruction_releases_id_scope_digest_manifest_unique").on(table.id, table.venueSlug, table.releaseKind, table.releaseDigest, table.releaseManifestSha256),
  unique("reconstruction_releases_id_scope_digest_source_unique").on(table.id, table.venueSlug, table.releaseKind, table.releaseDigest, table.sourceManifestSha256),
  unique("reconstruction_releases_id_digest_manifest_unique").on(table.id, table.releaseDigest, table.releaseManifestSha256),
  unique("reconstruction_releases_id_digest_source_unique").on(table.id, table.releaseDigest, table.sourceManifestSha256),
  index("reconstruction_releases_venue_created_idx").on(table.venueSlug, table.createdAt),
]);

export const reconstructionReleaseQaRuns = pgTable("reconstruction_release_qa_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  releaseId: uuid("release_id").notNull(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  releaseKind: varchar("release_kind", { length: 40 }).$type<"venue_twin_v1">().notNull(),
  qaProfileVersion: varchar("qa_profile_version", { length: 80 }).notNull(),
  qaProfileDigest: varchar("qa_profile_digest", { length: 64 }).notNull(),
  outcome: varchar("outcome", { length: 20 }).$type<"passed" | "failed">().notNull(),
  reportDigest: varchar("report_digest", { length: 64 }).notNull(),
  reportKey: text("report_key").notNull(),
  reportJson: jsonb("report_json").$type<ReconstructionQaReport>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [table.releaseId, table.venueSlug, table.releaseKind],
    foreignColumns: [reconstructionReleases.id, reconstructionReleases.venueSlug, reconstructionReleases.releaseKind],
    name: "reconstruction_qa_release_fk",
  }).onDelete("restrict"),
  unique("reconstruction_qa_release_report_unique").on(table.releaseId, table.reportDigest),
  unique("reconstruction_qa_id_release_unique").on(table.id, table.releaseId),
  unique("reconstruction_qa_id_release_report_unique").on(table.id, table.releaseId, table.reportDigest),
  unique("reconstruction_qa_release_scope_report_unique").on(table.releaseId, table.venueSlug, table.releaseKind, table.reportDigest),
  unique("reconstruction_qa_id_release_scope_report_unique").on(table.id, table.releaseId, table.venueSlug, table.releaseKind, table.reportDigest),
  index("reconstruction_qa_release_created_idx").on(table.releaseId, table.createdAt),
]);

export const reconstructionReleaseReviews = pgTable("reconstruction_release_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  releaseId: uuid("release_id").notNull(),
  qaRunId: uuid("qa_run_id").notNull(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  releaseKind: varchar("release_kind", { length: 40 }).$type<"venue_twin_v1">().notNull(),
  reviewerUserId: uuid("reviewer_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  reviewerAuthority: varchar("reviewer_authority", { length: 40 }).$type<"platform_admin">().notNull(),
  decision: varchar("decision", { length: 20 }).$type<"approved" | "rejected">().notNull(),
  targetExposure: varchar("target_exposure", { length: 30 }).$type<"expert_review" | "public">().notNull(),
  releaseDigest: varchar("release_digest", { length: 64 }).notNull(),
  releaseManifestSha256: varchar("release_manifest_sha256", { length: 64 }).notNull(),
  qaReportDigest: varchar("qa_report_digest", { length: 64 }).notNull(),
  visualEvidence: jsonb("visual_evidence").$type<readonly ReconstructionVisualEvidence[]>().notNull(),
  transformArtifactRefs: jsonb("transform_artifact_refs").$type<readonly ReconstructionReleaseArtifactRef[]>().notNull().default([]),
  sceneAuthorityRefs: jsonb("scene_authority_refs").$type<readonly ReconstructionReleaseArtifactRef[]>().notNull().default([]),
  note: text("note").notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 64 }).notNull(),
  reviewSequence: integer("review_sequence").notNull(),
  supersedesReviewId: uuid("supersedes_review_id"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [table.releaseId, table.venueSlug, table.releaseKind],
    foreignColumns: [reconstructionReleases.id, reconstructionReleases.venueSlug, reconstructionReleases.releaseKind],
    name: "reconstruction_reviews_release_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.releaseId, table.venueSlug, table.releaseKind, table.releaseDigest, table.releaseManifestSha256],
    foreignColumns: [reconstructionReleases.id, reconstructionReleases.venueSlug, reconstructionReleases.releaseKind, reconstructionReleases.releaseDigest, reconstructionReleases.releaseManifestSha256],
    name: "reconstruction_reviews_release_digest_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.qaRunId, table.releaseId, table.venueSlug, table.releaseKind, table.qaReportDigest],
    foreignColumns: [reconstructionReleaseQaRuns.id, reconstructionReleaseQaRuns.releaseId, reconstructionReleaseQaRuns.venueSlug, reconstructionReleaseQaRuns.releaseKind, reconstructionReleaseQaRuns.reportDigest],
    name: "reconstruction_reviews_qa_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.supersedesReviewId, table.releaseId],
    foreignColumns: [table.id, table.releaseId],
    name: "reconstruction_reviews_supersedes_release_fk",
  }).onDelete("restrict"),
  unique("reconstruction_reviews_reviewer_idempotency_unique").on(table.reviewerUserId, table.idempotencyKey),
  unique("reconstruction_reviews_release_sequence_unique").on(table.releaseId, table.reviewSequence),
  unique("reconstruction_reviews_release_supersedes_unique").on(table.releaseId, table.supersedesReviewId),
  unique("reconstruction_reviews_id_release_unique").on(table.id, table.releaseId),
  unique("reconstruction_reviews_id_release_digest_unique").on(table.id, table.releaseId, table.requestDigest),
  unique("reconstruction_reviews_id_exact_evidence_unique").on(table.id, table.releaseId, table.venueSlug, table.releaseKind, table.releaseDigest, table.qaReportDigest, table.requestDigest),
  index("reconstruction_reviews_release_reviewed_idx").on(table.releaseId, table.reviewedAt),
]);

export const reconstructionReviewEvidenceArtifacts = pgTable("reconstruction_review_evidence_artifacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  artifactKind: varchar("artifact_kind", { length: 50 }).$type<"transform_artifact_v0" | "scene_authority_map_v0">().notNull(),
  artifactId: varchar("artifact_id", { length: 160 }).notNull(),
  artifactDigest: varchar("artifact_digest", { length: 64 }).notNull(),
  objectKey: text("object_key").notNull(),
  objectSha256: varchar("object_sha256", { length: 64 }).notNull(),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
  schemaVersion: varchar("schema_version", { length: 80 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 64 }).notNull(),
  registeredBy: uuid("registered_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("reconstruction_review_evidence_venue_kind_id_digest_unique").on(
    table.venueSlug,
    table.artifactKind,
    table.artifactId,
    table.artifactDigest,
  ),
  unique("reconstruction_review_evidence_actor_idempotency_unique").on(
    table.registeredBy,
    table.idempotencyKey,
  ),
  index("reconstruction_review_evidence_venue_kind_registered_idx").on(
    table.venueSlug,
    table.artifactKind,
    table.registeredAt,
  ),
  index("reconstruction_review_evidence_object_digest_idx").on(table.objectSha256),
]);

export const reconstructionReleaseAttestations = pgTable("reconstruction_release_attestations", {
  id: uuid("id").primaryKey().defaultRandom(),
  releaseId: uuid("release_id").notNull(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  releaseKind: varchar("release_kind", { length: 40 }).$type<"venue_twin_v1">().notNull(),
  attestationType: varchar("attestation_type", { length: 50 }).$type<"in_toto_dsse_ed25519">().notNull(),
  releaseDigest: varchar("release_digest", { length: 64 }).notNull(),
  qaReportDigest: varchar("qa_report_digest", { length: 64 }).notNull(),
  reviewId: uuid("review_id").notNull(),
  reviewDigest: varchar("review_digest", { length: 64 }).notNull(),
  keyId: varchar("key_id", { length: 160 }).notNull(),
  publicKeyFingerprint: varchar("public_key_fingerprint", { length: 64 }).notNull(),
  statementSha256: varchar("statement_sha256", { length: 64 }).notNull(),
  envelopeSha256: varchar("envelope_sha256", { length: 64 }).notNull(),
  r2Key: text("r2_key").notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 64 }).notNull(),
  verifiedBy: uuid("verified_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  verifiedAt: timestamp("verified_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [table.releaseId, table.venueSlug, table.releaseKind, table.releaseDigest],
    foreignColumns: [reconstructionReleases.id, reconstructionReleases.venueSlug, reconstructionReleases.releaseKind, reconstructionReleases.releaseDigest],
    name: "reconstruction_attestations_release_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.releaseId, table.venueSlug, table.releaseKind, table.qaReportDigest],
    foreignColumns: [reconstructionReleaseQaRuns.releaseId, reconstructionReleaseQaRuns.venueSlug, reconstructionReleaseQaRuns.releaseKind, reconstructionReleaseQaRuns.reportDigest],
    name: "reconstruction_attestations_qa_fk",
  }).onDelete("restrict"),
  unique("reconstruction_attestations_release_envelope_unique").on(table.releaseId, table.envelopeSha256),
  unique("reconstruction_attestations_release_key_unique").on(table.releaseId, table.r2Key),
  unique("reconstruction_attestations_actor_idempotency_unique").on(table.verifiedBy, table.idempotencyKey),
  unique("reconstruction_attestations_id_release_unique").on(table.id, table.releaseId),
  unique("reconstruction_attestations_id_release_envelope_unique").on(table.id, table.releaseId, table.envelopeSha256),
  unique("reconstruction_attestations_id_exact_evidence_unique").on(
    table.id,
    table.releaseId,
    table.venueSlug,
    table.releaseKind,
    table.releaseDigest,
    table.qaReportDigest,
    table.reviewId,
    table.reviewDigest,
    table.envelopeSha256,
  ),
  foreignKey({
    columns: [table.reviewId, table.releaseId, table.venueSlug, table.releaseKind, table.releaseDigest, table.qaReportDigest, table.reviewDigest],
    foreignColumns: [reconstructionReleaseReviews.id, reconstructionReleaseReviews.releaseId, reconstructionReleaseReviews.venueSlug, reconstructionReleaseReviews.releaseKind, reconstructionReleaseReviews.releaseDigest, reconstructionReleaseReviews.qaReportDigest, reconstructionReleaseReviews.requestDigest],
    name: "reconstruction_attestations_review_fk",
  }).onDelete("restrict"),
  index("reconstruction_attestations_release_verified_idx").on(table.releaseId, table.verifiedAt),
]);

export const reconstructionReleasePublications = pgTable("reconstruction_release_publications", {
  id: uuid("id").primaryKey().defaultRandom(),
  releaseId: uuid("release_id").notNull(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  releaseKind: varchar("release_kind", { length: 40 }).$type<"venue_twin_v1">().notNull(),
  releaseDigest: varchar("release_digest", { length: 64 }).notNull(),
  qaReportDigest: varchar("qa_report_digest", { length: 64 }).notNull(),
  reviewId: uuid("review_id").notNull(),
  reviewDigest: varchar("review_digest", { length: 64 }).notNull(),
  attestationId: uuid("attestation_id").notNull(),
  attestationEnvelopeSha256: varchar("attestation_envelope_sha256", { length: 64 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 64 }).notNull(),
  note: text("note").notNull(),
  candidatePrefix: text("candidate_prefix").notNull(),
  releaseBucket: varchar("release_bucket", { length: 255 }).notNull(),
  releasePrefix: text("release_prefix").notNull(),
  publicManifestKey: text("public_manifest_key").notNull(),
  publicBaseUrl: text("public_base_url").notNull(),
  manifestUrl: text("manifest_url").notNull(),
  manifestSha256: varchar("manifest_sha256", { length: 64 }).notNull(),
  verificationDigest: varchar("verification_digest", { length: 64 }).notNull(),
  objectCount: integer("object_count").notNull(),
  totalBytes: bigint("total_bytes", { mode: "number" }).notNull(),
  publishedBy: uuid("published_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  publishedAt: timestamp("published_at", { withTimezone: true }).defaultNow().notNull(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull(),
}, (table) => [
  foreignKey({
    columns: [table.releaseId, table.venueSlug, table.releaseKind, table.releaseDigest],
    foreignColumns: [reconstructionReleases.id, reconstructionReleases.venueSlug, reconstructionReleases.releaseKind, reconstructionReleases.releaseDigest],
    name: "reconstruction_publications_release_fk",
  }).onDelete("restrict"),
  unique("reconstruction_publications_release_review_attestation_unique").on(table.releaseId, table.reviewId, table.attestationId),
  unique("reconstruction_publications_id_release_scope_digest_unique").on(table.id, table.releaseId, table.venueSlug, table.releaseKind, table.releaseDigest),
  unique("reconstruction_publications_actor_idempotency_unique").on(table.publishedBy, table.idempotencyKey),
  index("reconstruction_publications_release_published_idx").on(table.releaseId, table.publishedAt),
  index("reconstruction_publications_prefix_idx").on(table.releaseBucket, table.releasePrefix),
  foreignKey({
    columns: [table.releaseId, table.venueSlug, table.releaseKind, table.releaseDigest, table.manifestSha256],
    foreignColumns: [reconstructionReleases.id, reconstructionReleases.venueSlug, reconstructionReleases.releaseKind, reconstructionReleases.releaseDigest, reconstructionReleases.sourceManifestSha256],
    name: "reconstruction_publications_release_digest_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.releaseId, table.venueSlug, table.releaseKind, table.qaReportDigest],
    foreignColumns: [reconstructionReleaseQaRuns.releaseId, reconstructionReleaseQaRuns.venueSlug, reconstructionReleaseQaRuns.releaseKind, reconstructionReleaseQaRuns.reportDigest],
    name: "reconstruction_publications_qa_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.reviewId, table.releaseId, table.venueSlug, table.releaseKind, table.releaseDigest, table.qaReportDigest, table.reviewDigest],
    foreignColumns: [reconstructionReleaseReviews.id, reconstructionReleaseReviews.releaseId, reconstructionReleaseReviews.venueSlug, reconstructionReleaseReviews.releaseKind, reconstructionReleaseReviews.releaseDigest, reconstructionReleaseReviews.qaReportDigest, reconstructionReleaseReviews.requestDigest],
    name: "reconstruction_publications_review_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.attestationId, table.releaseId, table.venueSlug, table.releaseKind, table.releaseDigest, table.qaReportDigest, table.reviewId, table.reviewDigest, table.attestationEnvelopeSha256],
    foreignColumns: [reconstructionReleaseAttestations.id, reconstructionReleaseAttestations.releaseId, reconstructionReleaseAttestations.venueSlug, reconstructionReleaseAttestations.releaseKind, reconstructionReleaseAttestations.releaseDigest, reconstructionReleaseAttestations.qaReportDigest, reconstructionReleaseAttestations.reviewId, reconstructionReleaseAttestations.reviewDigest, reconstructionReleaseAttestations.envelopeSha256],
    name: "reconstruction_publications_attestation_fk",
  }).onDelete("restrict"),
]);

export const reconstructionReleaseChannels = pgTable("reconstruction_release_channels", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  releaseKind: varchar("release_kind", { length: 40 }).$type<"venue_twin_v1">().notNull(),
  channel: varchar("channel", { length: 30 }).$type<"production">().notNull(),
  activeReleaseId: uuid("active_release_id").notNull(),
  activeReleaseDigest: varchar("active_release_digest", { length: 64 }).notNull(),
  activePublicationId: uuid("active_publication_id").notNull(),
  revision: integer("revision").notNull(),
  updatedBy: uuid("updated_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("reconstruction_channels_venue_kind_channel_unique").on(table.venueSlug, table.releaseKind, table.channel),
  unique("reconstruction_channels_id_scope_unique").on(table.id, table.venueSlug, table.releaseKind, table.channel),
  foreignKey({
    columns: [table.activeReleaseId, table.venueSlug, table.releaseKind, table.activeReleaseDigest],
    foreignColumns: [reconstructionReleases.id, reconstructionReleases.venueSlug, reconstructionReleases.releaseKind, reconstructionReleases.releaseDigest],
    name: "reconstruction_channels_active_release_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.activePublicationId, table.activeReleaseId, table.venueSlug, table.releaseKind, table.activeReleaseDigest],
    foreignColumns: [reconstructionReleasePublications.id, reconstructionReleasePublications.releaseId, reconstructionReleasePublications.venueSlug, reconstructionReleasePublications.releaseKind, reconstructionReleasePublications.releaseDigest],
    name: "reconstruction_channels_active_publication_fk",
  }).onDelete("restrict"),
]);

export const reconstructionReleaseChannelEvents = pgTable("reconstruction_release_channel_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  channelId: uuid("channel_id").notNull(),
  venueSlug: varchar("venue_slug", { length: 100 }).notNull(),
  releaseKind: varchar("release_kind", { length: 40 }).$type<"venue_twin_v1">().notNull(),
  channel: varchar("channel", { length: 30 }).$type<"production">().notNull(),
  action: varchar("action", { length: 20 }).$type<"promote" | "rollback">().notNull(),
  fromReleaseId: uuid("from_release_id"),
  fromReleaseDigest: varchar("from_release_digest", { length: 64 }),
  fromPublicationId: uuid("from_publication_id"),
  toReleaseId: uuid("to_release_id").notNull(),
  toReleaseDigest: varchar("to_release_digest", { length: 64 }).notNull(),
  toPublicationId: uuid("to_publication_id").notNull(),
  expectedRevision: integer("expected_revision").notNull(),
  resultingRevision: integer("resulting_revision").notNull(),
  actorUserId: uuid("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 64 }).notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [table.channelId, table.venueSlug, table.releaseKind, table.channel],
    foreignColumns: [reconstructionReleaseChannels.id, reconstructionReleaseChannels.venueSlug, reconstructionReleaseChannels.releaseKind, reconstructionReleaseChannels.channel],
    name: "reconstruction_channel_events_channel_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.fromReleaseId, table.venueSlug, table.releaseKind, table.fromReleaseDigest],
    foreignColumns: [reconstructionReleases.id, reconstructionReleases.venueSlug, reconstructionReleases.releaseKind, reconstructionReleases.releaseDigest],
    name: "reconstruction_channel_events_from_release_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.toReleaseId, table.venueSlug, table.releaseKind, table.toReleaseDigest],
    foreignColumns: [reconstructionReleases.id, reconstructionReleases.venueSlug, reconstructionReleases.releaseKind, reconstructionReleases.releaseDigest],
    name: "reconstruction_channel_events_to_release_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.fromPublicationId, table.fromReleaseId, table.venueSlug, table.releaseKind, table.fromReleaseDigest],
    foreignColumns: [reconstructionReleasePublications.id, reconstructionReleasePublications.releaseId, reconstructionReleasePublications.venueSlug, reconstructionReleasePublications.releaseKind, reconstructionReleasePublications.releaseDigest],
    name: "reconstruction_channel_events_from_publication_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.toPublicationId, table.toReleaseId, table.venueSlug, table.releaseKind, table.toReleaseDigest],
    foreignColumns: [reconstructionReleasePublications.id, reconstructionReleasePublications.releaseId, reconstructionReleasePublications.venueSlug, reconstructionReleasePublications.releaseKind, reconstructionReleasePublications.releaseDigest],
    name: "reconstruction_channel_events_to_publication_fk",
  }).onDelete("restrict"),
  unique("reconstruction_channel_events_idempotency_unique").on(table.channelId, table.actorUserId, table.idempotencyKey),
  unique("reconstruction_channel_events_revision_unique").on(table.channelId, table.resultingRevision),
  index("reconstruction_channel_events_channel_created_idx").on(table.channelId, table.createdAt),
]);

// ---------------------------------------------------------------------------
// 30. Diary — bookings (the commitment axis; Canon §1–§3, T-487).
//
// A booking is space-time commitment truth. `kind` = what the commitment IS
// (prospect | hold | ink | internal_block) and mutates only on promotion;
// `status` = liveness (active | released | expired | cancelled | lost) and
// mutates only on exit. The Canon's flat lifecycle state is derived
// (deriveBookingState in @omnitwin/types), so a released hold remains
// knowably a hold — wash-rate analytics depend on that provenance.
//
// The ink hard floor lives in the database: migration 0050 adds a btree_gist
// partial EXCLUDE constraint (bookings_ink_no_overlap) so two active inks can
// never overlap in one space. Drizzle cannot express EXCLUDE — the raw
// migration is authoritative for it, together with the row CHECK constraints.
// Holds and prospects overlap by design (the option ladder). Composite
// (id, venue_id) FKs pin bookings to events and spaces of the SAME venue at
// the DB boundary (the Mission Control tenant-integrity pattern).
// ---------------------------------------------------------------------------

export const bookings = pgTable("bookings", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  spaceId: uuid("space_id").notNull().references(() => spaces.id),
  // The bind (migration 0090): every hold and ink has its event
  // (bookings_bound_to_event), and an event with bookings cannot be deleted
  // (RESTRICT; events are soft-deleted). Interest only and the venue's own
  // blocks may have none. Writers go through services/event-binding.ts.
  eventId: uuid("event_id").references(() => events.id, { onDelete: "restrict" }),
  kind: varchar("kind", { length: 20 }).$type<BookingKind>().notNull(),
  status: varchar("status", { length: 20 }).$type<BookingLiveness>().notNull().default("active"),
  title: varchar("title", { length: 200 }).notNull(),
  eventType: varchar("event_type", { length: 80 }),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  // Option-ladder position; holds only (bookings_rank_hold_only CHECK).
  // Cleared on promotion to ink — the ladder is resolved.
  rank: integer("rank"),
  jointFlag: boolean("joint_flag").notNull().default(false),
  decisionAt: timestamp("decision_at", { withTimezone: true }),
  ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),
  nextAction: varchar("next_action", { length: 500 }),
  nextActionDueAt: timestamp("next_action_due_at", { withTimezone: true }),
  // Day-one nullable series group id (Canon §2.1); a series table arrives
  // with recurrence work, not this slice.
  seriesId: uuid("series_id"),
  notes: text("notes"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  // Conversion provenance (T-496): the enquiry this booking was pencilled
  // from. Added by migration 0051, so it sits physically after 0050's
  // columns — the diary-schema contract test encodes exactly that order.
  enquiryId: uuid("enquiry_id").references(() => enquiries.id, { onDelete: "set null" }),
  // Set only by the seed (migration 0073). A real booking has no fixture
  // source, so a demo week can be found exactly instead of by matching a
  // title a real client could also have.
  fixtureSource: varchar("fixture_source", { length: 40 }),
  // Migration 0100: why it was lost, when the person marking it said. Only
  // ever on a lost booking (bookings_lost_reason_check); physically last.
  lostReason: varchar("lost_reason", { length: 30 }).$type<BookingLostReason>(),
}, (table) => [
  unique("bookings_id_venue_unique").on(table.id, table.venueId),
  // Migration 0100: a show-round never belongs to an event, and one enquiry
  // holds the same live viewing once, so a repeated request books it once.
  check("bookings_viewing_has_no_event", sql`${table.kind} <> 'viewing' OR ${table.eventId} IS NULL`),
  uniqueIndex("bookings_viewing_once").on(table.enquiryId, table.spaceId, table.startsAt)
    .where(sql`${table.kind} = 'viewing' AND ${table.status} = 'active' AND ${table.deletedAt} IS NULL AND ${table.enquiryId} IS NOT NULL`),
  check(
    "bookings_lost_reason_check",
    sql`${table.lostReason} IS NULL OR (${table.status} = 'lost' AND ${table.lostReason} IN ('price', 'date_taken', 'room_unsuitable', 'chose_elsewhere', 'plans_changed', 'no_reply', 'other'))`,
  ),
  foreignKey({
    columns: [table.eventId, table.venueId],
    foreignColumns: [events.id, events.venueId],
    name: "bookings_event_venue_fk",
  }).onDelete("restrict"),
  check("bookings_bound_to_event", sql`${table.kind} NOT IN ('hold', 'ink') OR ${table.eventId} IS NOT NULL`),
  foreignKey({
    columns: [table.spaceId, table.venueId],
    foreignColumns: [spaces.id, spaces.venueId],
    name: "bookings_space_venue_fk",
  }),
  index("bookings_venue_starts_idx").on(table.venueId, table.startsAt),
  index("bookings_space_starts_idx").on(table.spaceId, table.startsAt),
  index("bookings_event_idx").on(table.eventId),
  index("bookings_venue_kind_status_idx").on(table.venueId, table.kind, table.status),
  index("bookings_venue_decision_idx").on(table.venueId, table.decisionAt),
  index("bookings_venue_next_action_idx").on(table.venueId, table.nextActionDueAt),
  index("bookings_enquiry_idx").on(table.enquiryId),
  index("bookings_fixture_source_idx").on(table.fixtureSource).where(sql`${table.fixtureSource} IS NOT NULL`),
]);

// What migration 0090 asks a person to look at after binding the bookings
// that had no event: a booking whose enquiry's bookings were in more than one
// event, a new event that may be the same occasion as another booking's, and
// each existing event whose status it changed (previousStatus keeps the old
// one). Written once by the migration; read-only after.
export const eventBindingReviews = pgTable("event_binding_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  eventId: uuid("event_id").notNull().references(() => events.id, { onDelete: "cascade" }),
  bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "cascade" }),
  reason: varchar("reason", { length: 40 })
    .$type<"enquiry_events_differ" | "possibly_same_event" | "event_status_derived">().notNull(),
  detail: text("detail").notNull(),
  previousStatus: varchar("previous_status", { length: 30 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("event_binding_reviews_venue_idx").on(table.venueId, table.createdAt),
  check(
    "event_binding_reviews_reason_check",
    sql`${table.reason} IN ('enquiry_events_differ', 'possibly_same_event', 'event_status_derived')`,
  ),
]);

// The spine's links migration (`*_event_spine_links`): every join of a record to its event that the
// spine made, so each can be undone (undoneAt). eventId has no key: the
// record must outlive an event the undo removes. One join in force per record.
export const eventLinkJoins = pgTable("event_link_joins", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  subjectKind: varchar("subject_kind", { length: 20 })
    .$type<"enquiry" | "opportunity" | "proposal" | "deposit_request">().notNull(),
  subjectId: uuid("subject_id").notNull(),
  eventId: uuid("event_id").notNull(),
  path: varchar("path", { length: 20 })
    .$type<"enquiry_bookings" | "plan_link" | "enquiry" | "deal" | "proposal" | "deposit_request" | "new_event">().notNull(),
  eventMade: boolean("event_made").notNull().default(false),
  joinedAt: timestamp("joined_at", { withTimezone: true }).defaultNow().notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("event_link_joins_open_unique").on(table.subjectKind, table.subjectId).where(sql`${table.undoneAt} IS NULL`),
  check(
    "event_link_joins_subject_kind_check",
    sql`${table.subjectKind} IN ('enquiry', 'opportunity', 'proposal', 'deposit_request')`,
  ),
  check(
    "event_link_joins_path_check",
    sql`${table.path} IN ('enquiry_bookings', 'plan_link', 'enquiry', 'deal', 'proposal', 'deposit_request', 'new_event')`,
  ),
]);

// The spine's links migration (`*_event_spine_links`): the list of joins a person should check, one
// question per row: the record, why its join was in doubt, the events it
// could belong to, and, once answered, who answered and what they chose. One
// open question per record and reason. The spine's links migration (`*_event_spine_links`) copies October's two
// kinds of question from event_binding_reviews (bindingReviewId names the
// source row, whose text is read there; detail here holds kinds and counts,
// never a name); its notes of a derived status are not questions and stay there.
export const eventLinkReviews = pgTable("event_link_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  subjectKind: varchar("subject_kind", { length: 20 })
    .$type<"enquiry" | "opportunity" | "proposal" | "booking" | "event">().notNull(),
  subjectId: uuid("subject_id").notNull(),
  reason: varchar("reason", { length: 40 })
    .$type<"reaches_many_events" | "paths_disagree" | "second_open_deal" | "enquiry_events_differ" | "possibly_same_event">()
    .notNull(),
  candidateEventIds: uuid("candidate_event_ids").array().notNull().default(sql`'{}'::uuid[]`),
  detail: text("detail").notNull(),
  bindingReviewId: uuid("binding_review_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
  resolution: varchar("resolution", { length: 20 }).$type<"joined" | "own_event" | "merged" | "kept_apart" | "noted">(),
  resolvedEventId: uuid("resolved_event_id"),
}, (table) => [
  uniqueIndex("event_link_reviews_open_unique").on(table.subjectKind, table.subjectId, table.reason)
    .where(sql`${table.resolvedAt} IS NULL AND ${table.bindingReviewId} IS NULL`),
  uniqueIndex("event_link_reviews_binding_review_unique").on(table.bindingReviewId)
    .where(sql`${table.bindingReviewId} IS NOT NULL`),
  index("event_link_reviews_venue_open_idx").on(table.venueId, table.createdAt).where(sql`${table.resolvedAt} IS NULL`),
  check(
    "event_link_reviews_subject_kind_check",
    sql`${table.subjectKind} IN ('enquiry', 'opportunity', 'proposal', 'booking', 'event')`,
  ),
  check(
    "event_link_reviews_reason_check",
    sql`${table.reason} IN ('reaches_many_events', 'paths_disagree', 'second_open_deal', 'enquiry_events_differ', 'possibly_same_event')`,
  ),
  check(
    "event_link_reviews_resolution_check",
    sql`${table.resolution} IS NULL OR ${table.resolution} IN ('joined', 'own_event', 'merged', 'kept_apart', 'noted')`,
  ),
  check("event_link_reviews_resolution_whole", sql`(${table.resolvedAt} IS NULL) = (${table.resolution} IS NULL)`),
]);

// House status-history convention (enquiry_status_history pattern). Rows
// store DERIVED states (Canon §1 vocabulary), so history reads as the
// lifecycle: "hold → ink", "hold → released", never a kind/status tuple.
export const bookingStatusHistory = pgTable("booking_status_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
  fromState: varchar("from_state", { length: 20 }).$type<BookingState>().notNull(),
  toState: varchar("to_state", { length: 20 }).$type<BookingState>().notNull(),
  changedBy: uuid("changed_by").references(() => users.id, { onDelete: "set null" }),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("booking_status_history_booking_idx").on(table.bookingId),
]);

/**
 * What a venue asks for before a provisional booking is confirmed (T-1116), one
 * row a venue, written by its own administrators and managers. No row, or a
 * row that needs nothing, is a venue without a rule: it confirms as before.
 */
export const venueConfirmRules = pgTable("venue_confirm_rules", {
  venueId: uuid("venue_id").primaryKey().references(() => venues.id, { onDelete: "cascade" }),
  needsAccepted: boolean("needs_accepted").notNull(),
  needsSigned: boolean("needs_signed").notNull(),
  needsDeposit: boolean("needs_deposit").notNull(),
  allowsException: boolean("allows_exception").notNull(),
  revision: integer("revision").notNull(),
  /** An id without a key, as a payment's writer is. */
  changedBy: uuid("changed_by").notNull(),
  changedAt: timestamp("changed_at", { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
}, (table) => [
  check("venue_confirm_rules_revision_check", sql`${table.revision} >= 1`),
]);

/**
 * What a venue gives a new hold (T-1157): how long the client has to decide, and
 * what is done before then. One row a venue, written by its own administrators
 * and managers. No row, or one whose five values are empty, is a venue without
 * a rule. The CHECKs that keep a rule whole and within its bounds live in the
 * migration.
 */
export const venueHoldRules = pgTable("venue_hold_rules", {
  venueId: uuid("venue_id").primaryKey().references(() => venues.id, { onDelete: "cascade" }),
  decideDays: integer("decide_days"),
  /** A time of day on the venue's clock: "12:00". */
  decideTime: varchar("decide_time", { length: 5 }),
  nextStep: varchar("next_step", { length: 200 }),
  nextStepDaysBefore: integer("next_step_days_before"),
  fridayBefore: boolean("friday_before"),
  revision: integer("revision").notNull(),
  /** An id without a key, as a payment's writer is. */
  changedBy: uuid("changed_by").notNull(),
  changedAt: timestamp("changed_at", { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
});

/**
 * One line of an approved setup sheet, changed by the venue (T-1159): how many,
 * or the line's note. It is laid over the approved sheet when that is read
 * (lib/sheet-line-changes.ts); nothing of the plan, its sheet or its version
 * is written. It stays with the version it was made on, and belongs to the one
 * event the sheet was open for.
 *
 * A change is never edited or removed: triggers refuse every update but the
 * two that take words out and that say somebody looked at it, and every delete
 * but with the layout, the version or the event itself. The CHECKs and the
 * triggers live in the migration.
 */
export const sheetLineChanges = pgTable("sheet_line_changes", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  snapshotId: uuid("snapshot_id").notNull().references(() => configurationSheetSnapshots.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").notNull(),
  /** 1, 2, 3 … for one version and one event, without a gap. */
  number: integer("number").notNull(),
  rowKey: varchar("row_key", { length: 300 }).notNull(),
  wasQuantity: integer("was_quantity").notNull(),
  nowQuantity: integer("now_quantity").notNull(),
  noteChanged: boolean("note_changed").notNull(),
  /** The line's note from this change on; empty for none. Null where the note was not changed, and once its words are removed. */
  note: text("note"),
  /** Which note the line has after this change: 0 the approved sheet's, else the number of the change that brought it. */
  noteFrom: integer("note_from").notNull(),
  why: text("why"),
  wordsRemovedAt: timestamp("words_removed_at", { withTimezone: true }),
  /** An id without a key, as a payment's writer is. */
  changedBy: uuid("changed_by").notNull(),
  changedAt: timestamp("changed_at", { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
  pressKey: uuid("press_key").notNull(),
  /** The entry in the event's list of changes that told the floor of it. */
  feedChangeId: uuid("feed_change_id").notNull(),
  /** Once a newer version is approved: when somebody saw that it does not have this change, and who. */
  lookedAt: timestamp("looked_at", { withTimezone: true }),
  lookedBy: uuid("looked_by"),
}, (table) => [
  foreignKey({ columns: [table.eventId, table.venueId], foreignColumns: [events.id, events.venueId], name: "sheet_line_changes_event_venue_fk" }).onDelete("cascade"),
  unique("sheet_line_changes_number_unique").on(table.snapshotId, table.eventId, table.number),
  unique("sheet_line_changes_press_unique").on(table.venueId, table.pressKey),
  index("sheet_line_changes_layout_idx").on(table.configurationId, table.eventId),
  index("sheet_line_changes_event_idx").on(table.eventId),
]);

/**
 * The departments a venue tells an event's guest numbers (T-1160), in its own
 * order. One row a venue, written by its own administrators and managers. No
 * row, or an empty list, is a venue that asks the floor alone. The CHECKs that
 * keep the list within its bounds live in the migration.
 */
export const venueNumbersTold = pgTable("venue_numbers_told", {
  venueId: uuid("venue_id").primaryKey().references(() => venues.id, { onDelete: "cascade" }),
  departments: jsonb("departments").$type<readonly string[]>().notNull(),
  revision: integer("revision").notNull(),
  /** An id without a key, as a payment's writer is. */
  changedBy: uuid("changed_by").notNull(),
  changedAt: timestamp("changed_at", { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
});

/**
 * Each time somebody of the venue said that a department knows an event's guest
 * numbers, and each time that was taken back (T-1160). Never edited: triggers
 * refuse every update, delete and truncate. The CHECKs, the triggers and the
 * key that holds a taking back to its row live in the migration.
 */
export const eventNumbersTold = pgTable("event_numbers_told", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull(),
  eventId: uuid("event_id").notNull(),
  /** Its name as it stood in the venue's list at that moment. */
  department: varchar("department", { length: 40 }).notNull(),
  kind: varchar("kind", { length: 20 }).$type<"told" | "taken_back">().notNull(),
  headcountGuaranteed: integer("headcount_guaranteed"),
  headcountExpected: integer("headcount_expected"),
  headcountSetFor: integer("headcount_set_for"),
  takesBackId: uuid("takes_back_id"),
  takesBackKind: varchar("takes_back_kind", { length: 20 }).$type<"told">(),
  /** Who pressed: a member of staff, or, written by nothing yet, the holder of a supplier's pass. */
  saidByKind: varchar("said_by_kind", { length: 20 }).$type<"staff" | "pass">().notNull(),
  /** An id without a key, as a payment's writer is. */
  saidBy: uuid("said_by").notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
}, (table) => [
  foreignKey({ columns: [table.eventId, table.venueId], foreignColumns: [events.id, events.venueId], name: "event_numbers_told_event_venue_fk" }),
  // What is taken back was told to the same people about the same event, and is taken back once.
  unique("event_numbers_told_target_unique").on(table.id, table.eventId, table.department, table.kind),
  foreignKey({ columns: [table.takesBackId, table.eventId, table.department, table.takesBackKind], foreignColumns: [table.id, table.eventId, table.department, table.kind], name: "event_numbers_told_takes_back_fk" }),
  unique("event_numbers_told_taken_back_once").on(table.takesBackId),
  index("event_numbers_told_event_idx").on(table.eventId, table.recordedAt),
]);

/**
 * What the venue decided on one place of a submitted layout that is under the
 * width the guidance names (T-1164). It is laid over the frozen version when
 * that is read (services/gangway-decisions.ts); nothing of the plan, its
 * version or its hash is written.
 *
 * A decision is never edited or removed: triggers refuse every update but the
 * one that takes words out of its note, and every delete but with the layout
 * itself. The CHECKs and the triggers live in the migration.
 */
export const gangwayDecisions = pgTable("gangway_decisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  /** The version it was made on. An id without a key: a decision that still stands outlives an old version that is tidied away. */
  snapshotId: uuid("snapshot_id").notNull(),
  version: integer("version").notNull(),
  /** 1, 2, 3 … in the order the layout's decisions were made. */
  number: integer("number").notNull(),
  /** The place, by the id the planner gives it (gangwayReviewId). */
  placeId: varchar("place_id", { length: 400 }).notNull(),
  /** How wide it was, and where its middle was, in metres. */
  widthM: doublePrecision("width_m").notNull(),
  centreX: doublePrecision("centre_x").notNull(),
  centreZ: doublePrecision("centre_z").notNull(),
  decision: varchar("decision", { length: 20 }).$type<GangwayDecision>().notNull(),
  /** Why. Null where an acceptance gave none, and once its words are removed. */
  note: text("note"),
  wordsRemovedAt: timestamp("words_removed_at", { withTimezone: true }),
  /** An id without a key, as a payment's writer is. */
  decidedBy: uuid("decided_by").notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
  pressKey: uuid("press_key").notNull(),
}, (table) => [
  unique("gangway_decisions_number_unique").on(table.configurationId, table.number),
  unique("gangway_decisions_press_unique").on(table.venueId, table.pressKey, table.placeId),
]);

/**
 * What each confirmation rested on (T-1116), written in the transaction that
 * confirms the booking, and never edited: triggers refuse every delete and
 * truncate, and every update but the one that takes the exception's reason out.
 * The CHECKs and the triggers live in the migration.
 */
export const bookingConfirmations = pgTable("booking_confirmations", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  bookingId: uuid("booking_id").notNull(),
  needsAccepted: boolean("needs_accepted").notNull(),
  needsSigned: boolean("needs_signed").notNull(),
  needsDeposit: boolean("needs_deposit").notNull(),
  allowsException: boolean("allows_exception").notNull(),
  ruleRevision: integer("rule_revision").notNull(),
  basis: jsonb("basis").$type<ConfirmBasis>().notNull(),
  isException: boolean("is_exception").notNull(),
  exceptionReason: varchar("exception_reason", { length: 500 }),
  reasonRemovedAt: timestamp("reason_removed_at", { withTimezone: true }),
  /** How many other holds stood at that time, whose owners were told. */
  told: integer("told").notNull().default(0),
  /** An id without a key, as a payment's writer is. */
  confirmedBy: uuid("confirmed_by").notNull(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
}, (table) => [
  foreignKey({ columns: [table.bookingId, table.venueId], foreignColumns: [bookings.id, bookings.venueId], name: "booking_confirmations_booking_venue_fk" }),
  index("booking_confirmations_booking_idx").on(table.bookingId, table.confirmedAt),
  index("booking_confirmations_reason_idx").on(table.venueId).where(sql`${table.exceptionReason} IS NOT NULL`),
]);

// Minimal turnaround rules v0 (Canon §2.3 tail) — shaped like pricing_rules.
// Null spaceId = venue-wide default; null eventType = all event types. The
// conflict engine resolves the most specific active rule and, on specificity
// ties, the largest minutes (fail-safe direction). Pairs no rule covers are
// reported not_checked — never OK (Canon §4 honesty pattern).
export const turnaroundRules = pgTable("turnaround_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  spaceId: uuid("space_id").references(() => spaces.id),
  eventType: varchar("event_type", { length: 80 }),
  name: varchar("name", { length: 200 }).notNull(),
  minutes: integer("minutes").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  // Added by 0076's ALTER, so physically last.
  /** When a person last saved the rule. Null for a rule nobody has
   *  confirmed, such as the seed's demo values. */
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  updatedBy: uuid("updated_by"),
}, (table) => [
  index("turnaround_rules_venue_space_idx").on(table.venueId, table.spaceId),
  foreignKey({ columns: [table.updatedBy], foreignColumns: [users.id], name: "turnaround_rules_updated_by_fk" })
    .onDelete("set null"),
  foreignKey({ columns: [table.spaceId, table.venueId], foreignColumns: [spaces.id, spaces.venueId], name: "turnaround_rules_space_venue_fk" }),
  check("turnaround_rules_minutes_range", sql`${table.minutes} >= 0 AND ${table.minutes} <= 1440`),
  uniqueIndex("turnaround_rules_one_live_rule")
    .on(
      table.venueId,
      sql`COALESCE(${table.spaceId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      sql`COALESCE(${table.eventType}, '')`,
    )
    .where(sql`${table.isActive} AND ${table.deletedAt} IS NULL`),
]);

// ---------------------------------------------------------------------------
// The staff rota, version 1 (T-637 slice B, migration 0078).
//
// People who are rostered, with or without a login; their shifts in draft,
// published or cancelled; when they cannot work; and every change made after
// publishing, with the notice given. Every reference to a person, event or
// room carries the venue too, so a shift cannot name another venue's.
//
// The vocabularies below are DB-local on purpose, like the Foundry section's:
// this file must load without the shared package. They match the CHECK lists
// in 0078 and the rota vocabulary in @omnitwin/types, and
// rota-schema.test.ts holds all three together.
// ---------------------------------------------------------------------------

type StaffEmploymentTypeColumn = "employed" | "casual" | "agency";
type RotaSkillColumn = "setup" | "bar" | "duty_manager" | "first_aid" | "av";
type RotaShiftStatusColumn = "draft" | "published" | "cancelled";
type StaffUnavailabilityReasonColumn = "leave" | "unavailable";
type RotaShiftChangeKindColumn = "published" | "changed" | "cancelled";

/** A warning someone chose to keep, with their reason (0078 kept_warnings). */
interface RotaKeptWarningColumn {
  readonly code: string;
  readonly reason: string;
  readonly byUserId: string | null;
  readonly byName: string | null;
  readonly at: string;
}

/** A shift as it stood, in a change record (0078 rota_shift_changes). */
interface RotaShiftSnapshotColumn {
  readonly staffMemberId: string | null;
  readonly role: string;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly breakMinutes: number;
  readonly spaceId: string | null;
  readonly eventId: string | null;
  readonly note: string | null;
  readonly status: string;
}

export const staffMembers = pgTable("staff_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  /** The person's own account, when they have one. */
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  displayName: varchar("display_name", { length: 120 }).notNull(),
  email: varchar("email", { length: 255 }),
  phone: varchar("phone", { length: 40 }),
  employmentType: varchar("employment_type", { length: 20 }).$type<StaffEmploymentTypeColumn>().notNull(),
  skills: text("skills").array().$type<RotaSkillColumn[]>().notNull().default(sql`'{}'::text[]`),
  /** Licensing (Scotland) Act 2005 sch 3: the training before selling alcohol. */
  barTrainedOn: date("bar_trained_on"),
  /** Only for someone under 18: the day they turn 18. */
  turns18On: date("turns_18_on"),
  rightToWorkCheckedOn: date("right_to_work_checked_on"),
  rightToWorkExpiresOn: date("right_to_work_expires_on"),
  /** Opted out of the 48-hour average in writing (Working Time Regulations 1998 reg 5). */
  workingTimeOptOut: boolean("working_time_opt_out").notNull().default(false),
  isActive: boolean("is_active").notNull().default(true),
  revision: integer("revision").notNull().default(1),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("staff_members_id_venue_unique").on(table.id, table.venueId),
  uniqueIndex("staff_members_one_per_account").on(table.venueId, table.userId).where(sql`${table.userId} IS NOT NULL`),
  index("staff_members_venue_name_idx").on(table.venueId, table.displayName),
  check("staff_members_name", sql`length(btrim(${table.displayName})) > 0`),
  check("staff_members_employment", sql`${table.employmentType} IN ('employed', 'casual', 'agency')`),
  check("staff_members_skills", sql`${table.skills} <@ ARRAY['setup', 'bar', 'duty_manager', 'first_aid', 'av']::text[]`),
  check("staff_members_right_to_work", sql`${table.rightToWorkExpiresOn} IS NULL OR (${table.rightToWorkCheckedOn} IS NOT NULL AND ${table.rightToWorkExpiresOn} >= ${table.rightToWorkCheckedOn})`),
  check("staff_members_revision", sql`${table.revision} >= 1`),
]);

// Drizzle 0.45 cannot encode ON DELETE SET NULL for one column of a composite
// key (0050's precedent), so the event and room keys are declared without an
// action here; 0078 sets only event_id or space_id to null when those go.
export const rotaShifts = pgTable("rota_shifts", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  /** Null for a need nobody fills yet. */
  staffMemberId: uuid("staff_member_id"),
  role: varchar("role", { length: 20 }).$type<RotaSkillColumn>().notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  breakMinutes: integer("break_minutes").notNull().default(0),
  eventId: uuid("event_id"),
  spaceId: uuid("space_id"),
  note: varchar("note", { length: 500 }),
  status: varchar("status", { length: 20 }).$type<RotaShiftStatusColumn>().notNull().default("draft"),
  keptWarnings: jsonb("kept_warnings").$type<RotaKeptWarningColumn[]>().notNull().default(sql`'[]'::jsonb`),
  revision: integer("revision").notNull().default(1),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  /** Whole hours between the cancellation and the shift's start. */
  cancellationNoticeHours: integer("cancellation_notice_hours"),
}, (table) => [
  unique("rota_shifts_id_venue_unique").on(table.id, table.venueId),
  foreignKey({ columns: [table.staffMemberId, table.venueId], foreignColumns: [staffMembers.id, staffMembers.venueId], name: "rota_shifts_staff_venue_fk" }),
  foreignKey({ columns: [table.eventId, table.venueId], foreignColumns: [events.id, events.venueId], name: "rota_shifts_event_venue_fk" }),
  foreignKey({ columns: [table.spaceId, table.venueId], foreignColumns: [spaces.id, spaces.venueId], name: "rota_shifts_space_venue_fk" }),
  index("rota_shifts_venue_starts_idx").on(table.venueId, table.startsAt),
  index("rota_shifts_staff_starts_idx").on(table.staffMemberId, table.startsAt),
  index("rota_shifts_event_idx").on(table.eventId),
  check("rota_shifts_role", sql`${table.role} IN ('setup', 'bar', 'duty_manager', 'first_aid', 'av')`),
  check("rota_shifts_time", sql`${table.endsAt} > ${table.startsAt} AND ${table.endsAt} - ${table.startsAt} <= interval '24 hours'`),
  check("rota_shifts_break", sql`${table.breakMinutes} >= 0 AND make_interval(mins => ${table.breakMinutes}) < ${table.endsAt} - ${table.startsAt}`),
  check("rota_shifts_status", sql`${table.status} IN ('draft', 'published', 'cancelled')`),
  check("rota_shifts_published", sql`(${table.status} = 'draft') = (${table.publishedAt} IS NULL)`),
  check("rota_shifts_cancelled", sql`(${table.status} = 'cancelled') = (${table.cancelledAt} IS NOT NULL) AND (${table.cancelledAt} IS NULL) = (${table.cancellationNoticeHours} IS NULL) AND (${table.cancellationNoticeHours} IS NULL OR ${table.cancellationNoticeHours} >= 0)`),
  check("rota_shifts_note", sql`${table.note} IS NULL OR length(btrim(${table.note})) > 0`),
  check("rota_shifts_kept_warnings", sql`jsonb_typeof(${table.keptWarnings}) = 'array'`),
  check("rota_shifts_revision", sql`${table.revision} >= 1`),
]);

export const staffUnavailability = pgTable("staff_unavailability", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  staffMemberId: uuid("staff_member_id").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  reason: varchar("reason", { length: 20 }).$type<StaffUnavailabilityReasonColumn>().notNull(),
  note: varchar("note", { length: 300 }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({ columns: [table.staffMemberId, table.venueId], foreignColumns: [staffMembers.id, staffMembers.venueId], name: "staff_unavailability_staff_venue_fk" }),
  index("staff_unavailability_staff_starts_idx").on(table.staffMemberId, table.startsAt),
  index("staff_unavailability_venue_starts_idx").on(table.venueId, table.startsAt),
  check("staff_unavailability_time", sql`${table.endsAt} > ${table.startsAt} AND ${table.endsAt} - ${table.startsAt} <= interval '366 days'`),
  check("staff_unavailability_reason", sql`${table.reason} IN ('leave', 'unavailable')`),
  check("staff_unavailability_note", sql`${table.note} IS NULL OR length(btrim(${table.note})) > 0`),
]);

/** Append-only: 0078's trigger refuses any update or delete. */
export const rotaShiftChanges = pgTable("rota_shift_changes", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull(),
  shiftId: uuid("shift_id").notNull(),
  kind: varchar("kind", { length: 20 }).$type<RotaShiftChangeKindColumn>().notNull(),
  changedBy: uuid("changed_by").references(() => users.id, { onDelete: "set null" }),
  changedAt: timestamp("changed_at", { withTimezone: true }).defaultNow().notNull(),
  /** Whole hours between the change and the shift's start as it stood. */
  noticeHours: integer("notice_hours").notNull(),
  before: jsonb("before").$type<RotaShiftSnapshotColumn>(),
  after: jsonb("after").$type<RotaShiftSnapshotColumn>(),
}, (table) => [
  foreignKey({ columns: [table.shiftId, table.venueId], foreignColumns: [rotaShifts.id, rotaShifts.venueId], name: "rota_shift_changes_shift_venue_fk" }),
  index("rota_shift_changes_shift_idx").on(table.shiftId, table.changedAt),
  index("rota_shift_changes_venue_idx").on(table.venueId, table.changedAt),
  check("rota_shift_changes_kind", sql`${table.kind} IN ('published', 'changed', 'cancelled')`),
  check("rota_shift_changes_notice", sql`${table.noticeHours} >= 0`),
  check("rota_shift_changes_states", sql`(${table.before} IS NULL OR jsonb_typeof(${table.before}) = 'object') AND (${table.after} IS NULL OR jsonb_typeof(${table.after}) = 'object') AND (${table.kind} <> 'published' OR (${table.before} IS NULL AND ${table.after} IS NOT NULL)) AND (${table.kind} <> 'changed' OR (${table.before} IS NOT NULL AND ${table.after} IS NOT NULL)) AND (${table.kind} <> 'cancelled' OR (${table.before} IS NOT NULL AND ${table.after} IS NULL))`),
]);

// ---------------------------------------------------------------------------
// 31. OmniTwin Foundry durable execution control (migration 0053).
//
// These declarations intentionally use DB-local structural types. The raw
// migration is authoritative for state-transition, append-only, partial-index,
// cost, deadline, kill-scope, and fencing triggers. In particular, admission
// remains admitted_awaiting_executor and does not create a submit command.
// ---------------------------------------------------------------------------

type FoundryDbProviderKind =
  | "local_cpu"
  | "local_cuda"
  | "runpod"
  | "aws"
  | "azure"
  | "gcp"
  | "self_hosted_cluster"
  | "other";

type FoundryDbProviderCommandKind =
  | "provider_submit"
  | "provider_reconcile"
  | "provider_poll"
  | "provider_checkpoint"
  | "provider_stop";

type FoundryDbProviderCommandState =
  | "pending"
  | "claimed"
  | "succeeded"
  | "failed"
  | "uncertain"
  | "cancelled";

type FoundryDbProviderLifecycleState =
  | "not_observed"
  | "unknown"
  | "queued"
  | "running"
  | "exited"
  | "terminated"
  | "not_found";

type FoundryDbExecutionState =
  | "admitted_awaiting_executor"
  | "authorized"
  | "submit_pending"
  | "provider_unknown"
  | "queued"
  | "running"
  | "checkpointing"
  | "stop_pending"
  | "terminating"
  | "termination_unconfirmed"
  | "validating"
  | "terminal_succeeded"
  | "terminal_failed"
  | "terminal_cancelled"
  | "terminal_killed"
  | "terminal_budget_exceeded"
  | "terminal_validation_failed"
  | "terminal_provider_lost";

export const foundryExecutionPolicies = pgTable("foundry_execution_policies", {
  executionPolicySha256: varchar("execution_policy_sha256", { length: 71 }).primaryKey(),
  policyId: varchar("policy_id", { length: 120 }).notNull(),
  schemaVersion: varchar("schema_version", { length: 80 }).notNull(),
  maximumAttempts: integer("maximum_attempts").notNull(),
  deterministicRetryDelaySeconds: jsonb("deterministic_retry_delay_seconds").$type<number[]>().notNull(),
  maximumWallClockSeconds: integer("maximum_wall_clock_seconds").notNull(),
  orchestrationOverheadSeconds: integer("orchestration_overhead_seconds").notNull(),
  workerSelfDeadlineSeconds: integer("worker_self_deadline_seconds").notNull(),
  providerMaximumExecutionTtlSeconds: integer("provider_maximum_execution_ttl_seconds").notNull(),
  dispatchWindowTtlSeconds: integer("dispatch_window_ttl_seconds").notNull(),
  leaseTtlSeconds: integer("lease_ttl_seconds").notNull(),
  heartbeatIntervalSeconds: integer("heartbeat_interval_seconds").notNull(),
  observationIntervalSeconds: integer("observation_interval_seconds").notNull(),
  checkpointIntervalSeconds: integer("checkpoint_interval_seconds"),
  cancelGracePeriodSeconds: integer("cancel_grace_period_seconds").notNull(),
  terminationGracePeriodSeconds: integer("termination_grace_period_seconds").notNull(),
  terminationConfirmationTimeoutSeconds: integer("termination_confirmation_timeout_seconds").notNull(),
  pricingSnapshotMaximumAgeSeconds: integer("pricing_snapshot_maximum_age_seconds").notNull(),
  costObservationMaximumAgeSeconds: integer("cost_observation_maximum_age_seconds").notNull(),
  executionConfirmationTtlSeconds: integer("execution_confirmation_ttl_seconds").notNull(),
  computeApprovalTtlSeconds: integer("compute_approval_ttl_seconds").notNull(),
  costWarningMicroUsd: bigint("cost_warning_micro_usd", { mode: "bigint" }).notNull(),
  costHardStopMicroUsd: bigint("cost_hard_stop_micro_usd", { mode: "bigint" }).notNull(),
  terminationReserveMicroUsd: bigint("termination_reserve_micro_usd", { mode: "bigint" }).notNull(),
  absoluteCostCapMicroUsd: bigint("absolute_cost_cap_micro_usd", { mode: "bigint" }).notNull(),
  policyJson: jsonb("policy_json").$type<Record<string, unknown>>().notNull(),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("foundry_policy_id_digest_unique").on(table.policyId, table.executionPolicySha256),
  unique("foundry_policy_runtime_exact_unique").on(
    table.executionPolicySha256, table.maximumWallClockSeconds, table.orchestrationOverheadSeconds,
    table.workerSelfDeadlineSeconds, table.providerMaximumExecutionTtlSeconds,
    table.cancelGracePeriodSeconds, table.terminationGracePeriodSeconds,
    table.terminationConfirmationTimeoutSeconds, table.costWarningMicroUsd,
    table.costHardStopMicroUsd, table.terminationReserveMicroUsd, table.absoluteCostCapMicroUsd,
  ),
  unique("foundry_policy_actor_idempotency_unique").on(table.registeredByUserId, table.idempotencyKey),
]);

export const foundryProviderAdapterArtifacts = pgTable("foundry_provider_adapter_artifacts", {
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).primaryKey(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  artifactRef: text("artifact_ref").notNull(),
  artifactJson: jsonb("artifact_json").$type<Record<string, unknown>>().notNull(),
  reviewedBy: varchar("reviewed_by", { length: 160 }).notNull(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("foundry_adapter_artifact_exact_unique").on(
    table.providerAdapterArtifactSha256, table.providerKind,
    table.providerAdapterId, table.providerAdapterVersion,
  ),
  unique("foundry_adapter_artifact_actor_idem_unique").on(table.registeredByUserId, table.idempotencyKey),
]);

export const foundryProviderDeployments = pgTable("foundry_provider_deployments", {
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }).primaryKey(),
  deploymentId: varchar("deployment_id", { length: 120 }).notNull(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).notNull(),
  accountProjectAlias: varchar("account_project_alias", { length: 120 }).notNull(),
  region: varchar("region", { length: 120 }).notNull(),
  dataResidency: varchar("data_residency", { length: 120 }).notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  deploymentJson: jsonb("deployment_json").$type<Record<string, unknown>>().notNull(),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.providerAdapterArtifactSha256, table.providerKind,
      table.providerAdapterId, table.providerAdapterVersion,
    ],
    foreignColumns: [
      foundryProviderAdapterArtifacts.providerAdapterArtifactSha256,
      foundryProviderAdapterArtifacts.providerKind,
      foundryProviderAdapterArtifacts.providerAdapterId,
      foundryProviderAdapterArtifacts.providerAdapterVersion,
    ],
    name: "foundry_deployment_adapter_fk",
  }).onDelete("restrict"),
  unique("foundry_deployment_exact_unique").on(
    table.providerDeploymentSha256, table.providerKind, table.providerAdapterId,
    table.providerAdapterVersion, table.providerAdapterArtifactSha256,
  ),
  unique("foundry_deployment_actor_idempotency_unique").on(table.registeredByUserId, table.idempotencyKey),
]);

export const foundryProviderRequestProfiles = pgTable("foundry_provider_request_profiles", {
  providerRequestProfileSha256: varchar("provider_request_profile_sha256", { length: 71 }).primaryKey(),
  profileId: varchar("profile_id", { length: 120 }).notNull(),
  profileVersion: varchar("profile_version", { length: 120 }).notNull(),
  schemaVersion: varchar("schema_version", { length: 80 }).notNull(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).notNull(),
  providerAdapterConfigurationSha256: varchar("provider_adapter_configuration_sha256", { length: 71 }).notNull(),
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }).notNull(),
  targetKind: varchar("target_kind", { length: 30 }).$type<"local_worker" | "remote_worker_pool">().notNull(),
  targetId: varchar("target_id", { length: 120 }).notNull(),
  maximumApiCallSeconds: integer("maximum_api_call_seconds").notNull(),
  profileJson: jsonb("profile_json").$type<Record<string, unknown>>().notNull(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.providerDeploymentSha256, table.providerKind, table.providerAdapterId,
      table.providerAdapterVersion, table.providerAdapterArtifactSha256,
    ],
    foreignColumns: [
      foundryProviderDeployments.providerDeploymentSha256,
      foundryProviderDeployments.providerKind,
      foundryProviderDeployments.providerAdapterId,
      foundryProviderDeployments.providerAdapterVersion,
      foundryProviderDeployments.providerAdapterArtifactSha256,
    ],
    name: "foundry_provider_request_profile_deployment_fk",
  }).onDelete("restrict"),
  unique("foundry_provider_request_profile_id_version_unique").on(table.profileId, table.profileVersion),
  unique("foundry_provider_request_profile_exact_unique").on(
    table.providerRequestProfileSha256, table.profileId, table.profileVersion,
    table.providerKind, table.providerAdapterId, table.providerAdapterVersion,
    table.providerAdapterArtifactSha256, table.providerAdapterConfigurationSha256,
    table.providerDeploymentSha256,
  ),
  unique("foundry_provider_request_profile_actor_idem_unique").on(
    table.registeredByUserId, table.idempotencyKey,
  ),
]);

export const foundryTrustedWorkerProfiles = pgTable("foundry_trusted_worker_profiles", {
  workerProfileSha256: varchar("worker_profile_sha256", { length: 71 }).primaryKey(),
  profileId: varchar("profile_id", { length: 120 }).notNull(),
  profileVersion: varchar("profile_version", { length: 120 }).notNull(),
  operationClass: varchar("operation_class", { length: 40 }).$type<
    | "read_only_inspection"
    | "deterministic_transformation"
    | "model_inference"
    | "model_training"
    | "redistribution_packaging"
    | "public_release"
  >().notNull(),
  containerImage: text("container_image").notNull(),
  networkAccess: varchar("network_access", { length: 30 }).$type<"none" | "object_storage_only" | "restricted">().notNull(),
  localExecutionAllowed: boolean("local_execution_allowed").notNull(),
  profileJson: jsonb("profile_json").$type<Record<string, unknown>>().notNull(),
  reviewedBy: varchar("reviewed_by", { length: 160 }).notNull(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("foundry_worker_profile_id_version_unique").on(table.profileId, table.profileVersion),
  unique("foundry_worker_profile_exact_unique").on(table.workerProfileSha256, table.operationClass),
  unique("foundry_worker_profile_actor_idem_unique").on(table.registeredByUserId, table.idempotencyKey),
]);

export const foundryJobs = pgTable("foundry_jobs", {
  jobId: varchar("job_id", { length: 120 }).primaryKey(),
  envelopeId: varchar("envelope_id", { length: 120 }).notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  schemaVersion: varchar("schema_version", { length: 80 }).notNull(),
  executionIntent: varchar("execution_intent", { length: 20 }).$type<"execute">().notNull(),
  authority: varchar("authority", { length: 20 }).$type<"none">().notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  jobSpecSha256: varchar("job_spec_sha256", { length: 71 }).notNull(),
  providerPlanSha256: varchar("provider_plan_sha256", { length: 71 }).notNull(),
  reviewedIngestManifestSha256: varchar("reviewed_ingest_manifest_sha256", { length: 71 }).notNull(),
  intakeAdmissionResultSha256: varchar("intake_admission_result_sha256", { length: 71 }).notNull(),
  intakeStagingIndexSha256: varchar("intake_staging_index_sha256", { length: 71 }).notNull(),
  executionPolicySha256: varchar("execution_policy_sha256", { length: 71 }).notNull(),
  computeApprovalId: varchar("compute_approval_id", { length: 120 }),
  pricingSnapshotSha256: varchar("pricing_snapshot_sha256", { length: 71 }).notNull(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).notNull(),
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }).notNull(),
  trustedWorkerProfileSetSha256: varchar("trusted_worker_profile_set_sha256", { length: 71 }).notNull(),
  trustedWorkerProfileCount: integer("trusted_worker_profile_count").notNull(),
  pricingCurrency: char("pricing_currency", { length: 3 }).$type<"USD">().notNull(),
  pricingSnapshotObservedAt: timestamp("pricing_snapshot_observed_at", { withTimezone: true }).notNull(),
  providerPlanPlannedAt: timestamp("provider_plan_planned_at", { withTimezone: true }).notNull(),
  pricingSnapshotExpiresAt: timestamp("pricing_snapshot_expires_at", { withTimezone: true }).notNull(),
  estimatedCostMicroUsd: bigint("estimated_cost_micro_usd", { mode: "bigint" }).notNull(),
  budgetCapMicroUsd: bigint("budget_cap_micro_usd", { mode: "bigint" }).notNull(),
  costWarningMicroUsd: bigint("cost_warning_micro_usd", { mode: "bigint" }).notNull(),
  costHardStopMicroUsd: bigint("cost_hard_stop_micro_usd", { mode: "bigint" }).notNull(),
  terminationReserveMicroUsd: bigint("termination_reserve_micro_usd", { mode: "bigint" }).notNull(),
  absoluteCostCapMicroUsd: bigint("absolute_cost_cap_micro_usd", { mode: "bigint" }).notNull(),
  maxWallClockSeconds: integer("max_wall_clock_seconds").notNull(),
  orchestrationOverheadSeconds: integer("orchestration_overhead_seconds").notNull(),
  cancelGraceSeconds: integer("cancel_grace_seconds").notNull(),
  terminationGraceSeconds: integer("termination_grace_seconds").notNull(),
  workerSelfDeadlineSeconds: integer("worker_self_deadline_seconds").notNull(),
  terminationConfirmationTimeoutSeconds: integer("termination_confirmation_timeout_seconds").notNull(),
  providerMaximumExecutionTtlSeconds: integer("provider_maximum_execution_ttl_seconds").notNull(),
  killSwitchEnabled: boolean("kill_switch_enabled").notNull(),
  dispatchDeadline: timestamp("dispatch_deadline", { withTimezone: true }).notNull(),
  envelopeCreatedAt: timestamp("envelope_created_at", { withTimezone: true }).notNull(),
  executionEnvelopeJson: jsonb("execution_envelope_json").$type<Record<string, unknown>>().notNull(),
  jobSpecJson: jsonb("job_spec_json").$type<Record<string, unknown>>().notNull(),
  reviewedIngestManifestJson: jsonb("reviewed_ingest_manifest_json").$type<Record<string, unknown>>().notNull(),
  providerPlanJson: jsonb("provider_plan_json").$type<Record<string, unknown>>().notNull(),
  intakeAdmissionResultJson: jsonb("intake_admission_result_json").$type<Record<string, unknown>>().notNull(),
  intakeStagingIndexJson: jsonb("intake_staging_index_json").$type<Record<string, unknown>>().notNull(),
  executionPolicyJson: jsonb("execution_policy_json").$type<Record<string, unknown>>().notNull(),
  pricingSnapshotJson: jsonb("pricing_snapshot_json").$type<Record<string, unknown>>().notNull(),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("foundry_jobs_envelope_unique").on(table.envelopeId),
  unique("foundry_jobs_job_project_unique").on(table.jobId, table.projectId),
  unique("foundry_jobs_actor_idempotency_unique").on(table.registeredByUserId, table.idempotencyKey),
  unique("foundry_jobs_confirmation_subject_unique").on(
    table.jobId, table.projectId, table.executionEnvelopeSha256, table.jobSpecSha256,
  ),
  unique("foundry_jobs_rights_subject_unique").on(
    table.jobId, table.projectId, table.executionEnvelopeSha256, table.jobSpecSha256,
    table.reviewedIngestManifestSha256, table.executionPolicySha256,
  ),
  unique("foundry_jobs_compute_subject_unique").on(
    table.jobId, table.projectId, table.executionEnvelopeSha256, table.jobSpecSha256,
    table.providerKind, table.providerAdapterId, table.providerAdapterVersion,
    table.budgetCapMicroUsd, table.providerAdapterArtifactSha256,
    table.providerDeploymentSha256, table.computeApprovalId,
  ),
  unique("foundry_jobs_worker_set_unique").on(
    table.jobId, table.projectId, table.executionEnvelopeSha256, table.providerPlanSha256,
    table.trustedWorkerProfileSetSha256,
  ),
  unique("foundry_jobs_exact_envelope_unique").on(
    table.jobId, table.projectId, table.executionEnvelopeSha256, table.jobSpecSha256,
    table.providerPlanSha256, table.reviewedIngestManifestSha256, table.executionPolicySha256,
    table.intakeAdmissionResultSha256, table.intakeStagingIndexSha256, table.pricingSnapshotSha256,
    table.providerKind, table.providerAdapterId, table.providerAdapterVersion,
    table.providerAdapterArtifactSha256, table.providerDeploymentSha256,
    table.trustedWorkerProfileSetSha256, table.trustedWorkerProfileCount,
    table.pricingSnapshotExpiresAt, table.budgetCapMicroUsd,
    table.costWarningMicroUsd, table.costHardStopMicroUsd, table.terminationReserveMicroUsd,
    table.absoluteCostCapMicroUsd, table.maxWallClockSeconds, table.orchestrationOverheadSeconds,
    table.cancelGraceSeconds,
    table.terminationGraceSeconds, table.workerSelfDeadlineSeconds,
    table.terminationConfirmationTimeoutSeconds, table.providerMaximumExecutionTtlSeconds,
    table.dispatchDeadline,
  ),
  foreignKey({
    columns: [
      table.executionPolicySha256, table.maxWallClockSeconds, table.orchestrationOverheadSeconds,
      table.workerSelfDeadlineSeconds, table.providerMaximumExecutionTtlSeconds,
      table.cancelGraceSeconds, table.terminationGraceSeconds,
      table.terminationConfirmationTimeoutSeconds, table.costWarningMicroUsd,
      table.costHardStopMicroUsd, table.terminationReserveMicroUsd, table.absoluteCostCapMicroUsd,
    ],
    foreignColumns: [
      foundryExecutionPolicies.executionPolicySha256,
      foundryExecutionPolicies.maximumWallClockSeconds,
      foundryExecutionPolicies.orchestrationOverheadSeconds,
      foundryExecutionPolicies.workerSelfDeadlineSeconds,
      foundryExecutionPolicies.providerMaximumExecutionTtlSeconds,
      foundryExecutionPolicies.cancelGracePeriodSeconds,
      foundryExecutionPolicies.terminationGracePeriodSeconds,
      foundryExecutionPolicies.terminationConfirmationTimeoutSeconds,
      foundryExecutionPolicies.costWarningMicroUsd,
      foundryExecutionPolicies.costHardStopMicroUsd,
      foundryExecutionPolicies.terminationReserveMicroUsd,
      foundryExecutionPolicies.absoluteCostCapMicroUsd,
    ],
    name: "foundry_jobs_execution_policy_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [
      table.providerAdapterArtifactSha256, table.providerKind,
      table.providerAdapterId, table.providerAdapterVersion,
    ],
    foreignColumns: [
      foundryProviderAdapterArtifacts.providerAdapterArtifactSha256,
      foundryProviderAdapterArtifacts.providerKind,
      foundryProviderAdapterArtifacts.providerAdapterId,
      foundryProviderAdapterArtifacts.providerAdapterVersion,
    ],
    name: "foundry_jobs_adapter_artifact_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [
      table.providerDeploymentSha256, table.providerKind, table.providerAdapterId,
      table.providerAdapterVersion, table.providerAdapterArtifactSha256,
    ],
    foreignColumns: [
      foundryProviderDeployments.providerDeploymentSha256,
      foundryProviderDeployments.providerKind,
      foundryProviderDeployments.providerAdapterId,
      foundryProviderDeployments.providerAdapterVersion,
      foundryProviderDeployments.providerAdapterArtifactSha256,
    ],
    name: "foundry_jobs_deployment_fk",
  }).onDelete("restrict"),
]);

export const foundryJobWorkerProfiles = pgTable("foundry_job_worker_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  providerPlanSha256: varchar("provider_plan_sha256", { length: 71 }).notNull(),
  trustedWorkerProfileSetSha256: varchar("trusted_worker_profile_set_sha256", { length: 71 }).notNull(),
  stageId: varchar("stage_id", { length: 120 }).notNull(),
  workerProfileSha256: varchar("worker_profile_sha256", { length: 71 }).notNull(),
  operationClass: varchar("operation_class", { length: 40 }).$type<
    | "read_only_inspection"
    | "deterministic_transformation"
    | "model_inference"
    | "model_training"
    | "redistribution_packaging"
    | "public_release"
  >().notNull(),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.jobId, table.projectId, table.executionEnvelopeSha256,
      table.providerPlanSha256, table.trustedWorkerProfileSetSha256,
    ],
    foreignColumns: [
      foundryJobs.jobId, foundryJobs.projectId, foundryJobs.executionEnvelopeSha256,
      foundryJobs.providerPlanSha256, foundryJobs.trustedWorkerProfileSetSha256,
    ],
    name: "foundry_job_worker_set_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.workerProfileSha256, table.operationClass],
    foreignColumns: [foundryTrustedWorkerProfiles.workerProfileSha256, foundryTrustedWorkerProfiles.operationClass],
    name: "foundry_job_worker_profile_fk",
  }).onDelete("restrict"),
  unique("foundry_job_worker_stage_unique").on(table.jobId, table.stageId),
  unique("foundry_job_worker_actor_idem_unique").on(table.registeredByUserId, table.idempotencyKey),
]);

export const foundryRightsPolicyVersions = pgTable("foundry_rights_policy_versions", {
  policyVersion: varchar("policy_version", { length: 120 }).notNull(),
  policyDefinitionSha256: varchar("policy_definition_sha256", { length: 71 }).notNull(),
  policyEvidenceSha256: varchar("policy_evidence_sha256", { length: 71 }).notNull(),
  generation: bigint("generation", { mode: "bigint" }).notNull(),
  maximumApprovalTtlSeconds: integer("maximum_approval_ttl_seconds").notNull(),
  policyDefinitionJson: jsonb("policy_definition_json").$type<Record<string, unknown>>().notNull(),
  effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  primaryKey({
    columns: [table.policyVersion, table.generation],
    name: "foundry_rights_policy_pk",
  }),
  unique("foundry_rights_policy_generation_unique").on(
    table.policyVersion, table.policyDefinitionSha256, table.generation,
  ),
  unique("foundry_rights_policy_exact_unique").on(
    table.policyVersion, table.policyDefinitionSha256, table.policyEvidenceSha256,
    table.generation, table.maximumApprovalTtlSeconds,
  ),
  unique("foundry_rights_policy_actor_idempotency_unique").on(table.registeredByUserId, table.idempotencyKey),
]);

export const foundryRightsPolicyRevocations = pgTable("foundry_rights_policy_revocations", {
  id: uuid("id").primaryKey().defaultRandom(),
  policyVersion: varchar("policy_version", { length: 120 }).notNull(),
  policyDefinitionSha256: varchar("policy_definition_sha256", { length: 71 }).notNull(),
  policyGeneration: bigint("policy_generation", { mode: "bigint" }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }).notNull(),
  reason: text("reason").notNull(),
  revokedByUserId: uuid("revoked_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [table.policyVersion, table.policyDefinitionSha256, table.policyGeneration],
    foreignColumns: [
      foundryRightsPolicyVersions.policyVersion,
      foundryRightsPolicyVersions.policyDefinitionSha256,
      foundryRightsPolicyVersions.generation,
    ],
    name: "foundry_rights_policy_revocation_fk",
  }).onDelete("restrict"),
  unique("foundry_rights_policy_one_revocation_unique").on(
    table.policyVersion, table.policyDefinitionSha256, table.policyGeneration,
  ),
  unique("foundry_rights_policy_revocation_actor_idem_unique").on(table.revokedByUserId, table.idempotencyKey),
]);

export const foundryRightsApprovals = pgTable("foundry_rights_approvals", {
  id: varchar("id", { length: 120 }).primaryKey(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  jobSpecSha256: varchar("job_spec_sha256", { length: 71 }).notNull(),
  reviewedIngestManifestSha256: varchar("reviewed_ingest_manifest_sha256", { length: 71 }).notNull(),
  executionPolicySha256: varchar("execution_policy_sha256", { length: 71 }).notNull(),
  policyVersion: varchar("policy_version", { length: 120 }).notNull(),
  policyDefinitionSha256: varchar("policy_definition_sha256", { length: 71 }).notNull(),
  policyEvidenceSha256: varchar("policy_evidence_sha256", { length: 71 }).notNull(),
  policyGeneration: bigint("policy_generation", { mode: "bigint" }).notNull(),
  policyMaximumApprovalTtlSeconds: integer("policy_maximum_approval_ttl_seconds").notNull(),
  decision: varchar("decision", { length: 20 }).$type<"allowed">().notNull(),
  decidedBy: varchar("decided_by", { length: 160 }).notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  rightsApprovalSha256: varchar("rights_approval_sha256", { length: 71 }).notNull(),
  rightsApprovalJson: jsonb("rights_approval_json").$type<Record<string, unknown>>().notNull(),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [table.jobId, table.projectId, table.executionEnvelopeSha256, table.jobSpecSha256, table.reviewedIngestManifestSha256, table.executionPolicySha256],
    foreignColumns: [foundryJobs.jobId, foundryJobs.projectId, foundryJobs.executionEnvelopeSha256, foundryJobs.jobSpecSha256, foundryJobs.reviewedIngestManifestSha256, foundryJobs.executionPolicySha256],
    name: "foundry_rights_job_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [
      table.policyVersion, table.policyDefinitionSha256,
      table.policyEvidenceSha256, table.policyGeneration,
      table.policyMaximumApprovalTtlSeconds,
    ],
    foreignColumns: [
      foundryRightsPolicyVersions.policyVersion,
      foundryRightsPolicyVersions.policyDefinitionSha256,
      foundryRightsPolicyVersions.policyEvidenceSha256,
      foundryRightsPolicyVersions.generation,
      foundryRightsPolicyVersions.maximumApprovalTtlSeconds,
    ],
    name: "foundry_rights_policy_fk",
  }).onDelete("restrict"),
  unique("foundry_rights_actor_idempotency_unique").on(table.registeredByUserId, table.idempotencyKey),
  unique("foundry_rights_exact_subject_unique").on(
    table.id, table.jobId, table.projectId, table.executionEnvelopeSha256, table.jobSpecSha256,
    table.reviewedIngestManifestSha256, table.executionPolicySha256,
    table.policyVersion, table.policyDefinitionSha256, table.policyEvidenceSha256,
    table.policyGeneration, table.policyMaximumApprovalTtlSeconds, table.rightsApprovalSha256,
  ),
]);

export const foundryDerivativeRightsPolicyVersions = pgTable("foundry_derivative_rights_policy_versions", {
  authority: varchar("authority", { length: 20 }).$type<"none">().notNull(),
  policyVersion: varchar("policy_version", { length: 120 }).notNull(),
  policyDefinitionSha256: varchar("policy_definition_sha256", { length: 71 }).notNull(),
  generation: bigint("generation", { mode: "bigint" }).notNull(),
  maximumApprovalTtlSeconds: integer("maximum_approval_ttl_seconds").notNull(),
  effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
  policyDefinitionJson: jsonb("policy_definition_json").$type<Record<string, unknown>>().notNull(),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  primaryKey({
    columns: [table.policyVersion, table.generation],
    name: "foundry_derivative_policy_pk",
  }),
  unique("foundry_derivative_policy_generation_unique").on(
    table.policyVersion, table.policyDefinitionSha256, table.generation,
  ),
  unique("foundry_derivative_policy_subject_unique").on(
    table.policyVersion, table.policyDefinitionSha256, table.generation,
    table.maximumApprovalTtlSeconds,
  ),
  unique("foundry_derivative_policy_actor_idem_unique").on(
    table.registeredByUserId, table.idempotencyKey,
  ),
]);

export const foundryDerivativeRightsPolicyRevocations = pgTable("foundry_derivative_rights_policy_revocations", {
  id: uuid("id").primaryKey().defaultRandom(),
  authority: varchar("authority", { length: 20 }).$type<"none">().notNull(),
  revocationId: varchar("revocation_id", { length: 120 }).notNull(),
  policyVersion: varchar("policy_version", { length: 120 }).notNull(),
  policyDefinitionSha256: varchar("policy_definition_sha256", { length: 71 }).notNull(),
  policyGeneration: bigint("policy_generation", { mode: "bigint" }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }).notNull(),
  revokedBy: varchar("revoked_by", { length: 160 }).notNull(),
  reason: text("reason").notNull(),
  revocationSha256: varchar("revocation_sha256", { length: 71 }).notNull(),
  revocationJson: jsonb("revocation_json").$type<Record<string, unknown>>().notNull(),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [table.policyVersion, table.policyDefinitionSha256, table.policyGeneration],
    foreignColumns: [
      foundryDerivativeRightsPolicyVersions.policyVersion,
      foundryDerivativeRightsPolicyVersions.policyDefinitionSha256,
      foundryDerivativeRightsPolicyVersions.generation,
    ],
    name: "foundry_derivative_revocation_policy_fk",
  }).onDelete("restrict"),
  unique("foundry_derivative_revocation_exact_unique").on(
    table.policyVersion, table.policyDefinitionSha256, table.policyGeneration,
    table.revocationSha256,
  ),
  unique("foundry_derivative_revocation_id_unique").on(table.revocationId),
  unique("foundry_derivative_revocation_actor_idem_unique").on(
    table.registeredByUserId, table.idempotencyKey,
  ),
  index("foundry_derivative_revocation_effective_idx").on(
    table.policyVersion, table.policyDefinitionSha256, table.policyGeneration,
    table.revokedAt, table.recordedAt, table.id,
  ),
]);

export const foundryDerivativeRightsApprovals = pgTable("foundry_derivative_rights_approvals", {
  approvalId: varchar("approval_id", { length: 120 }).primaryKey(),
  authority: varchar("authority", { length: 20 }).$type<"none">().notNull(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  jobSpecSha256: varchar("job_spec_sha256", { length: 71 }).notNull(),
  jobSubjectSha256: varchar("job_subject_sha256", { length: 71 }).notNull(),
  ingestManifestSha256: varchar("ingest_manifest_sha256", { length: 71 }).notNull(),
  jobSpecJson: jsonb("job_spec_json").$type<Record<string, unknown>>().notNull(),
  ingestManifestJson: jsonb("ingest_manifest_json").$type<Record<string, unknown>>().notNull(),
  policyVersion: varchar("policy_version", { length: 120 }).notNull(),
  policyDefinitionSha256: varchar("policy_definition_sha256", { length: 71 }).notNull(),
  policyGeneration: bigint("policy_generation", { mode: "bigint" }).notNull(),
  policyMaximumApprovalTtlSeconds: integer("policy_maximum_approval_ttl_seconds").notNull(),
  stageId: varchar("stage_id", { length: 120 }).notNull(),
  operationId: varchar("operation_id", { length: 96 }).$type<"normalize_mesh_glb/v0">().notNull(),
  derivativeClass: varchar("derivative_class", { length: 120 })
    .$type<"lossless_internal_format_normalization">().notNull(),
  assetId: varchar("asset_id", { length: 120 }).notNull(),
  rightsBasis: varchar("rights_basis", { length: 40 }).$type<
    | "customer_owned"
    | "explicit_licence"
    | "vendor_export_terms"
    | "written_permission"
    | "public_domain"
  >().notNull(),
  termsReference: text("terms_reference").notNull(),
  termsReviewedAt: timestamp("terms_reviewed_at", { withTimezone: true }).notNull(),
  termsEvidenceArtifactId: varchar("terms_evidence_artifact_id", { length: 120 }).notNull(),
  termsEvidenceSha256: varchar("terms_evidence_sha256", { length: 71 }).notNull(),
  termsEvidenceSizeBytes: bigint("terms_evidence_size_bytes", { mode: "bigint" }).notNull(),
  termsEvidenceMediaType: varchar("terms_evidence_media_type", { length: 160 }).notNull(),
  termsEvidenceCapturedAt: timestamp("terms_evidence_captured_at", { withTimezone: true }).notNull(),
  decision: varchar("decision", { length: 20 }).$type<"allowed">().notNull(),
  decidedBy: varchar("decided_by", { length: 160 }).notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  derivativeRightsApprovalSha256: varchar("derivative_rights_approval_sha256", { length: 71 }).notNull(),
  derivativeRightsApprovalJson: jsonb("derivative_rights_approval_json").$type<Record<string, unknown>>().notNull(),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.policyVersion, table.policyDefinitionSha256, table.policyGeneration,
      table.policyMaximumApprovalTtlSeconds,
    ],
    foreignColumns: [
      foundryDerivativeRightsPolicyVersions.policyVersion,
      foundryDerivativeRightsPolicyVersions.policyDefinitionSha256,
      foundryDerivativeRightsPolicyVersions.generation,
      foundryDerivativeRightsPolicyVersions.maximumApprovalTtlSeconds,
    ],
    name: "foundry_derivative_approval_policy_fk",
  }).onDelete("restrict"),
  unique("foundry_derivative_approval_actor_idem_unique").on(
    table.registeredByUserId, table.idempotencyKey,
  ),
  unique("foundry_derivative_approval_exact_subject_unique").on(
    table.approvalId, table.jobId, table.projectId, table.jobSubjectSha256,
    table.ingestManifestSha256, table.policyVersion,
    table.policyDefinitionSha256, table.policyGeneration, table.stageId,
    table.operationId, table.assetId, table.derivativeRightsApprovalSha256,
  ),
]);

/**
 * Inline, bounded byte custody for legal/terms evidence. These rows are
 * authenticated review evidence only: authority and execution eligibility are
 * frozen to none/false by migration guards.
 */
export const foundryDerivativeTermsEvidenceCustodyV1 = pgTable(
  "foundry_derivative_terms_evidence_custody_v1",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    authority: varchar("authority", { length: 20 }).$type<"none">().notNull(),
    executionEligible: boolean("execution_eligible").$type<false>().notNull(),
    artifactId: varchar("artifact_id", { length: 120 }).notNull(),
    sha256: varchar("sha256", { length: 71 }).notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    mediaType: varchar("media_type", { length: 160 }).notNull(),
    evidenceBytes: bytea("evidence_bytes").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
    storageMode: varchar("storage_mode", { length: 40 })
      .$type<"postgres_inline_bytea_v1">()
      .notNull(),
    custodyRequestSha256: varchar("custody_request_sha256", { length: 71 }).notNull(),
    custodyRequestJson: jsonb("custody_request_json").$type<Record<string, unknown>>().notNull(),
    custodyReceiptSha256: varchar("custody_receipt_sha256", { length: 71 }).notNull(),
    custodyReceiptJson: jsonb("custody_receipt_json").$type<Record<string, unknown>>().notNull(),
    registeredByUserId: uuid("registered_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    idempotencyKey: varchar("idempotency_key", { length: 120 }).notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    unique("foundry_derivative_terms_custody_artifact_unique").on(table.artifactId),
    unique("foundry_derivative_terms_custody_receipt_unique").on(table.custodyReceiptSha256),
    unique("foundry_derivative_terms_custody_id_receipt_unique").on(
      table.id,
      table.custodyReceiptSha256,
    ),
    unique("foundry_derivative_terms_custody_exact_unique").on(
      table.id,
      table.artifactId,
      table.sha256,
      table.sizeBytes,
      table.mediaType,
      table.capturedAt,
      table.custodyReceiptSha256,
    ),
    unique("foundry_derivative_terms_custody_actor_idem_unique").on(
      table.registeredByUserId,
      table.idempotencyKey,
    ),
    index("foundry_derivative_terms_custody_digest_idx").on(
      table.sha256,
      table.sizeBytes,
      table.recordedAt,
    ),
  ],
);

/**
 * Platform-admin review receipts over exact 0054 approval metadata and exact
 * custodied bytes. Acceptance is only for a later registry attestation; it is
 * never an execution approval.
 */
export const foundryDerivativeRightsReviewsV1 = pgTable(
  "foundry_derivative_rights_reviews_v1",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    authority: varchar("authority", { length: 20 }).$type<"none">().notNull(),
    executionEligible: boolean("execution_eligible").$type<false>().notNull(),
    approvalId: varchar("approval_id", { length: 120 })
      .notNull()
      .references(() => foundryDerivativeRightsApprovals.approvalId, { onDelete: "restrict" }),
    derivativeRightsApprovalSha256: varchar("derivative_rights_approval_sha256", { length: 71 })
      .notNull(),
    termsCustodyId: uuid("terms_custody_id").notNull(),
    termsCustodyReceiptSha256: varchar("terms_custody_receipt_sha256", { length: 71 }).notNull(),
    decision: varchar("decision", { length: 48 })
      .$type<"accepted_for_registry_attestation" | "rejected">()
      .notNull(),
    rationale: text("rationale").notNull(),
    reviewRequestSha256: varchar("review_request_sha256", { length: 71 }).notNull(),
    reviewRequestJson: jsonb("review_request_json").$type<Record<string, unknown>>().notNull(),
    reviewReceiptSha256: varchar("review_receipt_sha256", { length: 71 }).notNull(),
    reviewReceiptJson: jsonb("review_receipt_json").$type<Record<string, unknown>>().notNull(),
    reviewedByUserId: uuid("reviewed_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    idempotencyKey: varchar("idempotency_key", { length: 120 }).notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }).notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.termsCustodyId, table.termsCustodyReceiptSha256],
      foreignColumns: [
        foundryDerivativeTermsEvidenceCustodyV1.id,
        foundryDerivativeTermsEvidenceCustodyV1.custodyReceiptSha256,
      ],
      name: "foundry_derivative_rights_review_custody_fk",
    }).onDelete("restrict"),
    unique("foundry_derivative_rights_review_approval_unique").on(table.approvalId),
    unique("foundry_derivative_rights_review_receipt_unique").on(table.reviewReceiptSha256),
    unique("foundry_derivative_rights_review_actor_idem_unique").on(
      table.reviewedByUserId,
      table.idempotencyKey,
    ),
    index("foundry_derivative_rights_review_custody_idx").on(
      table.termsCustodyId,
      table.reviewedAt,
    ),
  ],
);

/**
 * Database-authenticated attestations over the exact accepted derivative-rights
 * review, approval, and terms-evidence custody graph. Registry authority is
 * evidence authority only; these rows remain execution-ineligible.
 */
export const foundryDerivativeRightsRegistryAttestationsV1 = pgTable(
  "foundry_derivative_rights_registry_attestations_v1",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    registryAuthority: varchar("registry_authority", { length: 64 })
      .$type<"authenticated_registry_attestation_v1">()
      .notNull(),
    executionEligible: boolean("execution_eligible").$type<false>().notNull(),
    approvalId: varchar("approval_id", { length: 120 })
      .notNull()
      .references(() => foundryDerivativeRightsApprovals.approvalId, { onDelete: "restrict" }),
    derivativeRightsApprovalSha256: varchar("derivative_rights_approval_sha256", {
      length: 71,
    }).notNull(),
    reviewId: uuid("review_id")
      .notNull()
      .references(() => foundryDerivativeRightsReviewsV1.id, { onDelete: "restrict" }),
    reviewReceiptSha256: varchar("review_receipt_sha256", { length: 71 }).notNull(),
    termsCustodyId: uuid("terms_custody_id")
      .notNull()
      .references(() => foundryDerivativeTermsEvidenceCustodyV1.id, { onDelete: "restrict" }),
    termsCustodyReceiptSha256: varchar("terms_custody_receipt_sha256", { length: 71 }).notNull(),
    policyVersion: varchar("policy_version", { length: 120 }).notNull(),
    policyDefinitionSha256: varchar("policy_definition_sha256", { length: 71 }).notNull(),
    policyGeneration: bigint("policy_generation", { mode: "bigint" }).notNull(),
    jobSubjectSha256: varchar("job_subject_sha256", { length: 71 }).notNull(),
    ingestManifestSha256: varchar("ingest_manifest_sha256", { length: 71 }).notNull(),
    stageId: varchar("stage_id", { length: 120 }).notNull(),
    operationId: varchar("operation_id", { length: 96 })
      .$type<"normalize_mesh_glb/v0">()
      .notNull(),
    derivativeClass: varchar("derivative_class", { length: 120 })
      .$type<"lossless_internal_format_normalization">()
      .notNull(),
    assetId: varchar("asset_id", { length: 120 }).notNull(),
    approvalExpiresAt: timestamp("approval_expires_at", { withTimezone: true }).notNull(),
    registrationRequestSha256: varchar("registration_request_sha256", { length: 71 }).notNull(),
    registrationRequestJson: jsonb("registration_request_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    registryAttestationSha256: varchar("registry_attestation_sha256", { length: 71 }).notNull(),
    registryAttestationJson: jsonb("registry_attestation_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    attestedByUserId: uuid("attested_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    idempotencyKey: varchar("idempotency_key", { length: 120 }).notNull(),
    attestedAt: timestamp("attested_at", { withTimezone: true }).notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    unique("foundry_derivative_registry_attestation_review_unique").on(table.reviewId),
    unique("foundry_derivative_registry_attestation_approval_unique").on(table.approvalId),
    unique("foundry_derivative_registry_attestation_digest_unique").on(
      table.registryAttestationSha256,
    ),
    unique("foundry_derivative_registry_attestation_exact_unique").on(
      table.id,
      table.registryAttestationSha256,
      table.approvalId,
      table.derivativeRightsApprovalSha256,
      table.reviewId,
      table.reviewReceiptSha256,
      table.termsCustodyId,
      table.termsCustodyReceiptSha256,
    ),
    unique("foundry_derivative_registry_attestation_actor_idem_unique").on(
      table.attestedByUserId,
      table.idempotencyKey,
    ),
    index("foundry_derivative_registry_attestation_policy_idx").on(
      table.policyVersion,
      table.policyDefinitionSha256,
      table.policyGeneration,
      table.attestedAt,
    ),
  ],
);

/** Append-only, authenticated invalidation of a registry attestation. */
export const foundryDerivativeRightsRegistryAttestationRevocationsV1 = pgTable(
  "foundry_derivative_rights_registry_attestation_revocations_v1",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    registryAuthority: varchar("registry_authority", { length: 64 })
      .$type<"authenticated_registry_attestation_v1">()
      .notNull(),
    executionEligible: boolean("execution_eligible").$type<false>().notNull(),
    attestationId: uuid("attestation_id")
      .notNull()
      .references(() => foundryDerivativeRightsRegistryAttestationsV1.id, { onDelete: "restrict" }),
    registryAttestationSha256: varchar("registry_attestation_sha256", { length: 71 }).notNull(),
    reason: text("reason").notNull(),
    revocationRequestSha256: varchar("revocation_request_sha256", { length: 71 }).notNull(),
    revocationRequestJson: jsonb("revocation_request_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    attestationRevocationSha256: varchar("attestation_revocation_sha256", { length: 71 }).notNull(),
    attestationRevocationJson: jsonb("attestation_revocation_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    revokedByUserId: uuid("revoked_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    idempotencyKey: varchar("idempotency_key", { length: 120 }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }).notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    unique("foundry_derivative_registry_revocation_one_unique").on(table.attestationId),
    unique("foundry_derivative_registry_revocation_digest_unique").on(
      table.attestationRevocationSha256,
    ),
    unique("foundry_derivative_registry_revocation_actor_idem_unique").on(
      table.revokedByUserId,
      table.idempotencyKey,
    ),
  ],
);

/**
 * Atomic one-time reservation of an authority-none V1 derivative candidate.
 * This table intentionally has no foreign-key or service path to runtime
 * execution, provider-command, or release authority.
 */
export const foundryDerivativeExecutionAuthorizationCandidatesV1 = pgTable(
  "foundry_derivative_execution_authorization_candidates_v1",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    authority: varchar("authority", { length: 20 }).$type<"none">().notNull(),
    executionEligible: boolean("execution_eligible").$type<false>().notNull(),
    dispatchEnabled: boolean("dispatch_enabled").$type<false>().notNull(),
    outputDisposition: varchar("output_disposition", { length: 40 })
      .$type<"quarantine_only">()
      .notNull(),
    approvalId: varchar("approval_id", { length: 120 })
      .notNull()
      .references(() => foundryDerivativeRightsApprovals.approvalId, { onDelete: "restrict" }),
    derivativeRightsApprovalSha256: varchar("derivative_rights_approval_sha256", {
      length: 71,
    }).notNull(),
    reviewId: uuid("review_id")
      .notNull()
      .references(() => foundryDerivativeRightsReviewsV1.id, { onDelete: "restrict" }),
    reviewReceiptSha256: varchar("review_receipt_sha256", { length: 71 }).notNull(),
    attestationId: uuid("attestation_id")
      .notNull()
      .references(() => foundryDerivativeRightsRegistryAttestationsV1.id, { onDelete: "restrict" }),
    registryAttestationSha256: varchar("registry_attestation_sha256", { length: 71 }).notNull(),
    baseExecutionSubjectSha256: varchar("base_execution_subject_sha256", { length: 71 }).notNull(),
    baseExecutionSubjectJson: jsonb("base_execution_subject_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    projectId: varchar("project_id", { length: 120 }).notNull(),
    jobId: varchar("job_id", { length: 120 })
      .notNull()
      .references(() => foundryJobs.jobId, { onDelete: "restrict" }),
    jobSpecSha256: varchar("job_spec_sha256", { length: 71 }).notNull(),
    executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
    ingestManifestSha256: varchar("ingest_manifest_sha256", { length: 71 }).notNull(),
    jobSubjectSha256: varchar("job_subject_sha256", { length: 71 }).notNull(),
    workerProfileSha256: varchar("worker_profile_sha256", { length: 71 }).notNull(),
    operationClass: varchar("operation_class", { length: 40 })
      .$type<"deterministic_transformation">()
      .notNull(),
    bindingSetSha256: varchar("binding_set_sha256", { length: 71 }).notNull(),
    bindingSetJson: jsonb("binding_set_json").$type<Record<string, unknown>>().notNull(),
    restrictionLineageSetSha256: varchar("restriction_lineage_set_sha256", { length: 71 }).notNull(),
    restrictionLineageSetJson: jsonb("restriction_lineage_set_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    outputPolicySha256: varchar("output_policy_sha256", { length: 71 }).notNull(),
    outputPolicyJson: jsonb("output_policy_json").$type<Record<string, unknown>>().notNull(),
    reservationRequestSha256: varchar("reservation_request_sha256", { length: 71 }).notNull(),
    reservationRequestJson: jsonb("reservation_request_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    reservationId: uuid("reservation_id").defaultRandom().notNull(),
    candidateReservationReceiptSha256: varchar("candidate_reservation_receipt_sha256", {
      length: 71,
    }).notNull(),
    candidateReservationReceiptJson: jsonb("candidate_reservation_receipt_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    candidateSha256: varchar("candidate_sha256", { length: 71 }).notNull(),
    candidateJson: jsonb("candidate_json").$type<Record<string, unknown>>().notNull(),
    reservedByUserId: uuid("reserved_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    idempotencyKey: varchar("idempotency_key", { length: 120 }).notNull(),
    assembledAt: timestamp("assembled_at", { withTimezone: true }).notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    unique("foundry_derivative_candidate_review_unique").on(table.reviewId),
    unique("foundry_derivative_candidate_approval_unique").on(table.approvalId),
    unique("foundry_derivative_candidate_attestation_unique").on(table.attestationId),
    unique("foundry_derivative_candidate_base_subject_unique").on(
      table.baseExecutionSubjectSha256,
    ),
    unique("foundry_derivative_candidate_subject_unique").on(table.candidateSha256),
    unique("foundry_derivative_candidate_reservation_unique").on(table.reservationId),
    unique("foundry_derivative_candidate_reservation_receipt_unique").on(
      table.candidateReservationReceiptSha256,
    ),
    unique("foundry_derivative_candidate_actor_idem_unique").on(
      table.reservedByUserId,
      table.idempotencyKey,
    ),
    index("foundry_derivative_candidate_job_idx").on(
      table.jobId,
      table.projectId,
      table.assembledAt,
    ),
  ],
);

export const foundryComputeApprovals = pgTable("foundry_compute_approvals", {
  approvalId: varchar("approval_id", { length: 120 }).primaryKey(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  jobSpecSha256: varchar("job_spec_sha256", { length: 71 }).notNull(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).notNull(),
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }).notNull(),
  jobBudgetCapMicroUsd: bigint("job_budget_cap_micro_usd", { mode: "bigint" }).notNull(),
  maximumCostMicroUsd: bigint("maximum_cost_micro_usd", { mode: "bigint" }).notNull(),
  approvedBy: varchar("approved_by", { length: 160 }).notNull(),
  approvedAt: timestamp("approved_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  computeApprovalSha256: varchar("compute_approval_sha256", { length: 71 }).notNull(),
  computeApprovalJson: jsonb("compute_approval_json").$type<Record<string, unknown>>().notNull(),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.jobId, table.projectId, table.executionEnvelopeSha256, table.jobSpecSha256,
      table.providerKind, table.providerAdapterId, table.providerAdapterVersion,
      table.jobBudgetCapMicroUsd, table.providerAdapterArtifactSha256,
      table.providerDeploymentSha256, table.approvalId,
    ],
    foreignColumns: [
      foundryJobs.jobId, foundryJobs.projectId, foundryJobs.executionEnvelopeSha256,
      foundryJobs.jobSpecSha256, foundryJobs.providerKind, foundryJobs.providerAdapterId,
      foundryJobs.providerAdapterVersion, foundryJobs.budgetCapMicroUsd,
      foundryJobs.providerAdapterArtifactSha256, foundryJobs.providerDeploymentSha256,
      foundryJobs.computeApprovalId,
    ],
    name: "foundry_compute_job_fk",
  }).onDelete("restrict"),
  unique("foundry_compute_actor_idempotency_unique").on(table.registeredByUserId, table.idempotencyKey),
  unique("foundry_compute_exact_subject_unique").on(
    table.approvalId, table.jobId, table.projectId, table.executionEnvelopeSha256, table.jobSpecSha256,
    table.providerKind, table.providerAdapterId, table.providerAdapterVersion,
    table.providerAdapterArtifactSha256, table.providerDeploymentSha256, table.maximumCostMicroUsd,
    table.computeApprovalSha256,
  ),
]);

export const foundryExecutionConfirmations = pgTable("foundry_execution_confirmations", {
  confirmationId: varchar("confirmation_id", { length: 120 }).primaryKey(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  jobSpecSha256: varchar("job_spec_sha256", { length: 71 }).notNull(),
  confirmedBy: varchar("confirmed_by", { length: 160 }).notNull(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  confirmationSha256: varchar("confirmation_sha256", { length: 71 }).notNull(),
  confirmationJson: jsonb("confirmation_json").$type<Record<string, unknown>>().notNull(),
  registeredByUserId: uuid("registered_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  registeredAt: timestamp("registered_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [table.jobId, table.projectId, table.executionEnvelopeSha256, table.jobSpecSha256],
    foreignColumns: [foundryJobs.jobId, foundryJobs.projectId, foundryJobs.executionEnvelopeSha256, foundryJobs.jobSpecSha256],
    name: "foundry_confirmations_job_fk",
  }).onDelete("restrict"),
  unique("foundry_confirmations_actor_idempotency_unique").on(table.registeredByUserId, table.idempotencyKey),
  unique("foundry_confirmations_exact_subject_unique").on(
    table.confirmationId, table.jobId, table.projectId, table.executionEnvelopeSha256,
    table.jobSpecSha256, table.confirmationSha256,
  ),
]);

export const foundryExecutions = pgTable("foundry_executions", {
  id: uuid("id").primaryKey().defaultRandom(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  executionSubjectSha256: varchar("execution_subject_sha256", { length: 71 }).notNull(),
  executionSubjectJson: jsonb("execution_subject_json").$type<Record<string, unknown>>().notNull(),
  jobSpecSha256: varchar("job_spec_sha256", { length: 71 }).notNull(),
  providerPlanSha256: varchar("provider_plan_sha256", { length: 71 }).notNull(),
  reviewedIngestManifestSha256: varchar("reviewed_ingest_manifest_sha256", { length: 71 }).notNull(),
  intakeAdmissionResultSha256: varchar("intake_admission_result_sha256", { length: 71 }).notNull(),
  intakeStagingIndexSha256: varchar("intake_staging_index_sha256", { length: 71 }).notNull(),
  executionPolicySha256: varchar("execution_policy_sha256", { length: 71 }).notNull(),
  pricingSnapshotSha256: varchar("pricing_snapshot_sha256", { length: 71 }).notNull(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).notNull(),
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }).notNull(),
  trustedWorkerProfileSetSha256: varchar("trusted_worker_profile_set_sha256", { length: 71 }).notNull(),
  trustedWorkerProfileCount: integer("trusted_worker_profile_count").notNull(),
  pricingCurrency: char("pricing_currency", { length: 3 }).$type<"USD">().notNull(),
  pricingSnapshotExpiresAt: timestamp("pricing_snapshot_expires_at", { withTimezone: true }).notNull(),
  budgetCapMicroUsd: bigint("budget_cap_micro_usd", { mode: "bigint" }).notNull(),
  costWarningMicroUsd: bigint("cost_warning_micro_usd", { mode: "bigint" }).notNull(),
  costHardStopMicroUsd: bigint("cost_hard_stop_micro_usd", { mode: "bigint" }).notNull(),
  terminationReserveMicroUsd: bigint("termination_reserve_micro_usd", { mode: "bigint" }).notNull(),
  absoluteCostCapMicroUsd: bigint("absolute_cost_cap_micro_usd", { mode: "bigint" }).notNull(),
  maxWallClockSeconds: integer("max_wall_clock_seconds").notNull(),
  orchestrationOverheadSeconds: integer("orchestration_overhead_seconds").notNull(),
  cancelGraceSeconds: integer("cancel_grace_seconds").notNull(),
  terminationGraceSeconds: integer("termination_grace_seconds").notNull(),
  workerSelfDeadlineSeconds: integer("worker_self_deadline_seconds").notNull(),
  terminationConfirmationTimeoutSeconds: integer("termination_confirmation_timeout_seconds").notNull(),
  providerMaximumExecutionTtlSeconds: integer("provider_maximum_execution_ttl_seconds").notNull(),
  dispatchDeadline: timestamp("dispatch_deadline", { withTimezone: true }).notNull(),
  rightsApprovalId: varchar("rights_approval_id", { length: 120 }).notNull(),
  rightsApprovalSha256: varchar("rights_approval_sha256", { length: 71 }).notNull(),
  rightsPolicyVersion: varchar("rights_policy_version", { length: 120 }).notNull(),
  rightsPolicyDefinitionSha256: varchar("rights_policy_definition_sha256", { length: 71 }).notNull(),
  rightsPolicyEvidenceSha256: varchar("rights_policy_evidence_sha256", { length: 71 }).notNull(),
  rightsPolicyGeneration: bigint("rights_policy_generation", { mode: "bigint" }).notNull(),
  rightsPolicyMaximumApprovalTtlSeconds: integer("rights_policy_maximum_approval_ttl_seconds").notNull(),
  computeApprovalId: varchar("compute_approval_id", { length: 120 }),
  computeApprovalSha256: varchar("compute_approval_sha256", { length: 71 }),
  computeApprovalMaximumCostMicroUsd: bigint("compute_approval_maximum_cost_micro_usd", { mode: "bigint" }),
  confirmationId: varchar("confirmation_id", { length: 120 }).notNull(),
  confirmationSha256: varchar("confirmation_sha256", { length: 71 }).notNull(),
  state: varchar("state", { length: 40 }).$type<FoundryDbExecutionState>().notNull().default("admitted_awaiting_executor"),
  lastAttemptOrdinal: integer("last_attempt_ordinal").notNull().default(0),
  fencingToken: bigint("fencing_token", { mode: "bigint" }).notNull().default(0n),
  totalCostMicroUsd: bigint("total_cost_micro_usd", { mode: "bigint" }).notNull().default(0n),
  cancelRequested: boolean("cancel_requested").notNull().default(false),
  revision: bigint("revision", { mode: "bigint" }).notNull().default(0n),
  admittedByUserId: uuid("admitted_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  admittedAt: timestamp("admitted_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.jobId, table.projectId, table.executionEnvelopeSha256, table.jobSpecSha256,
      table.providerPlanSha256, table.reviewedIngestManifestSha256, table.executionPolicySha256,
      table.intakeAdmissionResultSha256, table.intakeStagingIndexSha256, table.pricingSnapshotSha256,
      table.providerKind, table.providerAdapterId, table.providerAdapterVersion,
      table.providerAdapterArtifactSha256, table.providerDeploymentSha256,
      table.trustedWorkerProfileSetSha256, table.trustedWorkerProfileCount,
      table.pricingSnapshotExpiresAt, table.budgetCapMicroUsd,
      table.costWarningMicroUsd, table.costHardStopMicroUsd, table.terminationReserveMicroUsd,
      table.absoluteCostCapMicroUsd, table.maxWallClockSeconds, table.orchestrationOverheadSeconds,
      table.cancelGraceSeconds,
      table.terminationGraceSeconds, table.workerSelfDeadlineSeconds,
      table.terminationConfirmationTimeoutSeconds, table.providerMaximumExecutionTtlSeconds,
      table.dispatchDeadline,
    ],
    foreignColumns: [
      foundryJobs.jobId, foundryJobs.projectId, foundryJobs.executionEnvelopeSha256,
      foundryJobs.jobSpecSha256, foundryJobs.providerPlanSha256,
      foundryJobs.reviewedIngestManifestSha256, foundryJobs.executionPolicySha256,
      foundryJobs.intakeAdmissionResultSha256, foundryJobs.intakeStagingIndexSha256,
      foundryJobs.pricingSnapshotSha256, foundryJobs.providerKind, foundryJobs.providerAdapterId,
      foundryJobs.providerAdapterVersion, foundryJobs.providerAdapterArtifactSha256,
      foundryJobs.providerDeploymentSha256, foundryJobs.trustedWorkerProfileSetSha256,
      foundryJobs.trustedWorkerProfileCount, foundryJobs.pricingSnapshotExpiresAt,
      foundryJobs.budgetCapMicroUsd, foundryJobs.costWarningMicroUsd,
      foundryJobs.costHardStopMicroUsd, foundryJobs.terminationReserveMicroUsd,
      foundryJobs.absoluteCostCapMicroUsd, foundryJobs.maxWallClockSeconds,
      foundryJobs.orchestrationOverheadSeconds, foundryJobs.cancelGraceSeconds,
      foundryJobs.terminationGraceSeconds,
      foundryJobs.workerSelfDeadlineSeconds, foundryJobs.terminationConfirmationTimeoutSeconds,
      foundryJobs.providerMaximumExecutionTtlSeconds, foundryJobs.dispatchDeadline,
    ],
    name: "foundry_exec_job_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [
      table.rightsApprovalId, table.jobId, table.projectId, table.executionEnvelopeSha256,
      table.jobSpecSha256, table.reviewedIngestManifestSha256, table.executionPolicySha256,
      table.rightsPolicyVersion, table.rightsPolicyDefinitionSha256,
      table.rightsPolicyEvidenceSha256, table.rightsPolicyGeneration,
      table.rightsPolicyMaximumApprovalTtlSeconds,
      table.rightsApprovalSha256,
    ],
    foreignColumns: [
      foundryRightsApprovals.id, foundryRightsApprovals.jobId, foundryRightsApprovals.projectId,
      foundryRightsApprovals.executionEnvelopeSha256, foundryRightsApprovals.jobSpecSha256,
      foundryRightsApprovals.reviewedIngestManifestSha256,
      foundryRightsApprovals.executionPolicySha256, foundryRightsApprovals.policyVersion,
      foundryRightsApprovals.policyDefinitionSha256, foundryRightsApprovals.policyEvidenceSha256,
      foundryRightsApprovals.policyGeneration,
      foundryRightsApprovals.policyMaximumApprovalTtlSeconds,
      foundryRightsApprovals.rightsApprovalSha256,
    ],
    name: "foundry_exec_rights_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [
      table.computeApprovalId, table.jobId, table.projectId, table.executionEnvelopeSha256,
      table.jobSpecSha256, table.providerKind, table.providerAdapterId,
      table.providerAdapterVersion, table.providerAdapterArtifactSha256,
      table.providerDeploymentSha256, table.computeApprovalMaximumCostMicroUsd,
      table.computeApprovalSha256,
    ],
    foreignColumns: [
      foundryComputeApprovals.approvalId, foundryComputeApprovals.jobId,
      foundryComputeApprovals.projectId, foundryComputeApprovals.executionEnvelopeSha256,
      foundryComputeApprovals.jobSpecSha256, foundryComputeApprovals.providerKind,
      foundryComputeApprovals.providerAdapterId, foundryComputeApprovals.providerAdapterVersion,
      foundryComputeApprovals.providerAdapterArtifactSha256,
      foundryComputeApprovals.providerDeploymentSha256,
      foundryComputeApprovals.maximumCostMicroUsd,
      foundryComputeApprovals.computeApprovalSha256,
    ],
    name: "foundry_exec_compute_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [
      table.confirmationId, table.jobId, table.projectId,
      table.executionEnvelopeSha256, table.jobSpecSha256, table.confirmationSha256,
    ],
    foreignColumns: [
      foundryExecutionConfirmations.confirmationId, foundryExecutionConfirmations.jobId,
      foundryExecutionConfirmations.projectId,
      foundryExecutionConfirmations.executionEnvelopeSha256,
      foundryExecutionConfirmations.jobSpecSha256,
      foundryExecutionConfirmations.confirmationSha256,
    ],
    name: "foundry_exec_confirmation_fk",
  }).onDelete("restrict"),
  unique("foundry_exec_job_unique").on(table.jobId, table.projectId),
  unique("foundry_exec_confirmation_consumption_unique").on(table.confirmationId),
  unique("foundry_exec_actor_idempotency_unique").on(table.admittedByUserId, table.idempotencyKey),
  unique("foundry_exec_scope_unique").on(
    table.id, table.projectId, table.jobId, table.executionEnvelopeSha256,
    table.providerKind, table.providerAdapterId, table.providerAdapterVersion,
    table.providerAdapterArtifactSha256, table.providerDeploymentSha256,
  ),
  unique("foundry_exec_subject_unique").on(table.id, table.executionSubjectSha256),
  unique("foundry_exec_pricing_unique").on(table.id, table.pricingCurrency, table.pricingSnapshotSha256),
  index("foundry_exec_project_state_idx").on(table.projectId, table.state, table.updatedAt),
]);

export const foundryAttempts = pgTable("foundry_attempts", {
  id: uuid("id").primaryKey().defaultRandom(),
  executionId: uuid("execution_id").notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  executionSubjectSha256: varchar("execution_subject_sha256", { length: 71 }).notNull(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).notNull(),
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }).notNull(),
  attemptOrdinal: integer("attempt_ordinal").notNull(),
  fencingToken: bigint("fencing_token", { mode: "bigint" }).notNull(),
  state: varchar("state", { length: 40 }).$type<Exclude<FoundryDbExecutionState, "admitted_awaiting_executor">>().notNull().default("authorized"),
  providerExecutionRef: varchar("provider_execution_ref", { length: 240 }),
  providerAttemptRef: varchar("provider_attempt_ref", { length: 240 }),
  leaseOwner: varchar("lease_owner", { length: 160 }),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  observedCostMicroUsd: bigint("observed_cost_micro_usd", { mode: "bigint" }).notNull().default(0n),
  cancelRequested: boolean("cancel_requested").notNull().default(false),
  revision: bigint("revision", { mode: "bigint" }).notNull().default(0n),
  createdByUserId: uuid("created_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  wallClockDeadline: timestamp("wall_clock_deadline", { withTimezone: true }),
  cancelDeadline: timestamp("cancel_deadline", { withTimezone: true }),
  terminationDeadline: timestamp("termination_deadline", { withTimezone: true }),
  workerSelfDeadline: timestamp("worker_self_deadline", { withTimezone: true }),
  terminationConfirmationDeadline: timestamp("termination_confirmation_deadline", { withTimezone: true }),
  providerTtlDeadline: timestamp("provider_ttl_deadline", { withTimezone: true }),
}, (table) => [
  foreignKey({
    columns: [
      table.executionId, table.projectId, table.jobId, table.executionEnvelopeSha256,
      table.providerKind, table.providerAdapterId, table.providerAdapterVersion,
      table.providerAdapterArtifactSha256, table.providerDeploymentSha256,
    ],
    foreignColumns: [
      foundryExecutions.id, foundryExecutions.projectId, foundryExecutions.jobId,
      foundryExecutions.executionEnvelopeSha256, foundryExecutions.providerKind,
      foundryExecutions.providerAdapterId, foundryExecutions.providerAdapterVersion,
      foundryExecutions.providerAdapterArtifactSha256, foundryExecutions.providerDeploymentSha256,
    ],
    name: "foundry_attempt_execution_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.executionId, table.executionSubjectSha256],
    foreignColumns: [foundryExecutions.id, foundryExecutions.executionSubjectSha256],
    name: "foundry_attempt_execution_subject_fk",
  }).onDelete("restrict"),
  unique("foundry_attempt_execution_ordinal_unique").on(table.executionId, table.attemptOrdinal),
  unique("foundry_attempt_execution_fence_unique").on(table.executionId, table.fencingToken),
  unique("foundry_attempt_actor_idempotency_unique").on(table.createdByUserId, table.idempotencyKey),
  unique("foundry_attempt_scope_unique").on(
    table.id, table.executionId, table.projectId, table.jobId, table.executionEnvelopeSha256,
    table.providerKind, table.providerAdapterId, table.providerAdapterVersion,
    table.providerAdapterArtifactSha256, table.providerDeploymentSha256,
    table.attemptOrdinal, table.fencingToken,
  ),
  unique("foundry_attempt_subject_unique").on(
    table.id, table.executionId, table.executionSubjectSha256,
  ),
  uniqueIndex("foundry_attempt_one_nonterminal_unique")
    .on(table.executionId)
    .where(sql`left(${table.state}, 9) <> 'terminal_'`),
  index("foundry_attempt_execution_state_idx").on(table.executionId, table.state, table.updatedAt),
]);

export const foundryStopIntents = pgTable("foundry_stop_intents", {
  id: uuid("id").primaryKey().defaultRandom(),
  executionId: uuid("execution_id").notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  executionSubjectSha256: varchar("execution_subject_sha256", { length: 71 }).notNull(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).notNull(),
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }).notNull(),
  attemptId: uuid("attempt_id").notNull(),
  attemptOrdinal: integer("attempt_ordinal").notNull(),
  fencingToken: bigint("fencing_token", { mode: "bigint" }).notNull(),
  reasonCode: varchar("reason_code", { length: 40 }).$type<
    | "operator_cancel"
    | "kill_global"
    | "kill_provider"
    | "kill_project"
    | "kill_execution"
    | "kill_attempt"
    | "rights_revoked"
    | "cost_hard_stop"
    | "wall_clock_deadline"
    | "cancel_deadline"
    | "termination_deadline"
    | "worker_self_deadline"
    | "provider_ttl_deadline"
    | "checkpoint_effect_unknown"
  >().notNull(),
  priority: integer("priority").notNull(),
  targetTerminalState: varchar("target_terminal_state", { length: 40 }).$type<
    | "terminal_cancelled"
    | "terminal_killed"
    | "terminal_budget_exceeded"
    | "terminal_provider_lost"
  >().notNull(),
  sourceKind: varchar("source_kind", { length: 40 }).$type<
    | "operator_request"
    | "kill_switch_event"
    | "rights_policy_revocation"
    | "cost_observation"
    | "runtime_watchdog"
    | "provider_command"
  >().notNull(),
  sourceId: uuid("source_id").notNull(),
  sourceDigest: varchar("source_digest", { length: 71 }).notNull(),
  sourceRecordedAt: timestamp("source_recorded_at", { withTimezone: true }).notNull(),
  actorKind: varchar("actor_kind", { length: 30 }).$type<"operator" | "service" | "watchdog" | "system">().notNull(),
  actorKey: varchar("actor_key", { length: 160 }).notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  causationId: uuid("causation_id").notNull(),
  correlationId: uuid("correlation_id").notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.attemptId, table.executionId, table.projectId, table.jobId,
      table.executionEnvelopeSha256, table.providerKind, table.providerAdapterId,
      table.providerAdapterVersion, table.providerAdapterArtifactSha256,
      table.providerDeploymentSha256, table.attemptOrdinal, table.fencingToken,
    ],
    foreignColumns: [
      foundryAttempts.id, foundryAttempts.executionId, foundryAttempts.projectId,
      foundryAttempts.jobId, foundryAttempts.executionEnvelopeSha256,
      foundryAttempts.providerKind, foundryAttempts.providerAdapterId,
      foundryAttempts.providerAdapterVersion, foundryAttempts.providerAdapterArtifactSha256,
      foundryAttempts.providerDeploymentSha256, foundryAttempts.attemptOrdinal,
      foundryAttempts.fencingToken,
    ],
    name: "foundry_stop_intent_attempt_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.executionId, table.executionSubjectSha256],
    foreignColumns: [foundryExecutions.id, foundryExecutions.executionSubjectSha256],
    name: "foundry_stop_intent_subject_fk",
  }).onDelete("restrict"),
  unique("foundry_stop_intent_actor_idempotency_unique").on(table.actorKey, table.idempotencyKey),
  unique("foundry_stop_intent_source_unique").on(table.attemptId, table.sourceKind, table.sourceId),
  unique("foundry_stop_intent_exact_unique").on(
    table.id, table.executionId, table.attemptId, table.executionSubjectSha256, table.fencingToken,
  ),
]);

export const foundryPreparedProviderRequests = pgTable("foundry_prepared_provider_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  executionId: uuid("execution_id").notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  executionSubjectSha256: varchar("execution_subject_sha256", { length: 71 }).notNull(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).notNull(),
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }).notNull(),
  attemptId: uuid("attempt_id").notNull(),
  attemptOrdinal: integer("attempt_ordinal").notNull(),
  fencingToken: bigint("fencing_token", { mode: "bigint" }).notNull(),
  commandKind: varchar("command_kind", { length: 40 }).$type<FoundryDbProviderCommandKind>().notNull(),
  providerCommandId: uuid("provider_command_id").notNull(),
  commandSequence: bigint("command_sequence", { mode: "bigint" }).notNull(),
  stopIntentId: uuid("stop_intent_id"),
  providerRequestSha256: varchar("provider_request_sha256", { length: 71 }).notNull(),
  providerRequestJson: jsonb("provider_request_json").$type<Record<string, unknown>>().notNull(),
  providerRequestProfileId: varchar("provider_request_profile_id", { length: 120 }).notNull(),
  providerRequestProfileVersion: varchar("provider_request_profile_version", { length: 120 }).notNull(),
  providerRequestProfileSha256: varchar("provider_request_profile_sha256", { length: 71 }).notNull(),
  providerAdapterConfigurationSha256: varchar("provider_adapter_configuration_sha256", { length: 71 }).notNull(),
  providerIdempotencyKey: varchar("provider_idempotency_key", { length: 120 }).notNull(),
  providerClientRequestId: varchar("provider_client_request_id", { length: 120 }).notNull(),
  stageIds: jsonb("stage_ids").$type<string[]>().notNull(),
  maximumApiCallSeconds: integer("maximum_api_call_seconds").notNull(),
  preparedByActorKind: varchar("prepared_by_actor_kind", { length: 30 })
    .$type<"operator" | "service" | "watchdog" | "system">().notNull(),
  preparedByActorKey: varchar("prepared_by_actor_key", { length: 160 }).notNull(),
  preparedByUserId: uuid("prepared_by_user_id").references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  preparedAt: timestamp("prepared_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.attemptId, table.executionId, table.projectId, table.jobId,
      table.executionEnvelopeSha256, table.providerKind, table.providerAdapterId,
      table.providerAdapterVersion, table.providerAdapterArtifactSha256,
      table.providerDeploymentSha256, table.attemptOrdinal, table.fencingToken,
    ],
    foreignColumns: [
      foundryAttempts.id, foundryAttempts.executionId, foundryAttempts.projectId,
      foundryAttempts.jobId, foundryAttempts.executionEnvelopeSha256,
      foundryAttempts.providerKind, foundryAttempts.providerAdapterId,
      foundryAttempts.providerAdapterVersion, foundryAttempts.providerAdapterArtifactSha256,
      foundryAttempts.providerDeploymentSha256, foundryAttempts.attemptOrdinal,
      foundryAttempts.fencingToken,
    ],
    name: "foundry_prepared_request_attempt_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.executionId, table.executionSubjectSha256],
    foreignColumns: [foundryExecutions.id, foundryExecutions.executionSubjectSha256],
    name: "foundry_prepared_request_subject_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [
      table.stopIntentId, table.executionId, table.attemptId,
      table.executionSubjectSha256, table.fencingToken,
    ],
    foreignColumns: [
      foundryStopIntents.id, foundryStopIntents.executionId, foundryStopIntents.attemptId,
      foundryStopIntents.executionSubjectSha256, foundryStopIntents.fencingToken,
    ],
    name: "foundry_prepared_request_stop_intent_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [
      table.providerRequestProfileSha256, table.providerRequestProfileId,
      table.providerRequestProfileVersion, table.providerKind, table.providerAdapterId,
      table.providerAdapterVersion, table.providerAdapterArtifactSha256,
      table.providerAdapterConfigurationSha256, table.providerDeploymentSha256,
    ],
    foreignColumns: [
      foundryProviderRequestProfiles.providerRequestProfileSha256,
      foundryProviderRequestProfiles.profileId, foundryProviderRequestProfiles.profileVersion,
      foundryProviderRequestProfiles.providerKind, foundryProviderRequestProfiles.providerAdapterId,
      foundryProviderRequestProfiles.providerAdapterVersion,
      foundryProviderRequestProfiles.providerAdapterArtifactSha256,
      foundryProviderRequestProfiles.providerAdapterConfigurationSha256,
      foundryProviderRequestProfiles.providerDeploymentSha256,
    ],
    name: "foundry_prepared_request_profile_fk",
  }).onDelete("restrict"),
  unique("foundry_prepared_request_actor_idem_unique").on(table.preparedByActorKey, table.idempotencyKey),
  unique("foundry_prepared_request_exact_unique").on(
    table.id, table.providerCommandId, table.executionId, table.attemptId,
    table.executionSubjectSha256, table.commandSequence, table.commandKind,
    table.providerRequestSha256, table.providerRequestProfileId,
    table.providerRequestProfileVersion, table.providerRequestProfileSha256,
    table.providerAdapterConfigurationSha256, table.providerIdempotencyKey,
    table.providerClientRequestId, table.maximumApiCallSeconds,
    table.preparedByActorKind, table.preparedByActorKey,
  ),
  unique("foundry_prepared_request_command_unique").on(table.providerCommandId),
  unique("foundry_prepared_request_attempt_sequence_unique").on(table.attemptId, table.commandSequence),
]);

export const foundryKillSwitches = pgTable("foundry_kill_switches", {
  id: uuid("id").primaryKey().defaultRandom(),
  scope: varchar("scope", { length: 20 }).$type<"global" | "provider" | "project" | "execution" | "attempt">().notNull(),
  targetKey: varchar("target_key", { length: 320 }).notNull(),
  projectId: varchar("project_id", { length: 120 }),
  executionId: uuid("execution_id"),
  attemptId: uuid("attempt_id"),
  jobId: varchar("job_id", { length: 120 }),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }),
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }),
  attemptOrdinal: integer("attempt_ordinal"),
  fencingToken: bigint("fencing_token", { mode: "bigint" }),
  state: varchar("state", { length: 20 }).$type<"inactive" | "active">().notNull().default("inactive"),
  reason: text("reason").notNull(),
  lastChangedActorKind: varchar("last_changed_actor_kind", { length: 30 }).$type<"operator" | "service" | "watchdog" | "system">().notNull(),
  lastChangedActorKey: varchar("last_changed_actor_key", { length: 160 }).notNull(),
  lastChangedByUserId: uuid("last_changed_by_user_id").references(() => users.id, { onDelete: "restrict" }),
  revision: bigint("revision", { mode: "bigint" }).notNull().default(0n),
  createdByUserId: uuid("created_by_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.executionId, table.projectId, table.jobId, table.executionEnvelopeSha256,
      table.providerKind, table.providerAdapterId, table.providerAdapterVersion,
      table.providerAdapterArtifactSha256, table.providerDeploymentSha256,
    ],
    foreignColumns: [
      foundryExecutions.id, foundryExecutions.projectId, foundryExecutions.jobId,
      foundryExecutions.executionEnvelopeSha256, foundryExecutions.providerKind,
      foundryExecutions.providerAdapterId, foundryExecutions.providerAdapterVersion,
      foundryExecutions.providerAdapterArtifactSha256, foundryExecutions.providerDeploymentSha256,
    ],
    name: "foundry_kill_execution_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [
      table.attemptId, table.executionId, table.projectId, table.jobId,
      table.executionEnvelopeSha256, table.providerKind, table.providerAdapterId,
      table.providerAdapterVersion, table.providerAdapterArtifactSha256,
      table.providerDeploymentSha256, table.attemptOrdinal, table.fencingToken,
    ],
    foreignColumns: [
      foundryAttempts.id, foundryAttempts.executionId, foundryAttempts.projectId,
      foundryAttempts.jobId, foundryAttempts.executionEnvelopeSha256,
      foundryAttempts.providerKind, foundryAttempts.providerAdapterId,
      foundryAttempts.providerAdapterVersion, foundryAttempts.providerAdapterArtifactSha256,
      foundryAttempts.providerDeploymentSha256, foundryAttempts.attemptOrdinal,
      foundryAttempts.fencingToken,
    ],
    name: "foundry_kill_attempt_fk",
  }).onDelete("restrict"),
  unique("foundry_kill_actor_idempotency_unique").on(table.createdByUserId, table.idempotencyKey),
  unique("foundry_kill_exact_scope_unique").on(table.id, table.scope, table.targetKey),
  uniqueIndex("foundry_kill_one_global_unique")
    .on(table.scope)
    .where(sql`${table.scope} = 'global'`),
  uniqueIndex("foundry_kill_one_provider_unique")
    .on(table.providerKind, table.providerAdapterId, table.providerAdapterVersion)
    .where(sql`${table.scope} = 'provider'`),
  uniqueIndex("foundry_kill_one_project_unique")
    .on(table.projectId)
    .where(sql`${table.scope} = 'project'`),
  uniqueIndex("foundry_kill_one_execution_unique")
    .on(table.executionId)
    .where(sql`${table.scope} = 'execution'`),
  uniqueIndex("foundry_kill_one_attempt_unique")
    .on(table.attemptId)
    .where(sql`${table.scope} = 'attempt'`),
  index("foundry_kill_active_scope_idx").on(table.state, table.scope, table.targetKey),
]);

export const foundryKillSwitchEvents = pgTable("foundry_kill_switch_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  killSwitchId: uuid("kill_switch_id").notNull(),
  scope: varchar("scope", { length: 20 }).$type<"global" | "provider" | "project" | "execution" | "attempt">().notNull(),
  targetKey: varchar("target_key", { length: 320 }).notNull(),
  sequence: bigint("sequence", { mode: "bigint" }).notNull(),
  action: varchar("action", { length: 20 }).$type<"activate" | "release">().notNull(),
  actorKind: varchar("actor_kind", { length: 30 }).$type<"operator" | "service" | "watchdog" | "system">().notNull(),
  actorKey: varchar("actor_key", { length: 160 }).notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  causationId: uuid("causation_id"),
  correlationId: uuid("correlation_id").notNull(),
  expectedRevision: bigint("expected_revision", { mode: "bigint" }).notNull(),
  resultingRevision: bigint("resulting_revision", { mode: "bigint" }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  reason: text("reason").notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [table.killSwitchId, table.scope, table.targetKey],
    foreignColumns: [foundryKillSwitches.id, foundryKillSwitches.scope, foundryKillSwitches.targetKey],
    name: "foundry_kill_event_switch_fk",
  }).onDelete("restrict"),
  unique("foundry_kill_event_sequence_unique").on(table.killSwitchId, table.sequence),
  unique("foundry_kill_event_actor_idempotency_unique").on(table.actorKey, table.idempotencyKey),
]);

export const foundryExecutionEvents = pgTable("foundry_execution_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  executionId: uuid("execution_id").notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  executionSubjectSha256: varchar("execution_subject_sha256", { length: 71 }).notNull(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).notNull(),
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }).notNull(),
  attemptId: uuid("attempt_id"),
  attemptOrdinal: integer("attempt_ordinal"),
  fencingToken: bigint("fencing_token", { mode: "bigint" }),
  providerCommandId: uuid("provider_command_id"),
  providerCommandKind: varchar("provider_command_kind", { length: 40 }).$type<FoundryDbProviderCommandKind>(),
  claimToken: uuid("claim_token"),
  providerCommandPayloadSha256: varchar("provider_command_payload_sha256", { length: 71 }),
  providerRequestSha256: varchar("provider_request_sha256", { length: 71 }),
  providerIdempotencyKey: varchar("provider_idempotency_key", { length: 120 }),
  maximumApiCallSeconds: integer("maximum_api_call_seconds"),
  providerCommandState: varchar("provider_command_state", { length: 20 }).$type<FoundryDbProviderCommandState>(),
  providerCommandOutcomeSha256: varchar("provider_command_outcome_sha256", { length: 71 }),
  providerLifecycleState: varchar("provider_lifecycle_state", { length: 30 }).$type<FoundryDbProviderLifecycleState>(),
  providerWasInvoked: boolean("provider_was_invoked"),
  sequence: bigint("sequence", { mode: "bigint" }).notNull(),
  eventKind: varchar("event_kind", { length: 60 }).notNull(),
  advancesProjection: boolean("advances_projection").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  actorKind: varchar("actor_kind", { length: 30 }).$type<"operator" | "service" | "provider" | "watchdog" | "system">().notNull(),
  actorKey: varchar("actor_key", { length: 160 }).notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  causationId: uuid("causation_id"),
  correlationId: uuid("correlation_id").notNull(),
  expectedRevision: bigint("expected_revision", { mode: "bigint" }).notNull(),
  resultingRevision: bigint("resulting_revision", { mode: "bigint" }).notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.executionId, table.projectId, table.jobId, table.executionEnvelopeSha256,
      table.providerKind, table.providerAdapterId, table.providerAdapterVersion,
      table.providerAdapterArtifactSha256, table.providerDeploymentSha256,
    ],
    foreignColumns: [
      foundryExecutions.id, foundryExecutions.projectId, foundryExecutions.jobId,
      foundryExecutions.executionEnvelopeSha256, foundryExecutions.providerKind,
      foundryExecutions.providerAdapterId, foundryExecutions.providerAdapterVersion,
      foundryExecutions.providerAdapterArtifactSha256, foundryExecutions.providerDeploymentSha256,
    ],
    name: "foundry_event_execution_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.executionId, table.executionSubjectSha256],
    foreignColumns: [foundryExecutions.id, foundryExecutions.executionSubjectSha256],
    name: "foundry_event_execution_subject_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [
      table.attemptId, table.executionId, table.projectId, table.jobId,
      table.executionEnvelopeSha256, table.providerKind, table.providerAdapterId,
      table.providerAdapterVersion, table.providerAdapterArtifactSha256,
      table.providerDeploymentSha256, table.attemptOrdinal, table.fencingToken,
    ],
    foreignColumns: [
      foundryAttempts.id, foundryAttempts.executionId, foundryAttempts.projectId,
      foundryAttempts.jobId, foundryAttempts.executionEnvelopeSha256,
      foundryAttempts.providerKind, foundryAttempts.providerAdapterId,
      foundryAttempts.providerAdapterVersion, foundryAttempts.providerAdapterArtifactSha256,
      foundryAttempts.providerDeploymentSha256, foundryAttempts.attemptOrdinal,
      foundryAttempts.fencingToken,
    ],
    name: "foundry_event_attempt_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.providerCommandId],
    foreignColumns: [foundryProviderCommands.id],
    name: "foundry_event_provider_command_fk",
  }).onDelete("restrict"),
  unique("foundry_event_execution_sequence_unique").on(table.executionId, table.sequence),
  unique("foundry_event_actor_idempotency_unique").on(table.actorKey, table.idempotencyKey),
  uniqueIndex("foundry_event_one_invocation_start_unique")
    .on(table.providerCommandId, table.claimToken)
    .where(sql`${table.eventKind} = 'provider_invocation_started'`),
  uniqueIndex("foundry_event_one_command_completion_unique")
    .on(table.providerCommandId)
    .where(sql`${table.eventKind} = 'provider_command_completed'`),
  index("foundry_event_execution_recorded_idx").on(table.executionId, table.recordedAt),
]);

export const foundryProviderCommands = pgTable("foundry_provider_commands", {
  id: uuid("id").primaryKey().defaultRandom(),
  executionId: uuid("execution_id").notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  executionSubjectSha256: varchar("execution_subject_sha256", { length: 71 }).notNull(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).notNull(),
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }).notNull(),
  attemptId: uuid("attempt_id").notNull(),
  attemptOrdinal: integer("attempt_ordinal").notNull(),
  fencingToken: bigint("fencing_token", { mode: "bigint" }).notNull(),
  commandSequence: bigint("command_sequence", { mode: "bigint" }).notNull(),
  commandKind: varchar("command_kind", { length: 40 }).$type<FoundryDbProviderCommandKind>().notNull(),
  preparedProviderRequestId: uuid("prepared_provider_request_id").notNull(),
  stopIntentId: uuid("stop_intent_id"),
  cancelledByStopIntentId: uuid("cancelled_by_stop_intent_id"),
  cancelledByProviderCommandId: uuid("cancelled_by_provider_command_id"),
  state: varchar("state", { length: 20 }).$type<FoundryDbProviderCommandState>().notNull().default("pending"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  payloadSha256: varchar("payload_sha256", { length: 71 }).notNull(),
  providerRequestSha256: varchar("provider_request_sha256", { length: 71 }).notNull(),
  providerRequestProfileId: varchar("provider_request_profile_id", { length: 120 }).notNull(),
  providerRequestProfileVersion: varchar("provider_request_profile_version", { length: 120 }).notNull(),
  providerRequestProfileSha256: varchar("provider_request_profile_sha256", { length: 71 }).notNull(),
  providerAdapterConfigurationSha256: varchar("provider_adapter_configuration_sha256", { length: 71 }).notNull(),
  providerIdempotencyKey: varchar("provider_idempotency_key", { length: 120 }).notNull(),
  providerClientRequestId: varchar("provider_client_request_id", { length: 120 }).notNull(),
  stageIds: jsonb("stage_ids").$type<string[]>().notNull(),
  maximumApiCallSeconds: integer("maximum_api_call_seconds").notNull(),
  targetProviderRef: varchar("target_provider_ref", { length: 240 }),
  originatingSubmitCommandId: uuid("originating_submit_command_id"),
  originatingSubmitProviderRequestSha256: varchar("originating_submit_provider_request_sha256", { length: 71 }),
  originatingSubmitProviderIdempotencyKey: varchar("originating_submit_provider_idempotency_key", { length: 120 }),
  providerCommandRef: varchar("provider_command_ref", { length: 240 }),
  availableAt: timestamp("available_at", { withTimezone: true }).defaultNow().notNull(),
  claimedBy: varchar("claimed_by", { length: 160 }),
  claimToken: uuid("claim_token"),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  claimExpiresAt: timestamp("claim_expires_at", { withTimezone: true }),
  outcomeJson: jsonb("outcome_json").$type<Record<string, unknown>>(),
  outcomeSha256: varchar("outcome_sha256", { length: 71 }),
  providerLifecycleState: varchar("provider_lifecycle_state", { length: 30 }).$type<FoundryDbProviderLifecycleState>(),
  completedByActorKind: varchar("completed_by_actor_kind", { length: 30 })
    .$type<"service" | "watchdog" | "system">(),
  completedByActorKey: varchar("completed_by_actor_key", { length: 160 }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdByActorKind: varchar("created_by_actor_kind", { length: 30 })
    .$type<"operator" | "service" | "watchdog" | "system">().notNull(),
  createdByActorKey: varchar("created_by_actor_key", { length: 160 }).notNull(),
  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "restrict" }),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  causationId: uuid("causation_id"),
  correlationId: uuid("correlation_id").notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  revision: bigint("revision", { mode: "bigint" }).notNull().default(0n),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.attemptId, table.executionId, table.projectId, table.jobId,
      table.executionEnvelopeSha256, table.providerKind, table.providerAdapterId,
      table.providerAdapterVersion, table.providerAdapterArtifactSha256,
      table.providerDeploymentSha256, table.attemptOrdinal, table.fencingToken,
    ],
    foreignColumns: [
      foundryAttempts.id, foundryAttempts.executionId, foundryAttempts.projectId,
      foundryAttempts.jobId, foundryAttempts.executionEnvelopeSha256,
      foundryAttempts.providerKind, foundryAttempts.providerAdapterId,
      foundryAttempts.providerAdapterVersion, foundryAttempts.providerAdapterArtifactSha256,
      foundryAttempts.providerDeploymentSha256, foundryAttempts.attemptOrdinal,
      foundryAttempts.fencingToken,
    ],
    name: "foundry_command_attempt_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.executionId, table.executionSubjectSha256],
    foreignColumns: [foundryExecutions.id, foundryExecutions.executionSubjectSha256],
    name: "foundry_command_execution_subject_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [
      table.stopIntentId, table.executionId, table.attemptId,
      table.executionSubjectSha256, table.fencingToken,
    ],
    foreignColumns: [
      foundryStopIntents.id, foundryStopIntents.executionId, foundryStopIntents.attemptId,
      foundryStopIntents.executionSubjectSha256, foundryStopIntents.fencingToken,
    ],
    name: "foundry_command_stop_intent_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [
      table.cancelledByStopIntentId, table.executionId, table.attemptId,
      table.executionSubjectSha256, table.fencingToken,
    ],
    foreignColumns: [
      foundryStopIntents.id, foundryStopIntents.executionId, foundryStopIntents.attemptId,
      foundryStopIntents.executionSubjectSha256, foundryStopIntents.fencingToken,
    ],
    name: "foundry_command_cancelled_stop_intent_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [
      table.preparedProviderRequestId, table.id, table.executionId, table.attemptId,
      table.executionSubjectSha256, table.commandSequence, table.commandKind,
      table.providerRequestSha256, table.providerRequestProfileId,
      table.providerRequestProfileVersion, table.providerRequestProfileSha256,
      table.providerAdapterConfigurationSha256, table.providerIdempotencyKey,
      table.providerClientRequestId, table.maximumApiCallSeconds,
      table.createdByActorKind, table.createdByActorKey,
    ],
    foreignColumns: [
      foundryPreparedProviderRequests.id, foundryPreparedProviderRequests.providerCommandId,
      foundryPreparedProviderRequests.executionId, foundryPreparedProviderRequests.attemptId,
      foundryPreparedProviderRequests.executionSubjectSha256,
      foundryPreparedProviderRequests.commandSequence, foundryPreparedProviderRequests.commandKind,
      foundryPreparedProviderRequests.providerRequestSha256,
      foundryPreparedProviderRequests.providerRequestProfileId,
      foundryPreparedProviderRequests.providerRequestProfileVersion,
      foundryPreparedProviderRequests.providerRequestProfileSha256,
      foundryPreparedProviderRequests.providerAdapterConfigurationSha256,
      foundryPreparedProviderRequests.providerIdempotencyKey,
      foundryPreparedProviderRequests.providerClientRequestId,
      foundryPreparedProviderRequests.maximumApiCallSeconds,
      foundryPreparedProviderRequests.preparedByActorKind,
      foundryPreparedProviderRequests.preparedByActorKey,
    ],
    name: "foundry_command_prepared_request_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.originatingSubmitCommandId],
    foreignColumns: [table.id],
    name: "foundry_command_originating_submit_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.cancelledByProviderCommandId],
    foreignColumns: [table.id],
    name: "foundry_command_cancelled_by_command_fk",
  }).onDelete("restrict"),
  unique("foundry_command_attempt_sequence_unique").on(table.attemptId, table.commandSequence),
  unique("foundry_command_actor_idempotency_unique").on(table.createdByActorKey, table.idempotencyKey),
  unique("fdv1_command_claim_ref_uq").on(table.id, table.claimToken, table.claimedBy, table.fencingToken),
  uniqueIndex("foundry_command_one_active_kind_unique")
    .on(table.attemptId, table.commandKind)
    .where(sql`${table.state} IN ('pending', 'claimed')`),
  uniqueIndex("foundry_command_one_active_non_stop_unique")
    .on(table.attemptId)
    .where(sql`${table.state} IN ('pending', 'claimed') AND ${table.commandKind} <> 'provider_stop'`),
  uniqueIndex("foundry_command_submit_provider_idempotency_unique")
    .on(
      table.providerKind, table.providerAdapterId, table.providerAdapterVersion,
      table.providerDeploymentSha256, table.providerIdempotencyKey,
    )
    .where(sql`${table.commandKind} = 'provider_submit'`),
  index("foundry_command_claimable_idx").on(table.state, table.availableAt, table.claimExpiresAt),
]);

/** Raw, append-only evidence for a canonical conclusive adapter response. */
export const foundryProviderCommandResultObservations = pgTable("foundry_provider_command_result_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  providerCommandId: uuid("provider_command_id").notNull().references(
    () => foundryProviderCommands.id,
    { onDelete: "restrict" },
  ),
  invocationEventId: uuid("invocation_event_id").notNull().references(
    () => foundryExecutionEvents.id,
    { onDelete: "restrict" },
  ),
  executionId: uuid("execution_id").notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  executionSubjectSha256: varchar("execution_subject_sha256", { length: 71 }).notNull(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).notNull(),
  providerAdapterConfigurationSha256: varchar("provider_adapter_configuration_sha256", { length: 71 }).notNull(),
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }).notNull(),
  preparedProviderRequestId: uuid("prepared_provider_request_id").notNull().references(
    () => foundryPreparedProviderRequests.id,
    { onDelete: "restrict" },
  ),
  providerRequestProfileId: varchar("provider_request_profile_id", { length: 120 }).notNull(),
  providerRequestProfileVersion: varchar("provider_request_profile_version", { length: 120 }).notNull(),
  providerRequestProfileSha256: varchar("provider_request_profile_sha256", { length: 71 }).notNull(),
  providerRequestSha256: varchar("provider_request_sha256", { length: 71 }).notNull(),
  providerIdempotencyKey: varchar("provider_idempotency_key", { length: 120 }).notNull(),
  providerClientRequestId: varchar("provider_client_request_id", { length: 120 }).notNull(),
  maximumApiCallSeconds: integer("maximum_api_call_seconds").notNull(),
  commandPayloadSha256: varchar("command_payload_sha256", { length: 71 }).notNull(),
  attemptId: uuid("attempt_id").notNull(),
  attemptOrdinal: integer("attempt_ordinal").notNull(),
  fencingToken: bigint("fencing_token", { mode: "bigint" }).notNull(),
  commandSequence: bigint("command_sequence", { mode: "bigint" }).notNull(),
  commandKind: varchar("command_kind", { length: 40 }).$type<FoundryDbProviderCommandKind>().notNull(),
  claimToken: uuid("claim_token").notNull(),
  claimedBy: varchar("claimed_by", { length: 160 }).notNull(),
  adapterOutcomeJson: jsonb("adapter_outcome_json").$type<Record<string, unknown>>().notNull(),
  adapterOutcomeSha256: varchar("adapter_outcome_sha256", { length: 71 }).notNull(),
  workerObservedAt: timestamp("worker_observed_at", { withTimezone: true }).notNull(),
  actorKind: varchar("actor_kind", { length: 30 }).$type<"service">().notNull(),
  actorKey: varchar("actor_key", { length: 160 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  causationId: uuid("causation_id").notNull(),
  correlationId: uuid("correlation_id").notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.attemptId, table.executionId, table.projectId, table.jobId,
      table.executionEnvelopeSha256, table.providerKind, table.providerAdapterId,
      table.providerAdapterVersion, table.providerAdapterArtifactSha256,
      table.providerDeploymentSha256, table.attemptOrdinal, table.fencingToken,
    ],
    foreignColumns: [
      foundryAttempts.id, foundryAttempts.executionId, foundryAttempts.projectId,
      foundryAttempts.jobId, foundryAttempts.executionEnvelopeSha256,
      foundryAttempts.providerKind, foundryAttempts.providerAdapterId,
      foundryAttempts.providerAdapterVersion, foundryAttempts.providerAdapterArtifactSha256,
      foundryAttempts.providerDeploymentSha256, foundryAttempts.attemptOrdinal,
      foundryAttempts.fencingToken,
    ],
    name: "foundry_result_observation_attempt_fk",
  }).onDelete("restrict"),
  unique("foundry_result_observation_command_claim_unique").on(
    table.providerCommandId,
    table.claimToken,
  ),
  unique("foundry_result_observation_invocation_unique").on(table.invocationEventId),
  unique("foundry_result_observation_actor_idempotency_unique").on(
    table.actorKey,
    table.idempotencyKey,
  ),
  index("foundry_result_observation_execution_recorded_idx").on(
    table.executionId,
    table.recordedAt.desc(),
  ),
]);

/** Immutable interpretation of an observation against one exact terminal event. */
export const foundryProviderCommandResultClassifications = pgTable("foundry_provider_command_result_classifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  observationId: uuid("observation_id").notNull().references(
    () => foundryProviderCommandResultObservations.id,
    { onDelete: "restrict" },
  ),
  providerCommandId: uuid("provider_command_id").notNull().references(
    () => foundryProviderCommands.id,
    { onDelete: "restrict" },
  ),
  completionEventId: uuid("completion_event_id").notNull().references(
    () => foundryExecutionEvents.id,
    { onDelete: "restrict" },
  ),
  terminalOutcomeSha256: varchar("terminal_outcome_sha256", { length: 71 }).notNull(),
  disposition: varchar("disposition", { length: 30 }).$type<
    "late_eligible" | "already_authoritative" | "terminal_conflict" | "not_eligible"
  >().notNull(),
  actorKind: varchar("actor_kind", { length: 30 }).$type<"system">().notNull(),
  actorKey: varchar("actor_key", { length: 160 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  causationId: uuid("causation_id").notNull(),
  correlationId: uuid("correlation_id").notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  classifiedAt: timestamp("classified_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("foundry_result_classification_observation_unique").on(table.observationId),
  unique("foundry_result_classification_command_unique").on(table.providerCommandId),
  unique("foundry_result_classification_completion_unique").on(table.completionEventId),
  unique("foundry_result_classification_actor_idempotency_unique").on(
    table.actorKey,
    table.idempotencyKey,
  ),
  index("foundry_result_classification_command_idx").on(
    table.providerCommandId,
    table.classifiedAt.desc(),
  ),
]);

export const foundryCostObservations = pgTable("foundry_cost_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  executionId: uuid("execution_id").notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).notNull(),
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }).notNull(),
  attemptId: uuid("attempt_id").notNull(),
  attemptOrdinal: integer("attempt_ordinal").notNull(),
  fencingToken: bigint("fencing_token", { mode: "bigint" }).notNull(),
  observationSequence: bigint("observation_sequence", { mode: "bigint" }).notNull(),
  providerObservationId: varchar("provider_observation_id", { length: 240 }).notNull(),
  observationKind: varchar("observation_kind", { length: 20 }).$type<"accrued" | "final" | "adjustment">().notNull(),
  pricingCurrency: char("pricing_currency", { length: 3 }).$type<"USD">().notNull(),
  pricingSnapshotSha256: varchar("pricing_snapshot_sha256", { length: 71 }).notNull(),
  incrementalCostMicroUsd: bigint("incremental_cost_micro_usd", { mode: "bigint" }).notNull(),
  cumulativeCostMicroUsd: bigint("cumulative_cost_micro_usd", { mode: "bigint" }).notNull(),
  evidenceSha256: varchar("evidence_sha256", { length: 71 }).notNull(),
  providerObservedAt: timestamp("provider_observed_at", { withTimezone: true }).notNull(),
  recordedBy: varchar("recorded_by", { length: 160 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  causationId: uuid("causation_id"),
  correlationId: uuid("correlation_id").notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.attemptId, table.executionId, table.projectId, table.jobId,
      table.executionEnvelopeSha256, table.providerKind, table.providerAdapterId,
      table.providerAdapterVersion, table.providerAdapterArtifactSha256,
      table.providerDeploymentSha256, table.attemptOrdinal, table.fencingToken,
    ],
    foreignColumns: [
      foundryAttempts.id, foundryAttempts.executionId, foundryAttempts.projectId,
      foundryAttempts.jobId, foundryAttempts.executionEnvelopeSha256,
      foundryAttempts.providerKind, foundryAttempts.providerAdapterId,
      foundryAttempts.providerAdapterVersion, foundryAttempts.providerAdapterArtifactSha256,
      foundryAttempts.providerDeploymentSha256, foundryAttempts.attemptOrdinal,
      foundryAttempts.fencingToken,
    ],
    name: "foundry_cost_attempt_fk",
  }).onDelete("restrict"),
  foreignKey({
    columns: [table.executionId, table.pricingCurrency, table.pricingSnapshotSha256],
    foreignColumns: [foundryExecutions.id, foundryExecutions.pricingCurrency, foundryExecutions.pricingSnapshotSha256],
    name: "foundry_cost_pricing_fk",
  }).onDelete("restrict"),
  unique("foundry_cost_attempt_sequence_unique").on(table.attemptId, table.observationSequence),
  unique("foundry_cost_provider_observation_unique").on(
    table.providerKind, table.providerAdapterId, table.providerAdapterVersion, table.providerObservationId,
  ),
  unique("foundry_cost_actor_idempotency_unique").on(table.recordedBy, table.idempotencyKey),
  index("foundry_cost_execution_recorded_idx").on(table.executionId, table.recordedAt),
]);

export const foundryVerifiedCheckpoints = pgTable("foundry_verified_checkpoints", {
  id: uuid("id").primaryKey().defaultRandom(),
  executionId: uuid("execution_id").notNull(),
  projectId: varchar("project_id", { length: 120 }).notNull(),
  jobId: varchar("job_id", { length: 120 }).notNull(),
  executionEnvelopeSha256: varchar("execution_envelope_sha256", { length: 71 }).notNull(),
  providerKind: varchar("provider_kind", { length: 40 }).$type<FoundryDbProviderKind>().notNull(),
  providerAdapterId: varchar("provider_adapter_id", { length: 120 }).notNull(),
  providerAdapterVersion: varchar("provider_adapter_version", { length: 120 }).notNull(),
  providerAdapterArtifactSha256: varchar("provider_adapter_artifact_sha256", { length: 71 }).notNull(),
  providerDeploymentSha256: varchar("provider_deployment_sha256", { length: 71 }).notNull(),
  attemptId: uuid("attempt_id").notNull(),
  attemptOrdinal: integer("attempt_ordinal").notNull(),
  fencingToken: bigint("fencing_token", { mode: "bigint" }).notNull(),
  providerCommandId: uuid("provider_command_id").notNull().references(
    () => foundryProviderCommands.id,
    { onDelete: "restrict" },
  ),
  providerCommandOutcomeSha256: varchar("provider_command_outcome_sha256", { length: 71 }).notNull(),
  checkpointSequence: bigint("checkpoint_sequence", { mode: "bigint" }).notNull(),
  checkpointKind: varchar("checkpoint_kind", { length: 60 }).notNull(),
  providerCheckpointId: varchar("provider_checkpoint_id", { length: 240 }).notNull(),
  checkpointSha256: varchar("checkpoint_sha256", { length: 71 }).notNull(),
  evidenceRef: text("evidence_ref").notNull(),
  providerCreatedAt: timestamp("provider_created_at", { withTimezone: true }).notNull(),
  verifiedBy: varchar("verified_by", { length: 160 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 160 }).notNull(),
  causationId: uuid("causation_id").notNull(),
  correlationId: uuid("correlation_id").notNull(),
  requestDigest: varchar("request_digest", { length: 71 }).notNull(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [
      table.attemptId, table.executionId, table.projectId, table.jobId,
      table.executionEnvelopeSha256, table.providerKind, table.providerAdapterId,
      table.providerAdapterVersion, table.providerAdapterArtifactSha256,
      table.providerDeploymentSha256, table.attemptOrdinal, table.fencingToken,
    ],
    foreignColumns: [
      foundryAttempts.id, foundryAttempts.executionId, foundryAttempts.projectId,
      foundryAttempts.jobId, foundryAttempts.executionEnvelopeSha256,
      foundryAttempts.providerKind, foundryAttempts.providerAdapterId,
      foundryAttempts.providerAdapterVersion, foundryAttempts.providerAdapterArtifactSha256,
      foundryAttempts.providerDeploymentSha256, foundryAttempts.attemptOrdinal,
      foundryAttempts.fencingToken,
    ],
    name: "foundry_checkpoint_attempt_fk",
  }).onDelete("restrict"),
  unique("foundry_checkpoint_attempt_sequence_unique").on(table.attemptId, table.checkpointSequence),
  unique("foundry_checkpoint_command_unique").on(table.providerCommandId),
  unique("foundry_checkpoint_provider_dedupe_unique").on(table.attemptId, table.providerCheckpointId, table.checkpointSha256),
  unique("foundry_checkpoint_actor_idempotency_unique").on(table.verifiedBy, table.idempotencyKey),
  index("foundry_checkpoint_attempt_verified_idx").on(table.attemptId, table.verifiedAt),
]);

// ---------------------------------------------------------------------------
// Action log — G4 Slice 3 (03 §2). The append-only audit trail behind the
// planner's Action envelope (migration 0059). Append-only by code contract:
// no update/delete surface exists anywhere, with one exception that 0059's
// comment predates: the allergy-note retention pass blanks guests' allergy
// notes in payload and inverse (services/dietary-retention.ts,
// people-privacy-3), leaving the row. `id` is the CLIENT action uuid
// (no default) so ON CONFLICT (id) DO NOTHING makes batch retries idempotent;
// `ordinal` is the server-assigned read order (client clocks never order the
// trail). `recorded_ts` is the operator's clock, `received_at` the server's —
// kept separate so neither is ever presented as the other (claim safety).
// ---------------------------------------------------------------------------

/** Diary command ledger (T-537; Canon §9): every completed /ws/diary
 *  command records its outcome here INSIDE the mutation's transaction —
 *  the client-minted command_id pk makes resends replay the recorded
 *  outcome instead of re-executing (the action_log idempotency pattern
 *  applied to the Diary's server-authoritative command channel). */
export const diaryCommands = pgTable("diary_commands", {
  commandId: uuid("command_id").primaryKey(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  userId: uuid("user_id").notNull().references(() => users.id),
  kind: varchar("kind", { length: 40 }).notNull(),
  /** Provenance only — deliberately no FK: the booking may be purged later
   *  while the command record remains audit history. */
  bookingId: uuid("booking_id"),
  outcome: varchar("outcome", { length: 16 }).notNull(),
  statusCode: integer("status_code").notNull(),
  errorCode: varchar("error_code", { length: 64 }),
  receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("diary_commands_venue_received_idx").on(table.venueId, table.receivedAt),
]);

export const actionLog = pgTable("action_log", {
  id: uuid("id").primaryKey(),
  ordinal: bigserial("ordinal", { mode: "number" }).notNull(),
  configurationId: uuid("configuration_id").notNull().references(() => configurations.id, { onDelete: "cascade" }),
  batchId: uuid("batch_id").notNull(),
  revision: integer("revision").notNull(),
  /** The AUTHENTICATED principal the server observed on ingestion — the
   *  anchor to cross-check the self-reported actor blob against. */
  submittedBy: uuid("submitted_by").notNull(),
  actor: jsonb("actor").notNull(),
  intent: varchar("intent", { length: 160 }).notNull(),
  payload: jsonb("payload").notNull(),
  inverse: jsonb("inverse"),
  provenance: jsonb("provenance").notNull(),
  recordedTs: timestamp("recorded_ts", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("action_log_ordinal_unique").on(table.ordinal),
  index("action_log_config_ordinal_idx").on(table.configurationId, table.ordinal),
]);

// ---------------------------------------------------------------------------
// Quiz runs — one row per completed pass through the Trades House craft quiz.
//
// Exists so the sorting can be calibrated against real people rather than
// simulated ones. Deliberately carries NO personal data: no user, no IP, no
// user agent, no free text. Twelve seat indices, the verdict, how long, and
// which class of screen. See @omnitwin/types QuizRunSchema.
// ---------------------------------------------------------------------------

export const quizRuns = pgTable("quiz_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  quiz: varchar("quiz", { length: 40 }).notNull(),
  answers: jsonb("answers").$type<readonly number[]>().notNull(),
  deliberation: jsonb("deliberation").$type<{ pair: readonly [string, string]; choice: 0 | 1; authored: boolean } | null>(),
  result: varchar("result", { length: 20 }).notNull(),
  runnerUp: varchar("runner_up", { length: 20 }).notNull(),
  margin: real("margin").notNull(),
  hung: boolean("hung").notNull(),
  durationMs: integer("duration_ms").notNull(),
  viewport: varchar("viewport", { length: 12 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("quiz_runs_quiz_created_idx").on(table.quiz, table.createdAt),
]);

// ---------------------------------------------------------------------------
// 32. Requests — the one-tap ask from the floor (Ship Friday slice 10).
//
// `venue_settings` holds the venue's operating settings; the first is the
// escalation window, so how long an unanswered "now" request waits before the
// venue administrator hears about it is DATA, not a constant in code. A venue
// with no row never escalates.
//
// `requests` carries its audience as a list written once at creation. No code
// path widens it: the read filter reads the stored list, and the transition
// path never touches the column.
// ---------------------------------------------------------------------------

export const venueSettings = pgTable("venue_settings", {
  venueId: uuid("venue_id").primaryKey().references(() => venues.id, { onDelete: "cascade" }),
  /** Slice 10's single window. Kept as a column, no longer read (0092). */
  requestEscalationSeconds: integer("request_escalation_seconds").notNull(),
  // Goal 19 S7 (0092): the people matrix's operating settings, with Blake's
  // decided defaults. Data, never constants in code.
  escalationNowSeconds: integer("escalation_now_seconds").notNull().default(120),
  escalationSoonSeconds: integer("escalation_soon_seconds").notNull().default(300),
  escalationRoutineSeconds: integer("escalation_routine_seconds").notNull().default(900),
  quietHoursStart: time("quiet_hours_start").notNull().default("22:00"),
  quietHoursEnd: time("quiet_hours_end").notNull().default("07:00"),
  /** Who an escalation reaches first: an administrator or manager of the
   *  venue. Left empty, or naming somebody who no longer is one, it reaches
   *  every administrator, and where there is none, the managers. */
  dutyAdminUserId: uuid("duty_admin_user_id").references(() => users.id, { onDelete: "set null" }),
  dayBoundaryHour: integer("day_boundary_hour").notNull().default(4),
  handoverReliefSeconds: integer("handover_relief_seconds").notNull().default(300),
  wallShowsGuestDetails: boolean("wall_shows_guest_details").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check("venue_settings_escalation_window", sql`${table.requestEscalationSeconds} BETWEEN 30 AND 86400`),
  check("venue_settings_operating_windows", sql`${table.escalationNowSeconds} BETWEEN 30 AND 86400 AND ${table.escalationSoonSeconds} BETWEEN 30 AND 86400 AND ${table.escalationRoutineSeconds} BETWEEN 30 AND 86400 AND ${table.handoverReliefSeconds} BETWEEN 30 AND 86400 AND ${table.dayBoundaryHour} BETWEEN 0 AND 23`),
]);

/** A device that asked to be told (goal 19 S7). One row per browser
 *  subscription; a push service's 404 or 410 disables it rather than
 *  deleting, so the record of what was asked for stays. */
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  deviceKind: varchar("device_kind", { length: 10 }).notNull(),
  userAgent: varchar("user_agent", { length: 300 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
}, (table) => [
  index("push_subscriptions_user_idx").on(table.userId),
  index("push_subscriptions_venue_idx").on(table.venueId),
  check("push_subscriptions_device_kind", sql`${table.deviceKind} IN ('wall', 'phone', 'desk')`),
]);

/** Every push attempted, as a fact: the idempotency key is the guard
 *  against a second sweep sending the same word twice. */
export const pushSends = pgTable("push_sends", {
  id: uuid("id").primaryKey().defaultRandom(),
  subscriptionId: uuid("subscription_id").notNull().references(() => pushSubscriptions.id, { onDelete: "cascade" }),
  event: varchar("event", { length: 30 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 200 }).notNull().unique(),
  status: varchar("status", { length: 10 }).notNull().default("pending"),
  statusCode: integer("status_code"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
}, (table) => [
  // not_sent (migration 0116): a test venue's notice, handed to no push service.
  check("push_sends_status", sql`${table.status} IN ('pending', 'sent', 'failed', 'gone', 'not_sent')`),
]);

export const requests = pgTable("requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
  eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
  roomId: uuid("room_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
  kind: varchar("kind", { length: 20 }).$type<RequestKind>().notNull(),
  quantity: integer("quantity"),
  urgency: varchar("urgency", { length: 10 }).$type<RequestUrgency>().notNull(),
  detail: text("detail"),
  requestedByUserId: uuid("requested_by_user_id").references(() => users.id, { onDelete: "set null" }),
  requestedByName: varchar("requested_by_name", { length: 160 }).notNull(),
  requestedByRole: varchar("requested_by_role", { length: 30 }).notNull(),
  /** Fixed at creation. Nothing in the API widens this list. */
  audienceRoles: jsonb("audience_roles").$type<readonly string[]>().notNull(),
  ownerUserId: uuid("owner_user_id").references(() => users.id, { onDelete: "set null" }),
  ownerName: varchar("owner_name", { length: 160 }),
  state: varchar("state", { length: 20 }).$type<RequestState>().notNull().default("sent"),
  outcome: varchar("outcome", { length: 30 }).$type<RequestOutcome>(),
  outcomeNote: text("outcome_note"),
  idempotencyKey: varchar("idempotency_key", { length: 200 }).notNull(),
  escalationDueAt: timestamp("escalation_due_at", { withTimezone: true }),
  escalatedAt: timestamp("escalated_at", { withTimezone: true }),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  // Goal 19 S1 (migration 0087): the request's conversation and its handover.
  // Added by ALTER, so physically after updated_at.
  threadId: uuid("thread_id").references((): AnyPgColumn => threads.id, { onDelete: "set null" }),
  handoverToUserId: uuid("handover_to_user_id").references(() => users.id, { onDelete: "set null" }),
  handoverToName: varchar("handover_to_name", { length: 160 }),
  handedOverAt: timestamp("handed_over_at", { withTimezone: true }),
  underwayAt: timestamp("underway_at", { withTimezone: true }),
  reopenedAt: timestamp("reopened_at", { withTimezone: true }),
  /** Goal 19 S7 (0092): when the escalation email left, or null while it
   *  waits out quiet hours; when a handed-over request's relief must have
   *  accepted by, or it escalates. */
  escalationEmailedAt: timestamp("escalation_emailed_at", { withTimezone: true }),
  handoverDueAt: timestamp("handover_due_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("requests_venue_idempotency_unique").on(table.venueId, table.idempotencyKey),
  index("requests_venue_state_created_idx").on(table.venueId, table.state, table.createdAt),
  index("requests_booking_idx").on(table.bookingId, table.createdAt),
  index("requests_event_idx").on(table.eventId, table.createdAt),
  index("requests_thread_idx").on(table.threadId),
  index("requests_escalation_due_idx").on(table.escalationDueAt).where(sql`${table.escalatedAt} IS NULL AND ${table.escalationDueAt} IS NOT NULL`),
  check("requests_outcome_follows_state", sql`(${table.state} = 'resolved') = (${table.outcome} IS NOT NULL)`),
  check("requests_quantity", sql`${table.quantity} IS NULL OR (${table.quantity} BETWEEN 1 AND 999)`),
]);

export const requestStatusHistory = pgTable("request_status_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  requestId: uuid("request_id").notNull().references(() => requests.id, { onDelete: "cascade" }),
  fromState: varchar("from_state", { length: 20 }).$type<RequestState>(),
  toState: varchar("to_state", { length: 20 }).$type<RequestState>().notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  actorName: varchar("actor_name", { length: 160 }).notNull(),
  actorRole: varchar("actor_role", { length: 30 }).notNull(),
  outcome: varchar("outcome", { length: 30 }).$type<RequestOutcome>(),
  note: text("note"),
  at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("request_status_history_request_idx").on(table.requestId, table.at),
]);

// ---------------------------------------------------------------------------
// Conversations (goal 19 S1, migration 0087; written as 0086, renumbered on
// 9 October 2026 when PR #58 took 0086_venue_location) — threads, messages, receipts.
//
// A thread is a place to talk about one thing: a booking (the slot), an
// event, a request, or later a person. Its audience is written once and no
// statement widens it. A message is words with one monotonic cursor per
// venue; a receipt is a fact about one recipient. The CHECK lists match the
// vocabularies in @omnitwin/types conversations.ts.
// ---------------------------------------------------------------------------

export const threads = pgTable("threads", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  audience: varchar("audience", { length: 20 }).$type<ThreadAudience>().notNull(),
  subject: varchar("subject", { length: 20 }).$type<ThreadSubject>().notNull(),
  bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").references(() => events.id, { onDelete: "cascade" }),
  requestId: uuid("request_id").references((): AnyPgColumn => requests.id, { onDelete: "cascade" }),
  subjectUserId: uuid("subject_user_id").references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 160 }),
  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  messageCount: integer("message_count").notNull().default(0),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
  lastCursor: bigint("last_cursor", { mode: "number" }).notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  // One thread per audience per thing: get-or-create decided by the index. The
  // most specific id first, so a request thread (which also carries its
  // booking and event) never collides with another request on the same slot.
  uniqueIndex("threads_one_per_subject").on(
    table.venueId,
    table.audience,
    table.subject,
    sql`COALESCE(${table.requestId}, ${table.subjectUserId}, ${table.bookingId}, ${table.eventId})`,
  ),
  index("threads_venue_booking_idx").on(table.venueId, table.bookingId),
  index("threads_venue_event_idx").on(table.venueId, table.eventId),
  index("threads_request_idx").on(table.requestId),
  check("threads_audience", sql`${table.audience} IN ('staff-private', 'client-facing')`),
  check("threads_subject", sql`${table.subject} IN ('booking', 'event', 'request', 'person')`),
]);

export const messages = pgTable("messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  threadId: uuid("thread_id").notNull().references(() => threads.id, { onDelete: "cascade" }),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  /** One sequence for every venue's conversations. */
  cursor: bigserial("cursor", { mode: "number" }).notNull(),
  kind: varchar("kind", { length: 10 }).$type<MessageKind>().notNull(),
  /** Null for a message the system wrote. */
  authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
  authorName: varchar("author_name", { length: 160 }).notNull(),
  authorRole: varchar("author_role", { length: 30 }).notNull(),
  body: text("body").notNull(),
  idempotencyKey: uuid("idempotency_key"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("messages_cursor_unique").on(table.cursor),
  uniqueIndex("messages_thread_idempotency_unique")
    .on(table.threadId, table.idempotencyKey)
    .where(sql`${table.idempotencyKey} IS NOT NULL`),
  index("messages_thread_cursor_idx").on(table.threadId, table.cursor),
  index("messages_venue_cursor_idx").on(table.venueId, table.cursor),
  check("messages_kind", sql`${table.kind} IN ('text', 'request', 'system')`),
  check("messages_body_length", sql`length(${table.body}) BETWEEN 1 AND 2000`),
]);

export const messageReceipts = pgTable("message_receipts", {
  messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
  recipientUserId: uuid("recipient_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }).defaultNow().notNull(),
  readAt: timestamp("read_at", { withTimezone: true }),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
}, (table) => [
  primaryKey({ columns: [table.messageId, table.recipientUserId] }),
  index("message_receipts_recipient_idx").on(table.recipientUserId, table.readAt),
]);

// ---------------------------------------------------------------------------
// Observations (goal 19 S5, migration 0088) — what a hallkeeper saw in the
// room, as facts beside the schedule: set, doors open, live, flipping, done,
// cleaned. Never updated; the board reads the latest by observed_at, so a tap
// replayed from an offline phone lands where it was tapped. The CHECK list
// matches OBSERVATION_KINDS in @omnitwin/types observations.ts. Nothing here
// writes a time on a booking.
// ---------------------------------------------------------------------------

export const bookingObservations = pgTable("booking_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
  /** The room the booking holds, copied at the tap. */
  spaceId: uuid("space_id").references(() => spaces.id, { onDelete: "set null" }),
  kind: varchar("kind", { length: 12 }).$type<ObservationKind>().notNull(),
  /** The hallkeeper's own time: the corrected clock at the tap. */
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  actorName: varchar("actor_name", { length: 160 }).notNull(),
  actorRole: varchar("actor_role", { length: 30 }).notNull(),
  /** Minted at the tap: a replay is the same fact. */
  idempotencyKey: uuid("idempotency_key").notNull(),
}, (table) => [
  uniqueIndex("booking_observations_venue_idempotency_unique").on(table.venueId, table.idempotencyKey),
  index("booking_observations_booking_observed_idx").on(table.bookingId, table.observedAt),
  index("booking_observations_venue_observed_idx").on(table.venueId, table.observedAt),
  check("booking_observations_kind", sql`${table.kind} IN ('set', 'doors-open', 'live', 'flipping', 'done', 'cleaned')`),
]);

// ---------------------------------------------------------------------------
// Supplier arrivals (T-692, migration booking_supplier_arrivals) — who comes to
// the building for a booking, when, and at which door. The office enters them;
// the floor marks each one arrived and gone. Arrival and leaving are
// first-tap-wins facts and never move the revision, which guards the office's
// own edits; a supplier marked in stays on their day when the booking moves,
// holding the move for an Arrived taken back. An arrival belongs to its booking's own venue (the composite key),
// its text is never blank, and an office add may carry its Idempotency-Key. The
// nightly clean-up clears contact and note a year after the booking ends; the
// names of the staff who marked the door are kept as the venue's record of who
// was in the building (Blake, 12 November 2026; SUPPLIER_ARRIVAL_RETENTION).
// ---------------------------------------------------------------------------

export const bookingSupplierArrivals = pgTable("booking_supplier_arrivals", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  bookingId: uuid("booking_id").notNull(),
  supplierName: varchar("supplier_name", { length: 160 }).notNull(),
  category: varchar("category", { length: 40 }),
  arrivesAt: timestamp("arrives_at", { withTimezone: true }).notNull(),
  leavesBy: timestamp("leaves_by", { withTimezone: true }),
  entrance: varchar("entrance", { length: 100 }),
  contact: varchar("contact", { length: 160 }),
  note: varchar("note", { length: 500 }),
  arrivedAt: timestamp("arrived_at", { withTimezone: true }),
  arrivedByUserId: uuid("arrived_by_user_id").references(() => users.id, { onDelete: "set null" }),
  arrivedByName: varchar("arrived_by_name", { length: 160 }),
  leftAt: timestamp("left_at", { withTimezone: true }),
  leftByUserId: uuid("left_by_user_id").references(() => users.id, { onDelete: "set null" }),
  leftByName: varchar("left_by_name", { length: 160 }),
  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  /** The office's Idempotency-Key for the add, when it sent one. */
  idempotencyKey: uuid("idempotency_key"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  revision: integer("revision").notNull().default(1),
  /** The booking's moves a supplier marked in sat out, summed: an Arrived taken back adds them to the plan; new times from the office let them go. */
  heldMoveMs: bigint("held_move_ms", { mode: "number" }).notNull().default(0),
}, (table) => [
  foreignKey({
    columns: [table.bookingId, table.venueId],
    foreignColumns: [bookings.id, bookings.venueId],
    name: "booking_supplier_arrivals_booking_venue_fk",
  }).onDelete("cascade"),
  index("booking_supplier_arrivals_venue_arrives_idx").on(table.venueId, table.arrivesAt),
  index("booking_supplier_arrivals_booking_idx").on(table.bookingId),
  uniqueIndex("booking_supplier_arrivals_idempotency_idx").on(table.venueId, table.idempotencyKey),
  check("booking_supplier_arrivals_leaves_after", sql`${table.leavesBy} IS NULL OR ${table.leavesBy} > ${table.arrivesAt}`),
  check("booking_supplier_arrivals_left_after_arrived", sql`${table.leftAt} IS NULL OR ${table.arrivedAt} IS NOT NULL`),
  check("booking_supplier_arrivals_held_move_marked", sql`${table.heldMoveMs} = 0 OR ${table.arrivedAt} IS NOT NULL`),
  check("booking_supplier_arrivals_name_not_blank", sql`btrim(${table.supplierName}) <> ''`),
  check("booking_supplier_arrivals_text_not_blank", sql`(${table.category} IS NULL OR btrim(${table.category}) <> '')
    AND (${table.entrance} IS NULL OR btrim(${table.entrance}) <> '')
    AND (${table.contact} IS NULL OR btrim(${table.contact}) <> '')
    AND (${table.note} IS NULL OR btrim(${table.note}) <> '')`),
]);

/** What the door's history records: a mark, a mark taken back, a removal. */
export const SUPPLIER_ARRIVAL_EVENT_ACTIONS = ["arrived", "left", "arrived-undone", "left-undone", "removed"] as const;
export type SupplierArrivalEventAction = (typeof SUPPLIER_ARRIVAL_EVENT_ACTIONS)[number];

// The door's history (migration booking_supplier_arrivals): one row per mark, mark taken back and
// removal, in the same transaction as the change. It outlives a removed
// arrival, so it has no key onto it. A mark names the person; a removal keeps
// only the account (booking_supplier_arrival_events_named_at_the_door).
export const bookingSupplierArrivalEvents = pgTable("booking_supplier_arrival_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull(),
  bookingId: uuid("booking_id").notNull(),
  arrivalId: uuid("arrival_id").notNull(),
  supplierName: varchar("supplier_name", { length: 160 }).notNull(),
  action: varchar("action", { length: 20 }).$type<SupplierArrivalEventAction>().notNull(),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  actorName: varchar("actor_name", { length: 160 }),
  at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({
    columns: [table.bookingId, table.venueId],
    foreignColumns: [bookings.id, bookings.venueId],
    name: "booking_supplier_arrival_events_booking_venue_fk",
  }).onDelete("cascade"),
  index("booking_supplier_arrival_events_arrival_idx").on(table.arrivalId, table.at),
  index("booking_supplier_arrival_events_booking_idx").on(table.bookingId),
  check("booking_supplier_arrival_events_action", sql`${table.action} IN ('arrived', 'left', 'arrived-undone', 'left-undone', 'removed')`),
  check("booking_supplier_arrival_events_named_at_the_door", sql`(${table.action} = 'removed') = (${table.actorName} IS NULL)`),
]);

// ---------------------------------------------------------------------------
// Opening and lock-up (T-693, migration venue_building_checks) — the venue's
// own checks, in its own words, and each day's ticks. A check is never deleted:
// one taken off the list is retired, and new words make a new check, so a day
// keeps what was ticked on it in the words it was ticked against. A tick is
// first-tap-wins per check per board day (the venue's day, to its boundary
// hour); one taken back stays on record with who took it back. The name on a
// tick stays as the venue's record of who did the check, after their account is
// deleted too (Blake, 12 November 2026).
// ---------------------------------------------------------------------------

export const venueBuildingChecks = pgTable("venue_building_checks", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  kind: varchar("kind", { length: 10 }).$type<"opening" | "lockup">().notNull(),
  label: varchar("label", { length: 200 }).notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  retiredAt: timestamp("retired_at", { withTimezone: true }),
  retiredByUserId: uuid("retired_by_user_id").references(() => users.id, { onDelete: "set null" }),
}, (table) => [
  index("venue_building_checks_venue_kind_idx").on(table.venueId, table.kind, table.sortOrder),
  check("venue_building_checks_kind", sql`${table.kind} IN ('opening', 'lockup')`),
  check("venue_building_checks_label", sql`${table.label} = btrim(${table.label}) AND char_length(${table.label}) BETWEEN 1 AND 200`),
  check("venue_building_checks_retired_after_created", sql`${table.retiredAt} IS NULL OR ${table.retiredAt} >= ${table.createdAt}`),
  unique("venue_building_checks_id_venue").on(table.id, table.venueId),
]);

export const venueBuildingCheckMarks = pgTable("venue_building_check_marks", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  /** A check of this tick's own venue (the composite key below); never deleted from under its ticks. */
  checkId: uuid("check_id").notNull(),
  /** The venue's day the board shows, to its boundary hour. */
  boardDay: date("board_day", { mode: "string" }).notNull(),
  doneAt: timestamp("done_at", { withTimezone: true }).defaultNow().notNull(),
  doneByUserId: uuid("done_by_user_id").references(() => users.id, { onDelete: "set null" }),
  doneByName: varchar("done_by_name", { length: 160 }).notNull(),
  /** Taken back: when, and by whom; the tick stays on record. */
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  undoneByUserId: uuid("undone_by_user_id").references(() => users.id, { onDelete: "set null" }),
  undoneByName: varchar("undone_by_name", { length: 160 }),
}, (table) => [
  foreignKey({ columns: [table.checkId, table.venueId], foreignColumns: [venueBuildingChecks.id, venueBuildingChecks.venueId], name: "venue_building_check_marks_check" }),
  check("venue_building_check_marks_done_by_name", sql`btrim(${table.doneByName}) <> ''`),
  check("venue_building_check_marks_undone", sql`(${table.undoneAt} IS NULL) = (${table.undoneByName} IS NULL) AND (${table.undoneByName} IS NULL OR btrim(${table.undoneByName}) <> '')`),
  uniqueIndex("venue_building_check_marks_check_day_unique").on(table.checkId, table.boardDay).where(sql`${table.undoneAt} IS NULL`),
  index("venue_building_check_marks_venue_day_idx").on(table.venueId, table.boardDay),
]);

// The night's close (T-1065, migration 0122): what the floor hands on when the
// building is shut, once for a venue's whole board day. Every press that closed
// it is a row of venue_night_closes, one live at a time; every thing used,
// damaged or noted is a row of venue_night_items under an id made on the device.
// A charge is the office's decided figure in pence and bills nobody.
export const venueNights = pgTable("venue_nights", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  /** The venue's day the board shows, to its boundary hour. */
  boardDay: date("board_day", { mode: "string" }).notNull(),
  lastGuestLeftAt: timestamp("last_guest_left_at", { withTimezone: true }),
  lastGuestSaidAt: timestamp("last_guest_said_at", { withTimezone: true }),
  lastGuestSaidByUserId: uuid("last_guest_said_by_user_id").references(() => users.id, { onDelete: "set null" }),
  lastGuestSaidByName: varchar("last_guest_said_by_name", { length: 160 }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, { onDelete: "set null" }),
  reviewedByName: varchar("reviewed_by_name", { length: 160 }),
  reviewNote: varchar("review_note", { length: 1000 }),
  /** The office changed or took away a thing it had decided on, since it last looked through the night. */
  decisionTakenOff: boolean("decision_taken_off").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  unique("venue_nights_venue_day").on(table.venueId, table.boardDay),
  unique("venue_nights_id_venue").on(table.id, table.venueId),
  check("venue_nights_day", sql`${table.boardDay} BETWEEN '2000-01-01' AND '2100-12-31'`),
  check("venue_nights_last_guest", sql`(${table.lastGuestLeftAt} IS NULL) = (${table.lastGuestSaidAt} IS NULL)
    AND (${table.lastGuestLeftAt} IS NULL) = (${table.lastGuestSaidByName} IS NULL)
    AND (${table.lastGuestSaidByName} IS NULL OR btrim(${table.lastGuestSaidByName}) <> '')`),
  check("venue_nights_review", sql`(${table.reviewedAt} IS NULL) = (${table.reviewedByName} IS NULL)
    AND (${table.reviewedByName} IS NULL OR btrim(${table.reviewedByName}) <> '')
    AND (${table.reviewNote} IS NULL OR (${table.reviewedAt} IS NOT NULL AND btrim(${table.reviewNote}) <> ''))`),
]);

export const venueNightCloses = pgTable("venue_night_closes", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  nightId: uuid("night_id").notNull(),
  /** Made at the press: a replay is the same press. */
  pressKey: uuid("press_key").notNull(),
  /** The person's own moment, by the corrected clock; recordedAt is the server's. */
  closedAt: timestamp("closed_at", { withTimezone: true }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
  closedByUserId: uuid("closed_by_user_id").references(() => users.id, { onDelete: "set null" }),
  closedByName: varchar("closed_by_name", { length: 160 }).notNull(),
  /** Taken back: when, and by whom; the press stays on record. */
  undoneAt: timestamp("undone_at", { withTimezone: true }),
  undoneByUserId: uuid("undone_by_user_id").references(() => users.id, { onDelete: "set null" }),
  undoneByName: varchar("undone_by_name", { length: 160 }),
}, (table) => [
  foreignKey({ columns: [table.nightId, table.venueId], foreignColumns: [venueNights.id, venueNights.venueId], name: "venue_night_closes_night" }).onDelete("cascade"),
  unique("venue_night_closes_one_press").on(table.venueId, table.pressKey),
  check("venue_night_closes_closed_by_name", sql`btrim(${table.closedByName}) <> ''`),
  check("venue_night_closes_undone", sql`(${table.undoneAt} IS NULL) = (${table.undoneByName} IS NULL) AND (${table.undoneByName} IS NULL OR btrim(${table.undoneByName}) <> '')`),
  uniqueIndex("venue_night_closes_live_unique").on(table.nightId).where(sql`${table.undoneAt} IS NULL`),
]);

export const venueNightItems = pgTable("venue_night_items", {
  /** Made on the device that wrote it: the same one sent twice is one. */
  id: uuid("id").primaryKey(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  nightId: uuid("night_id").notNull(),
  kind: varchar("kind", { length: 10 }).$type<NightItemKind>().notNull(),
  words: varchar("words", { length: 1000 }).notNull(),
  quantity: integer("quantity"),
  /** What it was about, when it was about something: a building note is about neither. On delete, the column alone is cleared (EMPTIED_ALONE). */
  bookingId: uuid("booking_id"),
  spaceId: uuid("space_id"),
  writtenAt: timestamp("written_at", { withTimezone: true }).notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
  writtenByUserId: uuid("written_by_user_id").references(() => users.id, { onDelete: "set null" }),
  writtenByName: varchar("written_by_name", { length: 160 }).notNull(),
  revision: integer("revision").notNull().default(1),
  changedAt: timestamp("changed_at", { withTimezone: true }),
  changedByName: varchar("changed_by_name", { length: 160 }),
  /** Taken away: it stays on record, with who took it away, and is shown nowhere. */
  removedAt: timestamp("removed_at", { withTimezone: true }),
  removedByUserId: uuid("removed_by_user_id").references(() => users.id, { onDelete: "set null" }),
  removedByName: varchar("removed_by_name", { length: 160 }),
  /** The office's decision: a charge in pence, or null for nothing. */
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  chargeMinor: integer("charge_minor"),
  chargeNote: varchar("charge_note", { length: 1000 }),
  photosGoneAt: timestamp("photos_gone_at", { withTimezone: true }),
}, (table) => [
  unique("venue_night_items_id_venue").on(table.id, table.venueId),
  foreignKey({ columns: [table.nightId, table.venueId], foreignColumns: [venueNights.id, venueNights.venueId], name: "venue_night_items_night" }).onDelete("cascade"),
  foreignKey({ columns: [table.bookingId, table.venueId], foreignColumns: [bookings.id, bookings.venueId], name: "venue_night_items_booking" }),
  foreignKey({ columns: [table.spaceId, table.venueId], foreignColumns: [spaces.id, spaces.venueId], name: "venue_night_items_space" }),
  check("venue_night_items_kind", sql`${table.kind} IN ('used', 'damage', 'building')`),
  check("venue_night_items_words", sql`btrim(${table.words}) <> ''`),
  check("venue_night_items_quantity", sql`${table.quantity} IS NULL OR ${table.quantity} BETWEEN 1 AND 9999`),
  check("venue_night_items_revision", sql`${table.revision} >= 1`),
  check("venue_night_items_written_by_name", sql`btrim(${table.writtenByName}) <> ''`),
  // Changed with no name: an erasure took somebody's name out of the words.
  check("venue_night_items_changed", sql`${table.changedByName} IS NULL OR ${table.changedAt} IS NOT NULL`),
  check("venue_night_items_removed", sql`(${table.removedAt} IS NULL) = (${table.removedByName} IS NULL)`),
  check("venue_night_items_charge", sql`(${table.chargeMinor} IS NULL OR (${table.decidedAt} IS NOT NULL AND ${table.kind} <> 'building' AND ${table.chargeMinor} BETWEEN 1 AND 100000000))
    AND (${table.chargeNote} IS NULL OR (${table.decidedAt} IS NOT NULL AND btrim(${table.chargeNote}) <> ''))`),
  index("venue_night_items_night_idx").on(table.nightId, table.writtenAt),
  index("venue_night_items_booking_idx").on(table.bookingId).where(sql`${table.bookingId} IS NOT NULL`),
]);

/** A photograph kept with one thing damaged or noted: a private row of `files`, context night_close. */
export const venueNightItemPhotos = pgTable("venue_night_item_photos", {
  fileId: uuid("file_id").primaryKey().references(() => files.id),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  itemId: uuid("item_id").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  attachedAt: timestamp("attached_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({ columns: [table.itemId, table.venueId], foreignColumns: [venueNightItems.id, venueNightItems.venueId], name: "venue_night_item_photos_item" }).onDelete("cascade"),
  index("venue_night_item_photos_item_idx").on(table.itemId, table.sortOrder),
]);

// ---------------------------------------------------------------------------
// AI usage (T-656, migration 0091) — one append-only row per model call, or
// per call the venue's monthly allowance refused, with its tokens and its
// cost in integer micro-USD from the versioned price table
// (services/ai-usage.ts). Counts, model names, ids and money only: never
// prompt text, names or contact details. Triggers refuse every update, delete
// and truncate. The CHECK lists match AI_USAGE_FEATURES and AI_USAGE_OUTCOMES
// in @omnitwin/types ai-usage.ts.
//
// Reservations are what calls in flight hold against the allowance: taken
// under a per-venue advisory lock before a call, given up when its ledger row
// is written, and lapsing after ten minutes if a process died holding one.
// ---------------------------------------------------------------------------

export const aiUsageLedger = pgTable("ai_usage_ledger", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "restrict" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  feature: varchar("feature", { length: 40 }).$type<AIUsageFeature>().notNull(),
  /** As long as AI_ASSISTANT_PROVIDER may be, so every provider's call can be recorded. */
  provider: varchar("provider", { length: 80 }).notNull(),
  requestedModel: varchar("requested_model", { length: 120 }).notNull(),
  /** The model that served the answer: a fallback's after a refusal. */
  model: varchar("model", { length: 120 }).notNull(),
  requestId: varchar("request_id", { length: 200 }),
  inputTokens: integer("input_tokens").notNull(),
  outputTokens: integer("output_tokens").notNull(),
  cacheCreationInputTokens: integer("cache_creation_input_tokens").notNull(),
  cacheReadInputTokens: integer("cache_read_input_tokens").notNull(),
  outcome: varchar("outcome", { length: 16 }).$type<AIUsageOutcome>().notNull(),
  costMicroUsd: bigint("cost_micro_usd", { mode: "number" }).notNull(),
  priceTableVersion: varchar("price_table_version", { length: 40 }).notNull(),
  attempts: jsonb("attempts").$type<readonly AIUsageAttempt[]>().notNull().default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  index("ai_usage_ledger_venue_created_idx").on(table.venueId, table.createdAt),
  check("ai_usage_ledger_feature", sql`${table.feature} IN ('enquiry_summary', 'lead_qualification', 'proposal_draft', 'beo_supplier_instruction_draft', 'route_conflict_explanation', 'truth_mode_explanation', 'event_brief')`),
  check("ai_usage_ledger_outcome", sql`${table.outcome} IN ('ok', 'refusal', 'max_tokens', 'error', 'budget_blocked')`),
  check("ai_usage_ledger_names", sql`${table.provider} <> '' AND ${table.requestedModel} <> '' AND ${table.model} <> '' AND ${table.priceTableVersion} <> ''`),
  check("ai_usage_ledger_tokens", sql`${table.inputTokens} >= 0 AND ${table.outputTokens} >= 0 AND ${table.cacheCreationInputTokens} >= 0 AND ${table.cacheReadInputTokens} >= 0`),
  check("ai_usage_ledger_cost", sql`${table.costMicroUsd} >= 0`),
  check("ai_usage_ledger_attempts", sql`jsonb_typeof(${table.attempts}) = 'array'`),
  check("ai_usage_ledger_blocked", sql`${table.outcome} <> 'budget_blocked' OR (${table.inputTokens} = 0 AND ${table.outputTokens} = 0 AND ${table.cacheCreationInputTokens} = 0 AND ${table.cacheReadInputTokens} = 0 AND ${table.costMicroUsd} = 0 AND ${table.requestId} IS NULL AND ${table.attempts} = '[]'::jsonb)`),
]);

export const aiUsageReservations = pgTable("ai_usage_reservations", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "cascade" }),
  reservedMicroUsd: bigint("reserved_micro_usd", { mode: "number" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [
  index("ai_usage_reservations_venue_expires_idx").on(table.venueId, table.expiresAt),
  check("ai_usage_reservations_amount", sql`${table.reservedMicroUsd} > 0`),
  check("ai_usage_reservations_window", sql`${table.expiresAt} > ${table.createdAt}`),
]);

// ---------------------------------------------------------------------------
// The forward book on the Diary, room by room (migration 0093, provisional
// number). Blake, 17 October 2026: "hide date status until checked". The
// public MCP and any public web surface show a room's dates only while a
// record stands that its whole forward book is on the Diary. A venue admin
// or manager records it (who, when, an optional note) or clears it; a
// cleared record stays, with who cleared it and when. One standing record
// per room; the room belongs to the record's venue (composite key).
// ---------------------------------------------------------------------------

export const forwardBookChecks = pgTable("forward_book_checks", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  spaceId: uuid("space_id").notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
  recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
  /** The recorder's name as it was when they recorded it. */
  recordedByName: varchar("recorded_by_name", { length: 200 }).notNull(),
  note: text("note"),
  clearedAt: timestamp("cleared_at", { withTimezone: true }),
  clearedBy: uuid("cleared_by").references(() => users.id, { onDelete: "set null" }),
  clearedByName: varchar("cleared_by_name", { length: 200 }),
}, (table) => [
  foreignKey({ columns: [table.spaceId, table.venueId], foreignColumns: [spaces.id, spaces.venueId], name: "forward_book_checks_space_venue_fk" }),
  check("forward_book_checks_recorded_by_name_shape", sql`btrim(${table.recordedByName}) <> ''`),
  check("forward_book_checks_note_shape", sql`${table.note} IS NULL OR (${table.note} = btrim(${table.note}) AND char_length(${table.note}) BETWEEN 1 AND 500)`),
  check("forward_book_checks_cleared_pair", sql`(${table.clearedAt} IS NULL) = (${table.clearedByName} IS NULL)`),
  check("forward_book_checks_cleared_after_recorded", sql`${table.clearedAt} IS NULL OR ${table.clearedAt} >= ${table.recordedAt}`),
  uniqueIndex("forward_book_checks_one_standing").on(table.spaceId).where(sql`${table.clearedAt} IS NULL`),
  index("forward_book_checks_venue_recorded_idx").on(table.venueId, table.recordedAt),
]);

// ---------------------------------------------------------------------------
// The competitor watch (migration 0097; Blake approved the proposal on
// 17 October 2026). A dated notebook beside the Pricing desk: the comp set,
// one dated and sourced figure per capture (append-only, enforced by a
// trigger in the migration), the page-change check's log and who won a lost
// deal. Every child is bound to its venue by a composite key. Nothing that
// sets or suggests a price reads these tables (see @omnitwin/types
// competitor-watch.ts for the rules, and the tests that hold them).
// ---------------------------------------------------------------------------

export const competitorVenues = pgTable("competitor_venues", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  name: varchar("name", { length: 160 }).notNull(),
  website: text("website"),
  /** The page the change check reads, on the venue's own website. */
  pricePageUrl: text("price_page_url"),
  tier: varchar("tier", { length: 10 }).$type<CompetitorTier>().notNull(),
  reason: text("reason").notNull(),
  reviewDueOn: date("review_due_on", { mode: "string" }).notNull(),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  /** Who recorded that the site's terms and robots.txt allow the check, and
   *  when; both null while the check is off. */
  checksAllowedAt: timestamp("checks_allowed_at", { withTimezone: true }),
  checksAllowedBy: uuid("checks_allowed_by").references(() => users.id, { onDelete: "set null" }),
  /** SHA-256 of the page's text at the last check that read it. */
  pageHash: char("page_hash", { length: 64 }),
  pageCheckedAt: timestamp("page_checked_at", { withTimezone: true }),
  pageCheckOutcome: varchar("page_check_outcome", { length: 20 }).$type<PageCheckOutcome>(),
  pageCheckStatus: integer("page_check_status"),
  pageChangedAt: timestamp("page_changed_at", { withTimezone: true }),
  pageChangeDismissedAt: timestamp("page_change_dismissed_at", { withTimezone: true }),
  pageChangeDismissedBy: uuid("page_change_dismissed_by").references(() => users.id, { onDelete: "set null" }),
  nextCheckAfter: timestamp("next_check_after", { withTimezone: true }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  removedBy: uuid("removed_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  removedAt: timestamp("removed_at", { withTimezone: true }),
}, (table) => [
  unique("competitor_venues_id_venue").on(table.id, table.venueId),
  check("competitor_venues_tier", sql`${table.tier} IN ('primary', 'secondary')`),
  check("competitor_venues_name_shape", sql`${table.name} = btrim(${table.name}) AND ${table.name} <> ''`),
  check("competitor_venues_reason_shape", sql`btrim(${table.reason}) <> '' AND char_length(${table.reason}) <= 400`),
  check("competitor_venues_check_permission", sql`${table.checksAllowedBy} IS NULL OR ${table.checksAllowedAt} IS NOT NULL`),
  check("competitor_venues_page_hash_shape", sql`${table.pageHash} IS NULL OR ${table.pageHash} ~ '^[0-9a-f]{64}$'`),
  check("competitor_venues_removal", sql`${table.removedBy} IS NULL OR ${table.removedAt} IS NOT NULL`),
  uniqueIndex("competitor_venues_live_name").on(table.venueId, sql`lower(${table.name})`).where(sql`${table.removedAt} IS NULL`),
  index("competitor_venues_due_check").on(table.nextCheckAfter).where(sql`${table.removedAt} IS NULL AND ${table.checksAllowedAt} IS NOT NULL`),
]);

export const competitorPriceCaptures = pgTable("competitor_price_captures", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  competitorId: uuid("competitor_id").notNull(),
  sourceUrl: text("source_url").notNull(),
  sourceKind: varchar("source_kind", { length: 12 }).$type<CaptureSourceKind>().notNull(),
  seenOn: date("seen_on", { mode: "string" }).notNull(),
  capturedBy: uuid("captured_by").notNull().references(() => users.id),
  capturedAt: timestamp("captured_at", { withTimezone: true }).defaultNow().notNull(),
  packageName: varchar("package_name", { length: 160 }).notNull(),
  amountMinor: integer("amount_minor").notNull(),
  currency: char("currency", { length: 3 }).notNull().default("GBP"),
  priceBasis: varchar("price_basis", { length: 10 }).$type<PriceBasis>().notNull(),
  guests: integer("guests"),
  priceYear: smallint("price_year"),
  includes: text("includes").array().$type<CaptureInclude[]>().notNull().default(sql`'{}'::text[]`),
  includesNote: text("includes_note"),
  vat: varchar("vat", { length: 12 }).$type<VatStatement>().notNull(),
  evidenceFileId: uuid("evidence_file_id").references(() => files.id),
  note: text("note"),
  supersedesId: uuid("supersedes_id"),
  sourceGoneAt: timestamp("source_gone_at", { withTimezone: true }),
  sourceGoneBy: uuid("source_gone_by").references(() => users.id),
}, (table) => [
  foreignKey({ columns: [table.competitorId, table.venueId], foreignColumns: [competitorVenues.id, competitorVenues.venueId], name: "competitor_price_captures_competitor_venue" }),
  unique("competitor_price_captures_identity").on(table.id, table.competitorId, table.venueId),
  foreignKey({
    columns: [table.supersedesId, table.competitorId, table.venueId],
    foreignColumns: [table.id, table.competitorId, table.venueId],
    name: "competitor_price_captures_supersedes",
  }),
  check("competitor_price_captures_not_self", sql`${table.supersedesId} IS NULL OR ${table.supersedesId} <> ${table.id}`),
  check("competitor_price_captures_source_kind", sql`${table.sourceKind} IN ('own_page', 'brochure')`),
  check("competitor_price_captures_basis", sql`${table.priceBasis} IN ('per_head', 'fixed')`),
  check("competitor_price_captures_vat", sql`${table.vat} IN ('included', 'excluded', 'not_stated')`),
  check("competitor_price_captures_source_gone", sql`${table.sourceGoneBy} IS NULL OR ${table.sourceGoneAt} IS NOT NULL`),
  uniqueIndex("competitor_price_captures_replaced_once").on(table.supersedesId).where(sql`${table.supersedesId} IS NOT NULL`),
  index("competitor_price_captures_venue_competitor").on(table.venueId, table.competitorId, table.capturedAt),
]);

export const competitorPageChecks = pgTable("competitor_page_checks", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  competitorId: uuid("competitor_id").notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true }).defaultNow().notNull(),
  url: text("url").notNull(),
  /** What robots.txt said: allowed, disallowed, or unreadable. */
  robots: varchar("robots", { length: 12 }).notNull(),
  outcome: varchar("outcome", { length: 20 }).$type<PageCheckOutcome>().notNull(),
  httpStatus: integer("http_status"),
  contentHash: char("content_hash", { length: 64 }),
  /** "person" for the office's button, "schedule" for the unattended pass. */
  runBy: varchar("run_by", { length: 10 }).notNull(),
  triggeredBy: uuid("triggered_by").references(() => users.id, { onDelete: "set null" }),
}, (table) => [
  foreignKey({ columns: [table.competitorId, table.venueId], foreignColumns: [competitorVenues.id, competitorVenues.venueId], name: "competitor_page_checks_competitor_venue" }),
  check("competitor_page_checks_robots", sql`${table.robots} IN ('allowed', 'disallowed', 'unreadable')`),
  check("competitor_page_checks_run_by", sql`${table.runBy} IN ('person', 'schedule')`),
  index("competitor_page_checks_competitor").on(table.competitorId, table.checkedAt),
]);

export const competitorLosses = pgTable("competitor_losses", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  opportunityId: uuid("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
  /** The stage move to lost, whose note is the reason. */
  statusHistoryId: uuid("status_history_id").notNull().references(() => opportunityStatusHistory.id, { onDelete: "cascade" }),
  competitorId: uuid("competitor_id"),
  otherName: varchar("other_name", { length: 160 }),
  /** A figure the client volunteered: the client's report, unverified. */
  clientFigureMinor: integer("client_figure_minor"),
  clientFigureBasis: varchar("client_figure_basis", { length: 10 }).$type<PriceBasis>(),
  currency: char("currency", { length: 3 }).notNull().default("GBP"),
  recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  foreignKey({ columns: [table.competitorId, table.venueId], foreignColumns: [competitorVenues.id, competitorVenues.venueId], name: "competitor_losses_competitor_venue" }),
  unique("competitor_losses_one_move").on(table.statusHistoryId),
  check("competitor_losses_one_winner", sql`(${table.competitorId} IS NULL) <> (${table.otherName} IS NULL)`),
  check("competitor_losses_client_figure", sql`(${table.clientFigureMinor} IS NULL) = (${table.clientFigureBasis} IS NULL)`),
  index("competitor_losses_venue_competitor").on(table.venueId, table.competitorId, table.recordedAt),
  index("competitor_losses_opportunity").on(table.opportunityId),
]);

// ---------------------------------------------------------------------------
// venue_engagement_events — a moment of interest on one enquiry or proposal
// (migration 0100, the enquiry funnel).
//
// Attached to exactly one enquiry or proposal of the venue's, by composite
// keys that pin it to that venue: never a visitor who sent and opened
// nothing, and never a device, address, cookie or session. It goes with its
// enquiry or proposal, and after ENGAGEMENT_RETENTION_MONTHS in any case
// (removeExpiredEngagementEvents, run nightly). Written only through
// services/enquiry-funnel.ts.
// ---------------------------------------------------------------------------

export const venueEngagementEvents = pgTable("venue_engagement_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id),
  kind: varchar("kind", { length: 40 }).$type<EngagementEventKind>().notNull(),
  enquiryId: uuid("enquiry_id"),
  proposalId: uuid("proposal_id"),
  spaceId: uuid("space_id"),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  check("venue_engagement_events_kind_check", sql`${table.kind} IN ('twin_walk_30s')`),
  check("venue_engagement_events_one_subject", sql`num_nonnulls(${table.enquiryId}, ${table.proposalId}) = 1`),
  foreignKey({ columns: [table.enquiryId, table.venueId], foreignColumns: [enquiries.id, enquiries.venueId], name: "venue_engagement_events_enquiry_venue_fk" })
    .onDelete("cascade"),
  foreignKey({ columns: [table.proposalId, table.venueId], foreignColumns: [proposals.id, proposals.venueId], name: "venue_engagement_events_proposal_venue_fk" })
    .onDelete("cascade"),
  foreignKey({ columns: [table.spaceId, table.venueId], foreignColumns: [spaces.id, spaces.venueId], name: "venue_engagement_events_space_venue_fk" })
    .onDelete("cascade"),
  index("venue_engagement_events_venue_recorded_idx").on(table.venueId, table.recordedAt),
  index("venue_engagement_events_enquiry_idx").on(table.enquiryId).where(sql`${table.enquiryId} IS NOT NULL`),
  index("venue_engagement_events_proposal_idx").on(table.proposalId, table.kind, table.recordedAt).where(sql`${table.proposalId} IS NOT NULL`),
  index("venue_engagement_events_space_idx").on(table.spaceId).where(sql`${table.spaceId} IS NOT NULL`),
]);

// Goal 09 M1, migration 0108: prepared decisions and their history. What a
// decision was prepared as (`body`) never changes; where it stands changes
// once, from prepared, with its receipt (decisions_guard_update). The history
// is append-only. services/decisions.ts is the only writer.
export const decisions = pgTable("decisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "restrict" }),
  actionClass: varchar("action_class", { length: 40 }).$type<DecisionActionClass>().notNull(),
  status: varchar("status", { length: 20 }).$type<DecisionStatus>().notNull().default("prepared"),
  subjectKind: varchar("subject_kind", { length: 20 }).$type<"booking">().notNull(),
  subjectId: uuid("subject_id").notNull(),
  body: jsonb("body").$type<DecisionBody>().notNull(),
  /** Why, in the asker's words: erasable, the only column that may change after a decision is decided. */
  reason: text("reason"),
  preparedBy: uuid("prepared_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  preparedAt: timestamp("prepared_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  supersedes: uuid("supersedes").references((): AnyPgColumn => decisions.id, { onDelete: "restrict" }),
  supersededBy: uuid("superseded_by").references((): AnyPgColumn => decisions.id, { onDelete: "restrict" }),
  receipt: jsonb("receipt").$type<DecisionReceipt>(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
}, (table) => [
  index("decisions_venue_status_prepared_idx").on(table.venueId, table.status, table.preparedAt.desc()),
  index("decisions_subject_idx").on(table.subjectKind, table.subjectId),
  check("decisions_action_class", sql`${table.actionClass} IN ('booking_time_move', 'guest_count_change', 'stock_shortage', 'service_request')`),
  check("decisions_status", sql`${table.status} IN ('prepared', 'executed', 'declined', 'failed', 'superseded', 'withdrawn')`),
  check("decisions_subject_kind", sql`${table.subjectKind} IN ('booking')`),
  check("decisions_body_object", sql`jsonb_typeof(${table.body}) = 'object'`),
  check("decisions_reason", sql`${table.reason} IS NULL OR char_length(${table.reason}) BETWEEN 1 AND 500`),
  check("decisions_window", sql`${table.expiresAt} > ${table.preparedAt}`),
  check("decisions_receipt", sql`(${table.status} IN ('executed', 'declined', 'failed')) = (${table.receipt} IS NOT NULL AND jsonb_typeof(${table.receipt}) = 'object')`),
  check("decisions_decided_at", sql`(${table.status} = 'prepared') = (${table.decidedAt} IS NULL)`),
  check("decisions_superseded", sql`(${table.status} = 'superseded') = (${table.supersededBy} IS NOT NULL)`),
  check("decisions_not_self", sql`${table.supersedes} IS DISTINCT FROM ${table.id} AND ${table.supersededBy} IS DISTINCT FROM ${table.id}`),
]);

export const decisionEvents = pgTable("decision_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  decisionId: uuid("decision_id").notNull().references(() => decisions.id, { onDelete: "restrict" }),
  venueId: uuid("venue_id").notNull().references(() => venues.id, { onDelete: "restrict" }),
  kind: varchar("kind", { length: 20 }).$type<DecisionEventKind>().notNull(),
  actorUserId: uuid("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  detail: jsonb("detail").$type<Record<string, string | number | boolean | null>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
}, (table) => [
  index("decision_events_decision_created_idx").on(table.decisionId, table.createdAt),
  check("decision_events_kind", sql`${table.kind} IN ('prepared', 'executed', 'declined', 'failed', 'stale', 'withdrawn', 'execution_error')`),
  check("decision_events_detail", sql`jsonb_typeof(${table.detail}) = 'object'`),
]);

// ---------------------------------------------------------------------------
// Migration 0109: field web vitals (goal 07).
//
// One row per vital of a sampled page load: the route's pattern (never an
// address), a device class, the value on its vital's step (WEB_VITAL_STEPS, so
// its precision names no browser) and the rating it earns; not how the page
// was reached. Nothing about the visitor. Only the UTC day it arrived, not the
// moment, and written in shuffled hourly batches of at least ten samples of
// one vital, page, device class and day (createWebVitalsBatch), so neither row
// order, xmin nor restore history pairs a row with a host's request log. Kept
// WEB_VITAL_RETENTION_DAYS, then removed by the nightly
// cleanup. Written only by routes/public-web-vitals.ts, through its batch.
// ---------------------------------------------------------------------------

export const webVitalSamples = pgTable("web_vital_samples", {
  id: uuid("id").primaryKey().defaultRandom(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).default(sql`date_trunc('day', now(), 'UTC')`).notNull(),
  page: varchar("page", { length: 160 }).notNull(),
  device: varchar("device", { length: 10 }).$type<WebVitalDeviceClass>().notNull(),
  metric: varchar("metric", { length: 8 }).$type<WebVitalName>().notNull(),
  value: doublePrecision("value").notNull(),
  rating: varchar("rating", { length: 20 }).notNull(),
}, (table) => [
  check("web_vital_samples_page_shape", sql`${table.page} ~ '^/$|^(/([a-z][a-z-]{0,39}|:[A-Za-z]{1,40}|\\*))+$'`),
  check("web_vital_samples_device_check", sql`${table.device} IN ('phone', 'tablet', 'desktop')`),
  check("web_vital_samples_metric_check", sql`${table.metric} IN ('LCP', 'INP', 'CLS', 'TTFB')`),
  check("web_vital_samples_rating_check", sql`${table.rating} IN ('good', 'needs-improvement', 'poor')`),
  check("web_vital_samples_value_check", sql`${table.value} >= 0`),
  // The cleanup and the p75 report both read by day alone.
  index("web_vital_samples_recorded_idx").on(table.recordedAt),
]);

// T-702, migration 0111: the job list. Work the API carries out later, kept in
// PostgreSQL so that it survives a restart and is tried again when it fails.
// A job carries ids, never facts (`payload` is at most 2,048 bytes); `kind`
// and `key` together name it, so the same work asked for twice is one job. A
// venue's job (`scope` 'venue') names its venue and goes when the venue does;
// a platform job names none. A running row holds a claim and no other row
// does. The database's clock decides what is due and whose claim has run out.
export const jobs = pgTable("jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").notNull(),
  version: integer("version").notNull().default(1),
  key: text("key").notNull(),
  scope: text("scope").notNull(),
  venueId: uuid("venue_id").references(() => venues.id, { onDelete: "cascade" }),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  runAt: timestamp("run_at", { withTimezone: true }).defaultNow().notNull(),
  state: text("state").notNull().default("queued"),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull(),
  lostClaims: integer("lost_claims").notNull().default(0),
  lastError: text("last_error"),
  claimToken: uuid("claim_token"),
  claimedBy: text("claimed_by"),
  claimExpiresAt: timestamp("claim_expires_at", { withTimezone: true }),
  resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolution: text("resolution"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, (table) => [
  unique("jobs_kind_key_unique").on(table.kind, table.key),
  index("jobs_due_idx").on(table.runAt).where(sql`${table.state} = 'queued'`),
  index("jobs_claims_idx").on(table.claimExpiresAt).where(sql`${table.state} = 'running'`),
  index("jobs_dead_idx").on(table.finishedAt).where(sql`${table.state} = 'dead'`),
  index("jobs_venue_state_idx").on(table.venueId, table.state),
  check("jobs_scope", sql`${table.scope} IN ('venue', 'platform')`),
  check("jobs_scope_venue", sql`(${table.scope} = 'venue') = (${table.venueId} IS NOT NULL)`),
  check("jobs_state", sql`${table.state} IN ('queued', 'running', 'done', 'dead', 'abandoned')`),
  check("jobs_claim", sql`(${table.state} = 'running' AND ${table.claimToken} IS NOT NULL AND ${table.claimedBy} IS NOT NULL AND ${table.claimExpiresAt} IS NOT NULL)
    OR (${table.state} <> 'running' AND ${table.claimToken} IS NULL AND ${table.claimedBy} IS NULL AND ${table.claimExpiresAt} IS NULL)`),
  check("jobs_payload_small", sql`octet_length(${table.payload}::text) <= 2048`),
  check("jobs_key_length", sql`char_length(${table.key}) BETWEEN 1 AND 300`),
  check("jobs_counts", sql`${table.attempts} >= 0 AND ${table.lostClaims} >= 0 AND ${table.maxAttempts} BETWEEN 1 AND 20`),
  check("jobs_abandoned_has_note", sql`${table.state} <> 'abandoned' OR (${table.resolvedAt} IS NOT NULL AND ${table.resolution} IS NOT NULL)`),
]);
