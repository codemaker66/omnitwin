import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { DashboardLayout, forgetKnownVenueNames } from "../DashboardLayout.js";
import { namesMissingTheirWords } from "../../../test/control-names.js";

// The staff header on every staff page: each control is called by the words
// it shows, so a person who says what they see ("click Find") is understood,
// at every width (the test document draws no style sheet, so the words a
// narrow window keeps for the screen reader alone count as shown here).

const mocks = vi.hoisted(() => ({ venue: vi.fn(), unreadCount: vi.fn() }));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: mocks.venue }));
vi.mock("../../../api/notifications.js", () => ({ getUnreadNotificationCount: mocks.unreadCount }));
vi.mock("../../../lib/requests-live.js", () => ({ listensForFloorRequests: () => false, subscribeRequestsLive: () => () => undefined }));
vi.mock("../../../lib/e2e-auth-bypass.js", () => ({ isE2EAuthBypassEnabled: () => false }));
vi.mock("../../shared/ToastContainer.js", () => ({ ToastContainer: () => null }));
vi.mock("../NotificationCenter.js", () => ({ NotificationCenter: () => null }));

const admin: AuthUser = {
  id: "admin-1", name: "Elaine Campbell", email: "",
  role: "admin", platformRole: "none", venueId: "venue-a",
};

function renderShell(): void {
  render(<MemoryRouter initialEntries={["/dashboard?view=inventory"]}><DashboardLayout activeView="inventory">
    <h1>Inventory workspace</h1>
  </DashboardLayout></MemoryRouter>);
}

beforeEach(() => {
  forgetKnownVenueNames();
  mocks.venue.mockResolvedValue({ name: "Trades Hall" });
  mocks.unreadCount.mockResolvedValue(3);
  useAuthStore.getState().setUser(admin);
});
afterEach(() => { cleanup(); useAuthStore.getState().setUser(null); });

describe("the staff header names each control by the words on it", () => {
  it("calls the account button by the initials, name and role it shows, then says it is the account", async () => {
    renderShell();
    await screen.findByText("Trades Hall");
    expect(screen.getByRole("button", { name: "EC Elaine Campbell Venue admin , account" })).toBeTruthy();
  });

  it("calls Find by its word, which stays its name where a narrow window shows only the magnifier", async () => {
    renderShell();
    await screen.findByText("Trades Hall");
    const find = screen.getByRole("button", { name: "Find" });
    expect(find.getAttribute("aria-label")).toBeNull();
    expect(find.getAttribute("aria-keyshortcuts")).toBe("Control+K Meta+K");
  });

  it("leaves no control in the header whose name drops the words it shows", async () => {
    renderShell();
    await screen.findByText("Trades Hall");
    await screen.findByRole("button", { name: /^Notifications: 3 unread/u });
    expect(namesMissingTheirWords(document.body)).toEqual([]);
  });
});

describe("the header's words a narrow window keeps off the screen", () => {
  // The test document draws no style sheet, so the cases above cannot see a
  // word the sheet removes. Where the window is narrow, Find's word and the
  // account's name and role are clipped to nothing, never displayed none:
  // a clipped word is still read, a removed one is not.
  it("are clipped, never removed, wherever the sheet hides them", async () => {
    const { readFile } = await import("node:fs/promises");
    const css = (await readFile("src/components/dashboard/DashboardLayout.css", "utf8")).replace(/\/\*[\s\S]*?\*\//gu, "");
    for (const selector of [".dashboard-layout-find-label", ".dashboard-layout-account-name"]) {
      const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
        .filter((match) => (match[1] ?? "").split(",").some((part) => part.trim() === selector))
        .map((match) => match[2] ?? "");
      expect(rules.length, selector).toBeGreaterThan(1);
      for (const rule of rules) expect(rule, selector).not.toMatch(/display:\s*none/u);
      expect(rules.some((rule) => /clip: rect\(0, 0, 0, 0\)/u.test(rule)), selector).toBe(true);
    }
  });
});
