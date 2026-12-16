import type { ReactNode } from "react";
import type { Window as HappyWindow } from "happy-dom";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router-dom";
import { USER_ROLES } from "@omnitwin/types";
import { router } from "../../../router.js";
import { useAuthStore } from "../../../stores/auth-store.js";

// ---------------------------------------------------------------------------
// Who the setup sheet's address (/hallkeeper/:configId) admits. The API
// serves a sheet to the venue's floor and to the layout's owner, and the page
// shows a client's side the checks without letting them tick. The planner
// offers "Events Sheet" to everyone, so a client pressing it on their own
// layout met "Access needed" from this route alone. The route now admits the
// client as well; every other role is admitted, or refused, exactly as before.
// The application's own route element is used, so a guard changed anywhere
// else fails here.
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

/** Every role, as the route answered it before and as it answers now. Only
 *  the client changes; the API still decides each sheet. */
const ADMISSION: Record<(typeof USER_ROLES)[number], { readonly before: boolean; readonly now: boolean }> = {
  admin: { before: true, now: true },
  manager: { before: true, now: true },
  staff: { before: true, now: true },
  hallkeeper: { before: true, now: true },
  planner: { before: true, now: true },
  client: { before: false, now: true },
  sales: { before: false, now: false },
  caterer: { before: false, now: false },
};

describe("the setup sheet's address", () => {
  it("names every role there is", () => {
    expect(Object.keys(ADMISSION).sort()).toEqual([...USER_ROLES].sort());
    const gained = Object.entries(ADMISSION).filter(([, row]) => row.now && !row.before).map(([role]) => role);
    const lost = Object.entries(ADMISSION).filter(([, row]) => row.before && !row.now).map(([role]) => role);
    expect(gained).toEqual(["client"]);
    expect(lost).toEqual([]);
  });

  it.each([...USER_ROLES].filter((role) => ADMISSION[role].now))("opens the sheet for %s", async (role) => {
    seed(role);
    const memoryRouter = show(SHEET);
    expect(await screen.findByText("Setup sheet page")).toBeTruthy();
    expect(screen.queryByText("Access needed")).toBeNull();
    // The event the sheet was opened for stays in its address.
    expect(`${memoryRouter.state.location.pathname}${memoryRouter.state.location.search}`).toBe(SHEET);
  });

  it.each([...USER_ROLES].filter((role) => !ADMISSION[role].now))("refuses %s before the sheet mounts", async (role) => {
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
