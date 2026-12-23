import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../api/client.js";
import type { Configuration } from "../../api/configurations.js";

// ---------------------------------------------------------------------------
// "Try again" on a guest's plan that did not reach their account asks only
// when the planner page would ask itself: with the plan open at its address
// (the page's own gate, which a page reading the plan again or failing to
// read it closes) and no save of it under way through the public route.
// Pressed at any other moment it waits, shows that it is working, and goes as
// soon as the page would ask. Sent at once, a claim could make the page's
// stale copy the person's own, or close the public route under a save.
// ---------------------------------------------------------------------------

vi.mock("../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../api/configurations.js")>(),
  claimConfig: vi.fn(),
  getConfig: vi.fn(),
}));

const configApi = vi.mocked(await import("../../api/configurations.js"));
const { usePlannerDraftClaim } = await import("../use-planner-draft-claim.js");
const { PlannerClaimNotice } = await import("../../components/editor/PlannerClaimNotice.js");
const { useAuthStore } = await import("../../stores/auth-store.js");
const { useEditorStore } = await import("../../stores/editor-store.js");

const PLAN = "draft-1";
const NO_CONNECTION = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const save = vi.fn<(isAuthenticated?: boolean) => Promise<boolean>>(() => Promise.resolve(true));

function draft(extra: Partial<Configuration> = {}): Configuration {
  return { id: PLAN, spaceId: "space", venueId: "venue", userId: "guest-1", name: PLAN, isPublicPreview: false, revision: 3,
    updatedAt: "2026-11-10T10:00:00.000Z", objects: [], ...extra };
}

/** The planner page's claim and its notice, with the page's gate given. */
function Page({ gate }: { readonly gate: boolean }): ReactElement {
  usePlannerDraftClaim(gate);
  return <PlannerClaimNotice />;
}

async function failedClaimStanding(): Promise<{ readonly rerender: (gate: boolean) => void }> {
  configApi.claimConfig.mockRejectedValueOnce(NO_CONNECTION);
  const view = render(<Page gate />);
  await screen.findByRole("alert");
  expect(configApi.claimConfig).toHaveBeenCalledTimes(1);
  configApi.claimConfig.mockResolvedValue(draft());
  return { rerender: (gate) => { view.rerender(<Page gate={gate} />); } };
}

function pressTryAgain(): void {
  fireEvent.click(within(screen.getByTestId("planner-claim-notice")).getByRole("button", { name: "Try again" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem("omnitwin_my_configs", JSON.stringify([{ configId: PLAN, createdAt: "2026-11-10T10:00:00.000Z",
    claimSecret: "secret-for-draft-1-0123456789abcdef" }]));
  useAuthStore.getState().setUser({ id: "guest-1", email: "", name: "Guest", role: "client", platformRole: "none", venueId: null });
  useEditorStore.setState({ configId: PLAN, isPublicPreview: true, isSaving: false, saveToServer: save });
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().logout();
});

describe("Try again on a plan that did not reach the account", () => {
  it("sends nothing while the page's own gate is shut, and goes once it opens", async () => {
    const page = await failedClaimStanding();
    page.rerender(false);
    pressTryAgain();
    await act(async () => { await Promise.resolve(); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(1);
    // It shows that it is working, not a button that did nothing.
    expect(within(screen.getByTestId("planner-claim-notice")).getByRole("status").textContent).toBe("Adding this layout to your account…");

    page.rerender(true);
    await waitFor(() => { expect(useEditorStore.getState().isPublicPreview).toBe(false); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
  });

  it("waits while a save is in flight, and goes when it is done", async () => {
    await failedClaimStanding();
    act(() => { useEditorStore.setState({ isSaving: true }); });
    pressTryAgain();
    await act(async () => { await Promise.resolve(); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(1);
    expect(within(screen.getByTestId("planner-claim-notice")).getByRole("status").textContent).toBe("Adding this layout to your account…");

    act(() => { useEditorStore.setState({ isSaving: false }); });
    await waitFor(() => { expect(useEditorStore.getState().isPublicPreview).toBe(false); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledWith(true);
  });

  it("asks at once when the page would ask", async () => {
    await failedClaimStanding();
    pressTryAgain();
    await waitFor(() => { expect(useEditorStore.getState().isPublicPreview).toBe(false); });
    expect(configApi.claimConfig).toHaveBeenCalledTimes(2);
  });
});
