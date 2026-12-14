import {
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
  type CreateManagedOnboarding,
  type CreateManagedOnboardingResult,
  type InviteWorkspaceMembers,
  type InviteWorkspaceMembersResult,
  type OnboardingProject,
  type OnboardingSummary,
  type UpdateOnboardingProject,
  type VerifyWorkspaceEntitlement,
  type WorkspaceEntitlement,
  type WorkspaceMembership,
} from "@omnitwin/types";
import { z } from "zod";
import { api } from "./client.js";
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

export async function updateOnboardingProject(
  projectId: string,
  input: UpdateOnboardingProject,
): Promise<OnboardingProject> {
  const body = UpdateOnboardingProjectSchema.parse(input);
  return api.patch(`/onboarding/projects/${projectId}`, body, OnboardingProjectSchema);
}

export async function revokeWorkspaceInvitation(workspaceId: string, membershipId: string): Promise<WorkspaceMembership> {
  const result = await api.delete(`/onboarding/workspaces/${workspaceId}/invitations/${membershipId}`,
    z.object({ membership: WorkspaceMembershipSchema }).strict());
  return result.membership;
}

export async function verifyWorkspaceEntitlement(
  entitlementId: string,
  input: VerifyWorkspaceEntitlement,
): Promise<WorkspaceEntitlement> {
  const body = VerifyWorkspaceEntitlementSchema.parse(input);
  return api.patch(`/onboarding/entitlements/${entitlementId}/provider-verification`, body, WorkspaceEntitlementSchema);
}
