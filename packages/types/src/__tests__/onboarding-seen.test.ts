import { describe, expect, it } from "vitest";
import {
  ChangeWorkspaceEntitlementSchema,
  ONBOARDING_REVIEW_FIELDS,
  UpdateOnboardingProjectSchema,
  VerifyWorkspaceEntitlementSchema,
  WORKSPACE_BILLING_FIELDS,
  setupFieldsChangedSinceSeen,
} from "../onboarding.js";

// ---------------------------------------------------------------------------
// What an administrator saw of a client's setup: a change names only the
// fields the person changed, says what was seen of exactly those, and a field
// stored as neither what was seen nor what is being set was changed by
// someone else since.
// ---------------------------------------------------------------------------

describe("a client's setup, as a person saw it", () => {
  const stored = { status: "admin_invite", currentStep: "Waiting", operatorReviewState: "pending_review", evidenceNote: "Theirs" };

  it("names a field someone else changed since, and none that stands as it was seen or as it is being set", () => {
    const changed = (seen: Record<string, string | null>, setting: Record<string, string | null>): string[] =>
      setupFieldsChangedSinceSeen(ONBOARDING_REVIEW_FIELDS, stored, seen, setting);
    expect(changed({ evidenceNote: "First" }, { evidenceNote: "Mine" })).toEqual(["evidenceNote"]);
    expect(changed({ evidenceNote: "First", currentStep: "Waiting" }, { evidenceNote: "Mine", currentStep: "Done" })).toEqual(["evidenceNote"]);
    expect(changed({ evidenceNote: "Theirs" }, { evidenceNote: "Mine" })).toEqual([]);
    expect(changed({ evidenceNote: "First" }, { evidenceNote: "Theirs" })).toEqual([]);
  });

  it("takes a field left blank and one never filled in as the same", () => {
    expect(setupFieldsChangedSinceSeen(["evidenceNote"], { evidenceNote: "" }, { evidenceNote: null }, { evidenceNote: "Mine" })).toEqual([]);
    expect(setupFieldsChangedSinceSeen(["evidenceNote"], { evidenceNote: null }, { evidenceNote: "First" }, { evidenceNote: "Mine" })).toEqual(["evidenceNote"]);
  });

  it("tells an access agreed since from one that was not", () => {
    expect(setupFieldsChangedSinceSeen(["accessEnforced"], { accessEnforced: true }, { accessEnforced: false }, { accessEnforced: false })).toEqual(["accessEnforced"]);
  });

  it("takes a review's change with what was seen of exactly its fields, and still one from a page that says nothing of that", () => {
    const takes = (body: unknown): boolean => UpdateOnboardingProjectSchema.safeParse(body).success;
    expect(takes({ evidenceNote: "Mine", seen: { evidenceNote: null } })).toBe(true);
    expect(takes({ evidenceNote: "Mine" })).toBe(true);
    expect(takes({ evidenceNote: "Mine", seen: { evidenceNote: null, status: "ready" } })).toBe(false);
    expect(takes({ evidenceNote: "Mine", currentStep: "Done", seen: { evidenceNote: null } })).toBe(false);
  });

  it("takes a billing record whole, never with a field left out", () => {
    const whole = { billingProvider: "stripe", providerVerificationStatus: "provider_verified", providerCustomerRef: "cus_1", providerEntitlementRef: null, providerEvidenceRef: null, accessEnforced: true };
    expect(VerifyWorkspaceEntitlementSchema.safeParse(whole).success).toBe(true);
    for (const left of WORKSPACE_BILLING_FIELDS) {
      const partial = Object.fromEntries(Object.entries(whole).filter(([field]) => field !== left));
      expect([left, VerifyWorkspaceEntitlementSchema.safeParse(partial).success]).toEqual([left, false]);
    }
  });

  it("takes a billing change of any field alone, never without what was seen of it", () => {
    const takes = (body: unknown): boolean => ChangeWorkspaceEntitlementSchema.safeParse(body).success;
    expect(takes({ providerCustomerRef: "cus_1", seen: { providerCustomerRef: null } })).toBe(true);
    expect(takes({ providerCustomerRef: "cus_1" })).toBe(false);
    expect(takes({ seen: {} })).toBe(false);
    expect(takes({ providerCustomerRef: "cus_1", seen: { providerEvidenceRef: null } })).toBe(false);
    expect([...WORKSPACE_BILLING_FIELDS].sort()).toEqual(
      ["accessEnforced", "billingProvider", "providerCustomerRef", "providerEntitlementRef", "providerEvidenceRef", "providerVerificationStatus"]);
  });
});
