import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { emptyEventInstructions } from "@omnitwin/types";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------
// Somebody's sign-in ends while something they typed on the page of a plan's
// details is not saved. The page tells them to sign in in another tab and to
// come back to this one. The sign-in service tells a browser's tabs of a
// sign-out and never of a sign-in, so the page has to ask it
// (lib/sign-in-elsewhere.ts). The provider, its bridge and the access gate
// that stand around the page in the application are the real ones; the service
// and our own API are played.
// ---------------------------------------------------------------------------

interface Session { readonly id: string; readonly user: { readonly id: string } }
const sdk = vi.hoisted(() => ({
  /** Whose session this page goes by. */
  active: null as Session | null,
  /** The browser's sessions, as this page was last told of them, and as the service would tell now. */
  known: [] as readonly Session[],
  atTheService: [] as readonly Session[],
  timesAsked: 0,
  listeners: new Set<() => void>(),
}));
// The service's own mark in this browser, which says that somebody may be signed in.
vi.mock("../../lib/clerk-session-hint.js", () => ({ hasLikelyClerkSession: () => sdk.atTheService.length > 0, hasBeenToSignIn: () => true }));
vi.mock("@clerk/react", async () => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void): (() => void) => {
    sdk.listeners.add(listener);
    return () => { sdk.listeners.delete(listener); };
  };
  const getToken = (): Promise<string | null> => Promise.resolve(sdk.active === null ? null : "a-token");
  const clerk = {
    status: "ready",
    client: { reload: () => { sdk.timesAsked += 1; sdk.known = sdk.atTheService; return Promise.resolve(); }, get signedInSessions() { return sdk.known; } },
    get user() { return sdk.active?.user ?? null; },
    setActive: ({ session }: { readonly session: string }) => {
      sdk.active = sdk.known.find(({ id }) => id === session) ?? null;
      for (const listener of [...sdk.listeners]) listener();
      return Promise.resolve();
    },
  };
  return {
    ClerkProvider: ({ children }: { readonly children?: ReactNode }): ReactNode => children,
    useUser: () => {
      const session = useSyncExternalStore(subscribe, () => sdk.active);
      return session === null ? { isLoaded: true, isSignedIn: false, user: null }
        : { isLoaded: true, isSignedIn: true, user: { id: session.user.id, primaryEmailAddress: { emailAddress: "client@example.test", verification: { status: "verified" } } } };
    },
    useAuth: () => ({ getToken }),
    useClerk: () => clerk,
  };
});
const CLIENT: Session = { id: "sess-client", user: { id: "clerk-client" } };
const COLLEAGUE: Session = { id: "sess-colleague", user: { id: "clerk-colleague" } };
const { getConfigMock } = vi.hoisted(() => ({ getConfigMock: vi.fn() }));
vi.mock("../../api/auth.js", () => ({
  getCurrentAuthUser: () => Promise.resolve({ id: `db-${sdk.active?.id ?? "nobody"}`, email: "client@example.test", name: "Fixture Client", role: "client", platformRole: "none", venueId: null }),
}));
vi.mock("../../api/configurations.js", () => ({ getConfig: getConfigMock, patchConfigMetadata: vi.fn() }));
vi.mock("../../api/spaces.js", () => ({ getVenue: () => Promise.resolve({ id: "venue-1", timezone: "Europe/London" }) }));
vi.mock("../../api/dietary-memory.js", () => ({ listRememberedDietaryNotes: () => Promise.resolve([]) }));

const { ClerkRouteProvider } = await import("../../components/auth/ClerkRouteProvider.js");
const { PlanDetailsPage } = await import("../PlanDetailsPage.js");
const { forgetUnsentWords } = await import("../../lib/unsent-words.js");
const { useAuthStore } = await import("../../stores/auth-store.js");

const PLAN = "0f8fad5b-d9cb-469f-a165-70867728950e";
const TYPED = "Piper arrives at 18:40";
const settle = (): Promise<void> => act(async () => { await new Promise<void>((resolve) => { setTimeout(resolve, 0); }); });

beforeEach(() => {
  sdk.active = CLIENT; sdk.known = [CLIENT]; sdk.atTheService = [CLIENT]; sdk.timesAsked = 0;
  getConfigMock.mockReset().mockResolvedValue({
    id: PLAN, name: "Winter dinner", venueId: "venue-1", userId: "db-sess-client", isPublicPreview: false, reviewStatus: "draft",
    metadata: { instructions: { ...emptyEventInstructions(), specialInstructions: "Old text" } },
  });
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true, error: null, accessStatus: "signed_out", accessEmail: null, accessIdentity: null });
});
afterEach(() => {
  cleanup();
  forgetUnsentWords();
});

/** Something is typed, and then the service's script hears that the sign-in has ended. */
async function typedAndSignedOut(): Promise<() => string> {
  const router = createMemoryRouter([
    { path: "/plan/:configId/details", element: <ClerkRouteProvider><PlanDetailsPage /></ClerkRouteProvider> },
    { path: "/login", element: <p>The sign-in</p> },
  ], { initialEntries: [`/plan/${PLAN}/details`] });
  render(<RouterProvider router={router} />);
  fireEvent.change(await screen.findByDisplayValue("Old text"), { target: { value: TYPED } });
  await settle();
  sdk.active = null; sdk.known = []; sdk.atTheService = [];
  act(() => { for (const listener of [...sdk.listeners]) listener(); });
  await settle();
  return () => router.state.location.pathname;
}
async function comeBack(): Promise<void> {
  act(() => { window.dispatchEvent(new Event("focus")); });
  await settle();
  await settle();
}

it("gives back what was typed once the same person has signed in in another tab and come back to this one", async () => {
  const at = await typedAndSignedOut();
  expect(at()).toBe(`/plan/${PLAN}/details`);
  expect(screen.getByText("You are signed out.")).toBeTruthy();
  expect(screen.queryByDisplayValue(TYPED)).toBeNull();

  sdk.atTheService = [COLLEAGUE, CLIENT];
  await comeBack();
  expect((await screen.findByDisplayValue(TYPED)).tagName).toBe("TEXTAREA");
  expect(at()).toBe(`/plan/${PLAN}/details`);
  expect(sdk.active).toBe(CLIENT);
});

it("goes on waiting when it is somebody else who has signed in there, and shows them nothing of it", async () => {
  await typedAndSignedOut();
  sdk.atTheService = [COLLEAGUE];
  await comeBack();
  expect([sdk.timesAsked, sdk.active]).toEqual([1, null]);
  expect(screen.getByText("You are signed out.")).toBeTruthy();
  expect([screen.queryByDisplayValue(TYPED), screen.queryByText("Winter dinner")]).toEqual([null, null]);
});
