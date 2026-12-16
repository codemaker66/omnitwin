import { act, cleanup, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { DashboardLayout, forgetKnownVenueNames } from "../DashboardLayout.js";

// Every staff page is named by one first-level heading. Analytics, Settings,
// Loadouts and the platform's Admin and Stuck work draw none of their own;
// there the workspace's name is the heading, for a screen reader alone, and
// it gives way when a view draws its own.

const mocks = vi.hoisted(() => ({ venue: vi.fn() }));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.venue }));
vi.mock("../../../api/notifications.js", () => ({ getUnreadNotificationCount: () => Promise.resolve(0) }));
vi.mock("../../../lib/requests-live.js", () => ({ listensForFloorRequests: () => false, subscribeRequestsLive: () => () => undefined }));
vi.mock("../../../lib/e2e-auth-bypass.js", () => ({ isE2EAuthBypassEnabled: () => false }));
vi.mock("../../shared/ToastContainer.js", () => ({ ToastContainer: () => null }));
vi.mock("../NotificationCenter.js", () => ({ NotificationCenter: () => null }));

const manager: AuthUser = {
  id: "manager-1", name: "Elaine Campbell", email: "",
  role: "manager", platformRole: "none", venueId: "venue-a",
};

beforeEach(() => {
  forgetKnownVenueNames();
  mocks.venue.mockResolvedValue({ name: "Trades Hall" });
  useAuthStore.getState().setUser(manager);
});
afterEach(() => { cleanup(); useAuthStore.getState().setUser(null); });

describe("every staff page has one first-level heading", () => {
  it("names a view that draws no heading of its own after the workspace, unseen", async () => {
    render(<MemoryRouter initialEntries={["/dashboard?view=settings"]}><DashboardLayout activeView="settings">
      <h2>Venue settings</h2>
    </DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe(screen.getByRole("main").getAttribute("aria-label"));
    expect(headings[0]?.classList.contains("vv-sr-only")).toBe(true);
  });

  it("leaves a view's own heading as the only one, even when it arrives late", async () => {
    let arrive: () => void = () => undefined;
    function LateHeading(): React.ReactElement {
      const [here, setHere] = useState(false);
      arrive = () => { setHere(true); };
      return here ? <h1>Enquiries</h1> : <p>Opening…</p>;
    }
    render(<MemoryRouter initialEntries={["/dashboard?view=enquiries"]}><DashboardLayout activeView="enquiries">
      <LateHeading />
    </DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    act(() => { arrive(); });
    await vi.waitFor(() => {
      expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["Enquiries"]);
    });
  });
});
