import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VerifyWorkspaceEntitlementSchema, type OnboardingProject, type WorkspaceEntitlement } from "@omnitwin/types";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import { billingAsItStands, reviewAsItStands, updateOnboardingProject, verifyWorkspaceEntitlement } from "../onboarding.js";

// ---------------------------------------------------------------------------
// A change to a client's setup says what the person saw of the fields it
// changes. The web and the API go live minutes apart, in either order: an API
// from before refuses the word it does not know, and is sent what it takes.
// ---------------------------------------------------------------------------

const fetchMock = vi.fn();
const NOW = "2026-06-15T12:00:00.000Z";
const RECORD = { id: "00000000-0000-4000-8000-000000000006", workspaceId: "00000000-0000-4000-8000-000000000002", createdBy: null, createdAt: NOW, updatedAt: NOW };
const project: OnboardingProject = {
  ...RECORD, venueId: "00000000-0000-4000-8000-000000000003", status: "admin_invite", currentStep: "Waiting.", operatorReviewState: "pending_review", evidenceNote: null, completedAt: null,
};
const entitlement: WorkspaceEntitlement = {
  ...RECORD, planKey: "managed_deployment", status: "pending_provider_verification", billingProvider: "stripe", providerCustomerRef: "cus_1", providerEntitlementRef: null,
  providerEvidenceRef: null, providerVerificationStatus: "pending", providerVerifiedAt: null, accessEnforced: false,
};

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
function sentBody(call: number): unknown {
  const body = (fetchMock.mock.calls[call]?.[1] as RequestInit | undefined)?.body;
  return typeof body === "string" ? JSON.parse(body) as unknown : null;
}
const unknownWord = { error: "Validation failed", code: "VALIDATION_ERROR", details: [{ code: "unrecognized_keys", keys: ["seen"], path: [], message: "Unrecognized key: \"seen\"" }] };

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); _resetTokenGetterForTests(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("a change to a setup review, as the person saw it", () => {
  const CHANGE = { evidenceNote: "Signed.", seen: { evidenceNote: null } };

  it("is sent with what was seen, and once more without it to an API that does not know the word", async () => {
    fetchMock.mockResolvedValueOnce(answer(400, unknownWord)).mockResolvedValueOnce(answer(200, { data: { ...project, evidenceNote: "Signed." } }));
    await expect(updateOnboardingProject(project.id, CHANGE)).resolves.toMatchObject({ evidenceNote: "Signed." });
    expect([sentBody(0), sentBody(1)]).toEqual([CHANGE, { evidenceNote: "Signed." }]);
  });

  it("is not sent again when somebody else changed the field, and the refusal shows the record", async () => {
    const stands = { ...project, evidenceNote: "Theirs." };
    fetchMock.mockResolvedValueOnce(answer(409, { error: "Changed elsewhere.", code: "ONBOARDING_CHANGED_SINCE_SEEN", details: { fields: ["evidenceNote"], changedAt: NOW, project: stands } }));
    const caught: unknown = await updateOnboardingProject(project.id, CHANGE).catch((error: unknown) => error);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(reviewAsItStands(caught)).toEqual(stands);
    expect(billingAsItStands(caught)).toBeNull();
  });
});

describe("a change to a billing record, as the person saw it", () => {
  const CHANGE = { providerVerificationStatus: "provider_verified" as const, seen: { providerVerificationStatus: "pending" as const } };

  it("is sent as only what was changed, and as the whole record to an API that takes nothing less", async () => {
    // What that API answers: its one schema, asked for the change alone.
    const older = VerifyWorkspaceEntitlementSchema.safeParse(CHANGE);
    if (older.success) throw new Error("the older schema took the change");
    fetchMock.mockResolvedValueOnce(answer(400, { ...unknownWord, details: older.error.issues }))
      .mockResolvedValueOnce(answer(200, { data: { ...entitlement, providerVerificationStatus: "provider_verified", providerVerifiedAt: NOW } }));
    await verifyWorkspaceEntitlement(entitlement, CHANGE);
    expect(sentBody(0)).toEqual(CHANGE);
    expect(sentBody(1)).toEqual({
      billingProvider: "stripe", providerVerificationStatus: "provider_verified", providerCustomerRef: "cus_1", providerEntitlementRef: null, providerEvidenceRef: null, accessEnforced: false,
    });
  });

  it("is not sent again after any other refusal", async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { error: "Not complete.", code: "BILLING_RECORD_INCOMPLETE", details: { entitlement } }));
    const caught: unknown = await verifyWorkspaceEntitlement(entitlement, CHANGE).catch((error: unknown) => error);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(billingAsItStands(caught)).toEqual(entitlement);
  });
});
