import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { Suspense, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "../stores/auth-store.js";

const sessionHint = vi.hoisted(() => vi.fn(() => false));
vi.mock("../lib/clerk-session-hint.js", () => ({ hasLikelyClerkSession: sessionHint }));
vi.mock("react-router-dom", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-router-dom")>(),
  createBrowserRouter: vi.fn(() => ({})),
}));
vi.mock("../components/auth/ClerkRouteProvider.js", () => ({
  ClerkRouteProvider: ({ children }: { readonly children: ReactNode }) => <div data-testid="clerk-provider">{children}</div>,
}));
vi.mock("../lib/planner-route-start.js", () => ({ startPlannerRoute: vi.fn() }));
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { startPlannerRoute } from "../lib/planner-route-start.js";
import { PlannerAuthBoundary, PlannerRoute } from "../router.js";

function renderBoundary(): void {
  render(<Suspense fallback={<div>Loading provider</div>}><PlannerAuthBoundary><div>Planner</div></PlannerAuthBoundary></Suspense>);
}

describe("PlannerAuthBoundary", () => {
  beforeEach(() => {
    sessionHint.mockReturnValue(false);
    useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true, error: null, accessStatus: "signed_out", accessEmail: null });
  });
  afterEach(cleanup);

  it("settles the initially loading guest without mounting Clerk", () => {
    renderBoundary();
    expect(screen.getByText("Planner")).toBeTruthy();
    expect(screen.queryByTestId("clerk-provider")).toBeNull();
    expect(useAuthStore.getState().isLoading).toBe(false);
    expect(useAuthStore.getState().user).toBeNull();
  });

  it("leaves a cookie-bearing session loading for Clerk to verify", async () => {
    sessionHint.mockReturnValue(true);
    renderBoundary();
    await waitFor(() => { expect(screen.getByTestId("clerk-provider")).toBeTruthy(); });
    expect(useAuthStore.getState().isLoading).toBe(true);
  });

  it("preserves an already hydrated session even without a cookie hint", async () => {
    useAuthStore.setState({ isAuthenticated: true, isLoading: true });
    renderBoundary();
    await waitFor(() => { expect(screen.getByTestId("clerk-provider")).toBeTruthy(); });
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().isLoading).toBe(true);
  });

  it("keeps Clerk mounted while a hydrated session verifies workspace access", async () => {
    useAuthStore.setState({ isAuthenticated: true, isLoading: true });
    renderBoundary();
    await waitFor(() => { expect(screen.getByTestId("clerk-provider")).toBeTruthy(); });
    act(() => { useAuthStore.getState().beginAccessCheck("presenter@example.test"); });
    expect(screen.getByTestId("clerk-provider")).toBeTruthy();
    expect(useAuthStore.getState().isLoading).toBe(true);
    act(() => { useAuthStore.getState().failAccessCheck("Invitation pending", true); });
    expect(screen.getByTestId("clerk-provider")).toBeTruthy();
  });
});

// T-685: as a planner route matches, its bootstrap's public reads start from
// the address beside the page's code, not after that code has arrived.
describe("PlannerRoute", () => {
  const page = { preload: vi.fn(), preloadAhead: vi.fn(() => Promise.resolve()) };

  function renderRoute(entry: string): void {
    render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          {["/plan", "/plan/:code", "/v/:venueSlug/plan"].map((path) => (
            <Route key={path} path={path} element={
              <Suspense fallback={null}><PlannerRoute page={page}><div>Planner</div></PlannerRoute></Suspense>
            } />
          ))}
        </Routes>
      </MemoryRouter>,
    );
  }

  /** The address that the planner's start was given last. */
  const startedAt = (): unknown => vi.mocked(startPlannerRoute).mock.lastCall?.[0];

  beforeEach(() => {
    vi.mocked(startPlannerRoute).mockClear();
    page.preload.mockClear();
    page.preloadAhead.mockClear();
    sessionHint.mockReturnValue(false);
    useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true, error: null, accessStatus: "signed_out", accessEmail: null });
  });
  afterEach(cleanup);

  it("starts the reads from the address as the route matches, beside the page's code", async () => {
    renderRoute("/plan?space=grand-hall");
    await waitFor(() => { expect(startPlannerRoute).toHaveBeenCalled(); });
    expect(startedAt()).toEqual({ code: undefined, venueSlug: undefined, search: "?space=grand-hall" });
    expect(page.preload).toHaveBeenCalled();
    expect(screen.getByText("Planner")).toBeTruthy();
  });

  // The hall's photographs wait for that (planner-route-start.test.ts).
  it("tells the start when this page's own code is here", async () => {
    let here: () => void = () => undefined;
    page.preloadAhead.mockReturnValueOnce(new Promise((resolve) => { here = resolve; }));
    renderRoute("/plan");
    await waitFor(() => { expect(startPlannerRoute).toHaveBeenCalled(); });
    expect(page.preloadAhead).not.toHaveBeenCalled();
    const told = vi.fn();
    void vi.mocked(startPlannerRoute).mock.lastCall?.[1]().then(told);
    await Promise.resolve();
    expect(page.preloadAhead).toHaveBeenCalledTimes(1);
    expect(told).not.toHaveBeenCalled();
    here();
    await waitFor(() => { expect(told).toHaveBeenCalledTimes(1); });
  });

  it.each([
    ["/plan/k7m2q", { code: "k7m2q", venueSlug: undefined, search: "" }],
    ["/v/city-rooms/plan?space=ballroom", { code: undefined, venueSlug: "city-rooms", search: "?space=ballroom" }],
  ] as const)("gives the start %s's address as it is", async (entry, address) => {
    renderRoute(entry);
    await waitFor(() => { expect(startPlannerRoute).toHaveBeenCalled(); });
    expect(startedAt()).toEqual(address);
  });
});
