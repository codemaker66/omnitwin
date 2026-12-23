import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { DashboardLayout, forgetKnownVenueNames } from "../../dashboard/DashboardLayout.js";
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
  signOut: vi.fn<(options?: unknown) => Promise<void>>(),
  removePushSubscription: vi.fn<(endpoint: string) => Promise<void>>(),
  venue: vi.fn(),
  unreadCount: vi.fn(),
  clientHome: vi.fn(),
  /** The browser this case runs on. */
  device: { current: null as PushBrowser | null },
}));

vi.mock("@clerk/react", () => ({
  useClerk: () => ({ signOut: mocks.signOut, openUserProfile: () => undefined, status: "ready" }),
  useUser: () => ({ isLoaded: true, isSignedIn: true,
    user: { id: "clerk_ida", primaryEmailAddress: { emailAddress: "ida@example.test", verification: { status: "verified" } } } }),
}));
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
  mocks.order.length = 0;
  mocks.device.current = deskWithAlertsOn();
  mocks.removePushSubscription.mockImplementation((endpoint) => { mocks.order.push(`the server forgets ${endpoint}`); return Promise.resolve(); });
  mocks.signOut.mockImplementation(() => { mocks.order.push(SIGNS_OUT); return Promise.resolve(); });
  mocks.venue.mockResolvedValue({ name: "Trades Hall" });
  mocks.unreadCount.mockResolvedValue(0);
  forgetKnownVenueNames();
  useAuthStore.getState().setUser(admin);
});
afterEach(() => { cleanup(); useAuthStore.getState().logout(); letPageGo(false); });

describe("leaving a shared device forgets its alerts before the account signs out", () => {
  it("from the staff header's Sign Out", async () => {
    render(<MemoryRouter initialEntries={["/dashboard?view=inventory"]}><DashboardLayout activeView="inventory">
      <h1>Inventory</h1>
    </DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Account: Ida Larkspur" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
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
    await waitFor(() => { expect(mocks.signOut).toHaveBeenCalledOnce(); });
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
    expect(mocks.signOut).toHaveBeenCalledWith({ redirectUrl: "/login" });
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
  });

  it("from a refusal's Use another account outside the staff shell", async () => {
    render(<MemoryRouter initialEntries={["/hallkeeper/config-1"]}>
      <ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Sheet</h1></ProtectedRoute>
    </MemoryRouter>);
    fireEvent.click(await findRefusalExit());
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
    expect(mocks.signOut).toHaveBeenCalledWith({ redirectUrl: "/login" });
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
  });

  it("from the client home's own Sign out", async () => {
    // A client signs out at a desk a staff session left subscribed.
    useAuthStore.getState().setUser({ ...admin, id: "client-1", name: "Struan Bell", role: "client", venueId: null });
    mocks.clientHome.mockResolvedValue({ events: [], plans: [], planTotal: 0 });
    render(<MemoryRouter initialEntries={["/events"]}><ClientHomePage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
    expect(mocks.signOut).toHaveBeenCalledWith({ redirectUrl: "/login" });
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
  });

  it.each(["checking", "pending", "error"] as const)("from the access card's Use another account while access is %s", async (accessStatus) => {
    showAccessCard(accessStatus);
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    await waitFor(() => { expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS, SIGNS_OUT]); });
    expect(mocks.signOut).toHaveBeenCalledWith({ redirectUrl: "/login" });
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
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user).toEqual(admin);
    forgotten?.();
    await waitFor(() => { expect(mocks.signOut).toHaveBeenCalledOnce(); });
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
    expect(mocks.signOut).not.toHaveBeenCalled();
    forgotten?.();
    await waitFor(() => { expect(mocks.signOut).toHaveBeenCalledOnce(); });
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
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(mocks.order).toEqual([SERVER_FORGETS, BROWSER_DROPS]);
    // The page holds again for whatever it holds.
    expect(pageLetGo()).toBe(false);
  });

  it("signs out at once where the browser has no push to forget", async () => {
    mocks.device.current = browserWithoutPush();
    showAccessCard("pending");
    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));
    expect(mocks.signOut).toHaveBeenCalledWith({ redirectUrl: "/login" });
    expect(mocks.removePushSubscription).not.toHaveBeenCalled();

    cleanup();
    mocks.signOut.mockClear();
    useAuthStore.getState().setUser(admin);
    render(<MemoryRouter initialEntries={["/hallkeeper/config-1"]}>
      <ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Sheet</h1></ProtectedRoute>
    </MemoryRouter>);
    fireEvent.click(await findRefusalExit());
    expect(mocks.signOut).toHaveBeenCalledWith({ redirectUrl: "/login" });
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
    await waitFor(() => { expect(mocks.signOut).toHaveBeenCalledWith({ redirectUrl: "/login" }); });
    expect(mocks.removePushSubscription).toHaveBeenCalledWith(ENDPOINT);
  });
});

// The provider refuses the sign-out, or never answers (a dropped connection, an
// outage). The session is still there, so the page must not behave as if the
// person had gone: it says so, where they pressed, and offers the way out again.
// Forgotten on the page first, they were sent to the sign-in page and let
// straight back in, with nothing said.
describe("a sign-out the provider did not finish", () => {
  /** The first press fails; the next one signs out. */
  function failsOnce(): void {
    mocks.signOut.mockImplementationOnce(() => Promise.reject(new Error("offline")));
  }
  const client: AuthUser = { ...admin, id: "client-1", name: "Struan Bell", role: "client", venueId: null };

  it("is said on the client's own home, who stays signed in there and signs out on the next press", async () => {
    failsOnce();
    useAuthStore.getState().setUser(client);
    mocks.clientHome.mockResolvedValue({ events: [], plans: [], planTotal: 0 });
    render(<MemoryRouter initialEntries={["/events"]}><Routes>
      <Route path="/events" element={<ProtectedRoute allowedRoles={["client"]}><ClientHomePage /></ProtectedRoute>} />
      <Route path="/login" element={<h1>Sign in</h1>} />
    </Routes></MemoryRouter>);
    const signOut = await screen.findByRole("button", { name: "Sign out" });
    signOut.focus();
    fireEvent.click(signOut);
    expect((await screen.findByRole("alert")).textContent).toBe(SIGN_OUT_UNFINISHED);
    expect(useAuthStore.getState().user).toEqual(client);
    expect(screen.queryByRole("heading", { name: "Sign in" })).toBeNull();
    const again = screen.getByRole("button", { name: "Sign out" });
    expect(again.getAttribute("aria-disabled")).toBe("false");
    // The keyboard is still on it.
    expect(document.activeElement).toBe(again);
    fireEvent.click(again);
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeDefined();
    expect(useAuthStore.getState().user).toBeNull();
    expect(mocks.signOut).toHaveBeenCalledTimes(2);
  });

  it("is said beside a refusal's Use another account, which is offered again", async () => {
    failsOnce();
    render(<MemoryRouter initialEntries={["/hallkeeper/config-1"]}><Routes>
      <Route path="/hallkeeper/:id" element={<ProtectedRoute allowedRoles={["hallkeeper"]}><h1>Sheet</h1></ProtectedRoute>} />
      <Route path="/login" element={<h1>Sign in</h1>} />
    </Routes></MemoryRouter>);
    fireEvent.click(await findRefusalExit());
    expect(await screen.findByText(SIGN_OUT_UNFINISHED)).toBeDefined();
    expect(useAuthStore.getState().user).toEqual(admin);
    fireEvent.click(await findRefusalExit());
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
  });

  it("is said over the staff pages, to that person alone, until they have read it", async () => {
    failsOnce();
    render(<MemoryRouter initialEntries={["/dashboard?view=inventory"]}><DashboardLayout activeView="inventory">
      <h1>Inventory</h1>
    </DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    fireEvent.click(screen.getByRole("button", { name: "Account: Ida Larkspur" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    await waitFor(() => { expect(useToastStore.getState().toasts).toHaveLength(1); });
    expect(useToastStore.getState().toasts[0]).toMatchObject({ message: SIGN_OUT_UNFINISHED, type: "error", stays: true, person: admin.id });
    expect(useAuthStore.getState().user).toEqual(admin);
    await waitFor(() => { expect(screen.getByRole("button", { name: "Sign Out" }).getAttribute("aria-disabled")).toBe("false"); });
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    await waitFor(() => { expect(useAuthStore.getState().user).toBeNull(); });
    // Gone with them: the next person at the desk is told nothing of it.
    expect(useToastStore.getState().toasts).toEqual([]);
  });

  it("is given up on once the provider has said nothing for as long as anybody would wait, and the page holds again", async () => {
    vi.useFakeTimers();
    try {
      const forgotten = vi.fn();
      let done: boolean | null = null;
      void signOutHere({ atProvider: () => new Promise(() => undefined), onThisPage: forgotten }).then((out) => { done = out; });
      await vi.advanceTimersByTimeAsync(SIGN_OUT_WAIT_MS - 1);
      expect(done).toBeNull();
      // Meanwhile the page is let go: the provider loads the next page itself.
      expect(pageLetGo()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toBe(false);
      expect(forgotten).not.toHaveBeenCalled();
      expect(pageLetGo()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds the page again after a refusal, also one thrown at once", async () => {
    expect(await signOutHere({ atProvider: () => { throw new Error("not loaded"); }, onThisPage: () => undefined })).toBe(false);
    expect(pageLetGo()).toBe(false);
  });

  it("leaves alone whoever has signed in by the time the provider answers", async () => {
    useAuthStore.setState({ accessIdentity: "clerk_ida" });
    const forgotten = vi.fn();
    const out = await signOutHere({ onThisPage: forgotten, atProvider: () => {
      useAuthStore.setState({ accessIdentity: "clerk_finlay" });
      return Promise.resolve();
    } });
    expect(out).toBe(true);
    expect(forgotten).not.toHaveBeenCalled();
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
    expect(mocks.signOut).not.toHaveBeenCalled();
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
    expect(mocks.signOut).not.toHaveBeenCalled();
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
