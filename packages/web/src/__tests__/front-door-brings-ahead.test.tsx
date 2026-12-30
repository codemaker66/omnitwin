import { cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { AheadLoadable } from "../lib/lazy-with-preload.js";
import { codeForAddress } from "../lib/route-ahead.js";

// ---------------------------------------------------------------------------
// What the front door brings by itself once it has finished, in the app's own
// router. On a phone the planner follows, by itself too and in files of up to
// 0.4 MB (lib/planner-intent.ts), and a press made while one of them is on the
// line waits behind it for whatever is not here yet: About stood without its
// photograph, and the privacy policy did not open. When the browser has time
// for these is useCodeWhenIdle's to say, and tested with it (route-ahead.ts).
// The lightest do not wait for that: they go before the front door's pictures
// of the rooms, behind which "Log in" waited 1.1 to 1.9 seconds on a weak line.
// So it is on About, with its own photographs of them.
// The pages are stand-ins: what counts is which of them are asked for.
// ---------------------------------------------------------------------------

const { brought, named, frontDoor, about } = vi.hoisted(() => ({
  brought: [] as string[],
  named: { ahead: [] as readonly AheadLoadable[], now: [] as (readonly AheadLoadable[])[] },
  frontDoor: { heroSettled: undefined as (() => Promise<void>) | undefined, goingDown: undefined as (() => Promise<void>) | undefined },
  about: { heroSettled: undefined as (() => Promise<void>) | undefined },
}));
vi.mock("../lib/route-ahead.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/route-ahead.js")>();
  return {
    ...real,
    useCodeWhenIdle: (code: readonly AheadLoadable[]) => { named.ahead = code; },
    bringCodeNow: (code: readonly AheadLoadable[]) => { named.now.push(code); return real.bringCodeNow(code); },
  };
});
vi.mock("../pages/RoomsHomePage.js", () => ({
  RoomsHomePage: ({ onHeroSettled, onGoingDown }: { readonly onHeroSettled?: () => Promise<void>; readonly onGoingDown?: () => Promise<void> }) => {
    frontDoor.heroSettled = onHeroSettled;
    frontDoor.goingDown = onGoingDown;
    return <h1>The front door</h1>;
  },
}));
vi.mock("../pages/fresh/FreshPage.js", () => {
  brought.push("About");
  return {
    FreshPage: ({ onHeroSettled }: { readonly onHeroSettled?: () => Promise<void> }) => {
      about.heroSettled = onHeroSettled;
      return <h1>About the hall</h1>;
    },
    aboutPicture: () => ({ src: "/about.webp", sizes: "100vw" }),
  };
});
vi.mock("../components/auth/ClerkRouteProvider.js", () => { brought.push("what signing in stands on"); return { ClerkRouteProvider: () => null }; });
vi.mock("../pages/LoginPage.js", () => { brought.push("Log in"); return { LoginPage: () => null }; });
vi.mock("../pages/LegalPage.js", () => { brought.push("the legal pages"); return { LegalPage: () => null }; });

const COMPUTER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

async function theRoutes(): Promise<RouteObject[]> {
  const { router } = await import("../router.js");
  router.dispose();
  return router.routes;
}
let routes: RouteObject[];
beforeAll(async () => { routes = await theRoutes(); });

const pictures: HTMLImageElement[] = [];
beforeEach(() => {
  pictures.length = 0;
  vi.stubGlobal("Image", function Asked() {
    const image = document.createElement("img");
    pictures.push(image);
    return image;
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// First in this file: a page's code is asked for once, whoever asks.
it("brings the code of About and of signing in as its own photograph has settled, says when it is here, and brings neither a picture nor the heavier page", async () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
  const router = createMemoryRouter(routes, { initialEntries: ["/"] });
  render(<RouterProvider router={router} />);
  await screen.findByRole("heading", { name: "The front door" }, { timeout: 15_000 });
  expect(brought).toEqual([]);
  // Without the second after which the pictures wait no longer: this machine may be slow.
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const here = frontDoor.heroSettled?.();
  vi.useRealTimers();
  await here;
  expect([...brought].sort()).toEqual(["About", "Log in", "what signing in stands on"]);
  expect(pictures).toEqual([]);
  router.dispose();
});

it("brings the code of the pages at its foot for whoever goes down, together with that and before the page has finished", async () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
  const router = createMemoryRouter(routes, { initialEntries: ["/"] });
  render(<RouterProvider router={router} />);
  await screen.findByRole("heading", { name: "The front door" }, { timeout: 15_000 });
  named.now = [];
  const here = frontDoor.goingDown?.();
  // What the links at its top open comes with it: somebody may go down before that is here. What this answers settles for all of it,
  // so that no picture on the way down is asked for before.
  expect(named.now.map((code) => code.length)).toEqual([4]);
  expect(named.now[0]?.slice(3)).toEqual(codeForAddress(routes, "/privacy"));
  await here;
  expect(named.now).toHaveLength(1);
  await vi.waitFor(() => { expect(brought).toContain("the legal pages"); }, { timeout: 15_000 });
  expect(pictures).toEqual([]);
  router.dispose();
});

it.each([
  ["on a computer", COMPUTER, []],
  ["on a phone, with About's photograph behind all code", IPHONE, [["/about.webp", "after 4"]]],
] as const)("brings the pages that its links open, %s", async (_device, userAgent, photographs) => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  const router = createMemoryRouter(routes, { initialEntries: ["/"] });
  render(<RouterProvider router={router} />);
  await screen.findByRole("heading", { name: "The front door" }, { timeout: 15_000 });

  const asked: [string | null, string][] = [];
  for (const [place, page] of named.ahead.entries()) {
    const already = pictures.length;
    await page.preloadAhead();
    for (const picture of pictures.slice(already)) asked.push([picture.getAttribute("src"), `after ${String(place)}`]);
  }
  // Each once in this file, however many front doors have asked.
  expect([...brought].sort()).toEqual(["About", "Log in", "the legal pages", "what signing in stands on"]);
  // In front of the code, its 0.1 MB kept a press on "Log in" waiting for a second longer on a weak line.
  expect(asked).toEqual(photographs);
  router.dispose();
});

it("brings the front door's code and that of signing in as About's own photograph has settled, in front of its photographs of the rooms", async () => {
  named.now = [];
  window.history.replaceState({}, "", "/fresh");
  const router = createMemoryRouter(routes, { initialEntries: ["/fresh"] });
  render(<RouterProvider router={router} />);
  await screen.findByRole("heading", { name: "About the hall" }, { timeout: 15_000 });
  expect(named.now).toEqual([]);
  await about.heroSettled?.();
  // What those pages' own routes open with.
  const [frontDoorPage] = codeForAddress(routes, "/");
  const [signingIn, loginPage] = codeForAddress(routes, "/login");
  expect(named.now).toEqual([[frontDoorPage, signingIn, loginPage]]);
  expect(pictures).toEqual([]);
  router.dispose();
  window.history.replaceState({}, "", "/");
});

// Last in this file: from then on the document counts as given back. The planner's files, which the photograph had to come
// before, have been asked for by then, and on a weak line a second press on Plan waited behind it for half a second.
it("leaves About's photograph to the press once the browser has given the page back, on the way from the planner", async () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
  // A new document: the one above has asked for the photograph already.
  vi.resetModules();
  const router = createMemoryRouter(await theRoutes(), { initialEntries: ["/"] });
  render(<RouterProvider router={router} />);
  await screen.findByRole("heading", { name: "The front door" }, { timeout: 15_000 });
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  for (const page of named.ahead) await page.preloadAhead();
  expect(pictures).toEqual([]);
  router.dispose();
});
