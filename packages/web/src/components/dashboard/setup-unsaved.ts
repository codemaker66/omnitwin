import {
  ONBOARDING_REVIEW_FIELDS,
  WORKSPACE_BILLING_FIELDS,
  type ChangeWorkspaceEntitlement,
  type OnboardingProject,
  type OnboardingReviewField,
  type OnboardingSummary,
  type UpdateOnboardingProject,
  type WorkspaceBillingField,
  type WorkspaceEntitlement,
} from "@omnitwin/types";
import { withChanges, type Changes } from "./record-changes.js";

// ---------------------------------------------------------------------------
// What a platform administrator has changed on a client's setup review or
// billing record and not saved. Kept in desk-words.ts, so that another client
// opened meanwhile takes none of it. Pure: the shapes, what is sent of them,
// and what the page says about them.
// ---------------------------------------------------------------------------

/** A setup review as its form holds it: a note never written is an empty one. */
export type ReviewFields = Pick<OnboardingProject, Exclude<OnboardingReviewField, "evidenceNote">> & { readonly evidenceNote: string };
type BillingReference = "providerCustomerRef" | "providerEntitlementRef" | "providerEvidenceRef";
/** A billing record as its form holds it. */
export type BillingFields = Pick<WorkspaceEntitlement, Exclude<WorkspaceBillingField, BillingReference>>
  & { readonly [Reference in BillingReference]: string };

export interface SetupWords<Fields> {
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly changes: Changes<Fields>;
  /** On its way to the server: it cannot be sent again until that has ended. */
  readonly sending: boolean;
}

/** One of the two records, as the server tells it. */
export type SetupRecord = { readonly project: OnboardingProject } | { readonly entitlement: WorkspaceEntitlement };

export function reviewFields(project: OnboardingProject): ReviewFields {
  const { status, currentStep, operatorReviewState, evidenceNote } = project;
  return { status, currentStep, operatorReviewState, evidenceNote: evidenceNote ?? "" };
}
export function billingFields(entitlement: WorkspaceEntitlement): BillingFields {
  return {
    billingProvider: entitlement.billingProvider,
    providerVerificationStatus: entitlement.providerVerificationStatus,
    providerCustomerRef: entitlement.providerCustomerRef ?? "",
    providerEntitlementRef: entitlement.providerEntitlementRef ?? "",
    providerEvidenceRef: entitlement.providerEvidenceRef ?? "",
    accessEnforced: entitlement.accessEnforced,
  };
}

/** The billing form: managed access is agreed only of a verified provider. */
export function billingDraft(standing: BillingFields, changes: Changes<BillingFields>): BillingFields {
  const draft = withChanges(standing, changes);
  return { ...draft, accessEnforced: draft.accessEnforced && draft.providerVerificationStatus === "provider_verified" };
}

function written(text: string): string | null {
  return text.trim() === "" ? null : text.trim();
}

/** Only the named fields of a record. */
function only<Whole extends object, Field extends keyof Whole>(record: Whole, fields: readonly Field[]): Partial<Pick<Whole, Field>> {
  return fields.reduce<Partial<Pick<Whole, Field>>>((part, field) => ({ ...part, [field]: record[field] }), {});
}

/** What a save of the review sends: only what the person changed, with what
 *  the page showed of each. Null when that is nothing. */
export function reviewChange(project: OnboardingProject, changes: Changes<ReviewFields>): UpdateOnboardingProject | null {
  const draft = withChanges(reviewFields(project), changes);
  const typed = { ...draft, currentStep: draft.currentStep.trim(), evidenceNote: written(draft.evidenceNote) };
  const shown = { ...reviewFields(project), evidenceNote: project.evidenceNote };
  const changed = ONBOARDING_REVIEW_FIELDS.filter((field) => typed[field] !== (field === "evidenceNote" ? written(shown.evidenceNote ?? "") : shown[field]));
  return changed.length === 0 ? null : { ...only(typed, changed), seen: only(shown, changed) };
}

/** The same of a billing record. */
export function billingChange(entitlement: WorkspaceEntitlement, changes: Changes<BillingFields>): ChangeWorkspaceEntitlement | null {
  const draft = billingDraft(billingFields(entitlement), changes);
  const typed = {
    ...draft,
    providerCustomerRef: written(draft.providerCustomerRef),
    providerEntitlementRef: written(draft.providerEntitlementRef),
    providerEvidenceRef: written(draft.providerEvidenceRef),
  };
  // A provider no longer verified ends the managed access that was agreed: the
  // two are sent together, so an agreement made meanwhile is never ended unseen.
  const ends = typed.providerVerificationStatus !== "provider_verified" && typed.providerVerificationStatus !== entitlement.providerVerificationStatus;
  const changed = WORKSPACE_BILLING_FIELDS.filter((field) => typed[field] !== entitlement[field] || (field === "accessEnforced" && ends));
  return changed.length === 0 ? null : { ...only(typed, changed), seen: only(entitlement, changed) };
}

/** Whether a record, read again, holds what a change set. */
export function holdsChange(record: OnboardingProject | WorkspaceEntitlement, change: UpdateOnboardingProject | ChangeWorkspaceEntitlement): boolean {
  const { seen: _seen, ...set } = change;
  const stored: Readonly<Partial<Record<string, unknown>>> = { ...record };
  return Object.entries(set).every(([field, value]) => (stored[field] === "" ? null : stored[field]) === value);
}

/** The summary with a record just saved, or just found changed, put on it. */
export function withReview(summary: OnboardingSummary, project: OnboardingProject): OnboardingSummary {
  return { ...summary, projects: summary.projects.map((one) => one.id === project.id ? project : one) };
}
export function withBilling(summary: OnboardingSummary, entitlement: WorkspaceEntitlement): OnboardingSummary {
  return { ...summary, entitlements: summary.entitlements.map((one) => one.id === entitlement.id ? entitlement : one) };
}
