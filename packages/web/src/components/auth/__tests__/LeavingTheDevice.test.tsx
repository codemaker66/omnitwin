import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { DashboardLayout, forgetKnownVenueNames } from "../../dashboard/DashboardLayout.js";
import { ClerkRouteProvider } from "../ClerkRouteProvider.js";
import { ProtectedRoute } from "../ProtectedRoute.js";
import { WorkspaceAccessGate } from "../WorkspaceAccessGate.js";
import { ClientHomePage } from "../../../pages/ClientHomePage.js";
import { letPageGo, pageLetGo } from "../../../lib/page-leave.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { SIGN_OUT_UNFINISHED, SIGN_OUT_WAIT_MS, signOutHere } from "../leave-device.js";
import type { PushBrowser, PushSubscriptionLike } from "../../../lib/push-worker.js";

// ---------------------------------------------------------------------------
// Every way a signed-in person leaves a shared device forgets that device's
// alerts first: the staff header's Sign Out, a refusal's "Use another
// account" inside the staff shell and outside it, the access card's, and the
// client home's own Sign out.
// Left subscribed, the desk would go on showing the next person alerts meant
// for the last (a request landed for them, a reply to their request).
//
// Only the sign-in SDK, the network and the browser's push surface are stood
// in. The stand-in browser holds one subscription, so each case sees the real
// order: the server is asked to forget this device, the browser drops its
// subscription, and only then does the account sign out.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  /** What happened, in the order it happened. */
  order: [] as string[],
  /** The provider's request that ends every session of this browser. Answered
   *  "never sent" when there was no connection: its script then says nothing. */
  endSessions: vi.fn<() => Promise<"never sent" | undefined>>(),
  /** Where a full page load takes the page. */
  goesTo: vi.fn<(address: string) => void>(),
  /** The API's answer about whoever is signed in. */
  checkAccess: vi.fn<() => Promise<AuthUser>>(),
  removePushSubscription: vi.fn<(endpoint: string) => Promise<void>>(),
  venue: vi.fn(),
  unreadCount: vi.fn(),
  clientHome: vi.fn(),
  /** The browser this case runs on. */
  device: { current: null as PushBrowser | null },
}));

// The provider's script, as far as a sign-out goes, as its public source has it
// (clerk-js 6.50.6). Its own `signOut` empties its user and tells the page
// before it asks, and puts nothing back when the request fails; from then on
// `useUser` answers "not loaded". `client.removeSessions` is the request alone:
// it leaves the user as it is, before and after, and without a connection it
// resolves like any other, with the sessions still listed.
// `setActive({ session: null })` lets go of the user and asks nobody.
const provider = vi.hoisted(() => {
  interface Person { readonly id: string; readonly primaryEmailAddress: { readonly emailAddress: string; readonly verification: { readonly status: string } } }
  const ida: Person = { id: "clerk_ida", primaryEmailAddress: { emailAddress: "ida@example.test", verification: { status: "verified" } } };
  const held: { user: Person | null | undefined; sessions: string[] } = { user: ida, sessions: [] };
  const listeners = new Set<() => void>();
  const say = (user: Person | null | undefined): void => { held.user = user; for (const listener of [...listeners]) listener(); };
  const client = {
    get signedInSessions(): readonly string[] { return held.sessions; },
    removeSessions: async (): Promise<void> => { if (await mocks.endSessions() !== "never sent") held.sessions = []; },
  };
  return {
    signedIn: (): void => { held.sessions = ["session_ida"]; say(ida); },
    subscribe: (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    user: () => held.user,
    getToken: (): Promise<string | null> => Promise.resolve(held.user === null || held.user === undefined ? null : "token-for-ida"),
    clerk: {
      status: "ready", client, openUserProfile: () => undefined,
      get user() { return held.user; },
      signOut: async (options?: { readonly redirectUrl?: string }): Promise<void> => {
        if (held.sessions.length === 0) return;
        say(undefined);
        await client.removeSessions();
        mocks.goesTo(options?.redirectUrl ?? "/");
      },
      setActive: (): Promise<void> => { say(null); return Promise.resolve(); },
    },
  };
});

vi.mock("@clerk/react", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    ClerkProvider: ({ children }: { readonly children: ReactNode }): ReactNode => children,
    useClerk: () => provider.clerk,
    useAuth: () => ({ getToken: provider.getToken }),
    useUser: () => {
      const user = useSyncExternalStore(provider.subscribe, provider.user);
      if (user === undefined) return { isLoaded: false, isSignedIn: undefined, user: undefined };
      return user === null ? { isLoaded: true, isSignedIn: false, user } : { isLoaded: true, isSignedIn: true, user };
    },
  };
});
vi.mock("../../../api/auth.js", () => ({ getCurrentAuthUser: mocks.checkAccess }));
vi.mock("../../../api/push.js", () => ({
  removePushSubscription: mocks.removePushSubscription,
  getVapidPublicKey: vi.fn(), savePushSubscription: vi.fn(), listMyPushSubscriptions: vi.fn(),
}));
vi.mock("../../../lib/push-worker.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/push-worker.js")>();
  return {
    ...actual,
    browserPush: (): PushBrowser => {
      if (mocks.device.current === null) throw new Error("This case set no browser");
      return mocks.device.current;
    },
  };
});
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.venue }));
vi.mock("../../../api/notifications.js", () => ({ getUnreadNotificationCount: mocks.unreadCount }));
vi.mock("../../../api/client-home.js", () => ({ getClientHome: mocks.clientHome }));
vi.mock("../../../api/event-invitations.js", () => ({ takeUpEventInvitations: () => Promise.resolve({ takenUp: 0, worksForAVenue: false }) }));
vi.mock("../../../lib/requests-live.js", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/requests-live.js")>("../../../lib/requests-live.js");
  return { listensForFloorRequests: actual.listensForFloorRequests, subscribeRequestsLive: () => () => undefined };
});
vi.mock("../../../lib/e2e-auth-bypass.js", () => ({ isE2EAuthBypassEnabled: () => false }));
vi.mock("../../shared/ToastContainer.js", () => ({ ToastContainer: () => null }));
vi.mock("../../dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));

const ENDPOINT = "https://push.example.test/desk-1";
const SERVER_FORGETS = `the server forgets ${ENDPOINT}`;
const BROWSER_DROPS = "the browser drops its subscription";
const SIGNS_OUT = "the account signs out";

/** A desk where alerts were switched on. */
function deskWithAlertsOn(): PushBrowser {
  const subscription: PushSubscriptionLike = {
    endpoint: ENDPOINT,
    toJSON: () => ({ endpoint: ENDPOINT }),
    unsubscribe: () => { mocks.order.push(BROWSER_DROPS); return Promise.resolve(true); },
  };
  return {
    serviceWorker: {
      register: () => Promise.resolve(undefined),
      ready: Promise.resolve({ pushManager: {
        getSubscription: () => Promise.resolve(subscription),
        subscribe: () => Promise.resolve(subscription),
      } }),
    },
    pushSupported: true,
    permission: () => "granted",
    requestPermission: () => Promise.resolve("granted"),
    userAgent: "Test/1.0",
  };
}

/** A browser with no push at all: there is nothing to forget. */
function browserWithoutPush(): PushBrowser {
  return { serviceWorker: undefined, pushSupported: false, permission: () => "denied",
    requestPermission: () => Promise.resolve("denied"), userAgent: "Test/1.0" };
}

const admin: AuthUser = {
  id: "admin-1", name: "Ida Larkspur", email: "ida@example.test",
  role: "admin", platformRole: "none", venueId: "venue-a",
};

// A refusal's "Use another account" is a lazy chunk; until it arrives the
// screen shows a disabled, busy stand-in. Load it before any case and find
// the real button by `busy: false`.
beforeAll(async () => { await import("../ClerkExitButton.js"); });
function findRefusalExit(): Promise<HTMLElement> {
  return screen.findByRole("button", { name: "Use another account", busy: false });
}

/** The access card, as the bridge leaves it once a check has an answer. */
function showAccessCard(accessStatus: "checking" | "pending" | "error"): void {
  useAuthStore.setState({
    user: null, isAuthenticated: false, isLoading: accessStatus === "checking", accessStatus,
    error: accessStatus === "error" ? "We could not confirm your venue access." : null,
    accessEmail: "ida@example.test", accessIdentity: "clerk_ida",
  });
  render(<WorkspaceAccessGate><h1>Venue operations</h1></WorkspaceAccessGate>);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.endSessions.mockReset();
  mocks.order.length = 0;
  mocks.device.current = deskWithAlertsOn();
  mocks.removePushSubscription.mockImplementation((endpoint) => { mocks.order.push(`the server forgets ${endpoint}`); return Promise.resolve(); });
  mocks.endSessions.mockImplementation(() => { mocks.order.push(SIGNS_OUT); return Promise.resolve(undefined); });
  provider.signedIn();
  // The page is left through location.assign, which jsdom does not carry out.
  vi.stubGlobal("location", { href: "http://localhost/", origin: "http://localhost", pathname: "/", search: "", hash: "", assign: mocks.goesTo });
  mocks.venue.mockResolvedValue({ name: "Trades Hall" });
  mocks.unreadCount.mockResolvedValue(0);
  forgetKnownVenueNames();
  useAuthStore.getState().setUser(admin);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); useAuthStore.getState().logout(); letPageGo(false); });

describe("leaving a shared device forgets its alerts before the account signs out", () => {
  it("from the staff header's Sign Out", async () => {
    render(<MemoryRouter initialEntries={["/dashboard?view=inventory"]}><DashboardLayout activeView="inventory">
      <h1>Inventory</h1>
    </DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Account: Ida Larkspur" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
    await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledWith("/"); });
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
  });

  it("takes one press of the staff header's Sign Out while the device is being forgotten", async () => {
    let forgotten: (() => void) | undefined;
    mocks.removePushSubscription.mockImplementation((endpoint) => {
      mocks.order.push(`the server forgets ${endpoint}`);
      return new Promise<void>((resolve) => { forgotten = resolve; });
    });
    render(<MemoryRouter initialEntries={["/dashboard?view=inventory"]}><DashboardLayout activeView="inventory">
      <h1>Inventory</h1>
    </DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Account: Ida Larkspur" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    const working = await screen.findByRole("button", { name: "Signing out…" });
    // Said to be busy, and still in reach of the keyboard that pressed it.
    expect(working.getAttribute("aria-disabled")).toBe("true");
    expect(working.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(working);
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS]); });
    forgotten?.();
    await waitFor(() => { expect(mocks.endSessions).toHaveBeenCalledOnce(); });
    expect(mocks.removePushSubscription).toHaveBeenCalledOnce();
    expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]);
  });

  it("from a refusal's Use another account inside the staff shell", async () => {
    render(<MemoryRouter initialEntries={["/dashboard?view=inventory"]}><DashboardLayout activeView="inventory">
      <ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Hallkeeper page</h1></ProtectedRoute>
    </DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    fireEvent.click(await findRefusalExit());
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
    await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledWith("/login"); });
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
  });

  it("from a refusal's Use another account outside the staff shell", async () => {
    render(<MemoryRouter initialEntries={["/hallkeeper/config-1"]}>
      <ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Sheet</h1></ProtectedRoute>
    </MemoryRouter>);
    fireEvent.click(await findRefusalExit());
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
    await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledWith("/login"); });
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
  });

  it("from the client home's own Sign out", async () => {
    // A client signs out at a desk a staff session left subscribed.
    useAuthStore.getState().setUser({ ...admin, id: "client-1", name: "Struan Bell", role: "client", venueId: null });
    mocks.clientHome.mockResolvedValue({ events: [], plans: [], planTotal: 0 });
    render(<MemoryRouter initialEntries={["/events"]}><ClientHomePage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
    await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledWith("/login"); });
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
  });

  it.each(["checking", "pending", "error"] as const)("from the access card's Use another account while access is %s", async (accessStatus) => {
    showAccessCard(accessStatus);
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
    await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledWith("/login"); });
  });

  it("holds the refusal's sign-out until the device is forgotten, and takes one press for it", async () => {
    let forgotten: (() => void) | undefined;
    mocks.removePushSubscription.mockImplementation((endpoint) => {
      mocks.order.push(`the server forgets ${endpoint}`);
      return new Promise<void>((resolve) => { forgotten = resolve; });
    });
    render(<MemoryRouter initialEntries={["/hallkeeper/config-1"]}>
      <ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Sheet</h1></ProtectedRoute>
    </MemoryRouter>);
    fireEvent.click(await findRefusalExit());
    const working = await screen.findByRole("button", { name: "Signing out…" });
    expect(working.getAttribute("aria-busy")).toBe("true");
    expect(working.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(working);
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS]); });
    // Still signed in: the request that forgets the device carries this person's token.
    expect(mocks.endSessions).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user).toEqual(admin);
    forgotten?.();
    await waitFor(() => { expect(mocks.endSessions).toHaveBeenCalledOnce(); });
    expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]);
  });

  it("holds the access card's sign-out the same way, with the page already let go", async () => {
    let forgotten: (() => void) | undefined;
    mocks.removePushSubscription.mockImplementation((endpoint) => {
      mocks.order.push(`the server forgets ${endpoint}`);
      return new Promise<void>((resolve) => { forgotten = resolve; });
    });
    showAccessCard("error");
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    const working = screen.getByRole("button", { name: "Signing out…" });
    expect(working.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(working);
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS]); });
    expect(mocks.endSessions).not.toHaveBeenCalled();
    forgotten?.();
    await waitFor(() => { expect(mocks.endSessions).toHaveBeenCalledOnce(); });
    expect(mocks.removePushSubscription).toHaveBeenCalledOnce();
  });

  it("signs nobody out when another sign-in takes the tab while the device is being forgotten, and offers the way out again", async () => {
    let forgotten: (() => void) | undefined;
    mocks.removePushSubscription.mockImplementation((endpoint) => {
      mocks.order.push(`the server forgets ${endpoint}`);
      return new Promise<void>((resolve) => { forgotten = resolve; });
    });
    showAccessCard("error");
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS]); });
    expect(pageLetGo()).toBe(true);
    // Another sign-in reaches this tab (from another tab of the same browser) before the earlier one is gone.
    act(() => {
      useAuthStore.getState().beginAccessCheck("finlay@example.test", "clerk_finlay");
      useAuthStore.getState().failAccessCheck("Your account is ready. Venue access is waiting for an invitation.", true);
    });
    await act(async () => { forgotten?.(); await Promise.resolve(); });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Use another account" }).getAttribute("aria-disabled")).toBe("false");
    });
    expect(mocks.endSessions).not.toHaveBeenCalled();
    expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS]);
    // The page holds again for whatever it holds.
    expect(pageLetGo()).toBe(false);
  });

  it("signs out at once where the browser has no push to forget", async () => {
    mocks.device.current = browserWithoutPush();
    showAccessCard("pending");
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    expect(mocks.endSessions).toHaveBeenCalledOnce();
    await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledWith("/login"); });
    expect(mocks.removePushSubscription).not.toHaveBeenCalled();

    cleanup();
    mocks.endSessions.mockClear();
    mocks.goesTo.mockClear();
    provider.signedIn();
    useAuthStore.getState().setUser(admin);
    render(<MemoryRouter initialEntries={["/hallkeeper/config-1"]}>
      <ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Sheet</h1></ProtectedRoute>
    </MemoryRouter>);
    fireEvent.click(await findRefusalExit());
    expect(mocks.endSessions).toHaveBeenCalledOnce();
    await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledWith("/login"); });
    expect(mocks.removePushSubscription).not.toHaveBeenCalled();
  });

  it("still signs out when the server cannot be asked and the browser will not unsubscribe", async () => {
    mocks.removePushSubscription.mockImplementation(() => Promise.reject(new Error("offline")));
    const desk = deskWithAlertsOn();
    mocks.device.current = { ...desk, serviceWorker: { register: () => Promise.resolve(undefined),
      ready: Promise.resolve({ pushManager: {
        getSubscription: () => Promise.resolve({ endpoint: ENDPOINT, toJSON: () => ({ endpoint: ENDPOINT }), unsubscribe: () => Promise.reject(new Error("refused")) }),
        subscribe: () => Promise.reject(new Error("unused")),
      } }) } };
    showAccessCard("error");
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledWith("/login"); });
    expect(mocks.removePushSubscription).toHaveBeenCalledWith(ENDPOINT);
  });
});

// The provider refuses the sign-out, never answers (an outage), or was never
// asked (no connection). The session is still there, so the page must not behave
// as if the person had gone: it says so, where they pressed, and offers the way
// out again. Forgotten on the page first, they were sent to the sign-in page and
// let straight back in, with nothing said.
//
// The ways out stand on the page as the router draws it, with the real bridge
// and the access card round them: a script that lets go of its user before it
// asks turns that page into "Checking access…", and takes the button, and
// whatever would have said that it failed, with it.
describe("a sign-out the provider did not finish", () => {
  /** The shared step alone, with a provider that answers the request like this. */
  function stepWith(removeSessions: () => Promise<unknown>, onThisPage: () => void = () => undefined): Promise<boolean> {
    return signOutHere({ next: "/login", onThisPage, provider: { client: { removeSessions, signedInSessions: [] }, setActive: () => Promise.resolve() } });
  }
  /** The first press fails; the next one signs out. */
  function failsOnce(): void {
    mocks.endSessions.mockImplementationOnce(() => Promise.reject(new Error("offline")));
  }
  const client: AuthUser = { ...admin, id: "client-1", name: "Struan Bell", role: "client", venueId: null };

  /** One page of the site and the sign-in page, each with its own provider, as
   *  in router.tsx, once the page's own check of the person has its answer. */
  async function showSite(person: AuthUser, path: string, page: ReactNode): Promise<void> {
    mocks.checkAccess.mockResolvedValue(person);
    render(<MemoryRouter initialEntries={[path]}><Routes>
      <Route path="/login" element={<ClerkRouteProvider key="sign-in"><h1>Sign in</h1></ClerkRouteProvider>} />
      <Route path="*" element={<ClerkRouteProvider key="page">{page}</ClerkRouteProvider>} />
    </Routes></MemoryRouter>);
    await waitFor(() => { expect(useAuthStore.getState()).toMatchObject({ user: person, accessStatus: "ready", accessIdentity: "clerk_ida" }); });
  }

  /** Signed out: the sign-in page stands, and began no check of the person who left. */
  async function signedOutTo(address: string): Promise<void> {
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeDefined();
    await waitFor(() => { expect(mocks.goesTo).toHaveBeenCalledWith(address); });
    expect(mocks.goesTo).toHaveBeenCalledOnce();
    expect(useAuthStore.getState().user).toBeNull();
    expect(mocks.endSessions).toHaveBeenCalledTimes(2);
    expect(mocks.checkAccess).toHaveBeenCalledOnce();
  }

  it("is said on the client's own home, who stays signed in there and signs out on the next press", async () => {
    failsOnce();
    mocks.clientHome.mockResolvedValue({ events: [], plans: [], planTotal: 0 });
    await showSite(client, "/events", <ProtectedRoute allowedRoles={["client"]}><ClientHomePage /></ProtectedRoute>);
    const signOut = await screen.findByRole("button", { name: "Sign out" });
    signOut.focus();
    fireEvent.click(signOut);
    expect((await screen.findByRole("alert")).textContent).toBe(SIGN_OUT_UNFINISHED);
    expect(useAuthStore.getState().user).toEqual(client);
    expect(screen.queryByRole("heading", { name: "Sign in" })).toBeNull();
    const again = await screen.findByRole("button", { name: "Sign out" });
    expect(again.getAttribute("aria-disabled")).toBe("false");
    // The very button they pressed, with the keyboard still on it.
    expect(again).toBe(signOut);
    expect(document.activeElement).toBe(again);
    fireEvent.click(again);
    await signedOutTo("/login");
  });

  it("is said beside a refusal's Use another account, which is offered again", async () => {
    failsOnce();
    await showSite(admin, "/hallkeeper/config-1", <ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Sheet</h1></ProtectedRoute>);
    fireEvent.click(await findRefusalExit());
    expect(await screen.findByText(SIGN_OUT_UNFINISHED)).toBeDefined();
    expect(useAuthStore.getState().user).toEqual(admin);
    fireEvent.click(await findRefusalExit());
    await signedOutTo("/login");
  });

  it("is said over the staff pages, to that person alone, until they have read it", async () => {
    failsOnce();
    await showSite(admin, "/dashboard?view=inventory", <DashboardLayout activeView="inventory">
      <ProtectedRoute allowedRoles={["admin"]}><label>Note<input defaultValue="" /></label></ProtectedRoute>
    </DashboardLayout>);
    await screen.findByText("Trades Hall");
    const note = await screen.findByRole("textbox", { name: "Note" });
    fireEvent.change(note, { target: { value: "Two trestles are out for repair" } });
    fireEvent.click(screen.getByRole("button", { name: "Account: Ida Larkspur" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    await waitFor(() => { expect(useToastStore.getState().toasts).toHaveLength(1); });
    expect(useToastStore.getState().toasts[0]).toMatchObject({ message: SIGN_OUT_UNFINISHED, type: "error", stays: true, person: admin.id });
    expect(useAuthStore.getState().user).toEqual(admin);
    await waitFor(() => { expect(screen.getByRole("button", { name: "Sign Out" }).getAttribute("aria-disabled")).toBe("false"); });
    // The page beneath is the same one, with what was typed on it.
    expect(screen.getByRole("textbox", { name: "Note" })).toBe(note);
    expect(screen.getByDisplayValue("Two trestles are out for repair")).toBe(note);
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    await signedOutTo("/");
    // Gone with them: the next person at the desk is told nothing of it.
    expect(useToastStore.getState().toasts).toEqual([]);
  });

  it("is said without a connection, when the provider's script answers as if it had asked and the session is still there", async () => {
    mocks.endSessions.mockImplementationOnce(() => Promise.resolve("never sent"));
    mocks.clientHome.mockResolvedValue({ events: [], plans: [], planTotal: 0 });
    await showSite(client, "/events", <ProtectedRoute allowedRoles={["client"]}><ClientHomePage /></ProtectedRoute>);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect((await screen.findByRole("alert")).textContent).toBe(SIGN_OUT_UNFINISHED);
    expect(useAuthStore.getState().user).toEqual(client);
    expect(mocks.goesTo).not.toHaveBeenCalled();
    // The connection is back: the same button signs out.
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await signedOutTo("/login");
  });

  it("is given up on once the provider has said nothing for as long as anybody would wait, and the page holds again", async () => {
    vi.useFakeTimers();
    try {
      const forgotten = vi.fn();
      let done: boolean | null = null;
      void stepWith(() => new Promise(() => undefined), forgotten).then((out) => { done = out; });
      await vi.advanceTimersByTimeAsync(SIGN_OUT_WAIT_MS - 1);
      expect(done).toBeNull();
      // Meanwhile the page is let go: the next page loads as soon as there is an answer.
      expect(pageLetGo()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toBe(false);
      expect(forgotten).not.toHaveBeenCalled();
      expect(mocks.goesTo).not.toHaveBeenCalled();
      expect(pageLetGo()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("still signs the person out here when the answer comes after all, and only them", async () => {
    vi.useFakeTimers();
    try {
      for (const next of ["clerk_ida", "clerk_finlay", null]) {
        useAuthStore.setState({ accessIdentity: "clerk_ida" });
        const forgotten = vi.fn();
        let answer: (() => void) | undefined;
        const out = stepWith(() => new Promise<void>((resolve) => { answer = resolve; }), forgotten);
        await vi.advanceTimersByTimeAsync(SIGN_OUT_WAIT_MS);
        expect(await out).toBe(false);
        useAuthStore.setState({ accessIdentity: next });
        answer?.();
        await vi.advanceTimersByTimeAsync(0);
        expect(forgotten).toHaveBeenCalledTimes(next === "clerk_ida" ? 1 : 0);
        expect(mocks.goesTo.mock.calls).toEqual([["/login"]]);
        // Nothing holds the page while it goes; whoever stays has theirs held.
        expect(pageLetGo()).toBe(next === "clerk_ida");
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds the page again after a refusal, also one thrown at once or for want of the provider's script", async () => {
    expect(await stepWith(() => { throw new Error("refused"); })).toBe(false);
    expect(pageLetGo()).toBe(false);
    expect(await signOutHere({ next: "/login", provider: { client: undefined, setActive: () => Promise.resolve() } })).toBe(false);
    expect(pageLetGo()).toBe(false);
    expect(mocks.goesTo).not.toHaveBeenCalled();
  });

  it("tells the browser's other tabs once it is done, as the provider's script listens for it", async () => {
    const told = vi.fn();
    vi.stubGlobal("BroadcastChannel", class {
      constructor(readonly name: string) {}
      postMessage(message: unknown): void { told(this.name, message); }
      close(): void { /* nothing is held open */ }
    });
    expect(await stepWith(() => Promise.reject(new Error("refused")))).toBe(false);
    expect(told).not.toHaveBeenCalled();
    expect(await stepWith(() => Promise.resolve())).toBe(true);
    expect(told.mock.calls).toEqual([["clerk", { type: "signout" }]]);
  });

  it("tells the other tabs of an answer that comes late and has emptied this page's sign-in first, and not once somebody else is here", async () => {
    vi.useFakeTimers();
    try {
      const told = vi.fn();
      vi.stubGlobal("BroadcastChannel", class { postMessage(message: unknown): void { told(message); } close(): void { /* nothing is held open */ } });
      for (const next of [null, "clerk_finlay"]) {
        told.mockClear();
        useAuthStore.setState({ accessIdentity: "clerk_ida" });
        let answer: (() => void) | undefined;
        const out = stepWith(() => new Promise<void>((resolve) => { answer = resolve; }));
        await vi.advanceTimersByTimeAsync(SIGN_OUT_WAIT_MS);
        expect(await out).toBe(false);
        useAuthStore.setState({ accessIdentity: next });
        answer?.();
        await vi.advanceTimersByTimeAsync(0);
        expect(told.mock.calls).toEqual(next === null ? [[{ type: "signout" }]] : []);
      }
      expect(mocks.goesTo).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the page afresh when the browser's Back brings it out as it stood", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { href: "http://localhost/", origin: "http://localhost", pathname: "/", search: "", hash: "", assign: mocks.goesTo, reload });
    // Only this case's own: every sign-out before it in this file listens on the same window.
    const heard: EventListener[] = [];
    const listens = vi.spyOn(window, "addEventListener").mockImplementation((type, listener) => {
      if (type === "pageshow" && typeof listener === "function") heard.push(listener);
    });
    try {
      const shown = (persisted: boolean): void => { for (const listener of heard) listener(Object.assign(new Event("pageshow"), { persisted })); };
      expect(await stepWith(() => Promise.reject(new Error("refused")))).toBe(false);
      expect(heard).toEqual([]);
      expect(await stepWith(() => Promise.resolve())).toBe(true);
      shown(false);
      expect(reload).not.toHaveBeenCalled();
      shown(true);
      expect(reload).toHaveBeenCalledOnce();
    } finally {
      listens.mockRestore();
    }
  });

  it("leaves alone whoever has signed in by the time the provider answers", async () => {
    useAuthStore.setState({ accessIdentity: "clerk_ida" });
    const forgotten = vi.fn();
    const out = await stepWith(() => {
      useAuthStore.setState({ accessIdentity: "clerk_finlay" });
      return Promise.resolve();
    }, forgotten);
    expect(out).toBe(true);
    expect(forgotten).not.toHaveBeenCalled();
    expect(mocks.goesTo).not.toHaveBeenCalled();
    // The new person's own words are held for them.
    expect(pageLetGo()).toBe(false);
  });
});

// A person confirmed in this tab comes back to the access card when a check
// made behind a later page is refused or cannot be made: the store lets them
// go, but layout changes they kept on this device are still there under their
// name. The card's way out asks about those, as the staff header does.
describe("the access card's way out, after a person was confirmed in this tab", () => {
  const mine = "venviewer:planner-draft:admin-1:cfg-1";
  const theirs = "venviewer:planner-draft:someone-else:cfg-9";
  const keptNow = (): string => JSON.stringify({ version: 1, updatedAtMs: Date.now(), hasUnsavedLocalChanges: true });

  /** Ida is confirmed for her sign-in and her page shows; then a check made
   *  behind a later page cannot be made, and the card takes the page's place. */
  function confirmedThenNotConfirmed(): void {
    useAuthStore.getState().beginAccessCheck(admin.email, "clerk_ida");
    useAuthStore.getState().confirmUser(admin);
    render(<WorkspaceAccessGate><h1>Venue operations</h1></WorkspaceAccessGate>);
    expect(screen.getByRole("heading", { name: "Venue operations" })).toBeDefined();
    act(() => { useAuthStore.getState().failAccessCheck("We could not confirm your venue access.", false); });
    expect(screen.getByRole("heading", { name: "Connection unavailable" })).toBeDefined();
  }

  beforeEach(() => { localStorage.setItem(mine, keptNow()); localStorage.setItem(theirs, keptNow()); });
  afterEach(() => { localStorage.removeItem(mine); localStorage.removeItem(theirs); });

  it("asks about the layout changes kept for that person, and on Discard takes theirs off the device before signing out", async () => {
    confirmedThenNotConfirmed();
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    const question = await screen.findByRole("dialog", { name: "Sign out with layout changes not saved?" });
    expect(question.textContent).toContain("Your changes to one layout are not saved yet. They are kept on this device; signing out removes them.");
    expect(mocks.order).toEqual([]);
    fireEvent.click(within(question).getByRole("button", { name: "Discard and sign out" }));
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
    expect(localStorage.getItem(mine)).toBeNull();
    // Only that person's: whoever else uses this browser keeps theirs.
    expect(localStorage.getItem(theirs)).not.toBeNull();
  });

  it("asks again, with the new count, when more layouts were kept while the question was open, and removes nothing until then", async () => {
    const another = "venviewer:planner-draft:admin-1:cfg-2";
    try {
      confirmedThenNotConfirmed();
      fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
      const question = await screen.findByRole("dialog", { name: "Sign out with layout changes not saved?" });
      expect(question.textContent).toContain("Your changes to one layout are not saved yet.");
      // The same person keeps changes to another layout in another tab meanwhile.
      localStorage.setItem(another, keptNow());
      fireEvent.click(within(question).getByRole("button", { name: "Discard and sign out" }));
      const askedAgain = await screen.findByRole("dialog", { name: "Sign out with layout changes not saved?" });
      expect(askedAgain.textContent).toContain("Your changes to 2 layouts are not saved yet.");
      expect(localStorage.getItem(mine)).not.toBeNull();
      expect(localStorage.getItem(another)).not.toBeNull();
      expect(mocks.order).toEqual([]);

      fireEvent.click(within(askedAgain).getByRole("button", { name: "Discard and sign out" }));
      await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
      expect(localStorage.getItem(mine)).toBeNull();
      expect(localStorage.getItem(another)).toBeNull();
      expect(localStorage.getItem(theirs)).not.toBeNull();
    } finally {
      localStorage.removeItem(another);
    }
  });

  it("keeps everything, and the account, when the person chooses to stay", async () => {
    confirmedThenNotConfirmed();
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    const question = await screen.findByRole("dialog", { name: "Sign out with layout changes not saved?" });
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(localStorage.getItem(mine)).not.toBeNull();
    expect(mocks.endSessions).not.toHaveBeenCalled();
    expect(mocks.order).toEqual([]);
    expect(screen.getByRole("button", { name: "Use another account" }).hasAttribute("disabled")).toBe(false);
  });

  it("asks nothing for another sign-in on the same card, and leaves the earlier person's layouts alone", async () => {
    useAuthStore.getState().beginAccessCheck(admin.email, "clerk_ida");
    useAuthStore.getState().confirmUser(admin);
    // Another sign-in in the same tab, refused for want of an invitation.
    useAuthStore.getState().beginAccessCheck("finlay@example.test", "clerk_finlay");
    useAuthStore.getState().failAccessCheck("Your account is ready. Venue access is waiting for an invitation.", true);
    render(<WorkspaceAccessGate><h1>Venue operations</h1></WorkspaceAccessGate>);
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem(mine)).not.toBeNull();
  });

  it("takes the question away when another sign-in takes the card while it is open, so nobody else can discard that person's layouts", async () => {
    confirmedThenNotConfirmed();
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    await screen.findByRole("dialog", { name: "Sign out with layout changes not saved?" });
    // Another sign-in reaches this tab (from another tab of the same browser) while the question is open.
    act(() => {
      useAuthStore.getState().beginAccessCheck("finlay@example.test", "clerk_finlay");
      useAuthStore.getState().failAccessCheck("Your account is ready. Venue access is waiting for an invitation.", true);
    });
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(localStorage.getItem(mine)).not.toBeNull();
    expect(mocks.endSessions).not.toHaveBeenCalled();
    expect(mocks.order).toEqual([]);
  });
});

// A press on "Start a layout for this event" is kept on the device until it is
// settled (lib/event-layout-starts), and it names the event: at a shared desk
// the next person would have the last one's event on their device.
describe("every way out takes the person's unsettled starts of event layouts off the device, and nobody else's", () => {
  const mine = "venviewer.eventLayoutStart.event-1.room-1";
  const theirs = "venviewer.eventLayoutStart.event-2.room-1";
  const draft = "venviewer:planner-draft:admin-1:cfg-1";
  const startOf = (userId: string): string => JSON.stringify({
    version: 1, userId, name: "Duncan wedding", since: Date.now(), before: [], askedAt: Date.now(), configurationId: null,
  });

  /** Ida's page, then the card in its place: her check could not be made again. */
  function accessCardForIda(): void {
    useAuthStore.getState().beginAccessCheck(admin.email, "clerk_ida");
    useAuthStore.getState().confirmUser(admin);
    render(<WorkspaceAccessGate><h1>Venue operations</h1></WorkspaceAccessGate>);
    act(() => { useAuthStore.getState().failAccessCheck("We could not confirm your venue access.", false); });
  }

  const another = startOf("someone-else");
  beforeEach(() => { localStorage.setItem(mine, startOf(admin.id)); localStorage.setItem(theirs, another); });
  afterEach(() => { for (const key of [mine, theirs, draft]) localStorage.removeItem(key); });

  it.each([
    ["the staff header's Sign Out", async () => {
      render(<MemoryRouter initialEntries={["/dashboard?view=inventory"]}><DashboardLayout activeView="inventory">
        <h1>Inventory</h1>
      </DashboardLayout></MemoryRouter>);
      fireEvent.click(await screen.findByRole("button", { name: "Account: Ida Larkspur" }));
      fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    }],
    ["a refusal's Use another account", async () => {
      render(<MemoryRouter initialEntries={["/hallkeeper/config-1"]}>
        <ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Sheet</h1></ProtectedRoute>
      </MemoryRouter>);
      fireEvent.click(await findRefusalExit());
    }],
    ["the access card's Use another account, for the person confirmed in this tab", async () => {
      accessCardForIda();
      fireEvent.click(await screen.findByRole("button", { name: "Use another account" }));
    }],
    ["the client home's Sign out", async () => {
      useAuthStore.getState().setUser({ ...admin, role: "client", venueId: null });
      mocks.clientHome.mockResolvedValue({ events: [], plans: [], planTotal: 0 });
      render(<MemoryRouter initialEntries={["/events"]}><ClientHomePage /></MemoryRouter>);
      fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    }],
  ] as const)("by %s", async (_way, leave) => {
    await leave();
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
    expect(localStorage.getItem(mine)).toBeNull();
    expect(localStorage.getItem(theirs)).toBe(another);
  });

  it("only once they choose to go, where layout changes not saved are asked about first", async () => {
    localStorage.setItem(draft, JSON.stringify({ version: 1, updatedAtMs: Date.now(), hasUnsavedLocalChanges: true }));
    accessCardForIda();
    fireEvent.click(await screen.findByRole("button", { name: "Use another account" }));
    const question = await screen.findByRole("dialog", { name: "Sign out with layout changes not saved?" });
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(localStorage.getItem(mine)).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    const again = await screen.findByRole("dialog", { name: "Sign out with layout changes not saved?" });
    fireEvent.click(within(again).getByRole("button", { name: "Discard and sign out" }));
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
    expect(localStorage.getItem(mine)).toBeNull();
    expect(localStorage.getItem(theirs)).not.toBeNull();
  });
});
