import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ClerkAuthBridge } from "../ClerkAuthBridge.js";
import { WorkspaceAccessGate } from "../WorkspaceAccessGate.js";
import { PlannerArrivalShell } from "../../editor/PlannerArrivalShell.js";
import { clearRememberedArrivalRoomsForTests } from "../../shared/arrival-media.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { usePlannerArrivalStore } from "../../../stores/planner-arrival-store.js";
import { ApiError } from "../../../api/client.js";
import type { AuthSessionUser } from "../../../api/auth.js";

// The same sign-in stand-ins as WorkspaceAccess.test.tsx.
const mocks = vi.hoisted(() => ({
  getCurrentAuthUser: vi.fn<() => Promise<AuthSessionUser>>(),
  getToken: vi.fn<() => Promise<string | null>>(),
  signOut: vi.fn<() => Promise<void>>(),
  openUserProfile: vi.fn<() => void>(),
  submitGuestEnquiry: vi.fn<(input: unknown) => Promise<unknown>>(),
  clerk: { status: "ready" as "loading" | "ready" | "degraded" | "error" },
  identity: { isLoaded: true, isSignedIn: true,
    user: { id: "clerk_elaine", primaryEmailAddress: { emailAddress: "elaine@example.test", verification: { status: "verified" as "verified" | "unverified" } },
      publicMetadata: { role: "admin", platformRole: "admin", venueId: "untrusted" } } },
}));

vi.mock("@clerk/react", () => ({
  useUser: () => mocks.identity,
  useAuth: () => ({ getToken: mocks.getToken }),
  useClerk: () => ({ signOut: mocks.signOut, openUserProfile: mocks.openUserProfile, status: mocks.clerk.status }),
}));
vi.mock("../../../api/auth.js", () => ({ getCurrentAuthUser: mocks.getCurrentAuthUser }));
vi.mock("../../../api/configurations.js", () => ({ submitGuestEnquiry: mocks.submitGuestEnquiry }));

const venueAdmin: AuthSessionUser = { id: "db-user", email: "elaine@example.test", name: "Elaine",
  role: "admin", platformRole: "none", venueId: "trades-hall" };

/**
 * A signed-in visitor opening /plan, with the router shell on the root as production mounts it. Without the
 * bridge, the card shows whatever access state the store already holds, as on a return with Back or Forward.
 */
function openPlanner(bridge = true): void {
  render(
    <MemoryRouter initialEntries={["/plan"]}>
      <Routes>
        <Route element={<PlannerArrivalShell />}>
          <Route path="/plan" element={<>{bridge && <ClerkAuthBridge />}<WorkspaceAccessGate><div>Planner</div></WorkspaceAccessGate></>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.clerk.status = "ready";
  mocks.identity.isLoaded = true;
  mocks.identity.isSignedIn = true;
  useAuthStore.getState().logout();
  useAuthStore.setState({ accessRetry: 0 });
  mocks.getToken.mockResolvedValue("test-token");
  usePlannerArrivalStore.getState().reset();
  clearRememberedArrivalRoomsForTests();
});

afterEach(() => {
  cleanup();
  usePlannerArrivalStore.getState().reset();
  clearRememberedArrivalRoomsForTests();
});

function expectUncovered(): void {
  expect(usePlannerArrivalStore.getState().phase).not.toBe("covering");
  expect(screen.queryByTestId("planner-threshold")).toBeNull();
}

describe("the access card on a planner path", () => {
  it("is not hidden under the arrival curtain while access is pending", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(403, "Invitation required", "INVITATION_REQUIRED"));
    openPlanner();
    expect(await screen.findByRole("heading", { name: "Venue access pending" })).toBeTruthy();
    expectUncovered();
    expect(screen.getByRole("button", { name: "Request access" })).toBeTruthy();
  });

  it("is not hidden under the arrival curtain when access could not be checked", async () => {
    mocks.getCurrentAuthUser.mockRejectedValueOnce(new ApiError(503, "Unavailable", "SERVICE_UNAVAILABLE"));
    openPlanner();
    expect(await screen.findByRole("heading", { name: "Connection unavailable" })).toBeTruthy();
    expectUncovered();
    expect(screen.getByRole("button", { name: "Check my access" })).toBeTruthy();
  });

  it("is not hidden under the arrival curtain when the visitor comes back to a pending card", () => {
    // Access is already known to be pending, so the card shows in the very first render, before the router
    // shell begins the arrival: the card's lift must still answer the curtain that comes after it.
    useAuthStore.setState({ accessStatus: "pending", accessEmail: "elaine@example.test" });
    openPlanner(false);
    expect(screen.getByRole("heading", { name: "Venue access pending" })).toBeTruthy();
    expectUncovered();
  });

  it("keeps the curtain while access is still being checked, and hands it on when access is granted", async () => {
    let grant!: (user: AuthSessionUser) => void;
    mocks.getCurrentAuthUser.mockReturnValueOnce(new Promise<AuthSessionUser>((resolve) => { grant = resolve; }));
    openPlanner();
    expect(usePlannerArrivalStore.getState().phase).toBe("covering");
    expect(screen.getByTestId("planner-threshold")).toBeTruthy();
    await act(async () => { grant(venueAdmin); await Promise.resolve(); });
    expect(await screen.findByText("Planner")).toBeTruthy();
    // The planner, not the access card, now owns the arrival: the same curtain is still covering.
    expect(usePlannerArrivalStore.getState().phase).toBe("covering");
  });
});
