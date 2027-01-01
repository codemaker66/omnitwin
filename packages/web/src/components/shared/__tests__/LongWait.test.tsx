import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProtectedRoute } from "../../auth/ProtectedRoute.js";
import { RoleAwareRedirect } from "../../auth/RoleAwareRedirect.js";
import { EventLinkedPlannerBootstrap } from "../../editor/EventLinkedPlannerBootstrap.js";
import { ClientEventPage } from "../../../pages/ClientEventPage.js";
import { ClientHomePage } from "../../../pages/ClientHomePage.js";
import { LongWaitPanel, LongWaitStatus } from "../LongWait.js";
import { PricingRoute, SUBSCRIPTIONS_TITLE } from "../../../pages/SubscriptionsNotPublicPage.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";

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

// A staff page that waited to hear who is signed in leads on to the sign-in page, which waits for its form: "Try again" came
// 25 seconds after the second began, so up to 50 after somebody had sat down before it.
describe("one wait over two pages", () => {
  /** What stands on the second page, after a first that waited and the time its own code took to come. */
  async function secondPageAfter(first: number, between: number): Promise<void> {
    const { unmount } = render(<LongWaitPanel>Checking access…</LongWaitPanel>);
    await pass(first);
    unmount();
    await pass(between);
    render(<LongWaitStatus>Loading secure sign-in.</LongWaitStatus>);
  }

  it("offers to begin again 25 seconds after the first page began to wait", async () => {
    await secondPageAfter(20_000, 2_000);
    await pass(2_999);
    expect(screen.getByRole("status").textContent).toBe("Loading secure sign-in.");
    await pass(1);
    expect(screen.getByRole("status").textContent).toBe(LONG);
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });

  it("never goes back to words that say it has just begun", async () => {
    await secondPageAfter(30_000, 300);
    expect(screen.getByRole("status").textContent).toBe(LONG);
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
  });

  it("takes a wait that comes later for one of its own", async () => {
    await secondPageAfter(20_000, 5_000);
    await pass(24_999);
    expect(screen.queryByText(LONG)).toBeNull();
    await pass(1);
    expect(screen.getByRole("status").textContent).toBe(LONG);
  });
});

describe("the waits of somebody who is signed in", () => {
  const FIONA: AuthUser = { id: "00000000-0000-4000-8000-0000000000f1", name: "Fiona", email: "fiona@example.test", role: "client", platformRole: "none", venueId: null };
  const events = (): ReturnType<typeof render> => render(<LongWaitStatus>Opening your events…</LongWaitStatus>);

  it("do not begin with the time that signing in took", async () => {
    const { unmount } = render(<LongWaitPanel>Checking access…</LongWaitPanel>);
    await pass(22_000);
    act(() => { useAuthStore.setState({ isLoading: false, isAuthenticated: true, user: FIONA }); });
    unmount();
    events();
    await pass(24_999);
    expect(screen.getByRole("status").textContent).toBe("Opening your events…");
    await pass(1);
    expect(screen.getByRole("status").textContent).toBe(LONG);
  });

  it("are each their own, going to and fro between a list and what is on it", async () => {
    useAuthStore.setState({ isLoading: false, isAuthenticated: true, user: FIONA });
    // Six pages, each there in four seconds and looked at for three.
    for (let page = 0; page < 6; page += 1) {
      const { unmount } = events();
      await pass(4_000);
      expect(screen.getByRole("status").textContent).toBe("Opening your events…");
      unmount();
      await pass(3_000);
    }
  });
});
