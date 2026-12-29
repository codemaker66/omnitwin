import { cleanup, render, screen } from "@testing-library/react";
import { act, type ReactElement } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginPage } from "../../pages/LoginPage.js";
import { RegisterPage } from "../../pages/RegisterPage.js";
import { useAuthStore } from "../../stores/auth-store.js";

// The new planner is a page of its own on this site. The app's router has no route for it: a person who
// signs in on the way to their plan has to be taken there by loading it.

interface FormProps { readonly fallbackRedirectUrl?: string; readonly signUpUrl?: string; readonly signInUrl?: string }
const form = vi.hoisted(() => vi.fn((_props: FormProps) => <p>The form</p>));
vi.mock("@clerk/react", () => ({
  ClerkLoaded: ({ children }: { readonly children: ReactElement }) => children, SignIn: form, SignUp: form, useClerk: () => ({ status: "ready" }),
}));

const PLAN = "/studio/index.html?plan=b0000000-0000-4000-8000-000000000001";
const anna = { id: "db-anna", email: "anna@example.test", name: "Anna", role: "staff", platformRole: "none", venueId: "venue" } as const;
const before = useAuthStore.getState();
const signsIn = (more: { readonly name?: string } = {}): void => { act(() => { useAuthStore.setState({ isAuthenticated: true, user: { ...anna, ...more } }); }); };

function Elsewhere(): ReactElement {
  const { pathname, search } = useLocation();
  return <p>{`The router is at ${pathname}${search}`}</p>;
}

const loads = vi.fn();
beforeEach(() => { loads.mockClear(); form.mockClear(); vi.spyOn(window.location, "replace").mockImplementation(loads); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); act(() => { useAuthStore.setState(before, true); }); });

describe.each([["/login", LoginPage], ["/register", RegisterPage]] as const)("signed in at %s", (route, Page) => {
  const open = (returnTo: string): void => {
    render(<MemoryRouter initialEntries={[`${route}?${new URLSearchParams({ returnTo }).toString()}`]}><Routes>
      <Route path={route} element={<Page />} /><Route path="*" element={<Elsewhere />} />
    </Routes></MemoryRouter>);
  };

  it("on the way to a plan in the new planner: that page is loaded, once, and the screen says so and has a link to it", () => {
    open(PLAN);
    expect([loads.mock.calls.length, screen.queryByText("The form") !== null, form.mock.lastCall?.[0].fallbackRedirectUrl]).toEqual([0, true, PLAN]);
    signsIn();
    // The account is read again a moment later: a second load would begin the first one afresh.
    signsIn({ name: "Anna Smith" });
    expect(loads.mock.calls).toEqual([[PLAN]]);
    expect([screen.queryByText(/The router is at/u), screen.queryByText("The form")]).toEqual([null, null]);
    expect(screen.getByRole("status").textContent).toContain("Opening the planner");
    expect(screen.getByRole("link", { name: "Open the planner" }).getAttribute("href")).toBe(PLAN);
  });

  it("that page does not come: the screen says that it takes longer than usual, and its link stands there all the while", () => {
    vi.useFakeTimers();
    try {
      open(PLAN);
      signsIn();
      act(() => { vi.advanceTimersByTime(60_000); });
      expect(screen.getByRole("status").textContent).toContain("This is taking longer than usual.");
      expect(screen.getByRole("link", { name: "Open the planner" }).getAttribute("href")).toBe(PLAN);
      expect(loads.mock.calls).toEqual([[PLAN]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["/diary?date=2026-09-07", "/studio/../diary", "/studio", "/plan/b0000000-0000-4000-8000-000000000001", "/diary?from=/studio/index.html"])("on the way to %s: the router goes there, as before", (returnTo) => {
    open(returnTo);
    signsIn();
    expect(loads).not.toHaveBeenCalled();
    expect(screen.getByText(/The router is at/u).textContent).toBe(`The router is at ${returnTo === "/studio/../diary" ? "/diary" : returnTo}`);
  });
});
