import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProposalArrival } from "../../components/dashboard/proposals/start-from-enquiry.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { DashboardPage } from "../DashboardPage.js";

// ---------------------------------------------------------------------------
// "Write the proposal" on an enquiry opens the Proposals desk on the proposal.
// That it comes from its enquiry is told to the desk once, beside the address
// and never in it: a reload, Back or a link shared tells it nothing.
// ---------------------------------------------------------------------------

const PROPOSAL = "00000000-0000-4000-8000-000000009513";
const { told } = vi.hoisted(() => ({ told: vi.fn() }));

vi.mock("../../components/dashboard/DashboardLayout.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../components/dashboard/DashboardLayout.js")>();
  return { ...actual, DashboardLayout: ({ children }: { readonly children: ReactNode }) => <main>{children}</main> };
});
vi.mock("../../components/dashboard/ProposalsDesk.js", () => ({
  ProposalsDesk: function Desk({ proposalId, arrival, onArrivalTaken }: { readonly proposalId: string | null; readonly arrival: ProposalArrival | null; readonly onArrivalTaken: () => void }) {
    useEffect(() => {
      if (arrival === null) return;
      told(arrival);
      onArrivalTaken();
    }, [arrival, onArrivalTaken]);
    return <p>Proposal {proposalId ?? "none"}</p>;
  },
}));
vi.mock("../../components/dashboard/EnquiriesView.js", () => ({
  EnquiriesView: ({ onOpenProposal }: { readonly onOpenProposal: (arrival: ProposalArrival) => void }) => (
    <button type="button" onClick={() => { onOpenProposal({ proposalId: PROPOSAL, made: true }); }}>Write the proposal</button>
  ),
}));
vi.mock("../../components/dashboard/PipelineDesk.js", () => ({ PipelineDesk: () => null }));
vi.mock("../../components/dashboard/ClientsDesk.js", () => ({ ClientsDesk: () => null }));
vi.mock("../../components/dashboard/ReviewsView.js", () => ({ ReviewsView: () => null }));
vi.mock("../../components/dashboard/LoadoutsView.js", () => ({ LoadoutsView: () => null }));
vi.mock("../../components/dashboard/VenueSettings.js", () => ({ VenueSettings: () => null }));
vi.mock("../../components/dashboard/AdminPanel.js", () => ({ AdminPanel: () => null }));
vi.mock("../../components/dashboard/inventory/InventoryPanel.js", () => ({ InventoryPanel: () => null }));
vi.mock("../../components/dashboard/ExecutiveAnalyticsView.js", () => ({ ExecutiveAnalyticsView: () => null }));
vi.mock("../../components/dashboard/OnboardingView.js", () => ({ OnboardingView: () => null }));
vi.mock("../../components/dashboard/rota/RotaView.js", () => ({ RotaView: () => null }));

function Address(): ReactNode {
  const { search, state } = useLocation() as { readonly search: string; readonly state: unknown };
  return <><output aria-label="Address">{search}</output><output aria-label="Beside it">{JSON.stringify(state)}</output></>;
}
const shown = (name: string): string | null => screen.getByRole("status", { name }).textContent;

function open(entry: string | { readonly pathname: string; readonly search: string; readonly state: unknown }): ReturnType<typeof createMemoryRouter> {
  const router = createMemoryRouter([{ path: "/dashboard", element: <><DashboardPage /><Address /></> }], { initialEntries: [entry] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  told.mockClear();
  useAuthStore.getState().setUser({ id: "isla", email: "isla@example.test", name: "Isla Reid", role: "sales", platformRole: "none", venueId: "venue-a" });
});
afterEach(() => { cleanup(); useAuthStore.getState().setUser(null); });

describe("a proposal opened from its enquiry", () => {
  it("is open on its desk, which is told once, and the address says only which it is", async () => {
    const router = open("/dashboard");
    fireEvent.click(screen.getByRole("button", { name: "Write the proposal" }));
    expect(await screen.findByText(`Proposal ${PROPOSAL}`)).toBeDefined();
    expect(told).toHaveBeenCalledExactlyOnceWith({ proposalId: PROPOSAL, made: true });
    expect(shown("Address")).toBe(`?view=proposals&proposal=${PROPOSAL}`);
    // The browser keeps what stands beside the address over a reload, so it is taken out.
    expect(shown("Beside it")).toBe("null");
    // Back is the enquiry, in one press; Forward opens the proposal and tells nothing.
    await act(async () => { await router.navigate(-1); });
    expect(screen.getByRole("button", { name: "Write the proposal" })).toBeDefined();
    await act(async () => { await router.navigate(1); });
    expect(await screen.findByText(`Proposal ${PROPOSAL}`)).toBeDefined();
    expect(told).toHaveBeenCalledOnce();
  });

  it("is told nothing where the address is a link, or something else stands beside it", async () => {
    open({ pathname: "/dashboard", search: `?view=proposals&proposal=${PROPOSAL}`, state: { proposalFromEnquiry: "yes" } });
    expect(await screen.findByText(`Proposal ${PROPOSAL}`)).toBeDefined();
    expect(told).not.toHaveBeenCalled();
  });
});
