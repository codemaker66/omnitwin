import { lazy, useEffect, type ComponentType, type ReactElement, type ReactNode } from "react";
import type { Window as HappyWindow } from "happy-dom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router-dom";
import type { AuthUser } from "../../../stores/auth-store.js";

// Guarded pages request their code while the account check runs, but only the
// guard decides whether they render or fetch. These tests drive the actual
// application route table: a guarded page wired to the wrong preload, or not
// wired at all, fails the load-before-authorization assertions below.
//
// Vitest keeps a mocked module across resetModules(), so each mock exposes its
// component through a getter: every router instance's lazy loader reads it
// once when its import resolves, which records that load for this test.

const probe = vi.hoisted(() => ({
  loaded: [] as string[],
  rendered: [] as string[],
  fetched: [] as string[],
  sessionHint: false,
  /** Keeps the Clerk provider suspended until released. */
  providerReady: Promise.resolve(),
}));

function pageModule(name: string): Record<string, ComponentType> {
  function Page(): ReactElement {
    probe.rendered.push(name);
    useEffect(() => { probe.fetched.push(name); }, []);
    return <h1>{`${name} ready`}</h1>;
  }
  return Object.defineProperty({}, name, {
    enumerable: true,
    get: () => {
      probe.loaded.push(name);
      return Page;
    },
  });
}

function PassThrough({ children }: { readonly children?: ReactNode }): ReactNode {
  return children;
}

// Goal 19 S7: the Diary reads the venue's window for its line about the screens;
// a unit test has no venue settings, so the line says only that no screen is on.
vi.mock("../../../api/operating-settings.js", () => ({
  getOperatingSettings: () => Promise.resolve(null),
  updateOperatingSettings: () => Promise.reject(new Error("not in this test")),
}));

vi.mock("../ClerkRouteProvider.js", () => ({
  get ClerkRouteProvider() {
    probe.loaded.push("ClerkRouteProvider");
    const ready = probe.providerReady;
    const Provided = lazy(async () => {
      await ready;
      return { default: PassThrough };
    });
    return function ClerkRouteProvider({ children }: { readonly children: ReactNode }): ReactElement {
      return <Provided>{children}</Provided>;
    };
  },
}));
// The provider is stubbed above, so the denial screen's "Use another account"
// needs Clerk's hook stubbed with it; everything else stays the real package.
vi.mock("@clerk/react", async (importOriginal) => ({
  ...await importOriginal<typeof import("@clerk/react")>(),
  useClerk: () => ({ signOut: vi.fn() }),
}));
vi.mock("../../../lib/clerk-session-hint.js", () => ({ hasLikelyClerkSession: () => probe.sessionHint }));
// A workspace member's staff pages open under the persistent shell (roadmap
// N2), whose header reads the venue's name and the unread notifications.
// Neither is what these cases cover, so both answer at once.
vi.mock("../../../api/notifications.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/notifications.js")>(),
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
}));
vi.mock("../../../api/spaces.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/spaces.js")>(),
  getVenue: () => Promise.resolve({ id: "venue", name: "Trades Hall" }),
}));
// The planner's route start reads the venue lists as /plan matches (T-685); its
// own tests cover that. These cases are about which chunks load, and in what order.
vi.mock("../../../lib/planner-route-start.js", () => ({ startPlannerRoute: vi.fn() }));
vi.mock("../../../pages/LoginPage.js", () => ({ LoginPage: () => <div>Sign in page</div> }));
// The Day Board's route module wraps the board in the requests provider.
vi.mock("../../../pages/hallkeeper/DayBoardRoute.js", () => pageModule("DayBoardRoute"));
vi.mock("../../../pages/hallkeeper/HallkeeperRoomPlansPage.js", () => pageModule("HallkeeperRoomPlansPage"));
vi.mock("../../../pages/hallkeeper/HallkeeperWalkthroughPage.js", () => pageModule("HallkeeperWalkthroughPage"));
vi.mock("../../../pages/HallkeeperPage.js", () => pageModule("HallkeeperPage"));
vi.mock("../../../pages/diary/DiaryBoardPage.js", () => pageModule("DiaryBoardPage"));
vi.mock("../../../pages/DashboardPage.js", () => pageModule("DashboardPage"));
vi.mock("../../../pages/OpsHandoffPage.js", () => pageModule("OpsHandoffPage"));
vi.mock("../../../pages/EventDayOpsPage.js", () => pageModule("EventDayOpsPage"));
vi.mock("../../../pages/ClientEventPage.js", () => pageModule("ClientEventPage"));
vi.mock("../../../pages/ClientHomePage.js", () => pageModule("ClientHomePage"));
vi.mock("../../../pages/EventArchitectPage.js", () => pageModule("EventArchitectPage"));
vi.mock("../../../pages/TradesHallAssetStatusPage.js", () => pageModule("TradesHallAssetStatusPage"));
vi.mock("../../../pages/CaptureIntakePage.js", () => pageModule("CaptureIntakePage"));
vi.mock("../../../pages/EditorPage.js", () => pageModule("EditorPage"));
vi.mock("../../../pages/PricingPage.js", () => pageModule("PricingPage"));
vi.mock("../../../pages/demo/DemoShowcasePage.js", () => pageModule("DemoShowcasePage"));

type Access = Pick<AuthUser, "role" | "platformRole">;

interface GuardedRoute {
  readonly path: string;
  readonly page: string;
  readonly allowed: Access;
}

interface DeniedRoute extends GuardedRoute {
  /** A signed-in account the guard turns away, and the heading it sees. */
  readonly denied: Access;
  readonly heading: string;
}

const client: Access = { role: "client", platformRole: "none" };
const planner: Access = { role: "planner", platformRole: "none" };
const venueAdmin: Access = { role: "admin", platformRole: "none" };
const staff: Access = { role: "staff", platformRole: "none" };
/** One of Venviewer's own administrators, whatever their venue role. */
const platformAdmin: Access = { role: "staff", platformRole: "admin" };
const DENIED: readonly DeniedRoute[] = [
  { path: "/hallkeeper/today", page: "DayBoardRoute", allowed: { role: "hallkeeper", platformRole: "none" }, denied: client, heading: "Access needed" },
  { path: "/hallkeeper/rooms", page: "HallkeeperRoomPlansPage", allowed: planner, denied: client, heading: "Access needed" },
  // T-616: the fictional workflow walkthrough is Venviewer's own, under /dev.
  // A venue's administrator is a customer, so it turns them away too.
  { path: "/dev/hallkeeper-walkthrough", page: "HallkeeperWalkthroughPage", allowed: platformAdmin, denied: venueAdmin, heading: "Platform access needed" },
  { path: "/hallkeeper/config-1", page: "HallkeeperPage", allowed: { role: "hallkeeper", platformRole: "none" }, denied: client, heading: "Access needed" },
  { path: "/diary", page: "DiaryBoardPage", allowed: { role: "staff", platformRole: "none" }, denied: planner, heading: "Access needed" },
  { path: "/dashboard", page: "DashboardPage", allowed: { role: "manager", platformRole: "none" }, denied: client, heading: "Access needed" },
  { path: "/ops/handoff/pack-1", page: "OpsHandoffPage", allowed: { role: "admin", platformRole: "none" }, denied: client, heading: "Access needed" },
  { path: "/ops/events/event-1", page: "EventDayOpsPage", allowed: { role: "hallkeeper", platformRole: "none" }, denied: planner, heading: "Access needed" },
  { path: "/event-architect", page: "EventArchitectPage", allowed: { role: "staff", platformRole: "none" }, denied: client, heading: "Access needed" },
  { path: "/event-architect/runs/run-1", page: "EventArchitectPage", allowed: { role: "client", platformRole: "admin" }, denied: planner, heading: "Access needed" },
  { path: "/dev/assets/rooms", page: "TradesHallAssetStatusPage", allowed: { role: "admin", platformRole: "admin" }, denied: { role: "admin", platformRole: "none" }, heading: "Platform access needed" },
  { path: "/dev/capture-intake", page: "CaptureIntakePage", allowed: { role: "admin", platformRole: "admin" }, denied: { role: "staff", platformRole: "admin" }, heading: "Access needed" },
  // Decided on 26 September 2026: the internal sales deck is admin-only, and the
  // admins are Venviewer's. The subscription page is too, but its visitors
  // read a plain notice instead of a guard (fix-first item 19): see "the
  // subscription page" below.
  { path: "/demo", page: "DemoShowcasePage", allowed: platformAdmin, denied: venueAdmin, heading: "Platform access needed" },
  // Fix-first 12: the client's own home admits the client's side only.
  { path: "/events", page: "ClientHomePage", allowed: planner, denied: staff, heading: "Access needed" },
];
// Every signed-in account may open its own client event page.
const GUARDED: readonly GuardedRoute[] = [...DENIED, { path: "/events/event-1", page: "ClientEventPage", allowed: client }];

const browserSettings = window.happyDOM.settings as typeof window.happyDOM.settings
  & Pick<HappyWindow["happyDOM"]["settings"], "enableCSSFileLoading" | "handleDisabledFileLoadingAsSuccess">;
const previousCssLoading = browserSettings.enableCSSFileLoading;
const previousDisabledLoading = browserSettings.handleDisabledFileLoadingAsSuccess;

// The real router attaches a font stylesheet with the first cockpit chunk;
// network fonts are unrelated to route admission and must not escape here.
beforeAll(async () => {
  browserSettings.enableCSSFileLoading = false;
  browserSettings.handleDisabledFileLoadingAsSuccess = true;
  // The persistent staff shell's code is asked for with Clerk's and the
  // page's while access is checked, so a browser holds it by the time an
  // account is confirmed. Transform it once here, so the first case does not
  // pay for the whole shell's first compile inside its wait for the page.
  await import("../../dashboard/DashboardLayout.js");
});
afterAll(() => {
  browserSettings.enableCSSFileLoading = previousCssLoading;
  browserSettings.handleDisabledFileLoadingAsSuccess = previousDisabledLoading;
});

type AuthStore = typeof import("../../../stores/auth-store.js").useAuthStore;
let authStore: AuthStore;
let routes: RouteObject[];
let disposeApp: () => void = () => undefined;
const mountedRouters: ReturnType<typeof createMemoryRouter>[] = [];

// Fresh router module per case, so no lazy page is already loaded.
beforeEach(async () => {
  vi.resetModules();
  probe.loaded.length = 0;
  probe.rendered.length = 0;
  probe.fetched.length = 0;
  probe.sessionHint = false;
  probe.providerReady = Promise.resolve();
  const [app, auth] = await Promise.all([import("../../../router.js"), import("../../../stores/auth-store.js")]);
  authStore = auth.useAuthStore;
  routes = app.router.routes;
  disposeApp = () => { app.router.dispose(); };
});

afterEach(() => {
  cleanup();
  for (const memoryRouter of mountedRouters.splice(0)) memoryRouter.dispose();
  disposeApp();
});

function account(access: Access): AuthUser {
  return { id: "actor", name: "Actor", email: "actor@example.test", venueId: "venue", ...access };
}

function show(path: string): ReturnType<typeof createMemoryRouter> {
  const memoryRouter = createMemoryRouter(routes, { initialEntries: [path] });
  mountedRouters.push(memoryRouter);
  render(<RouterProvider router={memoryRouter} />);
  return memoryRouter;
}

describe.each(GUARDED)("guarded route $path", (route) => {
  it("loads the page's code while access is checked, then renders it only once authorized", async () => {
    authStore.setState({ user: null, isAuthenticated: false, isLoading: true, accessStatus: "checking" });
    show(route.path);
    expect(await screen.findByText("Checking access…")).toBeTruthy();
    await vi.waitFor(() => { expect(probe.loaded).toEqual(["ClerkRouteProvider", route.page]); });
    expect(screen.getByText("Checking access…")).toBeTruthy();
    expect(probe.rendered).toEqual([]);
    expect(probe.fetched).toEqual([]);

    act(() => { authStore.getState().setUser(account(route.allowed)); });
    expect(await screen.findByRole("heading", { name: `${route.page} ready` })).toBeTruthy();
    // The page fetches once it is committed. Under the persistent staff shell
    // that commit can come when the shell's code resolves, after this act, so
    // the one fetch is waited for rather than assumed to have run already.
    await vi.waitFor(() => { expect(probe.fetched).toEqual([route.page]); });
    // Preload and render shared one import.
    expect(probe.loaded).toEqual(["ClerkRouteProvider", route.page]);
  });

  it("sends a signed-out visitor to sign in without rendering or fetching the page", async () => {
    authStore.getState().logout();
    const memoryRouter = show(route.path);
    expect(await screen.findByText("Sign in page")).toBeTruthy();
    expect(memoryRouter.state.location.pathname).toBe("/login");
    expect(probe.rendered).toEqual([]);
    expect(probe.fetched).toEqual([]);
  });
});

describe.each(DENIED)("denied route $path", (route) => {
  it("shows a denied account the same state without rendering or fetching the page", async () => {
    authStore.getState().setUser(account(route.denied));
    show(route.path);
    expect((await screen.findByRole("alert")).textContent).toContain(route.heading);
    await vi.waitFor(() => { expect(probe.loaded).toContain(route.page); });
    expect(screen.getByRole("alert").textContent).toContain(route.heading);
    // A refusal is never a dead end: both ways out stand on every guard.
    expect(screen.getByRole("button", { name: "Use another account" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Venviewer" }).getAttribute("href")).toBe("/");
    expect(probe.rendered).toEqual([]);
    expect(probe.fetched).toEqual([]);
  });
});

// Sign-in sends every Venviewer administrator to this address, whatever their
// venue role (getDefaultRoute), so its guard must let them in.
describe("the dashboard for a Venviewer administrator", () => {
  const ADDRESS = "/dashboard?view=onboarding";

  it("opens at the address sign-in sends them to when their venue role is client", async () => {
    authStore.getState().setUser(account({ role: "client", platformRole: "admin" }));
    const memoryRouter = show(ADDRESS);
    expect(await screen.findByRole("heading", { name: "DashboardPage ready" })).toBeTruthy();
    const { pathname, search } = memoryRouter.state.location;
    expect(`${pathname}${search}`).toBe(ADDRESS);
    expect(screen.queryByText("Access needed")).toBeNull();
  });

  // The dashboard refuses a caterer every view, whatever their platform role.
  it.each([
    ["a client who is a Venviewer operator", { role: "client", platformRole: "operator" }],
    ["a caterer who is a Venviewer administrator", { role: "caterer", platformRole: "admin" }],
  ] as const)("still refuses %s, rendering and fetching nothing", async (_who, access) => {
    authStore.getState().setUser(account(access));
    show(ADDRESS);
    expect((await screen.findByRole("alert")).textContent).toContain("Access needed");
    await vi.waitFor(() => { expect(probe.loaded).toContain("DashboardPage"); });
    expect(probe.rendered).toEqual([]);
    expect(probe.fetched).toEqual([]);
  });
});

describe("the subscription page (admin-only until billing exists)", () => {
  const NOTICE = "Venviewer subscriptions are not yet public";

  it("tells a signed-out visitor plainly, on the same address, without loading sign-in or the price list", async () => {
    authStore.setState({ user: null, isAuthenticated: false, isLoading: true, accessStatus: "signed_out" });
    const memoryRouter = show("/pricing");
    expect(await screen.findByRole("heading", { name: NOTICE })).toBeTruthy();
    expect(memoryRouter.state.location.pathname).toBe("/pricing");
    expect(screen.queryByText("Sign in page")).toBeNull();
    // A way forward: a named person, and the venue for anyone who came for it.
    expect(screen.getByRole("link", { name: "Email blake@venviewer.com" }).getAttribute("href"))
      .toBe("mailto:blake@venviewer.com?subject=Venviewer%20for%20our%20venue");
    expect(screen.getByRole("link", { name: "About Venviewer" }).getAttribute("href")).toBe("/platform");
    expect(screen.getByRole("link", { name: "See the rooms and ask about a date" }).getAttribute("href")).toBe("/");
    expect(screen.getByRole("link", { name: "sign in" }).getAttribute("href")).toBe("/login?returnTo=%2Fpricing");
    expect(probe.loaded).not.toContain("ClerkRouteProvider");
    expect(probe.loaded).not.toContain("PricingPage");
    expect(probe.rendered).toEqual([]);
  });

  // A venue's own administrator is who the prices would be sold to.
  it.each([
    ["a venue's staff", staff],
    ["a venue's administrator", venueAdmin],
    ["a venue's administrator who is a Venviewer operator", { role: "admin", platformRole: "operator" }],
  ] as const)("shows %s the same notice, never the price list", async (_who, access) => {
    authStore.getState().setUser(account(access));
    show("/pricing");
    expect(await screen.findByRole("heading", { name: NOTICE })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "sign in" })).toBeNull();
    expect(probe.rendered).toEqual([]);
    expect(probe.fetched).toEqual([]);
  });

  it("checks a likely signed-in browser first, then opens the price list for a Venviewer admin", async () => {
    probe.sessionHint = true;
    authStore.setState({ user: null, isAuthenticated: false, isLoading: true, accessStatus: "checking" });
    show("/pricing");
    expect(await screen.findByText("Checking who is signed in…")).toBeTruthy();
    expect(probe.rendered).toEqual([]);
    act(() => { authStore.getState().setUser(account(platformAdmin)); });
    expect(await screen.findByRole("heading", { name: "PricingPage ready" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: NOTICE })).toBeNull();
  });
});

describe("the walkthrough's old address", () => {
  it("forwards to its admin-only home rather than opening a hallkeeper sheet called \"walkthrough\"", async () => {
    authStore.getState().setUser(account(platformAdmin));
    const memoryRouter = show("/hallkeeper/walkthrough");
    expect(await screen.findByRole("heading", { name: "HallkeeperWalkthroughPage ready" })).toBeTruthy();
    expect(memoryRouter.state.location.pathname).toBe("/dev/hallkeeper-walkthrough");
    expect(probe.loaded).not.toContain("HallkeeperPage");
  });
});

describe("planner route code", () => {
  it("keeps a guest's planner Clerk-free", async () => {
    authStore.setState({ user: null, isAuthenticated: false, isLoading: true, accessStatus: "signed_out" });
    show("/plan");
    expect(await screen.findByRole("heading", { name: "EditorPage ready" })).toBeTruthy();
    expect(probe.loaded).toEqual(["EditorPage"]);
  });

  it("loads a signed-in planner's page before the Clerk provider is ready, provider first", async () => {
    let releaseProvider: () => void = () => undefined;
    probe.providerReady = new Promise((resolve) => { releaseProvider = resolve; });
    probe.sessionHint = true;
    authStore.setState({ user: null, isAuthenticated: false, isLoading: true, accessStatus: "signed_out" });
    show("/plan/config-1");
    await vi.waitFor(() => { expect(probe.loaded).toEqual(["ClerkRouteProvider", "EditorPage"]); });
    expect(probe.rendered).toEqual([]);
    act(() => { releaseProvider(); });
    expect(await screen.findByRole("heading", { name: "EditorPage ready" })).toBeTruthy();
    expect(probe.loaded).toEqual(["ClerkRouteProvider", "EditorPage"]);
  });
});
