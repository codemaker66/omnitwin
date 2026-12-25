import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  BILLING_RECORD_INCOMPLETE,
  ChangeWorkspaceEntitlementSchema,
  CreateManagedOnboardingSchema,
  InviteWorkspaceMembersSchema,
  ONBOARDING_CHANGED_SINCE_SEEN,
  ONBOARDING_REVIEW_FIELDS,
  UpdateOnboardingProjectSchema,
  VerifyWorkspaceEntitlementSchema,
  WORKSPACE_BILLING_FIELDS,
  setupFieldsChangedSinceSeen,
  type ChangeWorkspaceEntitlement,
  type ProviderVerificationStatus,
  type WorkspaceEntitlementInput,
  type WorkspaceEntitlementStatus,
} from "@omnitwin/types";
import {
  onboardingAuditEvents,
  onboardingProjects,
  organisations,
  userInvitations,
  venues,
  workspaceEntitlements,
  workspaceMemberships,
  workspaces,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate, authorizePlatformAdmin } from "../middleware/auth.js";
import { OnboardingConflict, prepareWorkspaceInvitation, settleCancelledMembership } from "../services/workspace-invitations.js";

const WorkspaceIdParam = z.object({ workspaceId: z.uuid() });
const ProjectIdParam = z.object({ projectId: z.uuid() });
const EntitlementIdParam = z.object({ entitlementId: z.uuid() });

type WorkspaceMembershipRow = typeof workspaceMemberships.$inferSelect;
const InvitationParam = WorkspaceIdParam.extend({ membershipId: z.uuid() });

function providerVerificationStatusFor(input: WorkspaceEntitlementInput): ProviderVerificationStatus {
  if (input.providerVerified) return "provider_verified";
  if (input.billingProvider === "none") return "not_required";
  return "pending";
}

function entitlementStatusFor(input: WorkspaceEntitlementInput): WorkspaceEntitlementStatus {
  return input.providerVerified ? "active" : "pending_provider_verification";
}

function providerVerifiedAtFor(status: ProviderVerificationStatus, now: Date): Date | null {
  return status === "provider_verified" ? now : null;
}

/** A change refused with nothing written, and the record it was judged against. */
interface SetupRefusal {
  readonly code: string;
  readonly error: string;
  readonly details: Readonly<Record<string, unknown>>;
}

type WorkspaceEntitlementRow = typeof workspaceEntitlements.$inferSelect;

/** Why a change cannot be made to the record as it stands, or null. */
function judgeEntitlementChange(current: WorkspaceEntitlementRow, { seen, ...change }: ChangeWorkspaceEntitlement): SetupRefusal | null {
  const fields = setupFieldsChangedSinceSeen(WORKSPACE_BILLING_FIELDS, current, seen, change);
  if (fields.length > 0) {
    return {
      code: ONBOARDING_CHANGED_SINCE_SEEN,
      error: "This billing record was changed elsewhere after it was opened here, so nothing was saved.",
      details: { fields, changedAt: current.updatedAt, entitlement: current },
    };
  }
  // Each half can be right on its own and the two together not: a provider
  // marked verified as someone else took the last reference away.
  const made = VerifyWorkspaceEntitlementSchema.safeParse({
    billingProvider: current.billingProvider,
    providerVerificationStatus: current.providerVerificationStatus,
    providerCustomerRef: current.providerCustomerRef,
    providerEntitlementRef: current.providerEntitlementRef,
    providerEvidenceRef: current.providerEvidenceRef,
    accessEnforced: current.accessEnforced,
    ...change,
  });
  if (made.success) return null;
  return {
    code: BILLING_RECORD_INCOMPLETE,
    error: `${made.error.issues[0]?.message ?? "This billing record cannot take the change"}. Nothing was saved.`,
    details: { entitlement: current },
  };
}

/** Whether a billing body says what its sender saw: a change to some fields.
 *  A page from before that sends the whole record, and is judged as it was. */
function saysWhatWasSeen(body: unknown): boolean {
  return typeof body === "object" && body !== null && "seen" in body;
}

export async function onboardingRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  const platformAdminPreHandler = [authenticate, authorizePlatformAdmin()];

  server.get("/summary", { preHandler: platformAdminPreHandler }, async () => {
    // The newest 200, read oldest first as the page lists them. What belongs
    // to those clients comes whole: a person left out by a limit would read
    // as somebody with no access.
    const organisationRows = (await db.select().from(organisations).where(isNull(organisations.deletedAt))
      .orderBy(desc(organisations.createdAt), desc(organisations.id)).limit(200)).reverse();
    const workspaceRows = (await db.select().from(workspaces).where(isNull(workspaces.deletedAt))
      .orderBy(desc(workspaces.createdAt), desc(workspaces.id)).limit(200)).reverse();
    const venueRows = (await db.select().from(venues).where(isNull(venues.deletedAt))
      .orderBy(desc(venues.createdAt), desc(venues.id)).limit(200)).reverse();

    const workspaceIds = workspaceRows.map((workspace) => workspace.id);
    const [membershipRows, projectRows, entitlementRows] = workspaceIds.length === 0 ? [[], [], []] : await Promise.all([
      db.select().from(workspaceMemberships).where(inArray(workspaceMemberships.workspaceId, workspaceIds))
        .orderBy(asc(workspaceMemberships.createdAt), asc(workspaceMemberships.id)),
      db.select().from(onboardingProjects).where(inArray(onboardingProjects.workspaceId, workspaceIds))
        .orderBy(asc(onboardingProjects.createdAt), asc(onboardingProjects.id)),
      db.select().from(workspaceEntitlements).where(inArray(workspaceEntitlements.workspaceId, workspaceIds))
        .orderBy(asc(workspaceEntitlements.createdAt), asc(workspaceEntitlements.id)),
    ]);
    const invitationIds = membershipRows.flatMap((member) => member.invitationId === null ? [] : [member.invitationId]);
    const invitationRows = invitationIds.length === 0 ? [] : await db.select({
      id: userInvitations.id, email: userInvitations.email, role: userInvitations.role,
      venueId: userInvitations.venueId, status: userInvitations.status, expiresAt: userInvitations.expiresAt,
      acceptedAt: userInvitations.acceptedAt, acceptedBy: userInvitations.acceptedBy,
    }).from(userInvitations).where(inArray(userInvitations.id, invitationIds));

    return {
      data: {
        organisations: organisationRows,
        workspaces: workspaceRows,
        venues: venueRows,
        memberships: membershipRows,
        projects: projectRows,
        entitlements: entitlementRows,
        // No screen shows them. The word stays: a page that is open refuses an answer without it.
        auditEvents: [],
        invitations: invitationRows,
      },
    };
  });

  server.post("/managed-workspaces", { preHandler: platformAdminPreHandler }, async (request, reply) => {
    const parsed = CreateManagedOnboardingSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    try {
    const created = await db.transaction(async (tx) => {
      const now = new Date();

      let venue: typeof venues.$inferSelect | undefined;
      if (parsed.data.existingVenueId !== undefined) {
        [venue] = await tx.select().from(venues).where(and(eq(venues.id, parsed.data.existingVenueId), isNull(venues.deletedAt)))
          .limit(1).for("no key update");
        if (venue === undefined) throw new OnboardingConflict("Venue not found", "NOT_FOUND", 404);
        const [attached] = await tx.select({ id: workspaces.id }).from(workspaces)
          .where(and(eq(workspaces.primaryVenueId, venue.id), isNull(workspaces.deletedAt))).limit(1);
        if (attached !== undefined) throw new OnboardingConflict("This venue already has a workspace. Select it to manage access.", "VENUE_ALREADY_LINKED");
      } else if (parsed.data.venue !== undefined) {
        const input = parsed.data.venue;
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`venue-slug:${input.slug}`}))`);
        const [existing] = await tx.select({ id: venues.id }).from(venues).where(eq(venues.slug, input.slug)).limit(1);
        if (existing !== undefined) throw new OnboardingConflict("Venue slug already exists", "SLUG_EXISTS");
        [venue] = await tx.insert(venues).values({
          name: input.name, slug: input.slug, address: input.address, logoUrl: input.logoUrl ?? null,
          brandColour: input.brandColour ?? null, timezone: input.timezone,
        }).returning();
      }
      if (venue === undefined) throw new Error("Venue insert returned no row");

      const [organisation] = await tx.insert(organisations).values({
        name: parsed.data.organisationName,
        status: "onboarding",
        createdBy: request.user.id,
      }).returning();
      if (organisation === undefined) throw new Error("organisation insert returned no row");

      const [workspace] = await tx.insert(workspaces).values({
        organisationId: organisation.id,
        primaryVenueId: venue.id,
        name: parsed.data.workspaceName ?? parsed.data.organisationName,
        status: "onboarding",
        createdBy: request.user.id,
      }).returning();
      if (workspace === undefined) throw new Error("workspace insert returned no row");

      for (const email of [parsed.data.ownerInvite.email, ...parsed.data.staffInvites.map((invite) => invite.email)]
        .map((email) => email.trim().toLowerCase()).sort()) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${email}))`);
      }

      const ownerMembership = await prepareWorkspaceInvitation(tx, workspace.id, venue.id, request.user.id, {
        email: parsed.data.ownerInvite.email,
        workspaceRole: parsed.data.ownerInvite.workspaceRole,
        venueRole: parsed.data.ownerInvite.venueRole,
      });

      const staffMemberships: WorkspaceMembershipRow[] = [];
      for (const invite of parsed.data.staffInvites) {
        staffMemberships.push(await prepareWorkspaceInvitation(tx, workspace.id, venue.id, request.user.id, {
          email: invite.email,
          workspaceRole: invite.workspaceRole,
          venueRole: invite.venueRole,
        }));
      }

      const providerVerificationStatus = providerVerificationStatusFor(parsed.data.entitlement);
      const providerVerifiedAt = providerVerifiedAtFor(providerVerificationStatus, now);
      const [entitlement] = await tx.insert(workspaceEntitlements).values({
        workspaceId: workspace.id,
        planKey: parsed.data.entitlement.planKey,
        status: entitlementStatusFor(parsed.data.entitlement),
        billingProvider: parsed.data.entitlement.billingProvider,
        providerCustomerRef: parsed.data.entitlement.providerCustomerRef ?? null,
        providerEntitlementRef: parsed.data.entitlement.providerEntitlementRef ?? null,
        providerEvidenceRef: parsed.data.entitlement.providerEvidenceRef ?? null,
        providerVerificationStatus,
        providerVerifiedAt,
        accessEnforced: parsed.data.entitlement.accessEnforced,
        createdBy: request.user.id,
      }).returning();
      if (entitlement === undefined) throw new Error("workspace entitlement insert returned no row");

      const [project] = await tx.insert(onboardingProjects).values({
        workspaceId: workspace.id,
        venueId: venue.id,
        status: parsed.data.staffInvites.length > 0 ? "staff_invites" : "admin_invite",
        currentStep: parsed.data.staffInvites.length > 0
          ? "Owner and staff invitations are pending acceptance."
          : "Workspace owner invitation is pending acceptance.",
        operatorReviewState: "pending_review",
        evidenceNote: parsed.data.operatorReviewNote ?? "Operator review required before rollout is marked ready.",
        createdBy: request.user.id,
      }).returning();
      if (project === undefined) throw new Error("onboarding project insert returned no row");

      await tx.insert(onboardingAuditEvents).values([
        {
          workspaceId: workspace.id,
          projectId: project.id,
          eventType: "workspace_created",
          summary: `Workspace created for ${venue.name}`,
          actorUserId: request.user.id,
        },
        {
          workspaceId: workspace.id,
          projectId: project.id,
          eventType: "owner_invited",
          summary: `Workspace owner invited at ${ownerMembership.email}`,
          actorUserId: request.user.id,
        },
        {
          workspaceId: workspace.id,
          projectId: project.id,
          eventType: "entitlement_recorded",
          summary: `Plan ${entitlement.planKey} recorded with ${entitlement.providerVerificationStatus} provider state`,
          actorUserId: request.user.id,
        },
      ]);

      if (staffMemberships.length > 0) {
        await tx.insert(onboardingAuditEvents).values({
          workspaceId: workspace.id,
          projectId: project.id,
          eventType: "staff_invited",
          summary: `${String(staffMemberships.length)} staff invitation(s) recorded`,
          actorUserId: request.user.id,
        });
      }

      return {
        organisation,
        workspace,
        venue,
        ownerMembership,
        staffMemberships,
        project,
        entitlement,
      };
    });

    return reply.status(201).send({ data: created });
    } catch (error) {
      if (error instanceof OnboardingConflict) return reply.status(error.statusCode).send({ error: error.message, code: error.code });
      throw error;
    }
  });

  server.post("/workspaces/:workspaceId/invitations", { preHandler: platformAdminPreHandler }, async (request, reply) => {
    const params = WorkspaceIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid workspace ID", code: "VALIDATION_ERROR", details: params.error.issues });
    }

    const parsed = InviteWorkspaceMembersSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const [workspace] = await db.select()
      .from(workspaces)
      .where(and(eq(workspaces.id, params.data.workspaceId), isNull(workspaces.deletedAt)))
      .limit(1);
    if (workspace === undefined) {
      return reply.status(404).send({ error: "Workspace not found", code: "NOT_FOUND" });
    }

    try {
    const memberships = await db.transaction(async (tx) => {
      const [currentWorkspace] = await tx.select().from(workspaces)
        .where(and(eq(workspaces.id, workspace.id), isNull(workspaces.deletedAt))).limit(1).for("no key update");
      if (currentWorkspace === undefined || (currentWorkspace.status !== "active" && currentWorkspace.status !== "onboarding")) {
        throw new OnboardingConflict("This workspace is not accepting new access grants", "WORKSPACE_UNAVAILABLE");
      }
      const rows: WorkspaceMembershipRow[] = [];
      for (const invite of [...parsed.data.staffInvites].sort((a, b) => a.email.toLowerCase().localeCompare(b.email.toLowerCase()))) {
        rows.push(await prepareWorkspaceInvitation(tx, workspace.id, workspace.primaryVenueId, request.user.id, invite));
      }

      await tx.insert(onboardingAuditEvents).values({
        workspaceId: workspace.id,
        projectId: null,
        eventType: "staff_invited",
        summary: `${String(rows.length)} staff invitation(s) recorded`,
        actorUserId: request.user.id,
      });

      return rows;
    });

    return reply.status(201).send({ data: { memberships } });
    } catch (error) {
      if (error instanceof OnboardingConflict) return reply.status(error.statusCode).send({ error: error.message, code: error.code });
      throw error;
    }
  });

  server.delete("/workspaces/:workspaceId/invitations/:membershipId", { preHandler: platformAdminPreHandler }, async (request, reply) => {
    const parsed = InvitationParam.safeParse(request.params);
    if (!parsed.success) return reply.status(400).send({ error: "Invalid invitation", code: "VALIDATION_ERROR" });
    try {
      const membership = await db.transaction(async (tx) => {
        const [workspace] = await tx.select().from(workspaces)
          .where(and(eq(workspaces.id, parsed.data.workspaceId), isNull(workspaces.deletedAt))).limit(1).for("no key update");
        if (workspace === undefined) throw new OnboardingConflict("Workspace not found", "NOT_FOUND", 404);
        const [found] = await tx.select().from(workspaceMemberships)
          .where(and(eq(workspaceMemberships.id, parsed.data.membershipId), eq(workspaceMemberships.workspaceId, workspace.id))).limit(1);
        if (found === undefined) throw new OnboardingConflict("Invitation not found", "NOT_FOUND", 404);
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${found.email}))`);
        const [current] = await tx.select().from(workspaceMemberships).where(eq(workspaceMemberships.id, found.id)).limit(1).for("update");
        if (current?.status !== "invited" || current.invitationId === null) {
          throw new OnboardingConflict("This invitation has already been accepted or cancelled. Existing account access has not changed.", "INVITATION_NOT_PENDING");
        }
        const now = new Date();
        const [revoked] = await tx.update(userInvitations).set({ status: "revoked", updatedAt: now })
          .where(and(eq(userInvitations.id, current.invitationId), eq(userInvitations.status, "pending"), isNull(userInvitations.acceptedAt))).returning();
        if (revoked === undefined) throw new OnboardingConflict("Invitation is no longer pending", "INVITATION_NOT_PENDING");
        // Cancelling an unaccepted upgrade must preserve a connected account's
        // existing grant. New, unconnected invitations become removed.
        const updated = await settleCancelledMembership(tx, current, now);
        await tx.insert(onboardingAuditEvents).values({
          workspaceId: workspace.id, eventType: "invitation_revoked", actorUserId: request.user.id,
          summary: `Pending invitation cancelled for ${current.email}; existing account access preserved`,
        });
        return updated;
      });
      return { data: { membership } };
    } catch (error) {
      if (error instanceof OnboardingConflict) return reply.status(error.statusCode).send({ error: error.message, code: error.code });
      throw error;
    }
  });

  server.patch("/projects/:projectId", { preHandler: platformAdminPreHandler }, async (request, reply) => {
    const params = ProjectIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid project ID", code: "VALIDATION_ERROR", details: params.error.issues });
    }

    const parsed = UpdateOnboardingProjectSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }
    const { seen, ...change } = parsed.data;
    if (Object.keys(change).length === 0) {
      return reply.status(400).send({ error: "No changes supplied", code: "VALIDATION_ERROR" });
    }

    const now = new Date();
    // The change and its audit row in one transaction: the row is written
    // exactly when the change stands. Written after the change's own commit, it
    // could be refused in a full pool: the change stood without its row, and
    // the administrator was told 503.
    const updated = await db.transaction(async (tx) => {
      // What the person saw is judged against the row as it stands, locked
      // until the change is in, so no other change can come between.
      if (seen !== undefined) {
        const [current] = await tx.select().from(onboardingProjects)
          .where(eq(onboardingProjects.id, params.data.projectId)).limit(1).for("no key update");
        if (current === undefined) return null;
        const fields = setupFieldsChangedSinceSeen(ONBOARDING_REVIEW_FIELDS, current, seen, change);
        if (fields.length > 0) {
          return { refused: {
            code: ONBOARDING_CHANGED_SINCE_SEEN,
            error: "This setup review was changed elsewhere after it was opened here, so nothing was saved.",
            details: { fields, changedAt: current.updatedAt, project: current },
          } satisfies SetupRefusal };
        }
      }

      const [project] = await tx.update(onboardingProjects).set({
        ...change,
        updatedAt: now,
        // When it became ready: a later edit of a ready project keeps the time.
        completedAt: change.status === "ready"
          ? sql`case when ${onboardingProjects.status} = 'ready' then coalesce(${onboardingProjects.completedAt}, ${now.toISOString()}::timestamptz) else ${now.toISOString()}::timestamptz end`
          : undefined,
      }).where(eq(onboardingProjects.id, params.data.projectId)).returning();
      if (project === undefined) return null;

      await tx.insert(onboardingAuditEvents).values({
        workspaceId: project.workspaceId,
        projectId: project.id,
        eventType: "operator_review_updated",
        summary: `Operator review ${project.operatorReviewState}; project status ${project.status}`,
        actorUserId: request.user.id,
      });
      return { project };
    });

    if (updated === null) {
      return reply.status(404).send({ error: "Onboarding project not found", code: "NOT_FOUND" });
    }
    if ("refused" in updated) return reply.status(409).send(updated.refused);

    return { data: updated.project };
  });

  /** Changes the fields a person changed of a billing record, and no other. */
  async function changeEntitlement(entitlementId: string, request: FastifyRequest, reply: FastifyReply): Promise<unknown> {
    const parsed = ChangeWorkspaceEntitlementSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const now = new Date();
    const updated = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(workspaceEntitlements)
        .where(eq(workspaceEntitlements.id, entitlementId)).limit(1).for("no key update");
      if (current === undefined) return null;
      const judged = judgeEntitlementChange(current, parsed.data);
      if (judged !== null) return { refused: judged };

      const { seen: _judged, ...change } = parsed.data;
      const status = change.providerVerificationStatus;
      const moved = status !== undefined && status !== current.providerVerificationStatus;
      const [entitlement] = await tx.update(workspaceEntitlements).set({
        ...change,
        // When it was verified, and whether it is active, go with the
        // provider's state: a reference corrected later leaves both.
        ...(moved ? {
          providerVerifiedAt: providerVerifiedAtFor(status, now),
          status: status === "provider_verified" ? "active" as const : "pending_provider_verification" as const,
        } : {}),
        updatedAt: now,
      }).where(eq(workspaceEntitlements.id, entitlementId)).returning();
      if (entitlement === undefined) return null;

      await tx.insert(onboardingAuditEvents).values({
        workspaceId: entitlement.workspaceId,
        projectId: null,
        eventType: "provider_verification_updated",
        summary: moved
          ? `Provider verification state set to ${entitlement.providerVerificationStatus}`
          : `Billing record changed; provider verification state ${entitlement.providerVerificationStatus}`,
        actorUserId: request.user.id,
      });
      return { entitlement };
    });

    if (updated === null) {
      return reply.status(404).send({ error: "Workspace entitlement not found", code: "NOT_FOUND" });
    }
    if ("refused" in updated) return reply.status(409).send(updated.refused);

    return { data: updated.entitlement };
  }

  server.patch("/entitlements/:entitlementId/provider-verification", { preHandler: platformAdminPreHandler }, async (request, reply) => {
    const params = EntitlementIdParam.safeParse(request.params);
    if (!params.success) {
      return reply.status(400).send({ error: "Invalid entitlement ID", code: "VALIDATION_ERROR", details: params.error.issues });
    }

    if (saysWhatWasSeen(request.body)) return changeEntitlement(params.data.entitlementId, request, reply);

    const parsed = VerifyWorkspaceEntitlementSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: parsed.error.issues });
    }

    const now = new Date();
    // The change and its audit row in one transaction, as the project's above.
    const updated = await db.transaction(async (tx) => {
      const [entitlement] = await tx.update(workspaceEntitlements).set({
        billingProvider: parsed.data.billingProvider,
        providerCustomerRef: parsed.data.providerCustomerRef,
        providerEntitlementRef: parsed.data.providerEntitlementRef,
        providerEvidenceRef: parsed.data.providerEvidenceRef,
        providerVerificationStatus: parsed.data.providerVerificationStatus,
        providerVerifiedAt: providerVerifiedAtFor(parsed.data.providerVerificationStatus, now),
        accessEnforced: parsed.data.accessEnforced,
        status: parsed.data.providerVerificationStatus === "provider_verified" ? "active" : "pending_provider_verification",
        updatedAt: now,
      }).where(eq(workspaceEntitlements.id, params.data.entitlementId)).returning();
      if (entitlement === undefined) return null;

      await tx.insert(onboardingAuditEvents).values({
        workspaceId: entitlement.workspaceId,
        projectId: null,
        eventType: "provider_verification_updated",
        summary: `Provider verification state set to ${entitlement.providerVerificationStatus}`,
        actorUserId: request.user.id,
      });
      return entitlement;
    });

    if (updated === null) {
      return reply.status(404).send({ error: "Workspace entitlement not found", code: "NOT_FOUND" });
    }

    return { data: updated };
  });
}
