import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "../../stores/auth-store.js";
import { DashboardPage } from "../DashboardPage.js";

// ---------------------------------------------------------------------------
// The accepted proposals whose agreement nobody has signed have an address of
// their own (/dashboard?view=proposals&agreement=unsigned), beside the
// deposits' own. The desk shows one of the two lists at a time, so each takes
// the other's place in the address. The desk is stubbed to say what it was
// handed.
// ---------------------------------------------------------------------------

interface Handed {
  readonly depositsAsked?: boolean;
  readonly agreementsAsked?: boolean;
  readonly onDepositsShown?: (shown: boolean) => void;
  readonly onAgreementsShown?: (shown: boolean) => void;
  readonly onOpenDeal?: (opportunityId: string) => void;
}

interface Framed {
  readonly children: ReactNode;
  readonly onViewChange: (view: "search") => void;
}

vi.mock("../../components/dashboard/DashboardLayout.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../components/dashboard/DashboardLayout.js")>();
  return { ...actual, DashboardLayout: ({ children, onViewChange }: Framed) => (
    <main><button type="button" onClick={() => { onViewChange("search"); }}>Clients</button>{children}</main>
  ) };
});
vi.mock("../../components/dashboard/ProposalsDesk.js", () => ({
  ProposalsDesk: ({ depositsAsked, agreementsAsked, onDepositsShown, onAgreementsShown, onOpenDeal }: Handed) => (
    <>
      <p>{agreementsAsked === true ? "Those not signed" : depositsAsked === true ? "Those with no deposit" : "Every proposal"}</p>
      <button type="button" onClick={() => { onAgreementsShown?.(true); }}>Only those not signed</button>
      <button type="button" onClick={() => { onAgreementsShown?.(false); }}>All of them</button>
      <button type="button" onClick={() => { onDepositsShown?.(true); }}>Only those with no deposit</button>
      <button type="button" onClick={() => { onOpenDeal?.("00000000-0000-4000-8000-000000009512"); }}>Open its deal</button>
    </>
  ),
}));
vi.mock("../../components/dashboard/PipelineDesk.js", () => ({ PipelineDesk: () => <p>The Pipeline desk</p> }));
vi.mock("../../components/dashboard/ClientsDesk.js", () => ({ ClientsDesk: () => <p>The Clients desk</p> }));
vi.mock("../../components/dashboard/EnquiriesView.js", async () => {
  const { Link } = await import("react-router-dom");
  return {
    EnquiriesView: ({ agreementsHref }: { readonly agreementsHref?: string | null }) => (
      typeof agreementsHref === "string" ? <Link to={agreementsHref}>Agreements not signed</Link> : <p>No way to the agreements</p>
    ),
  };
});
vi.mock("../../components/dashboard/ReviewsView.js", () => ({ ReviewsView: () => null }));
vi.mock("../../components/dashboard/LoadoutsView.js", () => ({ LoadoutsView: () => null }));
vi.mock("../../components/dashboard/VenueSettings.js", () => ({ VenueSettings: () => null }));
vi.mock("../../components/dashboard/AdminPanel.js", () => ({ AdminPanel: () => null }));
vi.mock("../../components/dashboard/inventory/InventoryPanel.js", () => ({ InventoryPanel: () => null }));
vi.mock("../../components/dashboard/ExecutiveAnalyticsView.js", () => ({ ExecutiveAnalyticsView: () => null }));
vi.mock("../../components/dashboard/OnboardingView.js", () => ({ OnboardingView: () => null }));
vi.mock("../../components/dashboard/rota/RotaView.js", () => ({ RotaView: () => null }));

function Address(): ReactNode {
  const location = useLocation();
  return <output aria-label="Address">{location.search}</output>;
}

const address = (): string | null => screen.getByRole("status", { name: "Address" }).textContent;
const openAt = (search: string): void => {
  render(<MemoryRouter initialEntries={[`/dashboard${search}`]}><DashboardPage /><Address /></MemoryRouter>);
};
const press = (name: string): void => { fireEvent.click(screen.getByRole("button", { name })); };

beforeEach(() => {
  useAuthStore.getState().setUser({ id: "staff-1", email: "staff@example.test", name: "Catherine Tait", role: "staff", platformRole: "none", venueId: "venue-a" });
});
afterEach(() => {
  cleanup();
  useAuthStore.getState().setUser(null);
});

describe("the address of the proposals whose agreement nobody has signed", () => {
  it("opens the desk on them, and on every proposal with another word", () => {
    openAt("?view=proposals&agreement=unsigned");
    expect(screen.getByText("Those not signed")).toBeDefined();
    cleanup();
    openAt("?view=proposals&agreement=signed");
    expect(screen.getByText("Every proposal")).toBeDefined();
  });

  it("is where the first screen's line leads, in one press", () => {
    openAt("");
    fireEvent.click(screen.getByRole("link", { name: "Agreements not signed" }));
    expect(address()).toBe("?view=proposals&agreement=unsigned");
    expect(screen.getByText("Those not signed")).toBeDefined();
  });

  it("follows what the desk shows, one list at a time, and keeps the proposal that is open", () => {
    openAt("?view=proposals&proposal=00000000-0000-4000-8000-000000009513&deposit=to_come");
    press("Only those not signed");
    expect(address()).toBe("?view=proposals&proposal=00000000-0000-4000-8000-000000009513&agreement=unsigned");
    expect(screen.getByText("Those not signed")).toBeDefined();
    press("Only those with no deposit");
    expect(address()).toBe("?view=proposals&proposal=00000000-0000-4000-8000-000000009513&deposit=to_come");
    press("Only those not signed");
    press("All of them");
    expect(address()).toBe("?view=proposals&proposal=00000000-0000-4000-8000-000000009513");
  });

  it("is left behind with the desk", () => {
    openAt("?view=proposals&agreement=unsigned");
    press("Open its deal");
    expect(screen.getByText("The Pipeline desk")).toBeDefined();
    expect(address()).not.toContain("agreement");
    cleanup();
    openAt("?view=proposals&agreement=unsigned");
    press("Clients");
    expect(address()).toBe("?view=search");
  });
});
