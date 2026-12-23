import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ChangeWorkspaceEntitlement, OnboardingProject, OnboardingSummary, UpdateOnboardingProject, WorkspaceEntitlement } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { forgetAllDeskWords, unsavedWordsNamed } from "../desk-words.js";
import { OnboardingView } from "../OnboardingView.js";

// ---------------------------------------------------------------------------
// A client's setup review and billing record, changed by two people, or by
// one who is called away: only what the person changed is sent, with what
// they saw of it, and what they typed stays until it is saved or discarded.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({ getOnboardingSummary: vi.fn(), updateOnboardingProject: vi.fn(), verifyWorkspaceEntitlement: vi.fn() }));
vi.mock("../../../api/onboarding.js", async (importOriginal) => ({ ...await importOriginal<typeof import("../../../api/onboarding.js")>(), ...mocks }));

const NOW = "2026-06-15T12:00:00.000Z";
const id = (last: string): string => `00000000-0000-4000-8000-${last.padStart(12, "0")}`;
const RECORD = { createdBy: null, createdAt: NOW, updatedAt: NOW };

function review(client: string, change: Partial<OnboardingProject> = {}): OnboardingProject {
  return {
    ...RECORD, id: id(`${client}6`), workspaceId: id(`${client}2`), venueId: id(`${client}3`), status: "admin_invite", currentStep: "Waiting for the owner.",
    operatorReviewState: "pending_review", evidenceNote: "First note.", completedAt: null, ...change,
  };
}
function billing(client: string, change: Partial<WorkspaceEntitlement> = {}): WorkspaceEntitlement {
  return {
    ...RECORD, id: id(`${client}7`), workspaceId: id(`${client}2`), planKey: "managed_deployment", status: "pending_provider_verification", billingProvider: "stripe",
    providerCustomerRef: "cus_first", providerEntitlementRef: null, providerEvidenceRef: null, providerVerificationStatus: "pending", providerVerifiedAt: null,
    accessEnforced: false, ...change,
  };
}
function summary(projects: OnboardingProject[] = [review("1"), review("2")], entitlements: WorkspaceEntitlement[] = [billing("1"), billing("2")]): OnboardingSummary {
  const clients = [["1", "Trades Hall"], ["2", "City Rooms"]] as const;
  return {
    organisations: clients.map(([client, name]) => ({ ...RECORD, id: id(`${client}1`), name, status: "onboarding", deletedAt: null })),
    workspaces: clients.map(([client, name]) => ({
      ...RECORD, id: id(`${client}2`), organisationId: id(`${client}1`), primaryVenueId: id(`${client}3`), name: `${name} rollout`, status: "onboarding", deletedAt: null,
    })),
    venues: clients.map(([client, name]) => ({
      id: id(`${client}3`), name, slug: name.toLowerCase().replace(" ", "-"), address: "85 Glassford Street, Glasgow", logoUrl: null, brandColour: null,
      timezone: "Europe/London", createdAt: NOW, updatedAt: NOW,
    })),
    memberships: [], invitations: [], auditEvents: [], projects, entitlements,
  };
}

const signIn = (person: string): void => {
  useAuthStore.getState().setUser({ id: person, email: `${person}@example.test`, role: "admin", platformRole: "admin", venueId: null, name: "Catherine Tait" });
};

beforeEach(() => {
  signIn("u1");
  mocks.getOnboardingSummary.mockResolvedValue(summary());
  mocks.updateOnboardingProject.mockImplementation((_id: string, { seen: _seen, ...change }: UpdateOnboardingProject) => Promise.resolve(review("1", change)));
  mocks.verifyWorkspaceEntitlement.mockImplementation((record: WorkspaceEntitlement, { seen: _seen, ...change }: ChangeWorkspaceEntitlement) => Promise.resolve({ ...record, ...change }));
});
afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  act(() => { useAuthStore.getState().logout(); });
  useToastStore.setState({ toasts: [] });
  for (const mock of Object.values(mocks)) mock.mockReset();
});

const HALL = "Trades Hall rollout";
const field = (label: string, client = HALL): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(`${label} for ${client}`);
const type = (label: string, value: string): void => { fireEvent.change(field(label), { target: { value } }); };
const press = (name: string): void => { fireEvent.click(screen.getByRole("button", { name })); };
const SAVE_REVIEW = `Save setup review for ${HALL}`;
const SAVE_BILLING = `Save billing verification for ${HALL}`;

async function openDesk(): Promise<ReturnType<typeof render>> {
  const shown = render(<OnboardingView />);
  fireEvent.click(await screen.findByText("Setup review and billing"));
  return shown;
}
async function refresh(next: OnboardingSummary): Promise<void> {
  mocks.getOnboardingSummary.mockResolvedValue(next);
  press("Refresh clients");
  await waitFor(() => { expect(screen.queryByText("Refreshing client access…")).toBeNull(); });
}
function openClient(name: string): void {
  fireEvent.change(screen.getByLabelText("Client workspace"), { target: { value: summary().workspaces.find((one) => one.name === name)?.id } });
}

describe("a setup review two people have open", () => {
  it("shows a colleague's note once it is read again, and sends only the step this person changed", async () => {
    await openDesk();
    type("Current step", "Owner accepted.");
    await refresh(summary([review("1", { evidenceNote: "Second note." }), review("2")]));
    expect(field("Evidence note").value).toBe("Second note.");
    expect(field("Current step").value).toBe("Owner accepted.");
    press(SAVE_REVIEW);
    await screen.findByText("Setup review saved.");
    expect(mocks.updateOnboardingProject).toHaveBeenCalledWith(id("16"), { currentStep: "Owner accepted.", seen: { currentStep: "Waiting for the owner." } });
  });

  it("says what a colleague saved in the same field, whole, beside what this person typed", async () => {
    await openDesk();
    type("Evidence note", "Mine.");
    const theirs = "The owner signed on Tuesday.\nThe second signatory has a nut allergy.";
    await refresh(summary([review("1", { evidenceNote: theirs }), review("2")]));
    expect(field("Evidence note").value).toBe("Mine.");
    const hint = document.getElementById(field("Evidence note").getAttribute("aria-describedby") ?? "");
    expect(hint?.textContent).toBe(`Saved elsewhere: ${theirs}`);
    expect(screen.getByText("This was changed elsewhere too. If you save, yours takes the place of what was saved there.")).toBeTruthy();
    press(SAVE_REVIEW);
    await screen.findByText("Setup review saved.");
    expect(mocks.updateOnboardingProject).toHaveBeenCalledWith(id("16"), { evidenceNote: "Mine.", seen: { evidenceNote: theirs } });
  });

  it("keeps what was typed when the save is refused for a colleague's change, and shows what they saved", async () => {
    await openDesk();
    type("Evidence note", "Mine.");
    const stands = review("1", { evidenceNote: "Theirs.", updatedAt: "2026-06-15T13:30:00.000Z" });
    mocks.updateOnboardingProject.mockRejectedValueOnce(new ApiError(409, "This setup review was changed elsewhere.", "ONBOARDING_CHANGED_SINCE_SEEN",
      { fields: ["evidenceNote"], changedAt: stands.updatedAt, project: stands }));
    mocks.getOnboardingSummary.mockResolvedValue(summary([stands, review("2")]));
    press(SAVE_REVIEW);
    expect((await screen.findByRole("alert")).textContent).toMatch(/^This setup review was changed elsewhere .*so nothing was saved\. The saved version is shown beside yours\.$/u);
    expect(field("Evidence note").value).toBe("Mine.");
    expect(screen.getByText("Saved elsewhere: Theirs.")).toBeTruthy();
    expect(unsavedWordsNamed("u1")).toEqual(["a client's setup review"]);
  });

  it("shows what they saved even when the page cannot be read again", async () => {
    await openDesk();
    type("Evidence note", "Mine.");
    const stands = review("1", { evidenceNote: "Theirs." });
    mocks.updateOnboardingProject.mockRejectedValueOnce(new ApiError(409, "Changed.", "ONBOARDING_CHANGED_SINCE_SEEN", { fields: ["evidenceNote"], changedAt: NOW, project: stands }));
    mocks.getOnboardingSummary.mockRejectedValue(new ApiError(0, "Network error", "NETWORK_ERROR"));
    press(SAVE_REVIEW);
    expect(await screen.findByText("Saved elsewhere: Theirs.")).toBeTruthy();
  });
});

describe("a billing record two people have open", () => {
  it("sends only the reference this person changed, and leaves the one a colleague changed as it stands", async () => {
    await openDesk();
    type("Entitlement reference", "sub_1");
    await refresh(summary(undefined, [billing("1", { providerCustomerRef: "cus_second" }), billing("2")]));
    expect(field("Customer reference").value).toBe("cus_second");
    press(SAVE_BILLING);
    await screen.findByText("Billing verification saved.");
    expect(mocks.verifyWorkspaceEntitlement.mock.calls[0]?.[1]).toEqual({ providerEntitlementRef: "sub_1", seen: { providerEntitlementRef: null } });
  });

  it("sends the end of an agreed access with the state that ends it, so an agreement made meanwhile is not ended unseen", async () => {
    mocks.getOnboardingSummary.mockResolvedValue(summary(undefined, [billing("1", { providerVerificationStatus: "provider_verified", providerVerifiedAt: NOW }), billing("2")]));
    await openDesk();
    type("Provider status", "rejected");
    press(SAVE_BILLING);
    await screen.findByText("Billing verification saved.");
    expect(mocks.verifyWorkspaceEntitlement.mock.calls[0]?.[1]).toEqual({
      providerVerificationStatus: "rejected", accessEnforced: false, seen: { providerVerificationStatus: "provider_verified", accessEnforced: false },
    });
  });

  it("shows an access agreed meanwhile when this change would end it, and sends what was then seen", async () => {
    const verified = { providerVerificationStatus: "provider_verified" as const, providerVerifiedAt: NOW };
    mocks.getOnboardingSummary.mockResolvedValue(summary(undefined, [billing("1", verified), billing("2")]));
    await openDesk();
    type("Provider status", "rejected");
    expect(screen.queryByText(/Saving this records that it no longer is/u)).toBeNull();
    const stands = billing("1", { ...verified, accessEnforced: true });
    mocks.verifyWorkspaceEntitlement.mockRejectedValueOnce(new ApiError(409, "Changed.", "ONBOARDING_CHANGED_SINCE_SEEN", { fields: ["accessEnforced"], changedAt: NOW, entitlement: stands }));
    mocks.getOnboardingSummary.mockResolvedValue(summary(undefined, [stands, billing("2")]));
    press(SAVE_BILLING);
    await screen.findByRole("alert");
    expect(screen.getByText("It is recorded as agreed now. Saving this records that it no longer is.")).toBeTruthy();
    press(SAVE_BILLING);
    await screen.findByText("Billing verification saved.");
    expect(mocks.verifyWorkspaceEntitlement.mock.calls[1]?.[1]).toEqual({
      providerVerificationStatus: "rejected", accessEnforced: false, seen: { providerVerificationStatus: "provider_verified", accessEnforced: true },
    });
  });

  it("says so when a colleague took away what a verified provider needs, and shows the record as it stands", async () => {
    await openDesk();
    type("Provider status", "provider_verified");
    const stands = billing("1", { providerCustomerRef: null });
    mocks.verifyWorkspaceEntitlement.mockRejectedValueOnce(new ApiError(409, "Provider verification requires a reference.", "BILLING_RECORD_INCOMPLETE", { entitlement: stands }));
    mocks.getOnboardingSummary.mockResolvedValue(summary(undefined, [stands, billing("2")]));
    press(SAVE_BILLING);
    expect((await screen.findByRole("alert")).textContent).toContain("Nothing was saved: this billing record was changed elsewhere");
    expect(field("Customer reference").value).toBe("");
    expect(field("Provider status").value).toBe("provider_verified");
    expect(screen.getByRole("button", { name: SAVE_BILLING })).toHaveProperty("disabled", true);
  });
});

describe("a setup change not saved yet", () => {
  it("stays when another client is opened, is listed there by name, and is gone back to", async () => {
    await openDesk();
    type("Evidence note", "Signed on Tuesday, seen by Catherine.");
    openClient("City Rooms rollout");
    expect(field("Evidence note", "City Rooms rollout").value).toBe("First note.");
    const back = screen.getByRole("button", { name: `Setup review for ${HALL}` });
    fireEvent.click(back);
    expect(field("Evidence note").value).toBe("Signed on Tuesday, seen by Catherine.");
    expect(document.activeElement?.textContent).toBe("Setup review");
    expect(screen.queryByText("Not saved yet:")).toBeNull();
  });

  it("stays when the page is left and opened again, open at once, and the browser asks before a reload", async () => {
    const { unmount } = await openDesk();
    type("Customer reference", "cus_mine");
    unmount();
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
    render(<OnboardingView />);
    await screen.findByText("People & access");
    expect(field("Customer reference").value).toBe("cus_mine");
    expect(screen.getByText("Setup review and billing").closest("details")).toHaveProperty("open", true);
    expect(screen.getByText("Not saved yet")).toBeTruthy();
  });

  it("goes only by the press that discards it, which puts back what is recorded and keeps the keyboard's place", async () => {
    await openDesk();
    type("Evidence note", "Mine.");
    press(`Discard changes to the setup review for ${HALL}`);
    expect(field("Evidence note").value).toBe("First note.");
    expect(document.activeElement?.textContent).toBe("Setup review");
    expect(unsavedWordsNamed("u1")).toEqual([]);
    press(SAVE_REVIEW);
    expect(screen.getByText("Nothing here has been changed, so there is nothing to save.")).toBeTruthy();
    expect(mocks.updateOnboardingProject).not.toHaveBeenCalled();
  });

  it("can be let go of when its client is no longer listed", async () => {
    await openDesk();
    type("Evidence note", "Mine.");
    const all = summary();
    await refresh({ ...all, workspaces: all.workspaces.slice(1) });
    const kept = screen.getByText(new RegExp(`Setup review for ${HALL}, which is no longer listed`, "u"));
    fireEvent.click(within(kept).getByRole("button"));
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("is never shown to the next person signed in", async () => {
    const { unmount } = await openDesk();
    type("Evidence note", "Mine.");
    unmount();
    signIn("u2");
    await openDesk();
    expect(field("Evidence note").value).toBe("First note.");
  });
});

describe("a setup change whose save ends otherwise than well", () => {
  const noAnswer = new ApiError(0, "Network error — check your connection.", "NETWORK_ERROR");

  it("is called saved when the answer was lost and the record, read again, holds it", async () => {
    await openDesk();
    type("Evidence note", "Mine. ");
    mocks.updateOnboardingProject.mockRejectedValueOnce(noAnswer);
    mocks.getOnboardingSummary.mockResolvedValue(summary([review("1", { evidenceNote: "Mine." }), review("2")]));
    press(SAVE_REVIEW);
    expect(await screen.findByText("Saved. The answer did not say so, but the record, read again, shows what you typed.")).toBeTruthy();
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("is called neither saved nor lost when no answer came and the record does not show it", async () => {
    await openDesk();
    type("Evidence note", "Mine.");
    mocks.updateOnboardingProject.mockRejectedValueOnce(noAnswer);
    press(SAVE_REVIEW);
    expect((await screen.findByRole("alert")).textContent).toBe("No answer came. The record, read again just now, does not show your change. Saving again is safe: it is never saved twice.");
    expect(field("Evidence note").value).toBe("Mine.");
  });

  it("gives the server's own words when it answered that something went wrong", async () => {
    await openDesk();
    type("Evidence note", "Mine.");
    mocks.updateOnboardingProject.mockRejectedValueOnce(new ApiError(503, "The records cannot be reached", "UNAVAILABLE"));
    press(SAVE_REVIEW);
    expect((await screen.findByRole("alert")).textContent).toMatch(/^The records cannot be reached\. The record, read again just now, does not show your change\./u);
    expect(field("Evidence note").value).toBe("Mine.");
  });

  it("says that the record could not be read again either", async () => {
    await openDesk();
    type("Evidence note", "Mine.");
    mocks.updateOnboardingProject.mockRejectedValueOnce(noAnswer);
    mocks.getOnboardingSummary.mockRejectedValue(noAnswer);
    press(SAVE_REVIEW);
    expect(await screen.findByText(/^No answer came\. Nobody can tell whether this was saved: the record could not be read again\./u)).toBeTruthy();
    expect(field("Evidence note").value).toBe("Mine.");
  });

  it("keeps a saved change on the page when the read after it fails", async () => {
    await openDesk();
    type("Evidence note", "Mine.");
    mocks.getOnboardingSummary.mockRejectedValue(noAnswer);
    press(SAVE_REVIEW);
    await screen.findByText("Setup review saved.");
    expect(field("Evidence note").value).toBe("Mine.");
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("no longer says saved once something else is typed", async () => {
    await openDesk();
    type("Evidence note", "Mine.");
    press(SAVE_REVIEW);
    await screen.findByText("Setup review saved.");
    type("Current step", "Next.");
    expect(screen.queryByText("Setup review saved.")).toBeNull();
  });

  it("tells the person by name, in a notice that stays, once they have left the page", async () => {
    let fail: (error: Error) => void = () => undefined;
    mocks.updateOnboardingProject.mockReturnValueOnce(new Promise((_, no) => { fail = no; }));
    const { unmount } = await openDesk();
    type("Evidence note", "Mine.");
    press(SAVE_REVIEW);
    unmount();
    await act(async () => { fail(new ApiError(403, "Platform administrators only", "FORBIDDEN")); await Promise.resolve(); });
    await waitFor(() => { expect(useToastStore.getState().toasts).toHaveLength(1); });
    expect(useToastStore.getState().toasts[0]).toMatchObject({
      message: `Setup review for ${HALL}: Platform administrators only. Nothing was saved. What you typed is kept under Clients & access.`, type: "error", stays: true, person: "u1",
    });
    expect(unsavedWordsNamed("u1")).toEqual(["a client's setup review"]);
  });

  /** Sends a note, leaves the page before the answer, and opens the same client again. */
  async function sendAndComeBack(): Promise<{ readonly come: (value: OnboardingProject) => Promise<void>; readonly fail: (error: Error) => Promise<void> }> {
    let yes: (value: OnboardingProject) => void = () => undefined;
    let no: (error: Error) => void = () => undefined;
    mocks.updateOnboardingProject.mockReturnValueOnce(new Promise((come, fail) => { yes = come; no = fail; }));
    const { unmount } = await openDesk();
    type("Evidence note", "Mine.");
    press(SAVE_REVIEW);
    unmount();
    render(<OnboardingView />);
    await screen.findByText("People & access");
    return {
      come: async (value) => { await act(async () => { yes(value); await Promise.resolve(); }); },
      fail: async (error) => { await act(async () => { no(error); await Promise.resolve(); }); },
    };
  }
  /** The one frame round both forms, which closes every field and button in it. */
  const held = (): boolean | undefined => field("Evidence note").closest("fieldset")?.disabled;
  const notices = (): readonly unknown[] => useToastStore.getState().toasts.map(({ message, type: kind, stays }) => ({ message, kind, stays: stays === true }));

  it("is held, not called unsaved, on the page come back to, which is read again once it is saved", async () => {
    const sent = await sendAndComeBack();
    expect(screen.queryByText("Not saved yet")).toBeNull();
    expect(screen.queryByText("Not saved yet. It stays here until you save or discard it.")).toBeNull();
    expect(field("Evidence note").value).toBe("Mine.");
    expect(held()).toBe(true);
    const button = screen.getByRole("button", { name: SAVE_REVIEW });
    expect(button.textContent).toBe("Saving review…");
    fireEvent.click(button);
    expect(mocks.updateOnboardingProject).toHaveBeenCalledTimes(1);

    const reads = mocks.getOnboardingSummary.mock.calls.length;
    let read: (value: OnboardingSummary) => void = () => undefined;
    mocks.getOnboardingSummary.mockReturnValue(new Promise((resolve) => { read = resolve; }));
    await sent.come(review("1", { evidenceNote: "Mine." }));
    // As the server has just told it, before everything has been read again.
    expect(field("Evidence note").value).toBe("Mine.");
    await act(async () => { read(summary([review("1", { evidenceNote: "Mine.", currentStep: "Owner accepted." }), review("2")])); await Promise.resolve(); });
    expect(field("Current step").value).toBe("Owner accepted.");
    expect(notices()).toEqual([{ message: `Setup review for ${HALL}: Setup review saved.`, kind: "success", stays: false }]);
    expect(held()).toBe(false);
    expect(mocks.getOnboardingSummary).toHaveBeenCalledTimes(reads + 1);
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("is still held on the page come back to when the record shows it before its answer has come", async () => {
    const written = summary([review("1", { evidenceNote: "Mine." }), review("2")]);
    mocks.getOnboardingSummary.mockResolvedValueOnce(summary()).mockResolvedValue(written);
    const sent = await sendAndComeBack();
    expect(held()).toBe(true);
    await sent.come(review("1", { evidenceNote: "Mine." }));
    await waitFor(() => { expect(held()).toBe(false); });
    expect(field("Evidence note").value).toBe("Mine.");
    expect(unsavedWordsNamed("u1")).toEqual([]);
  });

  it("holds a billing record the same way while its answer is on its way", async () => {
    mocks.verifyWorkspaceEntitlement.mockReturnValueOnce(new Promise(() => undefined));
    const { unmount } = await openDesk();
    type("Customer reference", "cus_mine");
    press(SAVE_BILLING);
    unmount();
    mocks.getOnboardingSummary.mockResolvedValue(summary(undefined, [billing("1", { providerCustomerRef: "cus_mine" }), billing("2")]));
    render(<OnboardingView />);
    await screen.findByText("People & access");
    expect(held()).toBe(true);
  });

  it("is listed again on the page come back to, over the record read again, when no answer came", async () => {
    const sent = await sendAndComeBack();
    mocks.getOnboardingSummary.mockResolvedValue(summary([review("1", { currentStep: "Owner accepted." }), review("2")]));
    await sent.fail(noAnswer);
    await waitFor(() => { expect(field("Current step").value).toBe("Owner accepted."); });
    expect(field("Evidence note").value).toBe("Mine.");
    expect(held()).toBe(false);
    expect(screen.getByText("Not saved yet")).toBeTruthy();
    expect(notices()).toEqual([{ kind: "error", stays: true,
      message: `Setup review for ${HALL}: No answer came. The record, read again just now, does not show your change. Saving again is safe: it is never saved twice. What you typed is kept under Clients & access.` }]);
  });

  it("is not listed over another client while it is on its way", async () => {
    mocks.verifyWorkspaceEntitlement.mockReturnValueOnce(new Promise(() => undefined));
    const { unmount } = await openDesk();
    type("Customer reference", "cus_mine");
    press(SAVE_BILLING);
    unmount();
    render(<OnboardingView />);
    await screen.findByText("People & access");
    openClient("City Rooms rollout");
    expect(screen.queryByText("Not saved yet:")).toBeNull();
    // Still the person's words, if they leave before the answer.
    expect(unsavedWordsNamed("u1")).toEqual(["a client's billing record"]);
  });

  it("takes one save at a time, and gives the keyboard its place back", async () => {
    let come: (value: OnboardingProject) => void = () => undefined;
    mocks.updateOnboardingProject.mockReturnValueOnce(new Promise((yes) => { come = yes; }));
    await openDesk();
    type("Evidence note", "Mine.");
    const button = screen.getByRole("button", { name: SAVE_REVIEW });
    button.focus();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(mocks.updateOnboardingProject).toHaveBeenCalledTimes(1);
    act(() => { button.blur(); });
    await act(async () => { come(review("1", { evidenceNote: "Mine." })); await Promise.resolve(); });
    await screen.findByText("Setup review saved.");
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: SAVE_REVIEW })); });
  });
});
