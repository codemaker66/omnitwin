import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProtectedRoute } from "../../components/auth/ProtectedRoute.js";
import { WORKSPACE_ROLES } from "../../lib/role-capabilities.js";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";
import { DashboardPage } from "../DashboardPage.js";

// ---------------------------------------------------------------------------
// The team's email about an enquiry links it on the Enquiries desk (T-963):
// /dashboard?view=enquiries&enquiry=:id, the address the API's enquiryDeskUrl
// builds. The desk opens that enquiry, where the layout a guest sent with it
// opens. The address is behind the venue's sign-in: nobody signed in is sent
// to sign in and brought back to it; a role outside the venue's workspace is
// refused. The desk is stubbed to say which enquiry it was asked to open.
// ---------------------------------------------------------------------------

const ENQUIRY = "00000000-0000-4000-8000-000000009631";
const LINK = `/dashboard?view=enquiries&enquiry=${ENQUIRY}`;

vi.mock("../../components/dashboard/DashboardLayout.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../components/dashboard/DashboardLayout.js")>();
  return {
    ...actual,
    DashboardLayout: ({ children, onViewChange }: { readonly children: ReactNode; readonly onViewChange: (view: "reviews") => void }) => (
      <main>
        <button type="button" onClick={() => { onViewChange("reviews"); }}>Reviews</button>
        {children}
      </main>
    ),
  };
});
vi.mock("../../components/dashboard/EnquiriesView.js", () => ({
  EnquiriesView: ({ initialSelectedId }: { readonly initialSelectedId?: string | null }) => (
    <p>{initialSelectedId === null || initialSelectedId === undefined ? "No enquiry open" : `Enquiry open: ${initialSelectedId}`}</p>
  ),
}));
vi.mock("../../components/dashboard/ReviewsView.js", () => ({ ReviewsView: () => <p>The reviews desk</p> }));
vi.mock("../../components/dashboard/ClientsDesk.js", () => ({ ClientsDesk: () => null }));
vi.mock("../../components/dashboard/PipelineDesk.js", () => ({ PipelineDesk: () => null }));
vi.mock("../../components/dashboard/LoadoutsView.js", () => ({ LoadoutsView: () => null }));
vi.mock("../../components/dashboard/VenueSettings.js", () => ({ VenueSettings: () => null }));
vi.mock("../../components/dashboard/AdminPanel.js", () => ({ AdminPanel: () => null }));
vi.mock("../../components/dashboard/inventory/InventoryPanel.js", () => ({ InventoryPanel: () => null }));
vi.mock("../../components/dashboard/ExecutiveAnalyticsView.js", () => ({ ExecutiveAnalyticsView: () => null }));
vi.mock("../../components/dashboard/ProposalsDesk.js", () => ({ ProposalsDesk: () => null }));
vi.mock("../../components/dashboard/OnboardingView.js", () => ({ OnboardingView: () => null }));
vi.mock("../../components/dashboard/rota/RotaView.js", () => ({ RotaView: () => null }));

function person(role: string): AuthUser {
  return { id: `${role}-1`, email: `${role}@example.test`, name: "Catherine Tait", role, platformRole: "none", venueId: "venue-a" };
}

function Address(): ReactNode {
  const location = useLocation();
  return <output aria-label="Address">{location.pathname + location.search}</output>;
}

/** The address opened as the router serves it: the staff page behind its guard. */
function open(address: string, user: AuthUser | null): void {
  useAuthStore.getState().setUser(user);
  render(
    <MemoryRouter initialEntries={[address]}>
      <Routes>
        <Route path="/dashboard" element={<ProtectedRoute allowedRoles={WORKSPACE_ROLES}><DashboardPage /></ProtectedRoute>} />
        <Route path="/login" element={<p>Sign in</p>} />
      </Routes>
      <Address />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  useAuthStore.getState().setUser(null);
});

describe("the enquiry the team's email links", () => {
  it.each(["sales", "manager", "hallkeeper", "staff", "admin"])("opens it on the Enquiries desk for %s", (role) => {
    open(LINK, person(role));
    expect(screen.getByText(`Enquiry open: ${ENQUIRY}`)).toBeDefined();
  });

  it("opens nothing for an address that names no enquiry it could be", () => {
    open("/dashboard?view=enquiries&enquiry=not-an-id", person("sales"));
    expect(screen.getByText("No enquiry open")).toBeDefined();
  });

  it("leaves it out of the address when the person moves to another desk", () => {
    open(LINK, person("manager"));
    fireEvent.click(screen.getByRole("button", { name: "Reviews" }));
    expect(screen.getByText("The reviews desk")).toBeDefined();
    expect(screen.getByRole("status", { name: "Address" }).textContent).toBe("/dashboard?view=reviews");
  });

  it("sends someone not signed in to sign in, and back to the same enquiry afterwards", () => {
    open(LINK, null);
    expect(screen.getByText("Sign in")).toBeDefined();
    const address = new URL(screen.getByRole("status", { name: "Address" }).textContent ?? "", "https://venue.example.test");
    expect(address.pathname).toBe("/login");
    expect(address.searchParams.get("returnTo")).toBe(LINK);
    expect(screen.queryByText(/Enquiry open/u)).toBeNull();
  });

  it("refuses a role outside the venue's workspace, and opens nothing", () => {
    open(LINK, person("caterer"));
    expect(screen.getByText("Access needed")).toBeDefined();
    expect(screen.queryByText(/Enquiry open/u)).toBeNull();
  });
});
