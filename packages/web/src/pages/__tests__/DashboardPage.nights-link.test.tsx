import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";
import { DashboardPage, nightFromSearchValue } from "../DashboardPage.js";

// ---------------------------------------------------------------------------
// The night open on the Nights desk is in the address, so a reload and the
// Day Board's line both come back to it: /dashboard?view=nights&night=<day>.
// The desk itself is stubbed: it says which night it was asked for, and opens
// and closes one as a person would.
// ---------------------------------------------------------------------------

vi.mock("../../components/dashboard/DashboardLayout.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../components/dashboard/DashboardLayout.js")>();
  return {
    ...actual,
    DashboardLayout: ({ children, onViewChange, surface }: { readonly children: ReactNode; readonly onViewChange: (view: "reviews") => void; readonly surface?: string }) => (
      <main data-surface={surface ?? "none"}>
        <button type="button" onClick={() => { onViewChange("reviews"); }}>Reviews</button>
        {children}
      </main>
    ),
  };
});
vi.mock("../../components/dashboard/ReviewsView.js", () => ({ ReviewsView: () => <p>The reviews desk</p> }));
vi.mock("../../components/dashboard/NightsDesk.js", () => ({
  NightsDesk: ({ nightDay, onNightShown }: { readonly nightDay?: string | null; readonly onNightShown?: (day: string | null) => void }) => (
    <section>
      <p>{nightDay === null || nightDay === undefined ? "No night asked for" : `Night asked for: ${nightDay}`}</p>
      <button type="button" onClick={() => { onNightShown?.("2027-06-04"); }}>Open Friday</button>
      <button type="button" onClick={() => { onNightShown?.(null); }}>Close it</button>
    </section>
  ),
}));

function person(role: string): AuthUser {
  return { id: `${role}-1`, email: `${role}@example.test`, name: "Fiona Shaw", role, platformRole: "none", venueId: "venue-a" };
}

function Address(): ReactNode {
  const location = useLocation();
  return <output aria-label="Address">{location.pathname + location.search}</output>;
}

function open(address: string, role: string): void {
  useAuthStore.getState().setUser(person(role));
  render(<MemoryRouter initialEntries={[address]}><DashboardPage /><Address /></MemoryRouter>);
}
const address = (): string | null => screen.getByRole("status", { name: "Address" }).textContent;

afterEach(() => {
  cleanup();
  useAuthStore.getState().setUser(null);
});

describe("the night in the address", () => {
  it.each(["staff", "manager", "admin"])("opens the night that it names, for %s, on the desks' own ground", (role) => {
    open("/dashboard?view=nights&night=2027-06-05", role);
    expect(screen.getByText("Night asked for: 2027-06-05")).toBeDefined();
    expect(screen.getByRole("main").dataset["surface"]).toBe("desk");
  });

  it("follows the night that is opened, and forgets it when it is closed", async () => {
    open("/dashboard?view=nights&night=2027-06-05", "manager");
    fireEvent.click(screen.getByRole("button", { name: "Open Friday" }));
    expect(await screen.findByText("Night asked for: 2027-06-04")).toBeDefined();
    expect(address()).toBe("/dashboard?view=nights&night=2027-06-04");
    fireEvent.click(screen.getByRole("button", { name: "Close it" }));
    expect(await screen.findByText("No night asked for")).toBeDefined();
    expect(address()).toBe("/dashboard?view=nights");
  });

  it("is left out of the address on another desk", async () => {
    open("/dashboard?view=nights&night=2027-06-05", "manager");
    fireEvent.click(screen.getByRole("button", { name: "Reviews" }));
    expect(await screen.findByText("The reviews desk")).toBeDefined();
    expect(address()).toBe("/dashboard?view=reviews");
  });

  it("asks for no night where the address names no day that one could be kept for", () => {
    for (const value of [null, "", "last", "2027-06-31", "2027-6-5", "0004-06-05", "2027-06-05T00:00"]) {
      expect(nightFromSearchValue(value), String(value)).toBeNull();
    }
    expect(nightFromSearchValue("2027-06-05")).toBe("2027-06-05");
  });

  it.each(["hallkeeper", "sales"])("is refused to %s, and no night is asked for", (role) => {
    open("/dashboard?view=nights&night=2027-06-05", role);
    expect(screen.getByRole("heading", { level: 1, name: "That dashboard surface is not available for this role" })).toBeDefined();
    expect(screen.queryByText(/Night asked for/u)).toBeNull();
  });
});
