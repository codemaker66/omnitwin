import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isSettledHere } from "../lib/studio-start.js";
import type { AuthUser } from "../stores/auth-store.js";

// ---------------------------------------------------------------------------
// The planner goes from /plan to the plan's own address as soon as it has one,
// and from one room's plan to another's, and stays the same planner: its scene,
// its undo and whatever is open in it. The application's own route table is
// played here, with a planner in the place of the real one that counts how
// often it is built.
// ---------------------------------------------------------------------------

const built = vi.hoisted(() => ({ times: 0, gone: 0 }));
vi.mock("../pages/EditorPage.js", () => ({
  EditorPage: function Planner(): ReactElement {
    const [which] = useState(() => { built.times += 1; return built.times; });
    useEffect(() => () => { built.gone += 1; }, []);
    return <p>{`Planner ${String(which)}`}</p>;
  },
}));
vi.mock("../lib/planner-route-start.js", () => ({ startPlannerRoute: vi.fn() }));
// The sign-in library is asked nothing here: whose turn it is to answer is settled before it.
vi.mock("../components/auth/ClerkRouteProvider.js", () => ({
  ClerkRouteProvider: ({ children }: { readonly children?: ReactNode }) => <>{children}</>,
  SignInAhead: () => null,
  requestSignInForm: () => undefined,
}));

let routes: RouteObject[];
let signIn: (user: AuthUser | null) => void;
beforeAll(async () => {
  const { router } = await import("../router.js");
  const { useAuthStore } = await import("../stores/auth-store.js");
  signIn = (user) => { useAuthStore.getState().setUser(user); };
  routes = router.routes;
  router.dispose();
  // Read once before the cases, so that none of them waits for a busy machine to read it.
  await Promise.all([import("../components/editor/LeadToStudio.js"), import("../components/editor/PlanByShortCode.js")]);
}, 60_000);
beforeEach(() => { built.times = 0; built.gone = 0; localStorage.clear(); delete window.__vvStudioAsked; });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ONE = "0b9a6a52-61f4-4a0e-9f0c-0d6a2f1c6e11";
const OTHER = "1c9a6a52-61f4-4a0e-9f0c-0d6a2f1c6e12";

describe("the planner's addresses", () => {
  it("are one planner, however it goes between them", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json({ studio: "closed" }))));
    const router = createMemoryRouter(routes, { initialEntries: ["/plan"] });
    render(<RouterProvider router={router} />);
    expect(await screen.findByText("Planner 1", undefined, { timeout: 15_000 })).toBeTruthy();
    for (const address of [`/plan/${ONE}`, `/plan/${OTHER}`, "/plan?new=1", "/v/trades-hall-glasgow/plan", `/plan/${ONE}`]) {
      await act(async () => { await router.navigate(address, { replace: true }); });
      expect([address, screen.queryByText("Planner 1") !== null, built]).toEqual([address, true, { times: 1, gone: 0 }]);
    }
    router.dispose();
  });

  it("ask nothing of a planner for a plan's six characters while it isn't known where they open", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
    const router = createMemoryRouter(routes, { initialEntries: ["/plan/k7m2pq"] });
    render(<RouterProvider router={router} />);
    await vi.waitFor(() => { expect(fetch).toHaveBeenCalledWith("/studio/state.json", expect.anything()); }, { timeout: 15_000 });
    expect([screen.queryByText(/^Planner/u), built.times]).toEqual([null, 0]);
    router.dispose();
  });
});

describe("a first visit to the planner's own address", () => {
  const leads: string[] = [];
  const asked: string[] = [];
  const HALL = { id: "venue-hall", name: "Trades Hall", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null };
  function sites(studio: "open" | "closed" | "silent"): void {
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      asked.push(url);
      if (url.includes("/studio/state.json")) return studio === "silent" ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve(Response.json({ studio }));
      if (url.includes("/plans/new")) return Promise.resolve(Response.json({ data: { open: true } }));
      return Promise.resolve(Response.json({ data: [HALL], meta: { total: 1 } }));
    }));
  }
  const visits = (address: string): ReturnType<typeof createMemoryRouter> => {
    const router = createMemoryRouter(routes, { initialEntries: [address] });
    render(<RouterProvider router={router} />);
    return router;
  };
  beforeEach(() => {
    leads.length = 0; asked.length = 0;
    vi.spyOn(window.location, "replace").mockImplementation((address) => { leads.push(String(address)); });
  });
  afterEach(() => {
    document.cookie = "__client_uat=; max-age=0";
    signIn(null);
    vi.restoreAllMocks();
  });

  it.each([
    ["/plan", "/studio/index.html?plan=last"],
    ["/plan?space=grand-hall", "/studio/index.html?plan=last"],
    ["/v/trades-hall-glasgow/plan", "/studio/index.html?plan=last"],
    ["/plan?new=1", "/studio/index.html?plan=new"],
  ])("%s leads to Studio where that is open, and this planner is never built", async (address, there) => {
    sites("open");
    const router = visits(address);
    await vi.waitFor(() => { expect(leads).toEqual([there]); }, { timeout: 15_000 });
    expect([screen.queryByText(/^Planner/u), built.times]).toEqual([null, 0]);
    router.dispose();
  });

  it("opens this planner where Studio is closed, and it stays when another plan is begun", async () => {
    sites("closed");
    const router = visits("/plan");
    expect(await screen.findByText("Planner 1", undefined, { timeout: 15_000 })).toBeTruthy();
    for (const address of [`/plan/${ONE}`, "/plan?new=1"]) {
      await act(async () => { await router.navigate(address); });
      expect([address, screen.queryByText("Planner 1") !== null, built]).toEqual([address, true, { times: 1, gone: 0 }]);
    }
    expect(leads).toEqual([]);
    router.dispose();
  });

  it("doesn't ask the site again what the page's first script has asked just before", async () => {
    sites("open");
    window.__vvStudioAsked = { at: Date.now(), answer: Promise.resolve("closed") };
    const router = visits("/plan");
    expect(await screen.findByText("Planner 1", undefined, { timeout: 15_000 })).toBeTruthy();
    expect(asked.filter((url) => url.includes("/studio/") || url.includes("/plans/new"))).toEqual([]);
    router.dispose();
  });

  it("asks the site again where that was longer ago", async () => {
    sites("open");
    window.__vvStudioAsked = { at: Date.now() - 31_000, answer: Promise.resolve("closed") };
    const router = visits("/plan");
    await vi.waitFor(() => { expect(leads).toEqual(["/studio/index.html?plan=last"]); }, { timeout: 15_000 });
    router.dispose();
  });

  const hasAPlanInStudio = (): void => {
    localStorage.setItem("vv:bridge:1:begun/anonymous", JSON.stringify([{ planId: ONE, at: "2026-12-30T10:00:00.000Z", workedAt: "2026-12-30T11:00:00.000Z" }]));
  };

  it("builds no empty room for somebody whose plan is in Studio while nobody can say whether it is open, and asks again", async () => {
    hasAPlanInStudio();
    sites("silent");
    const router = visits("/plan");
    expect((await screen.findByRole("alert", undefined, { timeout: 15_000 })).textContent).toContain("Couldn’t open the planner");
    expect(built.times).toBe(0);
    sites("open");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await vi.waitFor(() => { expect(leads).toEqual(["/studio/index.html?plan=last"]); });
    router.dispose();
  });

  it("says where their plan is when Studio is closed, reads it out again after another try, and lets them plan here", async () => {
    hasAPlanInStudio();
    sites("closed");
    const router = visits("/plan");
    const said = await screen.findByRole("alert", undefined, { timeout: 15_000 });
    expect(said.textContent).toBe("Your last plan can’t be opened just nowIt is in the new planner, which isn’t open at the moment. You can try again, or plan here meanwhile.");
    expect(built.times).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    // A new one, or a screen reader would not say the same words twice.
    await vi.waitFor(() => { expect(screen.getByRole("alert")).not.toBe(said); });
    fireEvent.click(await screen.findByRole("button", { name: "Plan here" }));
    expect(await screen.findByText("Planner 1")).toBeTruthy();
    // The planner that has come since asks nobody again at this place in the page's history.
    expect(isSettledHere(router.state.location.key)).toBe(true);
    expect(leads).toEqual([]);
    router.dispose();
  });

  it("asks anew when the address changes to another plan while nobody has answered", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
    const router = visits("/plan");
    await vi.waitFor(() => { expect(fetch).toHaveBeenCalledWith("/studio/state.json", expect.anything()); }, { timeout: 15_000 });
    sites("open");
    await act(async () => { await router.navigate("/plan?new=1"); });
    await vi.waitFor(() => { expect(leads).toEqual(["/studio/index.html?plan=new"]); });
    router.dispose();
  });

  it("lets an answer that comes late, for the address that was there before, lead nobody anywhere", async () => {
    const held: (() => void)[] = [];
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request) => String(input instanceof Request ? input.url : input).includes("/studio/state.json")
      ? new Promise<Response>((resolve) => { held.push(() => { resolve(Response.json({ studio: "open" })); }); })
      : Promise.resolve(Response.json({ data: { open: true } }))));
    const router = visits("/plan");
    await vi.waitFor(() => { expect(held).toHaveLength(1); }, { timeout: 15_000 });
    await act(async () => { await router.navigate("/plan?new=1"); });
    await vi.waitFor(() => { expect(held).toHaveLength(2); });
    await act(async () => { held[0]?.(); await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect(leads).toEqual([]);
    held[1]?.();
    await vi.waitFor(() => { expect(leads).toEqual(["/studio/index.html?plan=new"]); });
    router.dispose();
  });

  it.each<[string, string, () => void]>([
    ["somebody has begun a plan in this browser", "/plan", () => { localStorage.setItem("omnitwin_my_configs", JSON.stringify([{ configId: ONE, createdAt: "2026-12-30T10:00:00.000Z" }])); }],
    ["somebody is signed in", "/plan", () => { signIn({ id: "guest", email: "guest@example.com", role: "client", platformRole: "none", venueId: null, name: "Isla Munro" }); }],
    ["the address is an event's", "/plan?eventId=4e179764-8468-40ff-ae97-ca804ed06df6", () => undefined],
  ])("is this planner's to answer at once where %s", async (_what, address, before) => {
    before();
    sites("open");
    const router = visits(address);
    expect(await screen.findByText("Planner 1", undefined, { timeout: 15_000 })).toBeTruthy();
    expect([leads, asked.filter((url) => url.includes("/studio/"))]).toEqual([[], []]);
    router.dispose();
  });

  it("waits for this planner's own sign-in where the browser has somebody signed in, and asks nobody before that", async () => {
    document.cookie = "__client_uat=1767100000";
    sites("open");
    const router = visits("/plan");
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 300); }); });
    expect([leads, asked]).toEqual([[], []]);
    router.dispose();
  });
});
