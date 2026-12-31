import { z } from "zod";
import {
  BrandColourSchema,
  DEFAULT_VENUE_TIMEZONE,
  TimezoneSchema,
  VenueIdSchema,
  VenueSlugSchema,
} from "./venue.js";
import { EmailSchema, USER_ROLES, UserIdSchema } from "./user.js";

// ---------------------------------------------------------------------------
// Organisation / workspace onboarding foundation
//
// Venviewer keeps venue_id as the v1 authorization boundary. These contracts
// add the commercial onboarding shell around that boundary: organisation,
// workspace, customer-owner invitation, staff invitations, entitlement state,
// and operator review gates. Access enforcement is deliberately blocked until
// provider verification is present.
// ---------------------------------------------------------------------------

export const ONBOARDING_SCHEMA_VERSION = "venviewer.onboarding.v1";

export const ORGANISATION_STATUSES = ["prospect", "onboarding", "active", "suspended", "archived"] as const;
export const WORKSPACE_STATUSES = ["onboarding", "active", "suspended", "archived"] as const;
// A workspace membership names a venue role plus the workspace-only "owner".
// Every venue role in USER_ROLES can be invited, so these lists derive from
// the vocabulary rather than restating it — a new role was previously
// invitable nowhere until someone remembered these three lines.
export const WORKSPACE_MEMBER_ROLES = ["owner", ...USER_ROLES] as const;
export const STAFF_WORKSPACE_MEMBER_ROLES = USER_ROLES;
export const VENUE_INVITATION_ROLES = USER_ROLES;
export const WORKSPACE_MEMBERSHIP_STATUSES = ["invited", "active", "suspended", "removed"] as const;
export const ONBOARDING_PROJECT_STATUSES = [
  "intake",
  "venue_record",
  "admin_invite",
  "staff_invites",
  "entitlement_review",
  "ready",
  "blocked",
  "cancelled",
] as const;
export const OPERATOR_REVIEW_STATES = ["pending_review", "approved", "blocked"] as const;
export const BILLING_PROVIDERS = ["none", "stripe", "manual_invoice", "external_procurement"] as const;
export const WORKSPACE_ENTITLEMENT_STATUSES = [
  "pending_provider_verification",
  "trial",
  "active",
  "past_due",
  "suspended",
  "cancelled",
] as const;
export const PROVIDER_VERIFICATION_STATUSES = [
  "not_required",
  "pending",
  "provider_verified",
  "operator_review_required",
  "rejected",
] as const;
export const ONBOARDING_AUDIT_EVENT_TYPES = [
  "workspace_created",
  "owner_invited",
  "staff_invited",
  "entitlement_recorded",
  "provider_verification_updated",
  "operator_review_updated",
  "member_access_accepted",
  "invitation_revoked",
] as const;

export const OrganisationIdSchema = z.uuid();
export const WorkspaceIdSchema = z.uuid();
export const WorkspaceMembershipIdSchema = z.uuid();
export const OnboardingProjectIdSchema = z.uuid();
export const WorkspaceEntitlementIdSchema = z.uuid();
export const OnboardingAuditEventIdSchema = z.uuid();
export const UserInvitationIdSchema = z.uuid();

export type OrganisationId = z.infer<typeof OrganisationIdSchema>;
export type WorkspaceId = z.infer<typeof WorkspaceIdSchema>;
export type WorkspaceMembershipId = z.infer<typeof WorkspaceMembershipIdSchema>;
export type OnboardingProjectId = z.infer<typeof OnboardingProjectIdSchema>;
export type WorkspaceEntitlementId = z.infer<typeof WorkspaceEntitlementIdSchema>;
export type OnboardingAuditEventId = z.infer<typeof OnboardingAuditEventIdSchema>;
export type UserInvitationId = z.infer<typeof UserInvitationIdSchema>;

export const OrganisationStatusSchema = z.enum(ORGANISATION_STATUSES);
export const WorkspaceStatusSchema = z.enum(WORKSPACE_STATUSES);
export const WorkspaceMemberRoleSchema = z.enum(WORKSPACE_MEMBER_ROLES);
export const StaffWorkspaceMemberRoleSchema = z.enum(STAFF_WORKSPACE_MEMBER_ROLES);
export const VenueInvitationRoleSchema = z.enum(VENUE_INVITATION_ROLES);
export const WorkspaceMembershipStatusSchema = z.enum(WORKSPACE_MEMBERSHIP_STATUSES);
export const OnboardingProjectStatusSchema = z.enum(ONBOARDING_PROJECT_STATUSES);
export const OperatorReviewStateSchema = z.enum(OPERATOR_REVIEW_STATES);
export const BillingProviderSchema = z.enum(BILLING_PROVIDERS);
export const WorkspaceEntitlementStatusSchema = z.enum(WORKSPACE_ENTITLEMENT_STATUSES);
export const ProviderVerificationStatusSchema = z.enum(PROVIDER_VERIFICATION_STATUSES);
export const OnboardingAuditEventTypeSchema = z.enum(ONBOARDING_AUDIT_EVENT_TYPES);

export type OrganisationStatus = z.infer<typeof OrganisationStatusSchema>;
export type WorkspaceStatus = z.infer<typeof WorkspaceStatusSchema>;
export type WorkspaceMemberRole = z.infer<typeof WorkspaceMemberRoleSchema>;
export type StaffWorkspaceMemberRole = z.infer<typeof StaffWorkspaceMemberRoleSchema>;
export type VenueInvitationRole = z.infer<typeof VenueInvitationRoleSchema>;
export type WorkspaceMembershipStatus = z.infer<typeof WorkspaceMembershipStatusSchema>;
export type OnboardingProjectStatus = z.infer<typeof OnboardingProjectStatusSchema>;
export type OperatorReviewState = z.infer<typeof OperatorReviewStateSchema>;
export type BillingProvider = z.infer<typeof BillingProviderSchema>;
export type WorkspaceEntitlementStatus = z.infer<typeof WorkspaceEntitlementStatusSchema>;
export type ProviderVerificationStatus = z.infer<typeof ProviderVerificationStatusSchema>;
export type OnboardingAuditEventType = z.infer<typeof OnboardingAuditEventTypeSchema>;

const IsoDateTimeSchema = z.iso.datetime();
const PlanKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9][a-z0-9_-]*$/, "Plan key must be lowercase alphanumeric with dashes or underscores");
const ProviderReferenceSchema = z.string().trim().min(1).max(240);
const ReviewNoteSchema = z.string().trim().max(1000);

function hasProviderEvidence(input: {
  readonly providerCustomerRef?: string | null;
  readonly providerEntitlementRef?: string | null;
  readonly providerEvidenceRef?: string | null;
}): boolean {
  return (
    (input.providerCustomerRef ?? "").trim().length > 0 ||
    (input.providerEntitlementRef ?? "").trim().length > 0 ||
    (input.providerEvidenceRef ?? "").trim().length > 0
  );
}

function addProviderVerificationIssues(
  input: {
    readonly billingProvider: BillingProvider;
    readonly providerVerified?: boolean;
    readonly providerVerificationStatus?: ProviderVerificationStatus;
    readonly providerCustomerRef?: string | null;
    readonly providerEntitlementRef?: string | null;
    readonly providerEvidenceRef?: string | null;
    readonly accessEnforced: boolean;
  },
  ctx: z.RefinementCtx,
): void {
  const verified = input.providerVerified === true || input.providerVerificationStatus === "provider_verified";

  if (verified && input.billingProvider === "none") {
    ctx.addIssue({
      code: "custom",
      path: ["billingProvider"],
      message: "Provider verification requires a real billing or invoice provider",
    });
  }

  if (verified && !hasProviderEvidence(input)) {
    ctx.addIssue({
      code: "custom",
      path: ["providerEvidenceRef"],
      message: "Provider verification requires a customer, entitlement, or evidence reference",
    });
  }

  if (input.accessEnforced && !verified) {
    ctx.addIssue({
      code: "custom",
      path: ["accessEnforced"],
      message: "Access cannot be enforced until the provider state is verified",
    });
  }
}

export const ManagedVenueOnboardingInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  slug: VenueSlugSchema,
  address: z.string().trim().min(1).max(500),
  logoUrl: z.url().nullable().optional(),
  brandColour: BrandColourSchema.optional(),
  timezone: TimezoneSchema.default(DEFAULT_VENUE_TIMEZONE),
}).strict();
export type ManagedVenueOnboardingInput = z.infer<typeof ManagedVenueOnboardingInputSchema>;

export const WorkspaceOwnerInviteInputSchema = z.object({
  email: EmailSchema,
  name: z.string().trim().min(1).max(200).nullable().optional(),
  workspaceRole: z.literal("owner").default("owner"),
  venueRole: VenueInvitationRoleSchema.default("admin"),
}).strict();
export type WorkspaceOwnerInviteInput = z.infer<typeof WorkspaceOwnerInviteInputSchema>;

export const WorkspaceStaffInviteInputSchema = z.object({
  email: EmailSchema,
  name: z.string().trim().min(1).max(200).nullable().optional(),
  workspaceRole: StaffWorkspaceMemberRoleSchema.default("staff"),
  venueRole: VenueInvitationRoleSchema.default("staff"),
}).strict();
export type WorkspaceStaffInviteInput = z.infer<typeof WorkspaceStaffInviteInputSchema>;

export const WorkspaceEntitlementInputSchema = z.object({
  planKey: PlanKeySchema,
  billingProvider: BillingProviderSchema.default("none"),
  providerCustomerRef: ProviderReferenceSchema.nullable().optional(),
  providerEntitlementRef: ProviderReferenceSchema.nullable().optional(),
  providerEvidenceRef: ProviderReferenceSchema.nullable().optional(),
  providerVerified: z.boolean().default(false),
  accessEnforced: z.boolean().default(false),
}).strict().superRefine(addProviderVerificationIssues);
export type WorkspaceEntitlementInput = z.infer<typeof WorkspaceEntitlementInputSchema>;

export const CreateManagedOnboardingSchema = z.object({
  organisationName: z.string().trim().min(1).max(200),
  workspaceName: z.string().trim().min(1).max(200).optional(),
  venue: ManagedVenueOnboardingInputSchema.optional(),
  existingVenueId: VenueIdSchema.optional(),
  ownerInvite: WorkspaceOwnerInviteInputSchema,
  staffInvites: z.array(WorkspaceStaffInviteInputSchema).max(25).default([]),
  entitlement: WorkspaceEntitlementInputSchema,
  operatorReviewNote: ReviewNoteSchema.nullable().optional(),
}).strict().superRefine((input, ctx) => {
  if ((input.venue === undefined) === (input.existingVenueId === undefined)) {
    ctx.addIssue({ code: "custom", path: ["venue"], message: "Choose an existing venue or provide a new venue, but not both" });
  }
  const seen = new Set<string>();
  const emails = [input.ownerInvite.email, ...input.staffInvites.map((invite) => invite.email)];
  for (const [index, email] of emails.entries()) {
    const normalized = email.trim().toLowerCase();
    if (seen.has(normalized)) {
      ctx.addIssue({
        code: "custom",
        path: index === 0 ? ["ownerInvite", "email"] : ["staffInvites", index - 1, "email"],
        message: "Each workspace invitation email must be unique",
      });
    }
    seen.add(normalized);
  }
});
export type CreateManagedOnboarding = z.infer<typeof CreateManagedOnboardingSchema>;

export const InviteWorkspaceMembersSchema = z.object({
  staffInvites: z.array(WorkspaceStaffInviteInputSchema).min(1).max(50),
}).strict().superRefine((input, ctx) => {
  const seen = new Set<string>();
  input.staffInvites.forEach((invite, index) => {
    const normalized = invite.email.trim().toLowerCase();
    if (seen.has(normalized)) {
      ctx.addIssue({
        code: "custom",
        path: ["staffInvites", index, "email"],
        message: "Each workspace invitation email must be unique",
      });
    }
    seen.add(normalized);
  });
});
export type InviteWorkspaceMembers = z.infer<typeof InviteWorkspaceMembersSchema>;

// What an administrator saw of a setup review or a billing record (the Diary's
// rule, applied here). A change sends only the fields the person changed, with
// what they saw of each; the API judges it under the record's row lock and
// refuses the whole change, with the record as it stands, when someone else
// has changed one of them since. Two people changing two different fields both
// still save.
export const ONBOARDING_REVIEW_FIELDS = ["status", "currentStep", "operatorReviewState", "evidenceNote"] as const;
export type OnboardingReviewField = (typeof ONBOARDING_REVIEW_FIELDS)[number];
export const WORKSPACE_BILLING_FIELDS = [
  "billingProvider",
  "providerVerificationStatus",
  "providerCustomerRef",
  "providerEntitlementRef",
  "providerEvidenceRef",
  "accessEnforced",
] as const;
export type WorkspaceBillingField = (typeof WORKSPACE_BILLING_FIELDS)[number];

/** Each field as the summary reads it, compared exactly. */
export const OnboardingReviewSeenSchema = z.object({
  status: OnboardingProjectStatusSchema.optional(),
  currentStep: z.string().max(240).optional(),
  operatorReviewState: OperatorReviewStateSchema.optional(),
  evidenceNote: z.string().max(1000).nullable().optional(),
}).strict();
export type OnboardingReviewSeen = z.infer<typeof OnboardingReviewSeenSchema>;
export const WorkspaceBillingSeenSchema = z.object({
  billingProvider: BillingProviderSchema.optional(),
  providerVerificationStatus: ProviderVerificationStatusSchema.optional(),
  providerCustomerRef: z.string().max(240).nullable().optional(),
  providerEntitlementRef: z.string().max(240).nullable().optional(),
  providerEvidenceRef: z.string().max(240).nullable().optional(),
  accessEnforced: z.boolean().optional(),
}).strict();
export type WorkspaceBillingSeen = z.infer<typeof WorkspaceBillingSeenSchema>;

type SetupValue = string | boolean | null;
type SetupValues<Field extends string> = Readonly<Partial<Record<Field, SetupValue | undefined>>>;

/** The fields named in `seen` whose value in `stored` is neither what the
 *  person saw nor what `setting` gives them: someone else has changed them
 *  since. A field left blank and one never filled in are the same. */
export function setupFieldsChangedSinceSeen<Field extends string>(
  fields: readonly Field[],
  stored: Readonly<Record<Field, SetupValue>>,
  seen: SetupValues<Field>,
  setting: SetupValues<Field>,
): Field[] {
  const plain = (value: SetupValue): SetupValue => value === "" ? null : value;
  return fields.filter((field) => {
    const saw = seen[field];
    if (saw === undefined) return false;
    const now = plain(stored[field]);
    if (now === plain(saw)) return false;
    const set = setting[field];
    return set === undefined || now !== plain(set);
  });
}

/** The refusal's code. Its details are the fields, when the record was last
 *  changed, and the record as it stands: `project` or `entitlement`. */
export const ONBOARDING_CHANGED_SINCE_SEEN = "ONBOARDING_CHANGED_SINCE_SEEN";
/** A change to a billing record that the record, as it stands, cannot take: a
 *  verified provider needs a real provider and a reference. Its details hold
 *  the record as it stands, `entitlement`. */
export const BILLING_RECORD_INCOMPLETE = "BILLING_RECORD_INCOMPLETE";

function namedFields(fields: readonly string[], value: Readonly<Record<string, unknown>>): string {
  return fields.filter((field) => value[field] !== undefined).join(" ");
}
const SEEN_OF_THE_SAME = { message: "Say what was seen of exactly the fields this changes.", path: ["seen"] };

/** `seen` is left out by a page from before it, whose change is judged as it
 *  used to be. */
export const UpdateOnboardingProjectSchema = z.object({
  status: OnboardingProjectStatusSchema.optional(),
  currentStep: z.string().trim().min(1).max(240).optional(),
  operatorReviewState: OperatorReviewStateSchema.optional(),
  evidenceNote: ReviewNoteSchema.nullable().optional(),
  seen: OnboardingReviewSeenSchema.optional(),
}).strict().refine(
  ({ seen, ...change }) => seen === undefined || namedFields(ONBOARDING_REVIEW_FIELDS, seen) === namedFields(ONBOARDING_REVIEW_FIELDS, change),
  SEEN_OF_THE_SAME,
);
export type UpdateOnboardingProject = z.infer<typeof UpdateOnboardingProjectSchema>;

/** The whole billing record. Every field is named, an empty reference as
 *  null: one left out would be taken for one to clear. */
export const VerifyWorkspaceEntitlementSchema = z.object({
  billingProvider: BillingProviderSchema,
  providerVerificationStatus: ProviderVerificationStatusSchema,
  providerCustomerRef: ProviderReferenceSchema.nullable(),
  providerEntitlementRef: ProviderReferenceSchema.nullable(),
  providerEvidenceRef: ProviderReferenceSchema.nullable(),
  accessEnforced: z.boolean(),
}).strict().superRefine(addProviderVerificationIssues);
export type VerifyWorkspaceEntitlement = z.infer<typeof VerifyWorkspaceEntitlementSchema>;

/** A change to some of a billing record's fields, with what was seen of each.
 *  The record it makes is held to VerifyWorkspaceEntitlementSchema, which is
 *  still how a page from before `seen` sends the whole record. */
export const ChangeWorkspaceEntitlementSchema = z.object({
  billingProvider: BillingProviderSchema.optional(),
  providerVerificationStatus: ProviderVerificationStatusSchema.optional(),
  providerCustomerRef: ProviderReferenceSchema.nullable().optional(),
  providerEntitlementRef: ProviderReferenceSchema.nullable().optional(),
  providerEvidenceRef: ProviderReferenceSchema.nullable().optional(),
  accessEnforced: z.boolean().optional(),
  seen: WorkspaceBillingSeenSchema,
}).strict()
  .refine((change) => namedFields(WORKSPACE_BILLING_FIELDS, change) !== "", "Nothing to change")
  .refine(({ seen, ...change }) => namedFields(WORKSPACE_BILLING_FIELDS, seen) === namedFields(WORKSPACE_BILLING_FIELDS, change), SEEN_OF_THE_SAME);
export type ChangeWorkspaceEntitlement = z.infer<typeof ChangeWorkspaceEntitlementSchema>;

export const OrganisationSchema = z.object({
  id: OrganisationIdSchema,
  name: z.string().trim().min(1).max(200),
  status: OrganisationStatusSchema,
  createdBy: UserIdSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  deletedAt: IsoDateTimeSchema.nullable(),
}).strict();
export type Organisation = z.infer<typeof OrganisationSchema>;

export const OnboardingVenueSchema = z.object({
  id: VenueIdSchema,
  name: z.string().trim().min(1).max(200),
  slug: VenueSlugSchema,
  address: z.string().trim().min(1).max(500),
  logoUrl: z.url().nullable(),
  brandColour: BrandColourSchema,
  timezone: TimezoneSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type OnboardingVenue = z.infer<typeof OnboardingVenueSchema>;

export const WorkspaceSchema = z.object({
  id: WorkspaceIdSchema,
  organisationId: OrganisationIdSchema,
  primaryVenueId: VenueIdSchema,
  name: z.string().trim().min(1).max(200),
  status: WorkspaceStatusSchema,
  createdBy: UserIdSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  deletedAt: IsoDateTimeSchema.nullable(),
}).strict();
export type Workspace = z.infer<typeof WorkspaceSchema>;

export const WorkspaceMembershipSchema = z.object({
  id: WorkspaceMembershipIdSchema,
  workspaceId: WorkspaceIdSchema,
  userId: UserIdSchema.nullable(),
  invitationId: UserInvitationIdSchema.nullable(),
  email: EmailSchema,
  role: WorkspaceMemberRoleSchema,
  venueRole: VenueInvitationRoleSchema,
  status: WorkspaceMembershipStatusSchema,
  invitedBy: UserIdSchema.nullable(),
  acceptedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
}).strict();
export type WorkspaceMembership = z.infer<typeof WorkspaceMembershipSchema>;

export const OnboardingProjectSchema = z.object({
  id: OnboardingProjectIdSchema,
  workspaceId: WorkspaceIdSchema,
  venueId: VenueIdSchema,
  status: OnboardingProjectStatusSchema,
  currentStep: z.string().trim().min(1).max(240),
  operatorReviewState: OperatorReviewStateSchema,
  evidenceNote: ReviewNoteSchema.nullable(),
  createdBy: UserIdSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  completedAt: IsoDateTimeSchema.nullable(),
}).strict();
export type OnboardingProject = z.infer<typeof OnboardingProjectSchema>;

export const WorkspaceEntitlementSchema = z.object({
  id: WorkspaceEntitlementIdSchema,
  workspaceId: WorkspaceIdSchema,
  planKey: PlanKeySchema,
  status: WorkspaceEntitlementStatusSchema,
  billingProvider: BillingProviderSchema,
  providerCustomerRef: ProviderReferenceSchema.nullable(),
  providerEntitlementRef: ProviderReferenceSchema.nullable(),
  providerEvidenceRef: ProviderReferenceSchema.nullable(),
  providerVerificationStatus: ProviderVerificationStatusSchema,
  providerVerifiedAt: IsoDateTimeSchema.nullable(),
  accessEnforced: z.boolean(),
  createdBy: UserIdSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
}).strict().superRefine((input, ctx) => {
  if (input.accessEnforced && input.providerVerificationStatus !== "provider_verified") {
    ctx.addIssue({
      code: "custom",
      path: ["accessEnforced"],
      message: "Access cannot be enforced until the provider state is verified",
    });
  }
  if (input.accessEnforced && input.providerVerifiedAt === null) {
    ctx.addIssue({
      code: "custom",
      path: ["providerVerifiedAt"],
      message: "Access enforcement requires a provider verification timestamp",
    });
  }
});
export type WorkspaceEntitlement = z.infer<typeof WorkspaceEntitlementSchema>;

export const OnboardingAuditEventSchema = z.object({
  id: OnboardingAuditEventIdSchema,
  workspaceId: WorkspaceIdSchema,
  projectId: OnboardingProjectIdSchema.nullable(),
  eventType: OnboardingAuditEventTypeSchema,
  summary: z.string().trim().min(1).max(500),
  actorUserId: UserIdSchema.nullable(),
  createdAt: IsoDateTimeSchema,
}).strict();
export type OnboardingAuditEvent = z.infer<typeof OnboardingAuditEventSchema>;

export const OnboardingInvitationSchema = z.object({
  id: UserInvitationIdSchema,
  email: EmailSchema.nullable(),
  venueId: VenueIdSchema.nullable(),
  role: VenueInvitationRoleSchema,
  status: z.enum(["pending", "accepted", "expired", "revoked"]),
  expiresAt: IsoDateTimeSchema.nullable(),
  acceptedAt: IsoDateTimeSchema.nullable(),
  acceptedBy: UserIdSchema.nullable(),
});
export type OnboardingInvitation = z.infer<typeof OnboardingInvitationSchema>;

export const OnboardingSummarySchema = z.object({
  organisations: z.array(OrganisationSchema),
  workspaces: z.array(WorkspaceSchema),
  venues: z.array(OnboardingVenueSchema),
  memberships: z.array(WorkspaceMembershipSchema),
  projects: z.array(OnboardingProjectSchema),
  entitlements: z.array(WorkspaceEntitlementSchema),
  auditEvents: z.array(OnboardingAuditEventSchema),
  invitations: z.array(OnboardingInvitationSchema).default([]),
}).strict();
export type OnboardingSummary = z.infer<typeof OnboardingSummarySchema>;

export const CreateManagedOnboardingResultSchema = z.object({
  organisation: OrganisationSchema,
  workspace: WorkspaceSchema,
  venue: OnboardingVenueSchema,
  ownerMembership: WorkspaceMembershipSchema,
  staffMemberships: z.array(WorkspaceMembershipSchema),
  project: OnboardingProjectSchema,
  entitlement: WorkspaceEntitlementSchema,
}).strict();
export type CreateManagedOnboardingResult = z.infer<typeof CreateManagedOnboardingResultSchema>;

export const InviteWorkspaceMembersResultSchema = z.object({
  memberships: z.array(WorkspaceMembershipSchema),
}).strict();
export type InviteWorkspaceMembersResult = z.infer<typeof InviteWorkspaceMembersResultSchema>;
