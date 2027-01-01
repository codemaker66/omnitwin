import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router-dom";
import { codeForAddress } from "../lib/route-ahead.js";

// ---------------------------------------------------------------------------
// The public addresses Blake settled on 26 September 2026 (T-616), driven
// through the application's own route table:
//   - the older home page designs leave public addresses (their code stays),
//     and every one of their old links lands on the one front door;
//   - a wrong or expired link meets a designed page that says so, instead of
//     silently becoming the homepage.
// ---------------------------------------------------------------------------

// A whole page's first drawing can take a slow machine longer than Testing
// Library's one-second default.
const FIRST_RENDER = { timeout: 15_000 } as const;

let routes: RouteObject[];
beforeAll(async () => {
  const { router } = await import("../router.js");
  routes = router.routes;
  router.dispose();
  // The code of the pages shown here, which can take a busy disk a quarter of
  // a minute: no case's own wait pays for it.
  await Promise.all([
    import("../pages/RoomsHomePage.js"), import("../pages/fresh/FreshPage.js"),
    import("../pages/LegalPage.js"), import("../pages/NotFoundPage.js"),
  ]);
}, 60_000);
afterEach(() => { cleanup(); });

describe("the retired home pages", () => {
  it.each([
    "/landing",
    "/welcome",
    "/living-hall",
    "/editor",
    "/venues/trades-hall/rooms/reception-room",
    "/venues/trades-hall/rooms/not-a-room",
  ])("send %s to the front door", async (url) => {
    const router = createMemoryRouter(routes, { initialEntries: [url] });
    render(<RouterProvider router={router} />);
    expect(await screen.findByRole("heading", { name: "Grand Hall", level: 1 }, FIRST_RENDER)).toBeTruthy();
    expect(router.state.location.pathname).toBe("/");
    expect(screen.getByTestId("enquiry-composer")).toBeTruthy();
    router.dispose();
  });
});

// Every page is a chunk of its own. A public page's links ask for the next
// page's code as someone reaches for them, which is what brings the page inside
// half a second of the press (lib/route-ahead.ts); a link whose route names no
// code quietly goes back to starting its download with the press. The Plan
// links are whole-page loads with a way of their own (lib/planner-intent.ts),
// and a room's own page is its scan in 3D, which brings itself.
describe("the public pages' links", () => {
  it.each([
    ["the front door", "/", "Grand Hall", ["/login", "/venues/trades-hall/twin", "/fresh", "/privacy", "/terms"]],
    ["the about page", "/fresh", /lit for/u, ["/", "/login", "/tour", "/privacy"]],
    ["the privacy policy", "/privacy", "Privacy Policy", ["/", "/terms", "/accessibility"]],
  ] as const)("on %s each name the code of the page they open", async (_page, address, heading, main) => {
    // Where the browser is counts: a page's links to itself need no code.
    window.history.replaceState(null, "", address);
    const router = createMemoryRouter(routes, { initialEntries: [address] });
    render(<RouterProvider router={router} />);
    await screen.findByRole("heading", { name: heading, level: 1 }, FIRST_RENDER);
    const addresses = [...document.querySelectorAll<HTMLAnchorElement>("a[href^='/']")]
      .map((link) => link.getAttribute("href") ?? "")
      .filter((href) => !href.startsWith("/plan") && !href.startsWith("/room/"));
    expect(addresses).toEqual(expect.arrayContaining([...main]));
    for (const href of addresses) expect(codeForAddress(routes, href), href).not.toEqual([]);
    router.dispose();
  });
});

// Its photograph is most of a public page's first screen, and is asked for beside the code.
describe("the photograph a public page opens on", () => {
  const asked: HTMLImageElement[] = [];
  beforeEach(() => {
    asked.length = 0;
    vi.stubGlobal("Image", function Asked() {
      const image = document.createElement("img");
      asked.push(image);
      return image;
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([
    ["the front door", "/", "/privacy", "img.rooms__heroPoster"],
    ["the about page", "/fresh", "/", "img.fr-hero-photo"],
  ] as const)("of %s is the very one the page then shows, asked for once however often someone reaches for the link", async (_page, address, from, shown) => {
    window.history.replaceState(null, "", from);
    for (const reach of [1, 2]) {
      for (const code of codeForAddress(routes, address)) await code.preloadAhead();
      expect(asked, `after reaching ${String(reach)} times`).toHaveLength(1);
    }
    const router = createMemoryRouter(routes, { initialEntries: [address] });
    render(<RouterProvider router={router} />);
    await waitFor(() => { expect(document.querySelector(shown)).not.toBeNull(); }, FIRST_RENDER);
    for (const name of ["src", "srcset", "sizes"]) expect(asked[0]?.getAttribute(name), name).toBe(document.querySelector(shown)?.getAttribute(name));
    const others = (image: Element | null | undefined): unknown[] =>
      [...image?.closest("picture")?.querySelectorAll("source") ?? []].map((source) => ["type", "media", "srcset", "sizes"].map((name) => source.getAttribute(name)));
    // The about page knows which of its two it will show, and asks for that one alone (the next test).
    if (address === "/") expect(others(asked[0])).toEqual(others(document.querySelector(shown)));
    router.dispose();
  });

  it("is the upright one where the about page shows that", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(max-width: 760px)", addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const { aboutPicture } = await import("../pages/fresh/FreshPage.js");
    const router = createMemoryRouter(routes, { initialEntries: ["/fresh"] });
    render(<RouterProvider router={router} />);
    await waitFor(() => { expect(document.querySelector(".fr-hero-frame source")).not.toBeNull(); }, FIRST_RENDER);
    const upright = document.querySelector(".fr-hero-frame source");
    expect(upright?.getAttribute("media")).toBe("(max-width: 760px)");
    expect(aboutPicture()).toEqual({ srcSet: upright?.getAttribute("srcset"), sizes: upright?.getAttribute("sizes") });
    router.dispose();
  });
});

describe("the staff pages' addresses", () => {
  // The header's buttons and links (DashboardLayout.tsx) name these.
  it.each(["/dashboard?view=enquiries", "/diary", "/hallkeeper", "/hallkeeper/today", "/hallkeeper/a-layout", "/pricing"])(
    "%s names its page's code", (address) => {
      expect(codeForAddress(routes, address)).not.toEqual([]);
    });
});

// The not-found page's tab title and robots tag are written by its effect,
// which React runs in a task of its own after the commit. The first visit to
// this lazy page commits outside act(), when its chunk lands, and findBy* hands
// control back on the DOM alone, which on a busy runner can be before that task
// (master run 39374059163 read the front door's title here). So what the effect
// writes is waited for, never read at the instant the page appears.
describe("a link that goes nowhere", () => {
  it("says so, and offers the composer, the front door and the hall's telephone", async () => {
    const router = createMemoryRouter(routes, { initialEntries: ["/an-old-link-that-has-moved"] });
    render(<RouterProvider router={router} />);
    const page = await screen.findByTestId("not-found", {}, FIRST_RENDER);
    expect(within(page).getByRole("heading", { level: 1, name: "There is no page at this address" })).toBeTruthy();
    expect(within(page).getByRole("link", { name: "Ask about a date" }).getAttribute("href")).toBe("/#enquire");
    expect(within(page).getByRole("link", { name: "Go to the front door" }).getAttribute("href")).toBe("/");
    expect(within(page).getByRole("link", { name: "0141 552 2418" }).getAttribute("href")).toBe("tel:+441415522418");
    // The address stays what the visitor typed: the page answers it.
    expect(router.state.location.pathname).toBe("/an-old-link-that-has-moved");
    await waitFor(() => { expect(document.title).toBe("Page not found — Trades Hall of Glasgow"); });
    router.dispose();
  });

  it("asks search engines not to index it, and only while it is showing", async () => {
    const robots = (): string | null => document.head.querySelector('meta[name="robots"]')?.getAttribute("content") ?? null;
    const router = createMemoryRouter(routes, { initialEntries: ["/an-old-link-that-has-moved"] });
    render(<RouterProvider router={router} />);
    await screen.findByTestId("not-found", {}, FIRST_RENDER);
    await waitFor(() => { expect(robots()).toBe("noindex"); });
    expect(document.head.querySelectorAll('meta[name="robots"]')).toHaveLength(1);
    await act(async () => { await router.navigate("/"); });
    expect(await screen.findByRole("heading", { name: "Grand Hall", level: 1 }, FIRST_RENDER)).toBeTruthy();
    // The tag leaves in the effect's cleanup, which trails the commit the same way.
    await waitFor(() => { expect(robots()).toBeNull(); });
    router.dispose();
  });
});
