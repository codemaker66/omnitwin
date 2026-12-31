import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";
import { DashboardPage } from "../DashboardPage.js";

// ---------------------------------------------------------------------------
// Whose next setup sheets the first screen names (T-1159): the dashboard hands
// the Enquiries desk the venue for its own floor (setupSheetsVenueOf), and
// none for anyone else, for whom nothing is asked.
// ---------------------------------------------------------------------------

vi.mock("../../components/dashboard/DashboardLayout.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../components/dashboard/DashboardLayout.js")>();
  return { ...actual, DashboardLayout: ({ children }: { readonly children: ReactNode }) => <main>{children}</main> };
});

vi.mock("../../components/dashboard/EnquiriesView.js", () => ({
  EnquiriesView: ({ setupSheetsVenueId }: { readonly setupSheetsVenueId?: string | null }) => (
    <p data-testid="enquiries">{setupSheetsVenueId === undefined ? "undefined" : String(setupSheetsVenueId)}</p>
  ),
}));

const person = (role: string, venueId: string | null, platformRole: AuthUser["platformRole"] = "none"): AuthUser => ({
  id: "user-1", email: `${role}@example.test`, name: "Fixture person", role, platformRole, venueId,
});

function handed(user: AuthUser): string | null {
  useAuthStore.getState().setUser(user);
  render(<MemoryRouter initialEntries={["/dashboard"]}><DashboardPage /></MemoryRouter>);
  return screen.getByTestId("enquiries").textContent;
}

afterEach(() => {
  cleanup();
  useAuthStore.getState().setUser(null);
});

describe("the venue whose next setup sheets the first screen names", () => {
  it.each(["admin", "manager", "staff", "hallkeeper"])("is the venue's own for its %s", (role) => {
    expect(handed(person(role, "venue-1"))).toBe("venue-1");
  });

  it.each([
    ["sales, who open no sheet", person("sales", "venue-1")],
    ["a planner, whose own plan is not the venue's week", person("planner", "venue-1")],
    ["a platform admin at no venue", person("admin", null, "admin")],
  ])("is none for %s", (_, user) => {
    expect(handed(user)).toBe("null");
  });
});
