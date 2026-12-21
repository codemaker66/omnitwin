import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Suspense, useEffect, type ReactNode } from "react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.js";
import type { Configuration } from "../api/configurations.js";
import type { Space, Venue } from "../api/spaces.js";

// ---------------------------------------------------------------------------
// A guest who signs in on their own plan, and whose plan does not reach their
// account at the first asking. Signing in sends them back to the plan's
// address, so the dialog that could say so is gone; the page asked once and
// kept the failure to itself. The plan stayed an unclaimed preview, which the
// nightly sweep deletes once it has stood idle, and nothing on screen said so
// or offered to try again.
//
// The page now says it, in the sign-in dialog's own words, with "Try again";
// a failure in passing is asked again by itself when the connection comes back
// or the page is shown again. Never twice at once, never for someone else,
// never for another layout. The real page, store and boundary run; only
// Clerk's provider, the 3D room and the network are replaced.
// ---------------------------------------------------------------------------

const sessionHint = vi.hoisted(() => vi.fn(() => false));
vi.mock("../lib/clerk-session-hint.js", () => ({ hasLikelyClerkSession: sessionHint }));
vi.mock("react-router-dom", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-router-dom")>(),
  createBrowserRouter: vi.fn(() => ({})),
}));
vi.mock("../components/auth/ClerkRouteProvider.js", async () => {
  const { useAuthStore: authStore } = await import("../stores/auth-store.js");
  return {
    // As the real provider's WorkspaceAccessGate does: its own screen stands in
    // for the page while the person's access is checked.
    ClerkRouteProvider: ({ children }: { readonly children: ReactNode }) => {
      const checking = authStore((state) => state.accessStatus === "checking");
      return <div data-testid="clerk-provider">{checking ? <p>Checking access</p> : children}</div>;
    },
  };
});
vi.mock("../components/editor/cockpit/PlannerCockpit.js", () => ({
  PlannerCockpit: () => <div data-testid="planner-cockpit" />,
}));
vi.mock("../pages/BlueprintPage.js", () => ({ BlueprintPage: () => null }));
vi.mock("../components/editor/SaveSendPanel.js", () => ({ SaveSendPanel: () => null }));
vi.mock("../components/editor/MobilePlannerTopBar.js", () => ({ MobilePlannerTopBar: () => null }));
vi.mock("../components/editor/SubmitForReviewPanel.js", () => ({ SubmitForReviewPanel: () => null }));
vi.mock("../components/editor/EditorBridge.js", () => ({ EditorBridge: () => null }));
vi.mock("../components/editor/LayoutLiveLayer.js", () => ({ LayoutLiveLayer: () => null }));
vi.mock("../components/editor/ObjectNotePanel.js", () => ({ ObjectNotePanel: () => null }));
vi.mock("../components/editor/EventDetailsPanel.js", () => ({ EventDetailsPanel: () => null }));
vi.mock("../components/truth/TruthModeIndicator.js", () => ({ TruthModeIndicator: () => null }));
vi.mock("../hooks/use-media-query.js", () => ({ useIsCoarsePointer: () => false, useIsNarrowViewport: () => false }));
vi.mock("../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
vi.mock("../api/action-log.js", () => ({
  postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })),
}));
vi.mock("../api/configurations.js", () => ({
  getPublicConfig: vi.fn(),
  getConfig: vi.fn(),
  createPublicConfig: vi.fn(),
  claimConfig: vi.fn(),
  publicBatchSave: vi.fn(),
  authBatchSave: vi.fn(),
  patchConfigMetadata: vi.fn(),
}));
vi.mock("../api/spaces.js", () => ({ listVenues: vi.fn(), listSpaces: vi.fn(), getSpace: vi.fn(), getVenue: vi.fn() }));

const configApi = vi.mocked(await import("../api/configurations.js"));
const spacesApi = vi.mocked(await import("../api/spaces.js"));
const { EditorPage } = await import("../pages/EditorPage.js");
const { PlannerAuthBoundary } = await import("../router.js");
const { useAuthStore } = await import("../stores/auth-store.js");
const { useEditorStore } = await import("../stores/editor-store.js");
const eventKind = await import("../lib/event-kind-record.js");
const { usePlannerArrivalStore } = await import("../stores/planner-arrival-store.js");

const venue: Venue = { id: "venue-trades", name: "Trades Hall", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null };
const reception: Space = { id: "space-reception", venueId: venue.id, name: "Reception Room", slug: "reception-room", widthM: "12", lengthM: "10", heightM: "4", floorPlanOutline: [] };

const client = { id: "client-1", email: "", name: "Client", role: "client", platformRole: "none" as const, venueId: null };

const TABLE = { id: "draft-1-table", configurationId: "draft-1", assetDefinitionId: "round-table-6ft", positionX: "1", positionY: "0",
  positionZ: "2", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null };

function draft(id: string, extra: Partial<Configuration> = {}): Configuration {
  return { id, spaceId: reception.id, venueId: venue.id, userId: null, name: id, isPublicPreview: true, revision: 3,
    updatedAt: "2026-11-10T10:00:00.000Z", objects: [{ ...TABLE, configurationId: id }], ...extra };
}

function secretFor(configId: string): string {
  return `secret-for-${configId}-0123456789abcdef`;
}

function track(configId: string): void {
  localStorage.setItem("omnitwin_my_configs", JSON.stringify([{ configId, createdAt: "2026-11-10T10:00:00.000Z", claimSecret: secretFor(configId) }]));
}

/** Moves the page to another address, as a link followed inside the app does. */
let go: (to: string) => void = () => undefined;
function Navigator(): null {
  const navigate = useNavigate();
  useEffect(() => {
    go = (to) => { void navigate(to); };
    return () => { go = () => undefined; };
  }, [navigate]);
  return null;
}

function renderPlanner(entry: string): void {
  const page = <Suspense fallback={<p>Loading</p>}><PlannerAuthBoundary><EditorPage /></PlannerAuthBoundary></Suspense>;
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Navigator />
      <Routes>
        <Route path="/plan" element={page} />
        <Route path="/plan/:code" element={page} />
      </Routes>
    </MemoryRouter>,
  );
}

async function plannerOpenOn(configId: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId("planner-3d-shell").getAttribute("data-planner-config-id")).toBe(configId);
  });
}

const REFUSED = new ApiError(403, "Insufficient permissions", "FORBIDDEN");
const NO_CONNECTION = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const NOT_ADDED = "Couldn't add this layout to your account. Your preview is still available.";
const OTHER_ACCOUNT = "This layout is already on another account, so it can’t be added to yours.";

/** The claim's answers in turn; the last one stands for every later claim. */
function claimAnswers(...answers: readonly (Error | "claimed")[]): void {
  let asked = 0;
  configApi.claimConfig.mockImplementation((configId) => {
    const answer = answers[Math.min(asked, answers.length - 1)];
    asked += 1;
    return answer === "claimed"
      ? Promise.resolve(draft(configId, { isPublicPreview: false, userId: client.id }))
      : Promise.reject(answer ?? new Error("no answer"));
  });
}

/** The arrival's curtain goes, as it does once the room is drawn. */
function curtainLifts(): void {
  act(() => { usePlannerArrivalStore.getState().dismissImmediately(); });
}

/** A signed-in guest's own draft, opened at its address, whose first claim failed as `first`. */
async function openWithFailedClaim(first: Error, lift = true): Promise<void> {
  useAuthStore.getState().setUser(client);
  track("draft-1");
  configApi.getConfig.mockRejectedValue(REFUSED);
  configApi.getPublicConfig.mockImplementation((id) => Promise.resolve(draft(id)));
  claimAnswers(first, "claimed");
  renderPlanner("/plan/draft-1");
  await plannerOpenOn("draft-1");
  await waitFor(() => { expect(configApi.claimConfig).toHaveBeenCalledTimes(1); });
  // Its failure has come back to the page.
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  if (lift) curtainLifts();
}

function notice(): Promise<HTMLElement> {
  return screen.findByTestId("planner-claim-notice");
}

function showPageAgain(): void {
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
}

function lineBack(): void {
  act(() => { window.dispatchEvent(new Event("online")); });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionHint.mockReturnValue(true);
  useEditorStore.getState().reset();
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true, error: null, accessStatus: "signed_out", accessEmail: null });
  spacesApi.listVenues.mockResolvedValue([venue]);
  spacesApi.listSpaces.mockResolvedValue([reception]);
  spacesApi.getVenue.mockResolvedValue({ ...venue, spaces: [reception] });
  spacesApi.getSpace.mockResolvedValue(reception);
  configApi.authBatchSave.mockResolvedValue({ revision: 4, objects: [TABLE] });
  configApi.publicBatchSave.mockResolvedValue({ revision: 4, objects: [TABLE] });
  configApi.patchConfigMetadata.mockResolvedValue({ id: "written" });
  eventKind.resetEventKindQuestionForTesting();
});

afterEach(cleanup);

describe("a signed-in guest whose plan did not reach their account", () => {
  it("is told so on the page, and Try again adds it, with no reload", async () => {
    await openWithFailedClaim(NO_CONNECTION);
    const shown = await notice();
    // Said as an alert, so a screen reader hears it as it arrives.
    expect(within(shown).getByRole("alert").textContent).toBe(NOT_ADDED);
    expect(useEditorStore.getState().isPublicPreview).toBe(true);

    fireEvent.click(within(shown).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(useEditorStore.getState().isPublicPreview).toBe(false); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
    expect(configApi.claimConfig).toHaveBeenLastCalledWith("draft-1", secretFor("draft-1"));
    await waitFor(() => { expect(screen.queryByTestId("planner-claim-notice")).toBeNull(); });
    await waitFor(() => { expect(configApi.authBatchSave).toHaveBeenCalledWith("draft-1", expect.any(Array), 3); });
  });

  it("has it added by itself when the connection comes back", async () => {
    await openWithFailedClaim(NO_CONNECTION);
    lineBack();
    await waitFor(() => { expect(useEditorStore.getState().isPublicPreview).toBe(false); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
    await waitFor(() => { expect(screen.queryByTestId("planner-claim-notice")).toBeNull(); });
  });

  it("has it added by itself when the page is shown again after the server's own fault", async () => {
    await openWithFailedClaim(new ApiError(503, "Service unavailable", "UNAVAILABLE"));
    showPageAgain();
    await waitFor(() => { expect(useEditorStore.getState().isPublicPreview).toBe(false); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
  });

  it("asks once at a time, however often the line comes back while it is asked", async () => {
    await openWithFailedClaim(NO_CONNECTION);
    let answer: () => void = () => undefined;
    configApi.claimConfig.mockImplementation((configId) => new Promise((resolve) => {
      answer = () => { resolve(draft(configId, { isPublicPreview: false, userId: client.id })); };
    }));
    lineBack();
    lineBack();
    showPageAgain();
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
    const shown = await notice();
    expect(within(shown).getByRole("status").textContent).toBe("Adding this layout to your account…");
    expect(within(shown).queryByRole("button", { name: "Try again" })).toBeNull();
    await act(async () => { answer(); await Promise.resolve(); });
    await waitFor(() => { expect(useEditorStore.getState().isPublicPreview).toBe(false); });
    lineBack();
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
  });

  it("takes a claim that landed while its answer was lost as made, asking no second claim of it", async () => {
    await openWithFailedClaim(NO_CONNECTION);
    // The first claim went through; its answer never came. Asked again, the
    // server says the plan is claimed, and the plan reads as this person's.
    claimAnswers(new ApiError(409, "Configuration is already claimed", "ALREADY_CLAIMED"));
    configApi.getConfig.mockResolvedValueOnce(draft("draft-1", { isPublicPreview: false, userId: client.id }));
    lineBack();
    await waitFor(() => { expect(useEditorStore.getState().isPublicPreview).toBe(false); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
    await waitFor(() => { expect(screen.queryByTestId("planner-claim-notice")).toBeNull(); });
    // The secret is spent: nothing here can claim it again.
    expect(localStorage.getItem("omnitwin_my_configs")).not.toContain(secretFor("draft-1"));
  });

  it("never takes as theirs a plan another account claimed", async () => {
    await openWithFailedClaim(NO_CONNECTION);
    claimAnswers(new ApiError(409, "Configuration is already claimed", "ALREADY_CLAIMED"));
    configApi.getConfig.mockResolvedValueOnce(draft("draft-1", { isPublicPreview: false, userId: "someone-else" }));
    lineBack();
    await waitFor(() => { expect(configApi.claimConfig).toHaveBeenCalledTimes(2); });
    const shown = await notice();
    await waitFor(() => {
      expect(within(shown).getByRole("alert").textContent).toBe(OTHER_ACCOUNT);
    });
    // Nothing to try again, and no word of a preview that can no longer be saved.
    expect(within(shown).queryByRole("button", { name: "Try again" })).toBeNull();
    expect(useEditorStore.getState().isPublicPreview).toBe(true);
    lineBack();
    showPageAgain();
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
  });

  it("asks again by itself when the check of whose plan it is fails in passing", async () => {
    await openWithFailedClaim(NO_CONNECTION);
    claimAnswers(new ApiError(409, "Configuration is already claimed", "ALREADY_CLAIMED"));
    configApi.getConfig.mockRejectedValueOnce(NO_CONNECTION);
    lineBack();
    await waitFor(() => { expect(configApi.claimConfig).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(within(screen.getByTestId("planner-claim-notice")).getByRole("alert").textContent).toBe(NOT_ADDED); });
    configApi.getConfig.mockResolvedValueOnce(draft("draft-1", { isPublicPreview: false, userId: client.id }));
    lineBack();
    await waitFor(() => { expect(useEditorStore.getState().isPublicPreview).toBe(false); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(3);
  });

  it("asks a refusal again only when Try again is pressed", async () => {
    await openWithFailedClaim(new ApiError(400, "A claim secret is required", "VALIDATION_ERROR"));
    const shown = await notice();
    expect(within(shown).getByRole("alert").textContent).toBe(NOT_ADDED);
    lineBack();
    showPageAgain();
    expect(configApi.claimConfig).toHaveBeenCalledTimes(1);
    fireEvent.click(within(shown).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(useEditorStore.getState().isPublicPreview).toBe(false); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
  });

  it("says a refusal in the dialog's words, and does not ask it again", async () => {
    await openWithFailedClaim(new ApiError(409, "This plan is part of the venue's work on an event, so it stays with the venue", "CONFIGURATION_IN_VENUE_WORK"));
    const shown = await notice();
    expect(within(shown).getByRole("alert").textContent)
      .toBe("The venue is already using this layout for an event, so it stays with the venue. It is still open as a preview.");
    expect(within(shown).queryByRole("button", { name: "Try again" })).toBeNull();
    lineBack();
    showPageAgain();
    expect(configApi.claimConfig).toHaveBeenCalledTimes(1);
  });

  it("asks nothing for a person who has signed out since", async () => {
    await openWithFailedClaim(NO_CONNECTION);
    act(() => { useAuthStore.getState().logout(); });
    lineBack();
    showPageAgain();
    expect(configApi.claimConfig).toHaveBeenCalledTimes(1);
    await waitFor(() => { expect(screen.queryByTestId("planner-claim-notice")).toBeNull(); });
  });

  it("asks nothing for the plan once another layout is open in its place", async () => {
    await openWithFailedClaim(NO_CONNECTION);
    // The same page, moved to another plan's address, with that plan open and
    // the page listening again: from here it would ask for a claim still standing.
    act(() => { go("/plan/draft-2"); });
    await plannerOpenOn("draft-2");
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    curtainLifts();
    lineBack();
    showPageAgain();
    expect(configApi.claimConfig).not.toHaveBeenCalledWith("draft-2", expect.anything());
    expect(configApi.claimConfig).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("planner-claim-notice")).toBeNull();
  });

  it("holds a Try again pressed during a save while the plan is read again, and goes once it is open again", async () => {
    await openWithFailedClaim(NO_CONNECTION);
    const shown = await notice();
    act(() => { useEditorStore.setState({ isSaving: true }); });
    fireEvent.click(within(shown).getByRole("button", { name: "Try again" }));
    expect(within(await notice()).getByRole("status").textContent).toBe("Adding this layout to your account…");

    // The page reads the plan again: its own claim would not go, nor does this one.
    act(() => { useEditorStore.setState({ isLoading: true }); });
    act(() => { useEditorStore.setState({ isSaving: false }); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(1);

    act(() => { useEditorStore.setState({ isLoading: false }); });
    await waitFor(() => { expect(useEditorStore.getState().isPublicPreview).toBe(false); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
  });

  it("says a failure that came under the arrival's curtain once the curtain goes, where a screen reader hears it", async () => {
    await openWithFailedClaim(NO_CONNECTION, false);
    expect(usePlannerArrivalStore.getState().phase).toBe("covering");
    // Under the cover the planner is inert: nothing is put there to be missed.
    expect(screen.queryByTestId("planner-claim-notice")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    curtainLifts();
    const alert = within(await notice()).getByRole("alert");
    expect(alert.textContent).toBe(NOT_ADDED);
    expect(alert.closest("[inert]")).toBeNull();
  });

  it("can be put away, and goes on asking by itself", async () => {
    await openWithFailedClaim(NO_CONNECTION);
    fireEvent.click(within(await notice()).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("planner-claim-notice")).toBeNull();
    lineBack();
    await waitFor(() => { expect(useEditorStore.getState().isPublicPreview).toBe(false); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
  });

  it("says a refusal that comes after a failure was put away, and keeps that failure away", async () => {
    await openWithFailedClaim(NO_CONNECTION);
    fireEvent.click(within(await notice()).getByRole("button", { name: "Dismiss" }));

    // The same failure, asked again by itself: still put away.
    claimAnswers(NO_CONNECTION);
    lineBack();
    await waitFor(() => { expect(configApi.claimConfig).toHaveBeenCalledTimes(2); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    expect(screen.queryByTestId("planner-claim-notice")).toBeNull();

    // Asked again, the plan is now on another account: the person is told,
    // since their plan will not reach their account.
    claimAnswers(new ApiError(409, "Configuration is already claimed", "ALREADY_CLAIMED"));
    configApi.getConfig.mockResolvedValueOnce(draft("draft-1", { isPublicPreview: false, userId: "someone-else" }));
    lineBack();
    await waitFor(() => { expect(configApi.claimConfig).toHaveBeenCalledTimes(3); });
    expect(within(await notice()).getByRole("alert").textContent).toBe(OTHER_ACCOUNT);
  });

  it("keeps focus with the notice while Try again asks, and puts it on Try again when the claim fails again", async () => {
    await openWithFailedClaim(NO_CONNECTION);
    const shown = await notice();
    let answer: (outcome: Error) => void = () => undefined;
    configApi.claimConfig.mockImplementation(() => new Promise<Configuration>((_resolve, reject) => {
      answer = (outcome) => { reject(outcome); };
    }));
    const tryAgain = within(shown).getByRole("button", { name: "Try again" });
    act(() => { tryAgain.focus(); });
    fireEvent.click(tryAgain);

    // The button gives way to the working line; focus stays with the notice, not the page.
    expect(within(shown).getByRole("status").textContent).toBe("Adding this layout to your account…");
    expect(shown.contains(document.activeElement)).toBe(true);

    await act(async () => { answer(NO_CONNECTION); await Promise.resolve(); });
    const again = await within(shown).findByRole("button", { name: "Try again" });
    await waitFor(() => { expect(document.activeElement).toBe(again); });
  });

  // The person is on Try again, goes to another tab (to sign in to the right
  // account, say) and comes back: the page is shown again and the claim is
  // asked again by itself. The working line takes both buttons, so focus must
  // be in the notice already, or it falls to the page and a second failure
  // has nowhere to bring it back to.
  it("keeps focus with the notice when the claim is asked again by itself, and puts it on Try again when that fails too", async () => {
    await openWithFailedClaim(NO_CONNECTION);
    const shown = await notice();
    let answer: (outcome: Error) => void = () => undefined;
    configApi.claimConfig.mockImplementation(() => new Promise<Configuration>((_resolve, reject) => {
      answer = (outcome) => { reject(outcome); };
    }));
    const tryAgain = within(shown).getByRole("button", { name: "Try again" });
    act(() => { tryAgain.focus(); });
    expect(document.activeElement).toBe(tryAgain);

    showPageAgain();
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
    expect(within(shown).getByRole("status").textContent).toBe("Adding this layout to your account…");
    expect(shown.contains(document.activeElement)).toBe(true);

    await act(async () => { answer(NO_CONNECTION); await Promise.resolve(); });
    const again = await within(shown).findByRole("button", { name: "Try again" });
    await waitFor(() => { expect(document.activeElement).toBe(again); });
  });

  it.each([
    ["the plan is added", "Try again"],
    ["the notice is put away", "Dismiss"],
  ] as const)("gives focus back to where the person was when the notice goes, once %s", async (_outcome, control) => {
    await openWithFailedClaim(NO_CONNECTION);
    const shown = await notice();
    const before = document.createElement("button");
    before.textContent = "Where the person was";
    document.body.append(before);
    try {
      act(() => { before.focus(); });
      const pressed = within(shown).getByRole("button", { name: control });
      act(() => { pressed.focus(); });
      fireEvent.click(pressed);
      await waitFor(() => { expect(screen.queryByTestId("planner-claim-notice")).toBeNull(); });
      expect(document.activeElement).toBe(before);
    } finally {
      before.remove();
    }
  });
});
