import { cleanup, render, screen } from "@testing-library/react";
import { Suspense, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// T-685: the planner's route start is optional code. In a production build,
// Vite's preload helper fires vite:preloadError before a failed import
// rejects. The stale-chunk listener router.tsx installs must not reload the
// arriving planner for that half-kilobyte chunk, nor spend the tab's one
// stale-chunk reload on it.
const chunkFailure = vi.hoisted(() => new TypeError("Failed to fetch dynamically imported module: https://venviewer.com/assets/planner-route-start-x1.js"));
vi.mock("../lib/clerk-session-hint.js", () => ({ hasLikelyClerkSession: () => false }));
vi.mock("react-router-dom", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-router-dom")>(),
  createBrowserRouter: vi.fn(() => ({})),
}));
vi.mock("../components/auth/ClerkRouteProvider.js", () => ({
  ClerkRouteProvider: ({ children }: { readonly children: ReactNode }) => <>{children}</>,
}));
// The chunk that will not load, as Vite's preload helper reports it: its
// event first, then the import rejects.
vi.mock("../lib/planner-route-start.js", () => {
  window.dispatchEvent(Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload: chunkFailure }));
  throw chunkFailure;
});
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { CHUNK_RELOAD_GUARD_KEY, stalePage } from "../route-error-boundary.js";
import { PlannerRoute } from "../router.js";
import { useAuthStore } from "../stores/auth-store.js";

describe("PlannerRoute's start chunk is optional code", () => {
  const page = { preload: vi.fn(), preloadAhead: () => Promise.resolve() };

  beforeEach(() => {
    window.sessionStorage.clear();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    // The app's own server answers, so a reload would be served: only
    // loadOptional stands between this failure and a reload.
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(null, { status: 200 }))));
    useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true, error: null, accessStatus: "signed_out", accessEmail: null });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("neither reloads the arriving planner nor claims the tab's one stale-chunk reload when its chunk will not load", async () => {
    const reload = vi.spyOn(stalePage, "reload").mockImplementation(() => undefined);
    const failures = vi.fn();
    window.addEventListener("vite:preloadError", failures);
    try {
      render(
        <MemoryRouter initialEntries={["/plan?space=grand-hall"]}>
          <Routes>
            <Route path="/plan" element={
              <Suspense fallback={null}><PlannerRoute page={page}><div>Planner</div></PlannerRoute></Suspense>
            } />
          </Routes>
        </MemoryRouter>,
      );
      expect(screen.getByText("Planner")).toBeTruthy();
      // The chunk's failure was reported as Vite reports it...
      await vi.waitFor(() => { expect(failures).toHaveBeenCalledTimes(1); });
      // ...and given time to ask the server and reload, had the listener taken it.
      await new Promise((resolve) => { setTimeout(resolve, 200); });
      expect(reload).not.toHaveBeenCalled();
      expect(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)).toBeNull();
      expect(screen.getByText("Planner")).toBeTruthy();
    } finally {
      window.removeEventListener("vite:preloadError", failures);
    }
  });
});
