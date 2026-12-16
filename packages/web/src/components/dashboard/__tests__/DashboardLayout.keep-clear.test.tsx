import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { DashboardLayout, forgetKnownVenueNames } from "../DashboardLayout.js";

// The staff header stays at the top of the window (position: sticky) while the
// page scrolls under it. A control the keyboard moves to is scrolled into view
// by the browser, which stops short of the page's scroll padding: so that
// padding is the header's height, kept as the header wraps on a phone, and the
// focused control is never left beneath it (WCAG 2.4.11).

const mocks = vi.hoisted(() => ({ venue: vi.fn() }));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.venue }));
vi.mock("../../../api/notifications.js", () => ({ getUnreadNotificationCount: () => Promise.resolve(0) }));
vi.mock("../../../lib/requests-live.js", () => ({ listensForFloorRequests: () => false, subscribeRequestsLive: () => () => undefined }));
vi.mock("../../../lib/e2e-auth-bypass.js", () => ({ isE2EAuthBypassEnabled: () => false }));
vi.mock("../../shared/ToastContainer.js", () => ({ ToastContainer: () => null }));
vi.mock("../NotificationCenter.js", () => ({ NotificationCenter: () => null }));

const staff: AuthUser = {
  id: "staff-1", name: "Elaine Campbell", email: "",
  role: "staff", platformRole: "none", venueId: "venue-a",
};

/** The header measures as tall as `height`; everything else as nothing. */
function headerHeight(height: { current: number }): void {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element): DOMRect {
    return this.classList.contains("dashboard-layout-header")
      ? new DOMRect(0, 0, 1366, height.current)
      : new DOMRect(0, 0, 0, 0);
  });
}

/** The size watchers the shell started, so a spec can say the header changed size. */
const watchers: (() => void)[] = [];
class RecordingResizeObserver {
  readonly #callback: () => void;
  constructor(callback: () => void) { this.#callback = callback; }
  observe(): void { watchers.push(this.#callback); }
  unobserve(): void { /* nothing to stop */ }
  disconnect(): void {
    const at = watchers.indexOf(this.#callback);
    if (at >= 0) watchers.splice(at, 1);
  }
}

beforeEach(() => {
  forgetKnownVenueNames();
  mocks.venue.mockResolvedValue({ name: "Trades Hall" });
  useAuthStore.getState().setUser(staff);
  vi.stubGlobal("ResizeObserver", RecordingResizeObserver);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  watchers.splice(0);
  useAuthStore.getState().setUser(null);
  document.documentElement.style.removeProperty("scroll-padding-top");
});

describe("the sticky staff header keeps the focused control clear of it", () => {
  it("pads the page's scrolling by the header's height, and follows the header when it wraps", async () => {
    const height = { current: 80 };
    headerHeight(height);
    const view = render(<MemoryRouter initialEntries={["/dashboard?view=rota"]}><DashboardLayout activeView="rota">
      <h1>Rota</h1>
    </DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    expect(document.documentElement.style.scrollPaddingTop).toBe("80px");

    // A phone's header wraps onto a second row.
    height.current = 132.4;
    act(() => { for (const watcher of [...watchers]) watcher(); });
    expect(document.documentElement.style.scrollPaddingTop).toBe("133px");

    // Leaving the staff pages leaves the page's own scrolling as it was.
    view.unmount();
    expect(document.documentElement.style.scrollPaddingTop).toBe("");
  });

  it("pads nothing where no header is drawn (the wall display)", () => {
    headerHeight({ current: 80 });
    render(<MemoryRouter initialEntries={["/hallkeeper/today?register=wall"]}><DashboardLayout chrome="none">
      <h1>The Day Board</h1>
    </DashboardLayout></MemoryRouter>);
    expect(document.documentElement.style.scrollPaddingTop).toBe("");
  });
});
