import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "../../stores/auth-store.js";
import { DashboardPage } from "../DashboardPage.js";

// ---------------------------------------------------------------------------
// The accepted proposals with no deposit on record have an address of their
// own (/dashboard?view=proposals&deposit=to_come), so that a link can open the
// Proposals desk on them, a reload stays there, and another view leaves it
// behind. The desk is stubbed to say what it was handed. So is the first
// screen, which also hands on the way to the requests that wait (T-1117).
// ---------------------------------------------------------------------------

interface Handed {
  readonly depositsAsked?: boolean;
  readonly onDepositsShown?: (shown: boolean) => void;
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
  ProposalsDesk: ({ depositsAsked, onDepositsShown, onOpenDeal }: Handed) => (
    <>
      <p>{depositsAsked === true ? "Those with no deposit" : "Every proposal"}</p>
      <button type="button" onClick={() => { onDepositsShown?.(true); }}>Only those</button>
      <button type="button" onClick={() => { onDepositsShown?.(false); }}>All of them</button>
      <button type="button" onClick={() => { onOpenDeal?.("00000000-0000-4000-8000-000000009512"); }}>Open its deal</button>
    </>
  ),
}));
vi.mock("../../components/dashboard/PipelineDesk.js", () => ({ PipelineDesk: () => <p>The Pipeline desk</p> }));
vi.mock("../../components/dashboard/ClientsDesk.js", () => ({ ClientsDesk: () => <p>The Clients desk</p> }));
vi.mock("../../components/dashboard/EnquiriesView.js", async () => {
  const { Link } = await import("react-router-dom");
  return {
    EnquiriesView: ({ depositsHref, requestsHref, makesPasses }: { readonly depositsHref?: string | null; readonly requestsHref?: string | null; readonly makesPasses?: boolean }) => (
      <>
        <p>{makesPasses === true ? "Asks for the suppliers without a page" : "Says nothing of suppliers"}</p>
        {typeof depositsHref === "string" ? <Link to={depositsHref}>Deposits not on record</Link> : <p>No way to the deposits</p>}
        {typeof requestsHref === "string" ? <Link to={requestsHref}>Requests waiting</Link> : <p>No way to the requests</p>}
      </>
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

beforeEach(() => {
  useAuthStore.getState().setUser({ id: "staff-1", email: "staff@example.test", name: "Catherine Tait", role: "staff", platformRole: "none", venueId: "venue-a" });
});
afterEach(() => {
  cleanup();
  useAuthStore.getState().setUser(null);
});

describe("the way from the first screen to the requests that wait", () => {
  it.each(["admin", "manager", "staff"] as const)("leads a venue's %s to the Day Board, on the one to answer first", (role) => {
    useAuthStore.getState().setUser({ id: "staff-1", email: "staff@example.test", name: "Catherine Tait", role, platformRole: "none", venueId: "venue-a" });
    openAt("");
    expect(screen.getByRole("link", { name: "Requests waiting" }).getAttribute("href")).toBe("/hallkeeper/today?request=first");
  });

  it("is not offered to sales, who has this screen and may neither answer a request nor open the Day Board", () => {
    useAuthStore.getState().setUser({ id: "staff-1", email: "staff@example.test", name: "Catherine Tait", role: "sales", platformRole: "none", venueId: "venue-a" });
    openAt("");
    expect(screen.getByText("No way to the requests")).toBeDefined();
    // The same screen still leads them to their own work.
    expect(screen.getByRole("link", { name: "Deposits not on record" })).toBeDefined();
  });
});

describe("the suppliers who have no page yet", () => {
  it.each([["admin", true], ["manager", true], ["staff", true], ["sales", false], ["hallkeeper", false]] as const)("are said to whoever may send them one: %s, %s", (role, asked) => {
    useAuthStore.getState().setUser({ id: "staff-1", email: "staff@example.test", name: "Catherine Tait", role, platformRole: "none", venueId: "venue-a" });
    openAt("");
    expect(screen.queryByText("Asks for the suppliers without a page") !== null).toBe(asked);
  });
});

describe("the address of the proposals with no deposit on record", () => {
  it("opens the desk on them, and on every proposal without it or with another word", () => {
    openAt("?view=proposals&deposit=to_come");
    expect(screen.getByText("Those with no deposit")).toBeDefined();
    cleanup();
    openAt("?view=proposals&deposit=returned");
    expect(screen.getByText("Every proposal")).toBeDefined();
    cleanup();
    openAt("?view=proposals");
    expect(screen.getByText("Every proposal")).toBeDefined();
  });

  it("is where the first screen's line leads, in one press", () => {
    openAt("");
    fireEvent.click(screen.getByRole("link", { name: "Deposits not on record" }));
    expect(address()).toBe("?view=proposals&deposit=to_come");
    expect(screen.getByText("Those with no deposit")).toBeDefined();
  });

  it("follows what the desk shows, and keeps the proposal that is open", () => {
    openAt("?view=proposals&proposal=00000000-0000-4000-8000-000000009513");
    fireEvent.click(screen.getByRole("button", { name: "Only those" }));
    expect(address()).toBe("?view=proposals&proposal=00000000-0000-4000-8000-000000009513&deposit=to_come");
    expect(screen.getByText("Those with no deposit")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "All of them" }));
    expect(address()).toBe("?view=proposals&proposal=00000000-0000-4000-8000-000000009513");
  });

  it("is left behind with the desk", () => {
    openAt("?view=proposals&deposit=to_come");
    fireEvent.click(screen.getByRole("button", { name: "Open its deal" }));
    expect(screen.getByText("The Pipeline desk")).toBeDefined();
    expect(address()).not.toContain("deposit");
    cleanup();
    // By the menu as well as by the way to a deal.
    openAt("?view=proposals&deposit=to_come");
    fireEvent.click(screen.getByRole("button", { name: "Clients" }));
    expect(screen.getByText("The Clients desk")).toBeDefined();
    expect(address()).toBe("?view=search");
  });
});
