import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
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
    status: "ready",
    client: { reload: sdk.reload, get signedInSessions() { return sdk.known; } },
    get user() { return sdk.active?.user ?? null; },
    setActive: ({ session }: { readonly session: string }) => {
      sdk.active = sdk.known.find(({ id }) => id === session) ?? null;
      for (const listener of [...sdk.listeners]) listener();
      return Promise.resolve();
    },
  };
  return {
    ClerkProvider: ({ children }: { readonly children?: ReactNode }): ReactNode => children,
    SignIn: () => null, SignUp: () => null,
    useUser: () => {
      const session = useSyncExternalStore(subscribe, () => sdk.active);
      return session === null ? { isLoaded: true, isSignedIn: false, user: null }
        : { isLoaded: true, isSignedIn: true, user: { id: session.user.id, primaryEmailAddress: { emailAddress: "planner@example.test", verification: { status: "verified" } } } };
    },
    useAuth: () => ({ getToken }),
    useClerk: () => clerk,
  };
});
const asked = vi.hoisted(() => vi.fn(() => Promise.resolve({ id: "db-planner", email: "planner@example.test", name: "Fixture Planner", role: "staff", platformRole: "none", venueId: "venue-1" })));
vi.mock("../../../api/auth.js", () => ({ getCurrentAuthUser: asked }));

// The boundary asks for the provider's code only when it needs it: read here, so that no case waits for it.
await import("../ClerkRouteProvider.js");
const { PlannerAuthBoundary } = await import("../../../router.js");
const { useSignInElsewhere } = await import("../../../lib/sign-in-elsewhere.js");
const { useAuthStore } = await import("../../../stores/auth-store.js");

const PLANNER: Session = { id: "sess-planner", user: { id: "clerk-planner" } };
const COLLEAGUE: Session = { id: "sess-colleague", user: { id: "clerk-colleague" } };

/** A planner page on which something waits for whoever typed it, or for nobody. */
function Planner({ waitsFor }: { readonly waitsFor: string | null }): ReactElement {
  const person = useAuthStore((state) => state.user?.name ?? null);
  useSignInElsewhere(person === null ? waitsFor : null);
  return <p>{person === null ? "Signed out" : `The planner, for ${person}`}</p>;
}
function openPlanner(waitsFor: string | null = PLANNER.user.id): void {
  render(<MemoryRouter><Suspense fallback={<p>Loading</p>}><PlannerAuthBoundary><Planner waitsFor={waitsFor} /></PlannerAuthBoundary></Suspense></MemoryRouter>);
}
/** In another tab of this browser: this page is told nothing. */
function signInElsewhere(...sessions: readonly Session[]): void {
  sdk.atTheService = sessions;
  hint.mockReturnValue(true);
}
async function comeBack(): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
  });
}

beforeEach(() => {
  sdk.active = null; sdk.known = []; sdk.atTheService = [];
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
});
