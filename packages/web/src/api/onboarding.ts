import {
  ChangeWorkspaceEntitlementSchema,
  CreateManagedOnboardingResultSchema,
  CreateManagedOnboardingSchema,
  InviteWorkspaceMembersResultSchema,
  InviteWorkspaceMembersSchema,
  OnboardingProjectSchema,
  OnboardingSummarySchema,
  UpdateOnboardingProjectSchema,
  VerifyWorkspaceEntitlementSchema,
  WorkspaceEntitlementSchema,
  WorkspaceMembershipSchema,
  type ChangeWorkspaceEntitlement,
  type CreateManagedOnboarding,
  type CreateManagedOnboardingResult,
  type InviteWorkspaceMembers,
  type InviteWorkspaceMembersResult,
  type OnboardingProject,
  type OnboardingSummary,
  type UpdateOnboardingProject,
  type WorkspaceEntitlement,
  type WorkspaceMembership,
} from "@omnitwin/types";
import { z } from "zod";
import { refusedSeenAsUnknownField } from "./as-seen.js";
import { ApiError, api } from "./client.js";
import { forgetSharedLists } from "./spaces.js";

export async function getOnboardingSummary(): Promise<OnboardingSummary> {
  return api.get("/onboarding/summary", OnboardingSummarySchema);
}
export async function createManagedOnboarding(input: CreateManagedOnboarding): Promise<CreateManagedOnboardingResult> {
  const body = CreateManagedOnboardingSchema.parse(input);
  // It may make a venue, which the planner's shared venue list must then show.
  try {
    return await api.post("/onboarding/managed-workspaces", body, undefined, CreateManagedOnboardingResultSchema);
  } finally {
    forgetSharedLists();
  }
}

export async function inviteWorkspaceMembers(
  workspaceId: string,
  input: InviteWorkspaceMembers,
): Promise<InviteWorkspaceMembersResult> {
  const body = InviteWorkspaceMembersSchema.parse(input);
  return api.post(`/onboarding/workspaces/${workspaceId}/invitations`, body, undefined, InviteWorkspaceMembersResultSchema);
}

/**
 * Saves the fields a person changed of a setup review, with what they saw of
 * each (`input.seen`). An API from before `seen` refuses the word, and the
 * change is sent once more without it: still only what was changed.
 */
export async function updateOnboardingProject(
  projectId: string,
  input: UpdateOnboardingProject,
): Promise<OnboardingProject> {
  const { seen, ...change } = UpdateOnboardingProjectSchema.parse(input);
  const send = (body: UpdateOnboardingProject): Promise<OnboardingProject> => api.patch(`/onboarding/projects/${projectId}`, body, OnboardingProjectSchema);
  if (seen === undefined) return send(change);
  try {
    return await send({ ...change, seen });
  } catch (caught) {
    if (!refusedSeenAsUnknownField(caught)) throw caught;
    return send(change);
  }
}

export async function revokeWorkspaceInvitation(workspaceId: string, membershipId: string): Promise<WorkspaceMembership> {
  const result = await api.delete(`/onboarding/workspaces/${workspaceId}/invitations/${membershipId}`,
    z.object({ membership: WorkspaceMembershipSchema }).strict());
  return result.membership;
}

/**
 * Saves the fields a person changed of a billing record, with what they saw
 * of each. An API from before that takes only the whole record, so it is then
 * sent as it was read (`record`) with the change on it, as it used to be.
 */
export async function verifyWorkspaceEntitlement(
  record: WorkspaceEntitlement,
  input: ChangeWorkspaceEntitlement,
): Promise<WorkspaceEntitlement> {
  const path = `/onboarding/entitlements/${record.id}/provider-verification`;
  const body = ChangeWorkspaceEntitlementSchema.parse(input);
  try {
    return await api.patch(path, body, WorkspaceEntitlementSchema);
  } catch (caught) {
    if (!refusedSeenAsUnknownField(caught)) throw caught;
    const { seen: _unknownToTheOlderApi, ...change } = body;
    return api.patch(path, VerifyWorkspaceEntitlementSchema.parse({
      billingProvider: record.billingProvider,
      providerVerificationStatus: record.providerVerificationStatus,
      providerCustomerRef: record.providerCustomerRef,
      providerEntitlementRef: record.providerEntitlementRef,
      providerEvidenceRef: record.providerEvidenceRef,
      accessEnforced: record.accessEnforced,
      ...change,
    }), WorkspaceEntitlementSchema);
  }
}

/** The setup review as it stands, from a refusal that shows it; else null. */
export function reviewAsItStands(caught: unknown): OnboardingProject | null {
  const told = z.object({ project: OnboardingProjectSchema }).safeParse(caught instanceof ApiError ? caught.details : null);
  return told.success ? told.data.project : null;
}
/** The billing record as it stands, from a refusal that shows it; else null. */
export function billingAsItStands(caught: unknown): WorkspaceEntitlement | null {
  const told = z.object({ entitlement: WorkspaceEntitlementSchema }).safeParse(caught instanceof ApiError ? caught.details : null);
  return told.success ? told.data.entitlement : null;
}
