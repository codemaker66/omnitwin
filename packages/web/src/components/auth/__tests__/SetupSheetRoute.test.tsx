import type { ReactNode } from "react";
import type { Window as HappyWindow } from "happy-dom";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router-dom";
import { USER_ROLES } from "@omnitwin/types";
import { router } from "../../../router.js";
import { useAuthStore } from "../../../stores/auth-store.js";

// ---------------------------------------------------------------------------
// Who the setup sheet's address (/hallkeeper/:configId) admits, role by
// role. The planner offers its Sheet buttons by the same list
// (VerticalToolbox.sheet-event.test.tsx holds that side), so the table here
// and the one there are the same. Whether a client may read their own
// layout's sheet, which the API would serve them, is the owner's decision;
// until then the route refuses them and the planner offers them nothing.
// The application's own route element is used, so a guard changed anywhere
// else fails here; run on the default branch's router, it passes too.
// ---------------------------------------------------------------------------

const { mountSheet } = vi.hoisted(() => ({ mountSheet: vi.fn() }));
vi.mock("../ClerkRouteProvider.js", () => ({
  ClerkRouteProvider: ({ children }: { readonly children: ReactNode }) => children,
}));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../../../pages/HallkeeperPage.js", () => ({
  HallkeeperPage: () => { mountSheet(); return <div>Setup sheet page</div>; },
}));
vi.mock("../../../pages/LoginPage.js", () => ({ LoginPage: () => <div>Sign in page</div> }));

const WANTED = ["/hallkeeper/:configId", "/login"];
function keepWanted(table: readonly RouteObject[]): RouteObject[] {
  return table.flatMap((route): RouteObject[] => {
    if (WANTED.includes(route.path ?? "")) return [route];
    if (route.index === true) return [];
    const children = keepWanted(route.children ?? []);
    return children.length === 0 ? [] : [{ ...route, children }];
  });
}
const routes = keepWanted(router.routes);
const mountedRouters: ReturnType<typeof createMemoryRouter>[] = [];
const SHEET = "/hallkeeper/00000000-0000-4000-8000-000000000001?eventId=00000000-0000-4000-8000-000000000002";
const browserSettings = window.happyDOM.settings as typeof window.happyDOM.settings
  & Pick<HappyWindow["happyDOM"]["settings"], "enableCSSFileLoading" | "handleDisabledFileLoadingAsSuccess">;
const previousCssLoading = browserSettings.enableCSSFileLoading;
const previousDisabledLoading = browserSettings.handleDisabledFileLoadingAsSuccess;

beforeAll(() => {
  browserSettings.enableCSSFileLoading = false;
  browserSettings.handleDisabledFileLoadingAsSuccess = true;
});

afterEach(() => {
  cleanup();
  for (const memoryRouter of mountedRouters.splice(0)) memoryRouter.dispose();
  useAuthStore.getState().logout();
  mountSheet.mockClear();
});

afterAll(() => {
  router.dispose();
  browserSettings.enableCSSFileLoading = previousCssLoading;
  browserSettings.handleDisabledFileLoadingAsSuccess = previousDisabledLoading;
});

function seed(role: string, platformRole: "none" | "admin" = "none"): void {
  useAuthStore.getState().setUser({ id: "actor", name: "Actor", email: "", role, platformRole, venueId: "venue" });
}

function show(path: string): ReturnType<typeof createMemoryRouter> {
  const memoryRouter = createMemoryRouter(routes, { initialEntries: [path] });
  mountedRouters.push(memoryRouter);
  render(<RouterProvider router={memoryRouter} />);
  return memoryRouter;
}

/** Every role, and whether the route admits it. */
const ADMITTED: Record<(typeof USER_ROLES)[number], boolean> = {
  admin: true,
  manager: true,
  staff: true,
  hallkeeper: true,
  planner: true,
  client: false,
  sales: false,
  caterer: false,
};

describe("the setup sheet's address", () => {
  it("names every role there is", () => {
    expect(Object.keys(ADMITTED).sort()).toEqual([...USER_ROLES].sort());
  });

  it.each([...USER_ROLES].filter((role) => ADMITTED[role]))("opens the sheet for %s", async (role) => {
    seed(role);
    const memoryRouter = show(SHEET);
    expect(await screen.findByText("Setup sheet page")).toBeTruthy();
    expect(screen.queryByText("Access needed")).toBeNull();
    // The event the sheet was opened for stays in its address.
    expect(`${memoryRouter.state.location.pathname}${memoryRouter.state.location.search}`).toBe(SHEET);
  });

  it.each([...USER_ROLES].filter((role) => !ADMITTED[role]))("refuses %s before the sheet mounts", async (role) => {
    seed(role);
    show(SHEET);
    expect((await screen.findByRole("alert")).textContent).toContain("Access needed");
    expect(mountSheet).not.toHaveBeenCalled();
  });

  it("keeps a signed-out visitor at sign-in, the sheet's address kept to come back to", async () => {
    useAuthStore.getState().logout();
    const memoryRouter = show(SHEET);
    expect(await screen.findByText("Sign in page")).toBeTruthy();
    expect(memoryRouter.state.location.pathname).toBe("/login");
    expect(mountSheet).not.toHaveBeenCalled();
  });
});
