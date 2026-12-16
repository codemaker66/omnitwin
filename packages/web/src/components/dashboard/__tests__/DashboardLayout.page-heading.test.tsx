import { act, cleanup, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { DashboardLayout, forgetKnownVenueNames } from "../DashboardLayout.js";

// A staff page is named by one first-level heading. Analytics, Settings,
// Loadouts and Stuck work draw their own title as one. Where a view draws
// none (the platform's Admin, a view's error and loading states), the
// workspace's name is the heading, for a screen reader alone. It gives way
// when a view draws its own, or when a view's heading of another level
// already says the workspace's name: the name is never said twice.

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
      <h2>No venue assigned</h2>
    </DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe(screen.getByRole("main").getAttribute("aria-label"));
    expect(headings[0]?.classList.contains("vv-sr-only")).toBe(true);
  });

  it("adds nothing where the view's own heading already says the workspace's name", async () => {
    render(<MemoryRouter initialEntries={["/dashboard?view=settings"]}><DashboardLayout activeView="settings">
      <h2>Venue settings</h2>
    </DashboardLayout></MemoryRouter>);
    await screen.findByText("Trades Hall");
    expect(screen.getByRole("main").getAttribute("aria-label")).toBe("Venue settings");
    expect(screen.queryAllByRole("heading", { level: 1 })).toEqual([]);
    expect(screen.getAllByRole("heading", { name: "Venue settings" })).toHaveLength(1);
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

describe("the workspace's unseen heading", () => {
  // Clipped to nothing, it is still read by every check that weighs text
  // against its ground, so it carries its own ink and ground, never the
  // body's forest ink on the dark workspace.
  it("carries its own ink and ground", async () => {
    const { readFile } = await import("node:fs/promises");
    const css = (await readFile("src/components/dashboard/DashboardLayout.css", "utf8")).replace(/\/\*[\s\S]*?\*\//gu, "");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
      .filter((match) => /\[data-workspace-heading\]/u.test(match[1] ?? ""))
      .map((match) => match[2] ?? "");
    expect(rules.some((rule) => /(^|;)\s*color:\s*#fff7e8/u.test(rule) && /background:\s*#132b25/u.test(rule))).toBe(true);
  });
});
