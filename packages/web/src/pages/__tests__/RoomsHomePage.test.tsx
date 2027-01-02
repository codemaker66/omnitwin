import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createBrowserRouter, createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { POSTERS_LATE_MS, ROOM_CARD_SIZES, RoomsHomePage } from "../RoomsHomePage.js";
import {
  roomSplatBundle,
  roomsWithSplatBundles,
} from "../../data/room-splat-bundles.js";
import { isRoomWalkable } from "../../data/room-walk-exposure.js";
import { NewPageTop, STILL_LEAVING_MS } from "../../lib/new-page.js";
import { LINE_QUICK_MS, PICTURE_WAIT_MS, PLANNER_IDLE_QUIET_MS, PLANNER_INTENT_REST_MS, PLANNER_PAGE_QUIET_MS } from "../../lib/planner-intent.js";
import { FRESH_ENQUIRY_CRAFT_PREFIX, FRESH_TOUR_ENABLED } from "../fresh/fresh-copy.js";
import { TRADES_HALL_WEDDING_PRICING, formatPriceGBP } from "@omnitwin/types";

// globals: false in vitest.config, so auto-cleanup is not installed.
afterEach(() => {
  cleanup();
  // The composer reads window.location.search directly (it must work from both
  // pages that render it, without a router hook), so a test that sets a query
  // has to put the document URL back or it leaks into the next one.
  window.history.replaceState({}, "", "/");
});

function mount(): void {
  render(<MemoryRouter initialEntries={["/"]}><RoomsHomePage /></MemoryRouter>);
}

/** The page as somebody finds it on that day. */
function onTheDay(year: number, month: number, day: number): void {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(year, month - 1, day, 12) });
  onTestFinished(() => { vi.useRealTimers(); });
}

const seasonHeading = (years: string): HTMLElement => screen.getByRole("heading", { level: 3, name: years });

/** The list a season's heading gives its name to. */
function ratesNamedBy(season: HTMLElement): Element {
  // A reference to an id with a space in it is two references, and names nothing.
  expect(season.id).toMatch(/^\S+$/u);
  const lists = document.querySelectorAll(`dl[aria-labelledby="${season.id}"]`);
  expect(lists).toHaveLength(1);
  return lists[0] as Element;
}

const wordsOf = (elements: Iterable<Element>): (string | null)[] => [...elements].map((element) => element.textContent);

describe("RoomsHomePage", () => {
  // The accessibility statement (LegalPage) says "a skip link takes you
  // straight to the main content of a page"; the front door had none.
  it("offers the promised skip link first in the tab order, reaching the main content", () => {
    mount();
    const focusable = document.querySelectorAll("a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])");
    const skip = focusable[0];
    expect(skip?.textContent).toBe("Skip to main content");
    expect(skip?.getAttribute("href")).toBe("#main-content");
    expect(skip?.classList.contains("vv-skip-link")).toBe(true);
    const main = screen.getByRole("main");
    expect(main.id).toBe("main-content");
    // Focusable by script only, so the skip link moves focus, not just scroll.
    expect(main.getAttribute("tabindex")).toBe("-1");
  });

  // T-616: Dashboard, Diary and Hallkeeper each bounced an anonymous visitor
  // into a login wall. They are gone from the public nav; planning, the
  // composer and Log in (which takes staff to their workspace) remain.
  it("offers planning, the enquiry composer and login, and no staff route", () => {
    mount();
    const nav = within(screen.getByRole("navigation", { name: "Primary" }));
    for (const [name, destination] of [
      ["Plan an event", "/plan?space=grand-hall"],
      ["Ask about a date", "#enquire"],
      ["Log in", "/login"],
    ]) {
      expect(nav.getByRole("link", { name }).getAttribute("href")).toBe(destination);
    }
    for (const staff of ["Dashboard", "Diary", "Hallkeeper"]) {
      expect(nav.queryByRole("link", { name: staff }), staff).toBeNull();
    }
    expect(document.querySelector('a[href="/dashboard"], a[href="/diary"], a[href^="/hallkeeper"]')).toBeNull();
  });

  // The fade held a finished page back for half a second on every return.
  it("fades in as a visit begins, and stands there at once on the way back", async () => {
    vi.resetModules();
    const { RoomsHomePage: FrontDoor } = await import("../RoomsHomePage.js");
    const router = createMemoryRouter([{ path: "/", element: <FrontDoor /> }, { path: "/login", element: <h1>Sign in</h1> }]);
    let frames: FrameRequestCallback[] = [];
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => frames.push(run));
    const resolved = (): boolean | undefined => document.querySelector(".rooms")?.classList.contains("rooms--resolved");
    try {
      render(<RouterProvider router={router} />);
      expect(resolved()).toBe(false);
      act(() => { const due = frames; frames = []; for (const run of due) run(0); });
      expect(resolved()).toBe(true);
      await act(async () => { await router.navigate("/login"); });
      expect(screen.getByRole("heading", { name: "Sign in" })).toBeTruthy();
      frames = [];
      await act(async () => { await router.navigate(-1); });
      // No frame has run since: the page came back finished.
      expect(resolved()).toBe(true);
    } finally {
      frame.mockRestore();
    }
  });

  it("fetches a display-sized hero first, and has one for every browser", () => {
    mount();
    const heroImage = screen.getByRole("region", { name: "Grand Hall" }).querySelector("picture > img");
    if (heroImage === null) throw new Error("Missing hero image");
    expect(heroImage.getAttribute("fetchpriority")).toBe("high");
    // For the browser that can read neither of the others.
    expect(heroImage.getAttribute("srcset")).toMatch(/grand-hall-room-480\.webp 480w/u);
    expect(heroImage.getAttribute("src")).toBe("/images/venue/ladder/grand-hall-room-1535.webp");
    expect(heroImage.getAttribute("sizes")).toBe("100vw");
  });

  // Where index.html asked for another file than the page then shows, the hall would come twice.
  it.each([["an upright phone", true], ["everybody else", false]] as const)("shows %s the file that index.html asks for ahead of the app", (_who, upright) => {
    const script = [...readFileSync("index.html", "utf8").matchAll(/<script>([\s\S]*?)<\/script>/gu)].map(([, words]) => words ?? "").find((words) => words.includes("heroPreload"));
    if (script === undefined) throw new Error("index.html asks for no photograph");
    const asked: string[] = [];
    vi.stubGlobal("matchMedia", (media: string) => { asked.push(media); return { matches: upright }; });
    // A browser that can choose among a preloaded picture's files.
    Object.defineProperty(HTMLLinkElement.prototype, "imageSrcset", { configurable: true, value: "" });
    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the document's own script, as the browser runs it
    const run = new Function(script) as () => void;
    run();
    Reflect.deleteProperty(HTMLLinkElement.prototype, "imageSrcset");
    vi.unstubAllGlobals();
    const link = document.head.querySelector('link[rel="preload"][as="image"]');
    link?.remove();
    mount();
    const sources = [...document.querySelectorAll(".rooms__hero source")];
    expect(sources.map((source) => source.getAttribute("media"))).toEqual([...asked, null]);
    const shown = sources[upright ? 0 : 1];
    expect(link?.getAttribute("fetchpriority")).toBe("high");
    expect(Object.fromEntries(["type", "imagesrcset", "imagesizes"].map((name) => [name, link?.getAttribute(name)])))
      .toEqual(Object.fromEntries(["type", "srcset", "sizes"].map((name) => [name.replace(/^s/u, "images"), shown?.getAttribute(name)])));
    // Firefox asks for nothing by a link without an address (T-1080).
    expect(shown?.getAttribute("srcset")).toContain(link?.getAttribute("href") ?? "an address");
  });

  it("serves the rail's photographs from display-sized sources", () => {
    mount();
    const posters = screen.getAllByRole("img").filter((image) => image.classList.contains("rooms__poster"));
    expect(posters.length).toBeGreaterThan(0);
    for (const poster of posters) {
      expect(poster.getAttribute("srcset"), poster.getAttribute("alt") ?? "").toMatch(/\.webp 480w/u);
      expect(poster.getAttribute("sizes")).toBe(ROOM_CARD_SIZES);
    }
  });

  // T-685: on a phone every byte in flight shares the link with the hero, the
  // page's largest paint, so the rail's posters (off-screen there) wait for it.
  it.each(["load", "error"] as const)("holds the rail's photographs until the hero's %s", (outcome) => {
    // A real browser's hero is still downloading when the page mounts.
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    try {
      mount();
      const posters = (): Element[] => [...document.querySelectorAll("img.rooms__poster")];
      expect(posters()).toHaveLength(0);
      // The plates keep their place and ground meanwhile.
      expect(screen.getAllByTestId(/^room-card-/u).length).toBeGreaterThan(0);
      const hero = document.querySelector("img.rooms__heroPoster");
      if (hero === null) throw new Error("Missing hero image");
      fireEvent[outcome](hero);
      expect(posters().length).toBeGreaterThan(0);
    } finally {
      complete.mockRestore();
    }
  });

  // The site's host has an order of its own for what it is asked for in one moment (T-1080).
  it.each(["load", "error"] as const)("tells of the hero's %s while the rail's photographs have not been asked for", async (outcome) => {
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    const postersThen: number[] = [];
    const told = vi.fn(() => { postersThen.push(document.querySelectorAll("img.rooms__poster").length); return Promise.resolve(); });
    try {
      render(<MemoryRouter initialEntries={["/"]}><RoomsHomePage onHeroSettled={told} /></MemoryRouter>);
      expect(told).not.toHaveBeenCalled();
      const hero = document.querySelector("img.rooms__heroPoster");
      if (hero === null) throw new Error("Missing hero image");
      await act(() => { fireEvent[outcome](hero); return Promise.resolve(); });
      expect(postersThen).toEqual([0]);
      expect(document.querySelectorAll("img.rooms__poster").length).toBeGreaterThan(0);
    } finally {
      complete.mockRestore();
    }
  });

  it("tells of a hero that the browser had kept as well, and in front of the rail's photographs too", async () => {
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    const postersThen: number[] = [];
    const told = vi.fn(() => { postersThen.push(document.querySelectorAll("img.rooms__poster").length); return Promise.resolve(); });
    try {
      await act(() => {
        render(<MemoryRouter initialEntries={["/"]}><RoomsHomePage onHeroSettled={told} /></MemoryRouter>);
        return Promise.resolve();
      });
      expect(postersThen).toEqual([0]);
      expect(document.querySelectorAll("img.rooms__poster").length).toBeGreaterThan(0);
    } finally {
      complete.mockRestore();
    }
  });

  /** The pictures that the page asks for without showing them: the one that the planner opens on. */
  function askedAhead(): readonly HTMLImageElement[] {
    const asked: HTMLImageElement[] = [];
    const Real = window.Image;
    vi.stubGlobal("Image", class extends Real {
      constructor() { super(); asked.push(this); }
    });
    return asked;
  }
  const answer = (picture: Element | undefined, how: "load" | "error" = "load"): Promise<void> => act(() => {
    if (picture === undefined) throw new Error("no picture");
    fireEvent[how](picture);
    return Promise.resolve();
  });

  it.each([
    ["one where the browser does not know its width yet", 0, 1],
    ["the two that a phone shows", 390, 2],
    ["the four that a tablet shows", 1024, 4],
    ["all of them on a wide screen", 1920, 7],
  ])("asks for the rail's photographs once what goes before them is here: first %s, then the planner's own picture, then the others", async (_which, width, first) => {
    const ahead = askedAhead();
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    const before = Object.getOwnPropertyDescriptor(window, "innerWidth");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    let here: () => void = () => undefined;
    const lightCode = (): Promise<void> => new Promise((resolve) => { here = resolve; });
    const posters = (): Element[] => [...document.querySelectorAll("img.rooms__poster")];
    const named = (): (string | null)[] => posters().map((poster) => poster.getAttribute("alt"));
    try {
      render(<MemoryRouter initialEntries={["/"]}><RoomsHomePage onHeroSettled={lightCode} /></MemoryRouter>);
      const cards = [...document.querySelectorAll(".rooms__cardName")].map((name) => name.textContent);
      expect(cards).toHaveLength(7);
      const hero = document.querySelector("img.rooms__heroPoster");
      if (hero === null) throw new Error("Missing hero image");
      await act(() => { fireEvent.load(hero); return Promise.resolve(); });
      expect(posters()).toEqual([]);
      await act(() => { here(); return Promise.resolve(); });
      expect(named()).toEqual(cards.slice(0, first));

      const [failing, ...arriving] = posters();
      for (const poster of arriving) await answer(poster);
      expect(ahead).toEqual([]);
      // One that will not come holds nothing up either. Its card says its name instead.
      await answer(failing, "error");
      expect(ahead.map((picture) => picture.getAttribute("src"))).toEqual(["/images/arrival/grand-hall-start-1280.webp"]);
      expect(named()).toEqual(cards.slice(1, first));
      await answer(ahead[0]);
      expect(named()).toEqual(cards.slice(1));
      expect(ahead).toHaveLength(1);
    } finally {
      complete.mockRestore();
      vi.unstubAllGlobals();
      if (before === undefined) Reflect.deleteProperty(window, "innerWidth");
      else Object.defineProperty(window, "innerWidth", before);
    }
  });

  // Behind the light code and the first of the rooms' photographs, that picture was here 0.7 seconds after a phone's front
  // door stood, and a press on Plan before then took 0.6 to 0.7 seconds. On a weak line it was behind two of those
  // photographs, and a press 1.5 seconds after the door stood took 1.7 (T-1080).
  describe("once the hall's photograph is here", () => {
    const PHONE = "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/140.0.0.0 Mobile Safari/537.36";
    const COMPUTER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/147.0.0.0 Safari/537.36";
    const posters = (): readonly Element[] => [...document.querySelectorAll("img.rooms__poster")];
    const besideTheForm = (): readonly Element[] => [...document.querySelectorAll(".fr-enq-photo img")];
    /** The browser says so a moment after the page has moved, whoever moved it. */
    const pageStandsAt = (y: number): Promise<void> => act(() => { window.scrollTo(0, y); fireEvent.scroll(window); return Promise.resolve(); });
    let spies: { readonly mockRestore: () => void }[] = [];
    afterEach(() => {
      for (const spy of spies) spy.mockRestore();
      vi.unstubAllGlobals();
      vi.useRealTimers();
      window.scrollTo(0, 0);
    });
    /** Opens the page on this device. Its photograph comes this long after the page began, the light code when `codeComes` is called, and
     *  what the links at its foot open when `footComes` is. */
    async function photographHereAfter(ms: number, userAgent: string): Promise<{ readonly ahead: readonly HTMLImageElement[]; readonly codeComes: () => Promise<void>; readonly footComes: () => Promise<void> }> {
      const ahead = askedAhead();
      spies = [
        vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false),
        vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent),
        vi.spyOn(performance, "now").mockReturnValue(ms),
      ];
      let here: () => void = () => { throw new Error("The light code was never asked for"); };
      const lightCode = (): Promise<void> => new Promise((resolve) => { here = resolve; });
      let foot: () => void = () => { throw new Error("The code of the foot was never asked for"); };
      const codeOfTheFoot = (): Promise<void> => new Promise((resolve) => { foot = resolve; });
      const router = createBrowserRouter([{ path: "/", element: <Frame /> }]);
      function Frame(): ReactElement { return <><NewPageTop router={router} /><RoomsHomePage onHeroSettled={lightCode} onGoingDown={codeOfTheFoot} /></>; }
      render(<RouterProvider router={router} />);
      expect(ahead).toEqual([]);
      await answer(document.querySelector("img.rooms__heroPoster") ?? undefined);
      return { ahead, codeComes: () => act(() => { here(); return Promise.resolve(); }), footComes: () => act(() => { foot(); return Promise.resolve(); }) };
    }

    const opensOn = "/images/arrival/grand-hall-start-1280.webp";
    const files = (pictures: readonly HTMLImageElement[]): (string | null)[] => pictures.map((picture) => picture.getAttribute("src"));

    it("a phone asks for the picture that the planner opens on together with the light code, on a line that has brought that photograph soon", async () => {
      const { ahead, codeComes } = await photographHereAfter(LINE_QUICK_MS - 1, PHONE);
      expect(files(ahead)).toEqual([opensOn]);
      expect(posters()).toEqual([]);
      // Asked for a second time to know when it is here. The browser fetches it once.
      await codeComes();
      expect(files(ahead)).toEqual([opensOn, opensOn]);
      expect(posters()).toEqual([]);
      await answer(ahead[1]);
      expect(posters().length).toBeGreaterThan(0);
    });

    it.each(["load", "error"] as const)("a phone on a weaker line, where a press on \"Log in\" would wait for it too, asks for it once the light code is here, and for the rooms' photographs after its %s", async (outcome) => {
      const { ahead, codeComes } = await photographHereAfter(LINE_QUICK_MS, PHONE);
      expect(ahead).toEqual([]);
      await codeComes();
      expect(files(ahead)).toEqual([opensOn]);
      expect(posters()).toEqual([]);
      await answer(ahead[0], outcome);
      expect(posters().length).toBeGreaterThan(0);
    });

    it("has the rooms' photographs wait five seconds for it at the most, should it never be answered", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { ahead, codeComes } = await photographHereAfter(LINE_QUICK_MS, PHONE);
      await codeComes();
      expect(files(ahead)).toEqual([opensOn]);
      await act(() => vi.advanceTimersByTimeAsync(PICTURE_WAIT_MS - 1));
      expect(posters()).toEqual([]);
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(posters().length).toBeGreaterThan(0);
    });

    it("shows whoever moves the row every room at once, without waiting for the light code or for that picture", async () => {
      const { ahead } = await photographHereAfter(LINE_QUICK_MS, PHONE);
      expect(posters()).toEqual([]);
      fireEvent.scroll(document.querySelector(".rooms__track") ?? document.body);
      expect(posters()).toHaveLength(7);
      expect(ahead).toEqual([]);
    });

    // The three pictures on the way down, 0.6 MB, and the code of the links at the foot were asked for in one moment: on a weak line a
    // press on "Privacy" there took 2.4 seconds (T-1080).
    it("shows whoever goes down the page the rooms on the screen and the picture beside the form next, behind the code that the links at its foot open", async () => {
      const { ahead, footComes } = await photographHereAfter(LINE_QUICK_MS, PHONE);
      // It is put to its top as it opens.
      await pageStandsAt(0);
      expect(() => { void footComes(); }).toThrow("never asked for");
      await pageStandsAt(1);
      expect(posters()).toEqual([]);
      expect(besideTheForm()).toEqual([]);
      await footComes();
      expect(posters().length).toBeGreaterThan(0);
      expect(posters().length).toBeLessThan(7);
      expect(besideTheForm()).toHaveLength(1);
      expect(ahead).toEqual([]);
    });

    it("leaves the picture beside the form until somebody goes down to it, and on a screen that shows it already to the end", async () => {
      const { ahead, codeComes } = await photographHereAfter(LINE_QUICK_MS, PHONE);
      await codeComes();
      await answer(ahead[0]);
      const onTheScreen = posters();
      expect(onTheScreen.length).toBeGreaterThan(0);
      expect(besideTheForm()).toEqual([]);
      for (const poster of onTheScreen) await answer(poster);
      expect(besideTheForm()).toEqual([]);
      await answer(ahead[1]);
      expect(posters()).toHaveLength(7);
      expect(besideTheForm()).toHaveLength(1);
    });

    it("asks for no picture on the way down for somebody who has pressed for another page meanwhile, until they are back", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const { footComes } = await photographHereAfter(LINE_QUICK_MS, PHONE);
      await pageStandsAt(1);
      window.history.pushState({}, "", "/privacy");
      await footComes();
      await act(() => vi.advanceTimersByTimeAsync(STILL_LEAVING_MS));
      expect(posters()).toEqual([]);
      expect(besideTheForm()).toEqual([]);
      window.history.replaceState({}, "", "/");
      await act(() => vi.advanceTimersByTimeAsync(STILL_LEAVING_MS));
      expect(posters().length).toBeGreaterThan(0);
      expect(besideTheForm()).toHaveLength(1);
    });

    it("tells once of somebody who goes down the page, also when the rooms have been asked for long before", async () => {
      const goingDown = vi.fn(() => Promise.resolve());
      // Its photograph counts as here from the start, and no code goes before the rooms.
      render(<MemoryRouter initialEntries={["/"]}><RoomsHomePage onGoingDown={goingDown} /></MemoryRouter>);
      expect(posters().length).toBeGreaterThan(0);
      // At its top, and pulled below it, as an iPhone lets one.
      for (const y of [0, -40]) { await pageStandsAt(y); expect(window.scrollY).toBe(y); }
      expect(goingDown).not.toHaveBeenCalled();
      for (const y of [1, 300, 0, 900]) await pageStandsAt(y);
      expect(goingDown).toHaveBeenCalledTimes(1);
      // Somebody who went down before the page's code was here is there already as it opens.
      cleanup();
      render(<MemoryRouter initialEntries={["/"]}><RoomsHomePage onGoingDown={goingDown} /></MemoryRouter>);
      expect(goingDown).toHaveBeenCalledTimes(2);
      await pageStandsAt(1_200);
      expect(goingDown).toHaveBeenCalledTimes(2);
    });

    it("a computer, whose pointer says when somebody is about to press, leaves it behind the photographs of the rooms on the screen", async () => {
      const { ahead, codeComes } = await photographHereAfter(0, COMPUTER);
      await codeComes();
      expect(ahead).toEqual([]);
      for (const poster of posters()) await answer(poster);
      expect(files(ahead)).toEqual([opensOn]);
    });

    it("a phone leaves the line to a page that somebody has pressed for before the light code was here, and goes on once they are back before it was", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const { ahead, codeComes } = await photographHereAfter(LINE_QUICK_MS, PHONE);
      window.history.replaceState({}, "", "/tour");
      await codeComes();
      await act(() => vi.advanceTimersByTimeAsync(POSTERS_LATE_MS));
      expect([ahead, posters()]).toEqual([[], []]);
      window.history.replaceState({}, "", "/");
      await act(() => vi.advanceTimersByTimeAsync(STILL_LEAVING_MS));
      expect(posters().length).toBeGreaterThan(0);
    });

    // The next page has the line then. This one's wishes shared it with that page's own photograph (T-1080).
    it("asks for nothing more once the page that somebody has pressed for stands in its place, the light code still on its way", async () => {
      const { ahead, codeComes } = await photographHereAfter(LINE_QUICK_MS, PHONE);
      cleanup();
      await codeComes();
      expect(files(ahead)).toEqual([]);
    });
  });

  it.each([
    ["one on the screen", 1, 0],
    ["the planner's own", 0, 1],
  ])("asks for the other photographs after five seconds, should %s never be answered", async (_which, unanswered, askedForAhead) => {
    vi.useFakeTimers();
    const ahead = askedAhead();
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    const asked = (): number => document.querySelectorAll("img.rooms__poster").length;
    try {
      mount();
      await answer(document.querySelector("img.rooms__heroPoster") ?? undefined);
      const first = asked();
      expect(first).toBeGreaterThan(1);
      expect(first).toBeLessThan(7);
      for (const poster of [...document.querySelectorAll("img.rooms__poster")].slice(unanswered)) await answer(poster);
      expect(ahead).toHaveLength(askedForAhead);
      act(() => { vi.advanceTimersByTime(POSTERS_LATE_MS - 1); });
      expect(asked()).toBe(first);
      act(() => { vi.advanceTimersByTime(1); });
      expect(asked()).toBe(7);
    } finally {
      complete.mockRestore();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("asks for all of the photographs at once when somebody moves the row before its turn has come", async () => {
    const ahead = askedAhead();
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    const asked = (): number => document.querySelectorAll("img.rooms__poster").length;
    try {
      mount();
      const row = document.querySelector(".rooms__track");
      if (row === null) throw new Error("The page has no row of rooms");
      // The hero comes first even so.
      fireEvent.scroll(row);
      expect(asked()).toBe(0);
      await answer(document.querySelector("img.rooms__heroPoster") ?? undefined);
      expect(asked()).toBe(7);
      expect(ahead).toEqual([]);
    } finally {
      complete.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  // Pressed in the first moments, the panorama tour still has its code to come, and this page stays on the screen until then.
  // The planner's picture went in front of that code: two seconds of a weak line on a computer.
  it("asks for nothing more of its own while a page that somebody has pressed for is on its way, and goes on once they are back", async () => {
    vi.useFakeTimers();
    const ahead = askedAhead();
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    const asked = (): number => document.querySelectorAll("img.rooms__poster").length;
    const router = createBrowserRouter([{ path: "/", element: <Frame /> }]);
    function Frame(): ReactElement { return <><NewPageTop router={router} /><RoomsHomePage /></>; }
    try {
      render(<RouterProvider router={router} />);
      await answer(document.querySelector("img.rooms__heroPoster") ?? undefined);
      const first = asked();
      window.history.replaceState({}, "", "/tour");
      for (const poster of document.querySelectorAll("img.rooms__poster")) await answer(poster);
      expect(ahead).toEqual([]);
      act(() => { vi.advanceTimersByTime(3 * POSTERS_LATE_MS); });
      expect(asked()).toBe(first);
      // Back before it had come.
      window.history.replaceState({}, "", "/");
      act(() => { vi.advanceTimersByTime(POSTERS_LATE_MS); });
      expect(asked()).toBe(7);
      expect(ahead).toEqual([]);
    } finally {
      complete.mockRestore();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("keeps the photographs out of sight waiting when somebody presses for another page as the planner's picture comes", async () => {
    vi.useFakeTimers();
    const ahead = askedAhead();
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    const asked = (): number => document.querySelectorAll("img.rooms__poster").length;
    const router = createBrowserRouter([{ path: "/", element: <Frame /> }]);
    function Frame(): ReactElement { return <><NewPageTop router={router} /><RoomsHomePage /></>; }
    try {
      render(<RouterProvider router={router} />);
      await answer(document.querySelector("img.rooms__heroPoster") ?? undefined);
      const first = asked();
      for (const poster of document.querySelectorAll("img.rooms__poster")) await answer(poster);
      expect(ahead).toHaveLength(1);
      window.history.replaceState({}, "", "/tour");
      await answer(ahead[0]);
      expect(asked()).toBe(first);
    } finally {
      complete.mockRestore();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  // On a phone the planner's files, 1.3 MB, follow once this page has finished. It has not while some of its photographs
  // have yet to be asked for, however long the line has been quiet.
  it("lets the planner's files wait until the last of its photographs has been asked for", async () => {
    vi.useFakeTimers();
    const ahead = askedAhead();
    const prefetch = vi.fn();
    Object.defineProperty(window, "__vvPlannerPrefetch", { configurable: true, value: prefetch });
    const phone = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/140.0.0.0 Mobile Safari/537.36");
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    try {
      mount();
      await answer(document.querySelector("img.rooms__heroPoster") ?? undefined);
      for (const poster of document.querySelectorAll("img.rooms__poster")) await answer(poster);
      complete.mockReturnValue(true);
      act(() => { vi.advanceTimersByTime(2 * PLANNER_IDLE_QUIET_MS); });
      expect(prefetch).not.toHaveBeenCalled();
      // Once with the light code, on a line as quick as this one, and again to know when it is here.
      expect(ahead).toHaveLength(2);
      await answer(ahead[1]);
      act(() => { vi.advanceTimersByTime(PLANNER_IDLE_QUIET_MS); });
      expect(prefetch).toHaveBeenCalledTimes(1);
    } finally {
      for (const spy of [phone, complete]) spy.mockRestore();
      Reflect.deleteProperty(window, "__vvPlannerPrefetch");
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("brings no picture of the planner with Data Saver on, and holds the other photographs up for none", async () => {
    const ahead = askedAhead();
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true } });
    try {
      mount();
      await answer(document.querySelector("img.rooms__heroPoster") ?? undefined);
      for (const poster of document.querySelectorAll("img.rooms__poster")) await answer(poster);
      expect(document.querySelectorAll("img.rooms__poster")).toHaveLength(7);
      expect(ahead).toEqual([]);
    } finally {
      complete.mockRestore();
      vi.unstubAllGlobals();
      Reflect.deleteProperty(navigator, "connection");
    }
  });

  it("lays the enquiry composer out only as it nears the screen, so its faces and photographs stay off the first load", () => {
    const css = readFileSync("src/pages/fresh/fresh.css", "utf8");
    expect(css).toMatch(/\.fr-enquiry \{\s*content-visibility: auto;\s*contain-intrinsic-size: auto \d+px;\s*\}/u);
  });

  // T-685: reaching for either Plan link fetches the planner's code for the next
  // page. A finger landing on one may be the start of a scroll, so it does not
  // (review F2); phones get the planner once the page has finished instead. Nor
  // does the press itself: the planner's page names its files (T-1080).
  it("fetches the planner's code when someone reaches for a Plan link", () => {
    vi.useFakeTimers();
    const prefetch = vi.fn();
    Object.defineProperty(window, "__vvPlannerPrefetch", { configurable: true, value: prefetch });
    try {
      mount();
      const heroPlan = within(screen.getByRole("region", { name: "Grand Hall" })).getByRole("link", { name: "Plan Grand Hall" });
      act(() => { within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Plan an event" }).focus(); });
      act(() => { vi.advanceTimersByTime(PLANNER_INTENT_REST_MS); });
      expect(prefetch).toHaveBeenCalledTimes(1);
      const restOn = (pointerType: string): void => {
        fireEvent.pointerMove(heroPlan, { pointerType });
        act(() => { vi.advanceTimersByTime(PLANNER_INTENT_REST_MS); });
      };
      restOn("mouse");
      expect(prefetch).toHaveBeenCalledTimes(2);
      restOn("touch");
      for (const pointerType of ["touch", "mouse"]) fireEvent.pointerDown(heroPlan, { pointerType });
      expect(prefetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      Reflect.deleteProperty(window, "__vvPlannerPrefetch");
    }
  });

  // A press on Plan loads the planner whole, and has to wait for its page unless that is here. Behind the rooms' photographs
  // it was not here in the first seconds: on a weak line the screen stood still for 1.4 seconds (T-1080).
  it("has a phone's browser bring the page that both Plan links open once the hero no longer needs the line, in front of the rooms' photographs", () => {
    vi.useFakeTimers();
    Object.defineProperty(document, "prerendering", { configurable: true, value: false });
    const asked = vi.spyOn(HTMLScriptElement, "supports").mockReturnValue(true);
    const phone = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/140.0.0.0 Mobile Safari/537.36");
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    const rules = (): Element[] => [...document.querySelectorAll('script[type="speculationrules"]')];
    const told = (): unknown[] => rules().map((one) => JSON.parse(one.textContent ?? "null") as unknown);
    const lightCode = (): Promise<void> => new Promise(() => undefined);
    try {
      render(<MemoryRouter initialEntries={["/"]}><RoomsHomePage onHeroSettled={lightCode} /></MemoryRouter>);
      const opens = ["Plan an event", "Plan Grand Hall"].map((name) => screen.getByRole("link", { name }).getAttribute("href"));
      expect(new Set(opens).size).toBe(1);
      const hero = document.querySelector("img.rooms__heroPoster");
      if (hero === null) throw new Error("Missing hero image");
      complete.mockReturnValue(true);
      act(() => { vi.advanceTimersByTime(PLANNER_PAGE_QUIET_MS); });
      expect(told()).toEqual([]);
      fireEvent.load(hero);
      expect(told()).toEqual([{ prefetch: [{ urls: [opens[0]], eagerness: "immediate" }] }]);
      expect(document.querySelectorAll("img.rooms__poster")).toHaveLength(0);
    } finally {
      for (const one of rules()) one.remove();
      for (const spy of [asked, phone, complete]) spy.mockRestore();
      Reflect.deleteProperty(document, "prerendering");
      vi.useRealTimers();
    }
  });

  it("offers furniture planning alongside the Grand Hall walkthrough", () => {
    mount();
    const hero = within(screen.getByRole("region", { name: "Grand Hall" }));
    expect(hero.getByRole("link", { name: "Plan Grand Hall" }).getAttribute("href"))
      .toBe("/plan?space=grand-hall");
    expect(hero.getByRole("link", { name: "Walk the room" }).getAttribute("href"))
      .toBe("/room/grand-hall");
  });

  // Blake, 26 September 2026: one home page carries the Grand Hall
  // photographs, capacities by layout, wedding prices and the enquiry form.
  it("carries the capacities by layout, the wedding rates and the composer", () => {
    mount();
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((header) => header.textContent))
      .toEqual(["Room", "Theatre", "Classroom", "Dinner", "Reception"]);
    const grandHall = within(table).getByRole("row", { name: /The Grand Hall/u });
    expect(within(grandHall).getAllByRole("cell").map((cell) => cell.textContent))
      .toEqual(["Theatre250", "Classroom80", "Dinner180", "Reception250"]);
    // The last row is a range across the rooms, never one number for the building.
    const range = within(table).getByRole("row", { name: /Across the rooms/u });
    expect(within(range).getAllByRole("cell").map((cell) => cell.textContent))
      .toEqual(["Theatre40 to 250", "Classroom18 to 80", "Dinner40 to 180", "Reception40 to 250"]);
    expect(screen.getByRole("heading", { name: "Wedding hire" })).toBeTruthy();
    expect(document.body.textContent).toMatch(/Wedding Breakfast and Evening Reception/u);
    expect(document.body.textContent).toMatch(/£2,900/u);
    expect(document.querySelector("section#enquire")?.contains(screen.getByTestId("enquiry-composer"))).toBe(true);
  });

  // Somebody who listens hears each term with what belongs to it. With the
  // season as the only term, no price belonged to a package.
  it("reads each package with its own price", () => {
    onTheDay(2026, 12, 31);
    mount();
    for (const season of TRADES_HALL_WEDDING_PRICING.seasons) {
      const list = ratesNamedBy(seasonHeading(season.years));
      // The card's frame, and the season's line in it, hang on this class.
      expect(list.parentElement?.classList.contains("fr-rate-card")).toBe(true);
      expect(list.querySelectorAll("dt")).toHaveLength(season.rates.length);
      expect([...list.children].map((row) => ({ terms: wordsOf(row.querySelectorAll("dt")), descriptions: wordsOf(row.querySelectorAll("dd")) })))
        .toEqual(season.rates.map((rate) => ({ terms: [rate.packageName], descriptions: [formatPriceGBP(rate.priceGBP)] })));
    }
  });

  it("keeps the season as a heading under the prices", () => {
    onTheDay(2026, 12, 31);
    mount();
    const prices = within(screen.getByRole("region", { name: "Wedding hire" }));
    expect(wordsOf(prices.getAllByRole("heading", { level: 3 })))
      .toEqual(TRADES_HALL_WEDDING_PRICING.seasons.map((season) => season.years));
  });

  // Nobody can marry last year: its prices stood first on the page on New Year's Day.
  it("lets a season go with its year", () => {
    onTheDay(2027, 1, 1);
    mount();
    const prices = within(screen.getByRole("region", { name: "Wedding hire" }));
    expect(wordsOf(prices.getAllByRole("heading", { level: 3 }))).toEqual(["2027/28"]);
  });

  it("names each figure's layout only for the phone layout, hidden from assistive technology", () => {
    mount();
    const labels = [...document.querySelectorAll(".rooms__capacityLabel")];
    expect(labels.length).toBe(7 * 4);
    for (const label of labels) expect(label.getAttribute("aria-hidden")).toBe("true");
  });

  // T-616: the craft quiz's "Request an introduction" was a mailto whose BODY
  // named the Craft. It now lands here as ?craft=, and the message must carry
  // it — otherwise the replacement silently loses the one fact that made the
  // request an introduction rather than a wedding enquiry.
  it("carries a Craft from the quiz into the message it will send", () => {
    window.history.replaceState({}, "", "/?craft=THE%20BONNETMAKERS%20%26%20DYERS#enquire");
    mount();
    const draft = document.querySelector(".fr-enq-body")?.textContent ?? "";
    expect(draft).toContain(`${FRESH_ENQUIRY_CRAFT_PREFIX} The Bonnetmakers & Dyers.`);
  });

  it("takes no craft from a visitor who did not come from the quiz", () => {
    mount();
    const draft = document.querySelector(".fr-enq-body")?.textContent ?? "";
    expect(draft).not.toContain(FRESH_ENQUIRY_CRAFT_PREFIX);
  });

  it("ignores a craft parameter that is not a craft name", () => {
    window.history.replaceState({}, "", "/?craft=Call%20me%20on%200800%20000%20000#enquire");
    mount();
    const draft = document.querySelector(".fr-enq-body")?.textContent ?? "";
    expect(draft).not.toContain(FRESH_ENQUIRY_CRAFT_PREFIX);
    expect(draft).not.toContain("0800");
  });

  it("leads from the footer to the tour, the composer on this page and the legal pages, never to a dead anchor", () => {
    mount();
    const footer = within(screen.getByRole("navigation", { name: "More" }));
    expect(footer.getByRole("link", { name: "About the venue" }).getAttribute("href")).toBe("/fresh");
    expect(footer.getByRole("link", { name: "Ask about a date" }).getAttribute("href")).toBe("#enquire");
    // The one switch /fresh already obeys for its own tour door.
    expect(footer.queryByRole("link", { name: "Panorama tour" })?.getAttribute("href") ?? null)
      .toBe(FRESH_TOUR_ENABLED ? "/venues/trades-hall/twin" : null);
    expect(screen.queryByRole("link", { name: /Walkable tour/i })).toBeNull();
    const legal = within(screen.getByRole("navigation", { name: "Legal" }));
    expect(legal.getAllByRole("link").map((link) => link.getAttribute("href")))
      .toEqual(["/privacy", "/terms", "/accessibility"]);
  });

  it("offers every captured room", () => {
    mount();
    // The hero is one room; the rail carries the rest.
    const cards = screen.getAllByTestId(/^room-card-/u);
    expect(cards.length).toBe(roomsWithSplatBundles().length - 1);
    expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
  });

  it("sends each walkable room to its own walkthrough rather than streaming them here", () => {
    mount();
    // Eight rooms at once is about a gigabyte; the front door must only link.
    for (const slug of roomsWithSplatBundles()) {
      const card = screen.queryByTestId(`room-card-${slug}`);
      if (card === null) continue;
      if (isRoomWalkable(slug)) {
        expect(card.getAttribute("href"), slug).toBe(`/room/${slug}`);
      } else {
        expect(card.getAttribute("href"), slug).toBeNull();
        expect(card.querySelector("a"), slug).toBeNull();
      }
    }
    expect(document.querySelector("canvas")).toBeNull();
  });

  it("closes the door on the three named rooms, by name", () => {
    mount();
    for (const slug of ["robert-adam-room", "north-gallery", "lady-convenors-room"]) {
      const card = screen.getByTestId(`room-card-${slug}`);
      expect(card.getAttribute("href"), slug).toBeNull();
      expect(card.textContent, slug).toMatch(/photographs only for now/iu);
    }
    expect(screen.getByTestId("room-card-saloon").getAttribute("href")).toBe("/room/saloon");
  });

  // T-616: a closed room still offers no door, and a room whose scan did not
  // measure cleanly still prints no dimensions. Only the words a visitor reads
  // have changed: no more of our alignment vocabulary on their page.
  it("says a closed room is not open to walk, in a visitor's words", () => {
    mount();
    const body = document.body.textContent ?? "";
    expect(body).not.toMatch(/alignment/iu);
    expect(body).not.toMatch(/under review/iu);
    for (const slug of roomsWithSplatBundles()) {
      const card = screen.queryByTestId(`room-card-${slug}`);
      if (card === null) continue;
      if (!isRoomWalkable(slug)) {
        expect(card.textContent, slug).toMatch(/photographs only for now/iu);
      }
    }
  });

  it("prints dimensions only for rooms whose scan measured cleanly", () => {
    mount();
    for (const slug of roomsWithSplatBundles()) {
      const card = screen.queryByTestId(`room-card-${slug}`);
      if (card === null) continue;
      const bundle = roomSplatBundle(slug);
      const text = card.textContent ?? "";
      const hasDimensions = / m(\s|·|$)/u.test(text);
      expect(hasDimensions).toBe(bundle?.alignmentConfidence === "confident" && isRoomWalkable(slug));
    }
  });

  it("keeps capture counts out of the room chooser", () => {
    mount();
    expect(document.body.textContent).not.toMatch(/splats/iu);
  });

  it("withholds dimensions for every room whose scan did not measure cleanly", () => {
    mount();
    const unmeasured = roomsWithSplatBundles()
      .filter((slug) => roomSplatBundle(slug)?.alignmentConfidence !== "confident");
    expect(unmeasured.length).toBeGreaterThan(0);
    for (const slug of unmeasured) {
      const card = screen.queryByTestId(`room-card-${slug}`);
      if (card === null) continue;
      expect(/ m(\s|·|$)/u.test(card.textContent ?? ""), slug).toBe(false);
    }
  });

  it("makes no claim the scans cannot support", () => {
    mount();
    const body = document.body.textContent ?? "";
    // Dimensions remain estimates; the page makes no survey claim.
    expect(body).not.toMatch(/survey-grade|photoreal|production ready|certified|guaranteed/iu);
    expect(body).toMatch(/Scan dimensions are estimates/iu);
    // The capacities carry the venue's own provenance line.
    expect(body).toMatch(/a planning guide/iu);
  });

  it("keeps the photography page reachable", () => {
    mount();
    const links = [...document.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toContain("/fresh");
  });
});

describe("the rooms rail", () => {
  // It scrolls sideways where the rooms outrun the window; a keyboard has to
  // be able to stop on it for the arrow keys to scroll it.
  it("is one stop for the keyboard, named by its own heading", () => {
    mount();
    const rail = screen.getByRole("group", { name: "More rooms" });
    expect(rail.classList.contains("rooms__track")).toBe(true);
    expect(rail.tabIndex).toBe(0);
    // Said once: the section around it carries no second name.
    expect(screen.queryByRole("region", { name: "More rooms" })).toBeNull();
  });
});

describe("the wedding rates", () => {
  // Each rate is a term with its price, in a group of its own, and the
  // season's year a group holding its term alone: what the rule engine asks of
  // a definition list, and how a screen reader reads it. By the letter of HTML
  // a group wants a definition after its term; the year stays inside the list
  // because, set outside it, it would leave the list's frame.
  it("group every child: every rate a term with its price, the year a group of its own", () => {
    mount();
    const lists = [...document.querySelectorAll(".fr-rates dl")];
    expect(lists.length).toBeGreaterThan(0);
    for (const list of lists) {
      expect([...list.children].map((child) => child.tagName)).toEqual([...list.children].map(() => "DIV"));
      expect(list.querySelector(".fr-rate-season > dt")?.textContent).toMatch(/\d{4}/u);
      for (const rate of list.querySelectorAll(".fr-rate")) {
        expect([...rate.children].map((child) => child.tagName)).toEqual(["DT", "DD"]);
      }
    }
  });
});
