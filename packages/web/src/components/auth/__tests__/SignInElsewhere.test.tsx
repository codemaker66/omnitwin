import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Suspense, type ReactElement, type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------
// Somebody whose sign-in ended on the planner signs in again in another tab and
// comes back to this one, which holds what they typed. The sign-in service
// tells a browser's tabs of a sign-out and never of a sign-in: the page has to
// ask it. The planner's boundary, the provider, its bridge and the access gate
// are the real ones; the service and our own API are played.
// ---------------------------------------------------------------------------

interface Session { readonly id: string; readonly user: { readonly id: string } }

const sdk = vi.hoisted(() => ({
  /** Whose session this page goes by. */
  active: null as Session | null,
  /** The browser's sessions, as this page was last told of them, and as the service would tell now. */
  known: [] as readonly Session[],
  atTheService: [] as readonly Session[],
  reload: vi.fn<() => Promise<unknown>>(),
  listeners: new Set<() => void>(),
  /** What the service's script says of itself: "error" once it has given up loading. */
  status: "ready",
  /** Somebody signed in on this page and then cancelled its leaving: the script names neither a person nor nobody. */
  undecided: false,
}));
const hint = vi.hoisted(() => vi.fn(() => false));
vi.mock("../../../lib/clerk-session-hint.js", () => ({ hasLikelyClerkSession: hint, hasBeenToSignIn: () => true }));
vi.mock("react-router-dom", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-router-dom")>(),
  createBrowserRouter: vi.fn(() => ({})),
}));
vi.mock("@clerk/react", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void): (() => void) => {
    sdk.listeners.add(listener);
    return () => { sdk.listeners.delete(listener); };
  };
  const getToken = (): Promise<string | null> => Promise.resolve(sdk.active === null ? null : "a-token");
  const clerk = {
    get status() { return sdk.status; },
    get client() { return sdk.status !== "ready" ? undefined : { reload: sdk.reload, get signedInSessions() { return sdk.known; } }; },
    get user() { return sdk.active?.user ?? null; },
    setActive: ({ session }: { readonly session: string }) => {
      sdk.active = sdk.known.find(({ id }) => id === session) ?? null;
      sdk.undecided = false;
      for (const listener of [...sdk.listeners]) listener();
      return Promise.resolve();
    },
  };
  return {
    ClerkProvider: ({ children }: { readonly children?: ReactNode }): ReactNode => children,
    SignIn: () => null, SignUp: () => null,
    useUser: () => {
      const session = useSyncExternalStore(subscribe, () => sdk.active);
      if (sdk.status !== "ready" || sdk.undecided) return { isLoaded: false, isSignedIn: undefined, user: undefined };
      return session === null ? { isLoaded: true, isSignedIn: false, user: null }
        : { isLoaded: true, isSignedIn: true, user: { id: session.user.id, primaryEmailAddress: { emailAddress: "planner@example.test", verification: { status: "verified" } } } };
    },
    useAuth: () => ({ getToken }),
    useClerk: () => {
      useSyncExternalStore(subscribe, () => sdk.status);
      return clerk;
    },
  };
});
const asked = vi.hoisted(() => vi.fn(() => Promise.resolve({ id: "db-planner", email: "planner@example.test", name: "Fixture Planner", role: "staff", platformRole: "none", venueId: "venue-1" })));
vi.mock("../../../api/auth.js", () => ({ getCurrentAuthUser: asked }));

// The boundary asks for the provider's code only when it needs it: read here, so that no case waits for it.
await import("../ClerkRouteProvider.js");
const { PlannerAuthBoundary } = await import("../../../router.js");
const { useSignInElsewhere } = await import("../../../lib/sign-in-elsewhere.js");
const { EventDetailsSignedOut } = await import("../../editor/EventDetailsSignedOut.js");
const { PAGE_SLOW_MS } = await import("../../shared/PageOpening.js");
const { useAuthStore } = await import("../../../stores/auth-store.js");

const PLANNER: Session = { id: "sess-planner", user: { id: "clerk-planner" } };
const COLLEAGUE: Session = { id: "sess-colleague", user: { id: "clerk-colleague" } };

/** A planner page on which something waits for whoever typed it, or for nobody, and what the sheet says of it meanwhile. */
function Planner({ waitsFor }: { readonly waitsFor: string | null }): ReactElement {
  const person = useAuthStore((state) => state.user?.name ?? null);
  useSignInElsewhere(person === null ? waitsFor : null);
  if (person !== null) return <p>The planner, for {person}</p>;
  return <><p>Signed out</p>{waitsFor !== null && <EventDetailsSignedOut waiting="not saved" />}</>;
}
const planner = (waitsFor: string | null): ReactElement =>
  <MemoryRouter><Suspense fallback={<p>Loading</p>}><PlannerAuthBoundary><Planner waitsFor={waitsFor} /></PlannerAuthBoundary></Suspense></MemoryRouter>;
function openPlanner(waitsFor: string | null = PLANNER.user.id): ReturnType<typeof render> {
  return render(planner(waitsFor));
}
/** In another tab of this browser: this page is told nothing. */
function signInElsewhere(...sessions: readonly Session[]): void {
  sdk.atTheService = sessions;
  hint.mockReturnValue(true);
}
const settle = (): Promise<void> => act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0); }); });
async function comeBack(): Promise<void> {
  act(() => { window.dispatchEvent(new Event("focus")); });
  await settle();
}
/** Signed in here from the start, as somebody who has been planning, and has now typed something. */
async function signedInHere(): Promise<void> {
  hint.mockReturnValue(true);
  sdk.known = [PLANNER]; sdk.atTheService = [PLANNER]; sdk.active = PLANNER;
  const { rerender } = openPlanner(null);
  await screen.findByText("The planner, for Fixture Planner");
  rerender(planner(PLANNER.user.id));
}
/** The service's script learns here that the sign-in has ended, and finds whoever has signed in since. */
async function thisPageHearsOfTheEnd(...since: readonly Session[]): Promise<void> {
  sdk.known = since; sdk.atTheService = since; sdk.active = null;
  act(() => { for (const listener of [...sdk.listeners]) listener(); });
  await settle();
}
/** The service's next answer about who is signed in, given only when the test says so. */
function holdTheAnswer(): () => Promise<void> {
  let answer: () => void = () => undefined;
  sdk.reload.mockImplementationOnce(() => new Promise<void>((resolve) => { answer = () => { sdk.known = sdk.atTheService; resolve(); }; }));
  return async () => { answer(); await settle(); };
}
const CHECKING = "Checking whether you are signed in…";
const saidSignedOut = (): boolean => screen.queryAllByRole("alert").some((alert) => alert.textContent?.includes("You are signed out.") === true);

beforeEach(() => {
  sdk.active = null; sdk.known = []; sdk.atTheService = []; sdk.status = "ready"; sdk.undecided = false;
  sdk.reload.mockReset().mockImplementation(() => { sdk.known = sdk.atTheService; return Promise.resolve(); });
  hint.mockReset().mockReturnValue(false);
  asked.mockClear();
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false, error: null, accessStatus: "signed_out", accessEmail: null, accessIdentity: null });
});
afterEach(cleanup);

describe.each([
  ["the provider has gone from the page", false],
  ["the provider still stands", true],
])("a planner come back to after signing in again in another tab, where %s", (_what, stands) => {
  it("takes up the sign-in of the person it waits for", async () => {
    hint.mockReturnValue(stands);
    openPlanner();
    await screen.findByText("Signed out");
    signInElsewhere(COLLEAGUE, PLANNER);
    await comeBack();
    expect(await screen.findByText("The planner, for Fixture Planner")).toBeTruthy();
    expect(sdk.active).toBe(PLANNER);
  });

  it("stays signed out when it is somebody else's", async () => {
    hint.mockReturnValue(stands);
    openPlanner();
    await screen.findByText("Signed out");
    signInElsewhere(COLLEAGUE);
    await comeBack();
    await waitFor(() => { expect(sdk.reload).toHaveBeenCalled(); });
    expect(await screen.findByText("Signed out")).toBeTruthy();
    expect(sdk.active).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });
});

describe("a planner come back to", () => {
  it("asks again the next time, when the service could not be reached", async () => {
    openPlanner();
    signInElsewhere(PLANNER);
    sdk.reload.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await comeBack();
    await waitFor(() => { expect(sdk.reload).toHaveBeenCalledTimes(1); });
    expect(await screen.findByText("Signed out")).toBeTruthy();
    await comeBack();
    expect(await screen.findByText("The planner, for Fixture Planner")).toBeTruthy();
  });

  it("asks nothing while nobody is waited for, nor in a browser with no sign-in", async () => {
    openPlanner(null);
    signInElsewhere(PLANNER);
    await comeBack();
    cleanup();
    hint.mockReturnValue(false);
    openPlanner();
    await comeBack();
    expect(screen.getByText("Signed out")).toBeTruthy();
    expect(sdk.reload).not.toHaveBeenCalled();
  });

  it("leaves in place somebody who has signed in here while the service was still answering", async () => {
    openPlanner();
    signInElsewhere(PLANNER, COLLEAGUE);
    const answer = holdTheAnswer();
    await comeBack();
    await waitFor(() => { expect(sdk.reload).toHaveBeenCalledTimes(1); });
    sdk.known = [COLLEAGUE]; sdk.active = COLLEAGUE;
    act(() => { for (const listener of [...sdk.listeners]) listener(); });
    await screen.findByText(/^The planner, for/u);

    await answer();
    expect(sdk.active).toBe(COLLEAGUE);
  });

  it("goes on saying that they are signed out, and beside it that it is checking, for as long as it does", async () => {
    openPlanner();
    signInElsewhere(COLLEAGUE);
    const answer = holdTheAnswer();
    await comeBack();
    expect((await screen.findByRole("status")).textContent).toBe(CHECKING);
    expect(saidSignedOut()).toBe(true);
    await answer();
    expect(screen.queryByRole("status")).toBeNull();
    expect(saidSignedOut()).toBe(true);
  });

  it("says that it could not check, and checks again when asked to", async () => {
    openPlanner();
    signInElsewhere(PLANNER);
    sdk.reload.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await comeBack();
    expect(await screen.findByText("We could not check whether you have signed in again. Check your connection, then try again.")).toBeTruthy();
    expect(saidSignedOut()).toBe(true);
    screen.getByRole("button", { name: "Try again" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("The planner, for Fixture Planner")).toBeTruthy();
  });

  it("says that too where the sign-in service's own script did not load", async () => {
    sdk.status = "error";
    openPlanner();
    signInElsewhere(PLANNER);
    await comeBack();
    expect(await screen.findByText(/^We could not check whether you have signed in again/u)).toBeTruthy();
    expect(sdk.reload).not.toHaveBeenCalled();
  });

  it("says that at once where there is no connection, and looks by itself when there is one", async () => {
    openPlanner();
    signInElsewhere(PLANNER);
    const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await comeBack();
    expect(await screen.findByText(/^We could not check whether you have signed in again/u)).toBeTruthy();
    expect(sdk.reload).not.toHaveBeenCalled();
    connection.mockRestore();
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByText("The planner, for Fixture Planner")).toBeTruthy();
  });

  it("says that too where the connection goes while it looks, for the service's script says nothing of it", async () => {
    openPlanner();
    signInElsewhere(PLANNER);
    const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    sdk.reload.mockImplementationOnce(() => { connection.mockReturnValue(false); return Promise.resolve(); });
    await comeBack();
    expect(await screen.findByText(/^We could not check whether you have signed in again/u)).toBeTruthy();
    expect(sdk.reload).toHaveBeenCalledTimes(1);
    connection.mockRestore();
  });

  it("takes up a sign-in made on this very page whose leaving was then cancelled, once the script is there", async () => {
    signInElsewhere(PLANNER);
    sdk.status = "loading"; sdk.undecided = true;
    openPlanner();
    expect((await screen.findByRole("status")).textContent).toBe(CHECKING);
    expect(sdk.reload).not.toHaveBeenCalled();
    sdk.status = "ready";
    act(() => { for (const listener of [...sdk.listeners]) listener(); });
    expect(await screen.findByText("The planner, for Fixture Planner")).toBeTruthy();
  });
});

describe("a tab that slept while its sign-in ended", () => {
  it("takes up at once the same person's new sign-in, and never says that they are signed out", async () => {
    await signedInHere();
    const AGAIN: Session = { id: "sess-again", user: PLANNER.user };
    const answer = holdTheAnswer();
    await thisPageHearsOfTheEnd(COLLEAGUE, AGAIN);
    expect(screen.getByRole("status").textContent).toBe(CHECKING);
    expect(document.body.textContent).toContain("What was typed here is not saved. It is kept on this page, only while the page stays open.");
    expect(saidSignedOut()).toBe(false);

    await answer();
    expect(await screen.findByText("The planner, for Fixture Planner")).toBeTruthy();
    expect(sdk.active).toBe(AGAIN);
    expect(sdk.reload).toHaveBeenCalledTimes(1);
  });

  it("does not say so either when it hears of the end first, and of being come back to while it checks", async () => {
    await signedInHere();
    const [first, second] = [holdTheAnswer(), holdTheAnswer()];
    await thisPageHearsOfTheEnd(PLANNER);
    await comeBack();
    expect(screen.getByRole("status").textContent).toBe(CHECKING);
    expect(saidSignedOut()).toBe(false);
    await first();
    await second();
    expect(await screen.findByText("The planner, for Fixture Planner")).toBeTruthy();
  });

  it("asks nothing while it is out of sight, and does not say so when it is looked at either", async () => {
    await signedInHere();
    const outOfSight = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await thisPageHearsOfTheEnd(PLANNER);
    expect(sdk.reload).not.toHaveBeenCalled();
    outOfSight.mockRestore();
    const answer = holdTheAnswer();
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(saidSignedOut()).toBe(false);
    expect(screen.getByRole("status").textContent).toBe(CHECKING);
    await answer();
    expect(await screen.findByText("The planner, for Fixture Planner")).toBeTruthy();
  });

  it("asks once, and stays signed out, when the sign-in it finds is somebody else's", async () => {
    await signedInHere();
    asked.mockClear();
    await thisPageHearsOfTheEnd(COLLEAGUE);
    await waitFor(() => { expect(saidSignedOut()).toBe(true); });
    for (let go = 0; go < 5; go += 1) await settle();
    expect(sdk.reload).toHaveBeenCalledTimes(1);
    expect(sdk.active).toBeNull();
    expect(asked).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("asks nothing where the browser holds no sign-in, nor of anybody who stays signed in", async () => {
    await signedInHere();
    await comeBack();
    expect(sdk.reload).not.toHaveBeenCalled();
    hint.mockReturnValue(false);
    await thisPageHearsOfTheEnd();
    await waitFor(() => { expect(saidSignedOut()).toBe(true); });
    expect(sdk.reload).not.toHaveBeenCalled();
  });

  it("says so when the answer takes long, and offers to check again", async () => {
    await signedInHere();
    vi.useFakeTimers();
    try {
      sdk.reload.mockImplementationOnce(() => new Promise(() => undefined));
      sdk.known = [PLANNER]; sdk.active = null;
      act(() => { for (const listener of [...sdk.listeners]) listener(); });
      expect(screen.getByRole("status").textContent).toBe(CHECKING);
      act(() => { vi.advanceTimersByTime(PAGE_SLOW_MS); });
      expect(screen.getByRole("status").textContent).toBe("This is taking longer than usual.");
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(sdk.reload).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
    expect(await screen.findByText("The planner, for Fixture Planner")).toBeTruthy();
  });
});
