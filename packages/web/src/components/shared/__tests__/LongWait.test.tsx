import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProtectedRoute } from "../../auth/ProtectedRoute.js";
import { RoleAwareRedirect } from "../../auth/RoleAwareRedirect.js";
import { EventLinkedPlannerBootstrap } from "../../editor/EventLinkedPlannerBootstrap.js";
import { ClientEventPage } from "../../../pages/ClientEventPage.js";
import { ClientHomePage } from "../../../pages/ClientHomePage.js";
import { PricingRoute, SUBSCRIPTIONS_TITLE } from "../../../pages/SubscriptionsNotPublicPage.js";
import { useAuthStore } from "../../../stores/auth-store.js";

// ---------------------------------------------------------------------------
// Every page that can do nothing until the sign-in service has said who is
// here. Its script may ask on a line that has gone dead, and then nobody ever
// answers: these pages stood at "Checking access…" and the like for as long as
// somebody stayed, with nothing to press (T-1096). The times stand in figures.
// ---------------------------------------------------------------------------

vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
// A browser that somebody has signed in on: the price page asks nobody else to wait.
vi.mock("../../../lib/clerk-session-hint.js", async (original) => ({
  ...await original<typeof import("../../../lib/clerk-session-hint.js")>(), hasLikelyClerkSession: () => true,
}));

const EVENT = "11111111-1111-4111-8111-111111111111";
const LONG = "This is taking longer than usual.";
const nobodyYet = useAuthStore.getState();
const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function Elsewhere(): ReactElement {
  return <p>Now at {useLocation().pathname}</p>;
}

beforeEach(() => {
  vi.useFakeTimers();
  useAuthStore.setState({ isLoading: true, isAuthenticated: false, user: null });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  useAuthStore.setState(nobodyYet, true);
});

describe.each([
  { name: "a page for the venue's own people", page: <ProtectedRoute><p>The desk</p></ProtectedRoute>,
    waits: "Checking access…", long: `Checking access…${LONG}`, next: "Now at /login" },
  { name: "the way to somebody's own first page", page: <RoleAwareRedirect />,
    waits: "Opening your workspace…", long: LONG, next: "Now at /plan" },
  { name: "the price page", page: <PricingRoute admin={<p>The draft prices</p>} />,
    waits: "Checking who is signed in…", long: `Checking who is signed in…${LONG}`, next: SUBSCRIPTIONS_TITLE },
  { name: "a client's own events", page: <ClientHomePage />,
    waits: "Opening your events…", long: LONG, next: "Sign in to see your events and plans." },
  { name: "one of a client's events", page: <ClientEventPage />,
    waits: "Opening your event schedule…", long: LONG, next: "Sign in to see the event shared with your account." },
  { name: "the layouts of an event", page: <EventLinkedPlannerBootstrap eventId={EVENT} spaceSlug={null} carriedSearch="" />,
    waits: "Checking your account…", long: LONG, next: "Sign in to open this event's layouts" },
])("$name, while nobody has said who is here", ({ page, waits, long, next }) => {
  it("says after 25 seconds that it takes long and offers to begin again, and goes on when the answer comes", async () => {
    render(
      <MemoryRouter initialEntries={[`/here/${EVENT}`]}>
        <Routes><Route path="/here/:eventId" element={page} /><Route path="*" element={<Elsewhere />} /></Routes>
      </MemoryRouter>,
    );
    await pass(24_999);
    expect(screen.getByRole("status").textContent).toBe(waits);
    expect(screen.queryByRole("button")).toBeNull();
    await pass(1);
    expect(screen.getByRole("status").textContent).toBe(long);
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    // The page whole, past the browser's own store.
    expect(reload).toHaveBeenCalledExactlyOnceWith(true);

    act(() => { useAuthStore.setState({ isLoading: false }); });
    expect(screen.getByText(next)).toBeDefined();
    expect(screen.queryByText(LONG)).toBeNull();
  });
});
