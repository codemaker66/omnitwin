import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClientRef } from "../../components/dashboard/clients/clients-desk-format.js";
import type { DashboardView } from "../../components/dashboard/DashboardLayout.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { DashboardPage } from "../DashboardPage.js";

// ---------------------------------------------------------------------------
// Which desk the page opens, and the way from a client to one of their
// enquiries and back (punch list #34): an enquiry pressed in a client's file
// once opened the whole list, with no word of which one it was. The desks are
// stubbed to say what they were handed and to press what they were given.
// ---------------------------------------------------------------------------

const CLIENT = "00000000-0000-4000-8000-000000003401";
const ENQUIRY = "00000000-0000-4000-8000-000000003402";
const CLIENT_OPEN = `?view=search&client=contact%3A${CLIENT}`;

vi.mock("../../components/dashboard/DashboardLayout.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../components/dashboard/DashboardLayout.js")>();
  return {
    ...actual,
    DashboardLayout: ({ children, onViewChange }: { readonly children: ReactNode; readonly onViewChange: (view: DashboardView) => void }) => (
      <main>
        <button type="button" onClick={() => { onViewChange("enquiries"); }}>Enquiries</button>
        <button type="button" onClick={() => { onViewChange("search"); }}>Clients</button>
        {children}
      </main>
    ),
  };
});
vi.mock("../../components/dashboard/EnquiriesView.js", () => ({
  EnquiriesView: ({ initialSelectedId, onDetailClose }: { readonly initialSelectedId?: string | null; readonly onDetailClose?: () => void }) => (
    <section>
      <p>Enquiry open: {initialSelectedId ?? "none"}</p>
      {onDetailClose !== undefined && <button type="button" onClick={onDetailClose}>Back to profile</button>}
    </section>
  ),
}));
vi.mock("../../components/dashboard/ClientsDesk.js", () => ({
  ClientsDesk: ({ client, onViewEnquiry }: { readonly client: ClientRef | null; readonly onViewEnquiry: (enquiryId: string) => void }) => (
    <section>
      <p>Client open: {client?.id ?? "none"}</p>
      <button type="button" onClick={() => { onViewEnquiry(ENQUIRY); }}>Their enquiry</button>
    </section>
  ),
}));
vi.mock("../../components/dashboard/VenueSettings.js", () => ({ VenueSettings: () => <p>The venue settings</p> }));
vi.mock("../../components/dashboard/AdminPanel.js", () => ({ AdminPanel: () => <p>The venue registry</p> }));

function Address(): ReactNode {
  return <output aria-label="Address">{useLocation().search}</output>;
}

function open(search: string): void {
  useAuthStore.getState().setUser({
    id: "admin-1", email: "admin@example.test", name: "Catherine Tait", role: "admin", platformRole: "admin", venueId: "venue-a",
  });
  render(<MemoryRouter initialEntries={[`/dashboard${search}`]}><DashboardPage /><Address /></MemoryRouter>);
}

const press = (name: string): void => { fireEvent.click(screen.getByRole("button", { name })); };

afterEach(() => {
  cleanup();
  useAuthStore.getState().setUser(null);
});

describe("the desk the page opens", () => {
  it.each([
    ["settings", "The venue settings", "The venue registry"],
    ["admin", "The venue registry", "The venue settings"],
  ])("is its own for ?view=%s", (view, desk, other) => {
    open(`?view=${view}`);
    expect(screen.getByText(desk)).toBeDefined();
    expect(screen.queryByText(other)).toBeNull();
  });
});

describe("an enquiry opened from a client", () => {
  it("is the one that was pressed, and its way back leads to that client", () => {
    open(CLIENT_OPEN);
    press("Their enquiry");
    expect(screen.getByText(`Enquiry open: ${ENQUIRY}`)).toBeDefined();
    expect(screen.queryByText(/^Client open/u)).toBeNull();

    press("Back to profile");
    expect(screen.getByText(`Client open: ${CLIENT}`)).toBeDefined();
    expect(screen.queryByText(/^Enquiry open/u)).toBeNull();
    expect(screen.getByRole("status", { name: "Address" }).textContent).toBe(CLIENT_OPEN);
  });

  it("is let go of, with its way back, once a desk is chosen in the header", () => {
    open(CLIENT_OPEN);
    press("Their enquiry");
    press("Enquiries");
    expect(screen.getByText("Enquiry open: none")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Back to profile" })).toBeNull();
  });

  // The address still names the client's desk then, so nothing but the press itself can change what is shown.
  it("gives way to that client when Clients is chosen in the header", () => {
    open(CLIENT_OPEN);
    press("Their enquiry");
    press("Clients");
    expect(screen.getByText(`Client open: ${CLIENT}`)).toBeDefined();
    expect(screen.queryByText(/^Enquiry open/u)).toBeNull();
  });
});
