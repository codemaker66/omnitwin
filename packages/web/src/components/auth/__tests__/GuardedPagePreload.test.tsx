import { lazy, useEffect, type ComponentType, type ReactElement, type ReactNode } from "react";
import type { Window as HappyWindow } from "happy-dom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router-dom";
import { codeForAddress } from "../../../lib/route-ahead.js";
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
  /** Whether this browser has been to sign-in before (Clerk's cookie). */
  beenToSignIn: false,
  /** How often Clerk's own scripts, for the sign-in form, were asked for. */
  formAsked: 0,
  /** The staff pages whose first questions were asked as their link went down. */
  asked: [] as string[],
  /** Whether Clerk itself is at work behind a public page. */
  clerkBehind: false,
  /** Clerk cannot start there. */
  clerkFails: false,
  /** Keeps the Clerk provider suspended until released. */
  providerReady: Promise.resolve(),
  /** Settles when the browser has drawn what stands on the page. */
  drawn: Promise.resolve(),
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
  requestSignInForm: () => { probe.formAsked += 1; },
  SignInAhead: () => {
    if (probe.clerkFails) throw new Error("Clerk will not start");
    probe.clerkBehind = true;
    return null;
  },
}));
// The provider is stubbed above, so the denial screen's "Use another account"
// needs Clerk's hook stubbed with it; everything else stays the real package.
vi.mock("@clerk/react", async (importOriginal) => ({
  ...await importOriginal<typeof import("@clerk/react")>(),
  useClerk: () => ({ signOut: vi.fn() }),
}));
vi.mock("../../../lib/clerk-session-hint.js", () => ({
  hasLikelyClerkSession: () => probe.sessionHint,
  hasBeenToSignIn: () => probe.beenToSignIn,
}));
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
vi.mock("../../../lib/once-drawn.js", () => ({ onceDrawn: () => probe.drawn }));
vi.mock("../../../lib/staff-questions-ahead.js", () => ({
  askStaffPageAhead: (address: URL) => { probe.asked.push(address.pathname + address.search); },
}));
vi.mock("../../../pages/LoginPage.js", () => ({ LoginPage: () => <div>Sign in page</div> }));
// The Day Board's route module wraps the board in the requests provider.
vi.mock("../../../pages/hallkeeper/DayBoardRoute.js", () => pageModule("DayBoardRoute"));
vi.mock("../../../pages/hallkeeper/HallkeeperRoomPlansPage.js", () => pageModule("HallkeeperRoomPlansPage"));
vi.mock("../../../pages/hallkeeper/HallkeeperGangwaysPage.js", () => pageModule("HallkeeperGangwaysPage"));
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
  // Who sets the room decides on its tight gangways, and the client's side does not.
  { path: "/hallkeeper/gangways/config-1", page: "HallkeeperGangwaysPage", allowed: { role: "hallkeeper", platformRole: "none" }, denied: planner, heading: "Access needed" },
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
  // pay for the whole shell's first compile inside its wait for the page. The
  // public pages that are the real ones here take as long.
  await Promise.all([
    import("../../dashboard/DashboardLayout.js"), import("../../../pages/SubscriptionsNotPublicPage.js"),
    import("../../../pages/RoomsHomePage.js"), import("../../../pages/fresh/FreshPage.js"),
  ]);
}, 60_000);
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
  probe.beenToSignIn = false;
  probe.formAsked = 0;
  probe.asked.length = 0;
  probe.clerkBehind = false;
  probe.clerkFails = false;
  probe.providerReady = Promise.resolve();
  probe.drawn = Promise.resolve();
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
    // Preload and render shared one import. (A second later a staff page asks for
    // the other desks' code as well: "the staff pages' code, once one has finished".)
    expect(probe.loaded.slice(0, 2)).toEqual(["ClerkRouteProvider", route.page]);
    expect(probe.loaded.filter((name) => name === route.page)).toHaveLength(1);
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

// Every page is a chunk of its own, so without a head start the whole download
// falls between the press and the page (lib/route-ahead.ts).
describe("the staff pages' code, once one has finished", () => {
  it.each([
    ["a venue's staff", staff, "/diary", ["DashboardPage", "DayBoardRoute", "HallkeeperPage"]],
    ["a hallkeeper", { role: "hallkeeper", platformRole: "none" }, "/hallkeeper/today", ["DashboardPage", "DiaryBoardPage", "HallkeeperPage"]],
    ["a sales person, whom the hallkeeper pages refuse", { role: "sales", platformRole: "none" }, "/dashboard", ["DiaryBoardPage"]],
  ] as const)("comes for %s: the other pages their role opens, and nothing of them runs or reads", async (_who, access, path, others) => {
    authStore.getState().setUser(account(access));
    show(path);
    const [own] = GUARDED.filter((route) => route.path === path);
    expect(await screen.findByRole("heading", { name: `${own?.page ?? ""} ready` })).toBeTruthy();
    await vi.waitFor(() => {
      expect([...probe.loaded].sort()).toEqual(["ClerkRouteProvider", own?.page, ...others].sort());
    }, { timeout: 10_000 });
    expect(probe.rendered.every((name) => name === own?.page)).toBe(true);
    expect(probe.fetched).toEqual([own?.page]);

    // From then on a page's first questions are asked as its link goes down.
    expect(probe.asked).toEqual([]);
    const link = [...document.querySelectorAll("header a[href]")].find((each) => each.getAttribute("href") !== path);
    link?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(probe.asked).toEqual([link?.getAttribute("href")]);
  });

  // The click that leaves a page ends what that page was bringing, and the shell stays as its pages change. The
  // dashboard's desks are one page to the router: only what follows the question mark is another.
  it.each([
    ["from one staff page to the next", "/diary", "/hallkeeper/today", ["DiaryBoardPage", "DayBoardRoute"]],
    ["from one desk of the dashboard to another", "/dashboard?view=enquiries", "/dashboard?view=rota", ["DashboardPage"]],
  ])("goes on coming under the shell after a move %s", async (_move, from, to, opened) => {
    authStore.getState().setUser(account(staff));
    const memoryRouter = show(from);
    expect(await screen.findByRole("heading", { name: `${opened[0] ?? ""} ready` })).toBeTruthy();
    // The header's desks are buttons that name their address.
    const control = document.querySelector(`header a[href="${to}"], header [data-opens="${to}"]`);
    if (control === null) throw new Error(`The header has nothing that opens ${to}`);
    // At once, before anything has been brought for another page.
    fireEvent.click(control, { button: 0 });
    expect(await screen.findByRole("heading", { name: `${opened.at(-1) ?? ""} ready` })).toBeTruthy();
    expect(memoryRouter.state.location.pathname + memoryRouter.state.location.search).toBe(to);
    await vi.waitFor(() => {
      expect([...probe.loaded].sort()).toEqual(["ClerkRouteProvider", "DashboardPage", "DayBoardRoute", "DiaryBoardPage", "HallkeeperPage"]);
    }, { timeout: 10_000 });
    expect(probe.fetched).toEqual(opened);
  });
});

describe("the public pages' code, once one has finished", () => {
  // A phone gives no sign before it presses, so this is its only head start.
  it.each([["the front door", "/"], ["the about page", "/fresh"]])("%s has sign-in's code by it, and has not opened it", async (_page, path) => {
    authStore.getState().logout();
    show(path);
    await screen.findByRole("heading", { level: 1 }, { timeout: 15_000 });
    await vi.waitFor(() => { expect(probe.loaded).toEqual(["ClerkRouteProvider"]); }, { timeout: 10_000 });
    expect(probe.rendered).toEqual([]);
    expect(probe.fetched).toEqual([]);
  });

  // The form's scripts come from Clerk's own host, and most visitors never sign in.
  it.each([["the front door", "/"], ["the about page", "/fresh"]])(
    "%s has nothing to do with Clerk for a browser that has never been to sign-in, and gets it ready for one that has", async (_page, path) => {
      authStore.getState().logout();
      show(path);
      await vi.waitFor(() => { expect(probe.loaded).toEqual(["ClerkRouteProvider"]); }, { timeout: 15_000 });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
      expect(probe.formAsked).toBe(0);
      expect(probe.clerkBehind).toBe(false);
      cleanup();
      probe.beenToSignIn = true;
      show(path);
      await vi.waitFor(() => { expect(probe.clerkBehind).toBe(true); }, { timeout: 15_000 });
    });

  it("keeps the page when Clerk cannot start behind it", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    authStore.getState().logout();
    probe.beenToSignIn = true;
    probe.clerkFails = true;
    show("/");
    await vi.waitFor(() => { expect(quiet).toHaveBeenCalled(); }, { timeout: 15_000 });
    expect(screen.getByRole("heading", { level: 1, name: "Grand Hall" })).toBeTruthy();
    quiet.mockRestore();
  });
});

describe("reaching for a link", () => {
  function press(html: string): void {
    const holder = document.createElement("div");
    holder.innerHTML = html;
    document.body.append(holder);
    holder.firstElementChild?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch", button: 0 }));
    holder.remove();
  }

  it.each([
    ["the header's Diary", '<a href="/diary">Diary</a>', "DiaryBoardPage"],
    ["the header's Hallkeeper", '<a href="/hallkeeper/today">Hallkeeper</a>', "DayBoardRoute"],
    // Its address is forwarded to the Day Board, whose code is what it needs.
    ["the way back from Room plans", '<a href="/hallkeeper">Back to the working day</a>', "DayBoardRoute"],
    ["a desk in the header's menu", '<button type="button" data-opens="/dashboard?view=proposals">Proposals</button>', "DashboardPage"],
    ["a sheet on the Day Board", '<a href="/hallkeeper/plan-1?eventId=event-1">Setup sheet</a>', "HallkeeperPage"],
  ])("%s: asks for its page's code and sign-in's before the press is over, and opens nothing", async (_what, html, page) => {
    authStore.getState().logout();
    show("/pricing");
    await screen.findByRole("heading", { name: "Venviewer subscriptions are not yet public" });
    expect(probe.loaded).toEqual([]);
    press(html);
    // The two are read here for the first time, which can take a slow machine most of Vitest's own second.
    await vi.waitFor(() => { expect(probe.loaded).toEqual(["ClerkRouteProvider", page]); }, { timeout: 5_000 });
    expect(probe.rendered).toEqual([]);
  });

  it("asks Clerk for the sign-in form ahead of the press only in a browser that has been to sign-in", async () => {
    // One after another: of two imports of one stand-in at the same moment, Vitest gives the second the real module,
    // and the form would be asked for where nothing here counts it.
    const reachForLogIn = async (pressed: boolean): Promise<number> => {
      for (const code of codeForAddress(routes, "/login")) await code.preloadAhead(pressed);
      return probe.formAsked;
    };
    expect(await reachForLogIn(false)).toBe(0);
    expect(await reachForLogIn(true)).toBe(1);
    probe.beenToSignIn = true;
    expect(await reachForLogIn(false)).toBe(2);
  });

  it("asks Clerk for the sign-in form as Log in goes down", async () => {
    authStore.getState().logout();
    show("/pricing");
    await screen.findByRole("heading", { name: "Venviewer subscriptions are not yet public" });
    const link = document.createElement("a");
    link.href = "/login";
    document.body.append(link);
    link.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    await vi.waitFor(() => { expect(probe.loaded).toEqual(["ClerkRouteProvider"]); });
    link.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse", button: 0 }));
    await vi.waitFor(() => { expect(probe.formAsked).toBe(1); });
    link.remove();
  });

  it("leaves the planner's own Plan links alone", async () => {
    show("/pricing");
    await screen.findByRole("heading", { name: "Venviewer subscriptions are not yet public" });
    press('<a href="/plan?space=grand-hall">Plan an event</a>');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(probe.loaded).toEqual([]);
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

  // Running it takes a phone half a second. A curtain that is not drawn by then stays away for as long.
  it("runs the planner's code only once the arrival curtain has been drawn", async () => {
    let drawn: () => void = () => undefined;
    probe.drawn = new Promise((resolve) => { drawn = resolve; });
    authStore.setState({ user: null, isAuthenticated: false, isLoading: true, accessStatus: "signed_out" });
    show("/plan");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(probe.loaded).toEqual([]);
    act(() => { drawn(); });
    expect(await screen.findByRole("heading", { name: "EditorPage ready" })).toBeTruthy();
  });

  // The site's host sends side by side what it is asked for together: 1.2 MB of code kept the picture back.
  it("asks for the planner's code behind the picture that the page opened on", async () => {
    let over: () => void = () => undefined;
    const wait = new Promise<void>((resolve) => { over = resolve; });
    Object.defineProperty(window, "__vvPlannerPicture", { configurable: true, value: { over: false, wait } });
    try {
      authStore.setState({ user: null, isAuthenticated: false, isLoading: true, accessStatus: "signed_out" });
      show("/plan");
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
      expect(probe.loaded).toEqual([]);
      act(() => { over(); });
      expect(await screen.findByRole("heading", { name: "EditorPage ready" })).toBeTruthy();
    } finally {
      Reflect.deleteProperty(window, "__vvPlannerPicture");
    }
  });

  // Safari draws nothing new while a stylesheet in the head is on its way.
  it("asks for the planner's letters from the end of the page, where they hold nothing back", async () => {
    document.querySelectorAll('link[rel="stylesheet"]').forEach((link) => { link.remove(); });
    authStore.setState({ user: null, isAuthenticated: false, isLoading: true, accessStatus: "signed_out" });
    show("/plan");
    expect(await screen.findByRole("heading", { name: "EditorPage ready" })).toBeTruthy();
    const stylesheets = [...document.querySelectorAll('link[rel="stylesheet"]')];
    expect(stylesheets.map((link) => link.parentElement)).toEqual([document.body]);
    expect(document.body.lastElementChild).toBe(stylesheets[0]);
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
