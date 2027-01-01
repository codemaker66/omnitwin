import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { ReactElement } from "react";
import { createBrowserRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { act, cleanup, fireEvent, render as renderAlone, screen, waitFor, within, type RenderResult } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  submitGuestEnquiry: vi.fn<(input: unknown) => Promise<unknown>>(),
}));
vi.mock("../../../api/configurations.js", () => ({ submitGuestEnquiry: mocks.submitGuestEnquiry }));

import { findUnsupportedProposalClaim } from "@omnitwin/types";
import { NewPageTop, STILL_LEAVING_MS } from "../../../lib/new-page.js";
import { LINE_QUICK_MS, PLANNER_INTENT_REST_MS, PLANNER_PAGE_QUIET_MS } from "../../../lib/planner-intent.js";
import { FreshPage, ROOMS_LATE_MS } from "../FreshPage.js";
import { craftFromQuery } from "../FreshEnquiry.js";
import { FRESH_ROOMS, FRESH_TOUR_ENABLED, allFreshCopy, ladderSrcSet } from "../fresh-copy.js";
import { HALL_LIT_YEARS } from "../../landing/rite-copy.js";
import {
  TRADES_HALL_ROOM_CAPACITIES,
  TRADES_HALL_WEDDING_PRICING,
  TRADES_HALL_WITHHELD_ROOM_DIMENSIONS,
  formatPriceGBP,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// /fresh — pictures-only prototype. Contract: derived years in the headline
// (never hand-typed), venue-truth capacities per photographed room, real
// rates, real contact, theme toggle with honest pressed state, and every
// string through the claim guard.
// ---------------------------------------------------------------------------

/** The page's own links open inside the app, so it always stands in a router. */
function render(page: ReactElement): RenderResult {
  return renderAlone(page, { wrapper: MemoryRouter });
}

/** The page as somebody has it who goes down it: the rooms' photographs are asked for then ("one thing after another", below). */
function renderWhole(): void {
  render(<FreshPage />);
  window.scrollTo(0, 1);
  fireEvent.scroll(window);
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.scrollTo(0, 0);
});

describe("the hero", () => {
  // T-616 gate line 2: Dashboard, Diary and Hallkeeper each bounced an
  // anonymous visitor into a Clerk login wall, so this page advertised three
  // doors its readers cannot open. Rooms, planning and Log in are what remains.
  it("links to planning, the rooms and login without an auth provider", () => {
    render(<FreshPage />);
    const nav = within(screen.getByRole("navigation", { name: "Primary" }));
    for (const [name, destination] of [
      ["Plan an event", "/plan?space=grand-hall"],
      ["Rooms", "/"],
      ["Log in", "/login"],
    ]) {
      expect(nav.getByRole("link", { name }).getAttribute("href")).toBe(destination);
    }
    for (const staff of ["Dashboard", "Diary", "Hallkeeper"]) {
      expect(nav.queryByRole("link", { name: staff }), staff).toBeNull();
    }
    expect(document.querySelector('.fr-header-cta')?.getAttribute("href")).toBe("#enquire");
  });

  // As on the front door (T-685): a finger's landing may be the start of a scroll, and at the press the planner's
  // page names its files itself (T-1080).
  it("fetches the planner's code when someone reaches for its Plan link, and not for a finger or at the press", () => {
    vi.useFakeTimers();
    const prefetch = vi.fn();
    Object.defineProperty(window, "__vvPlannerPrefetch", { configurable: true, value: prefetch });
    try {
      render(<FreshPage />);
      const plan = within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Plan an event" });
      const restOn = (pointerType: string): void => {
        fireEvent.pointerMove(plan, { pointerType });
        act(() => { vi.advanceTimersByTime(PLANNER_INTENT_REST_MS); });
      };
      restOn("touch");
      for (const pointerType of ["touch", "mouse"]) fireEvent.pointerDown(plan, { pointerType });
      expect(prefetch).not.toHaveBeenCalled();
      restOn("mouse");
      expect(prefetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      Reflect.deleteProperty(window, "__vvPlannerPrefetch");
    }
  });

  // A phone has no hover: there it comes by itself, as from the front door (RoomsHomePage.test.tsx). The picture that it
  // opens on does everywhere (planner-intent.test.tsx).
  it.each([
    ["a computer's to bring as somebody reaches for it", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/147.0.0.0 Safari/537.36", ["moderate"]],
    ["a phone's to bring at once", "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/140.0.0.0 Mobile Safari/537.36", ["immediate", "moderate"]],
  ])("tells a browser that can fetch a page ahead which one its Plan link opens: %s", (_which, userAgent, eagerness) => {
    vi.useFakeTimers();
    Object.defineProperty(document, "prerendering", { configurable: true, value: false });
    const asked = vi.spyOn(HTMLScriptElement, "supports").mockReturnValue(true);
    const device = vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    const rules = (): readonly Element[] => [...document.querySelectorAll('script[type="speculationrules"]')];
    try {
      render(<FreshPage />);
      const plan = within(screen.getByRole("navigation", { name: "Primary" })).getByRole("link", { name: "Plan an event" });
      act(() => { vi.advanceTimersByTime(PLANNER_PAGE_QUIET_MS); });
      expect(rules().map((one) => JSON.parse(one.textContent ?? "null") as unknown))
        .toEqual(eagerness.map((soon) => ({ prefetch: [{ urls: [plan.getAttribute("href")], eagerness: soon }] })));
    } finally {
      for (const one of rules()) one.remove();
      asked.mockRestore();
      device.mockRestore();
      Reflect.deleteProperty(document, "prerendering");
      vi.useRealTimers();
    }
  });

  it("derives its years from the calendar, never a fixture", () => {
    render(<FreshPage />);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toContain(String(HALL_LIT_YEARS));
  });

  it("has exactly one h1 and a skip link first", () => {
    render(<FreshPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const first = document.querySelector("a, button");
    expect(first?.getAttribute("href")).toBe("#rooms");
  });
});

// The browser asks for the rooms' photographs long before anybody has scrolled to them. On a phone's line they stood in the
// way of the photograph at the top, and of what a press needs as soon as this page stands (T-1080).
describe("one thing after another", () => {
  const rooms = (): HTMLImageElement[] => [...document.querySelectorAll<HTMLImageElement>(".fr-room img")];
  const askedFor = (): HTMLImageElement[] => rooms().filter((photo) => photo.hasAttribute("src") || photo.hasAttribute("srcset"));
  const hero = (): Element => {
    const found = document.querySelector("img.fr-hero-photo");
    if (found === null) throw new Error("The page has no photograph at its top");
    return found;
  };
  /** Pictures asked for ahead of the page that shows them. */
  const ahead: HTMLImageElement[] = [];
  /** Everything that waits for this has had its turn. */
  const after = (happens: () => void): Promise<void> => act(async () => { happens(); for (let turn = 0; turn < 10; turn += 1) await Promise.resolve(); });
  /** The browser says so a moment after the page has moved, whoever moved it. */
  const pageStandsAt = (y: number): Promise<void> => after(() => { window.scrollTo(0, y); fireEvent.scroll(window); });
  let codeComes: () => void;
  const lightCode = vi.fn((): Promise<void> => new Promise((resolve) => { codeComes = resolve; }));
  /** What the browser has been asked to watch, and how it says what of it is on the screen. */
  const watched = new Map<Element, (onTheScreen: boolean) => void>();
  class Watcher implements Pick<IntersectionObserver, "observe" | "unobserve" | "disconnect"> {
    private readonly mine = new Set<Element>();
    constructor(private readonly told: (entries: readonly { readonly target: Element; readonly isIntersecting: boolean }[]) => void) {}
    observe(target: Element): void {
      this.mine.add(target);
      watched.set(target, (isIntersecting) => { this.told([{ target, isIntersecting }]); });
    }
    unobserve(target: Element): void { if (this.mine.delete(target)) watched.delete(target); }
    disconnect(): void { for (const target of [...this.mine]) this.unobserve(target); }
  }
  const theRooms = (): Element => {
    const found = document.querySelector(".fr-room-flow");
    if (found === null) throw new Error("The page has no rooms");
    return found;
  };

  /** The page inside the app, which knows when somebody has pressed for another one. */
  let leaveTheApp: (() => void) | null = null;
  const renderInTheApp = (): void => {
    window.history.replaceState({}, "", "/fresh");
    const router = createBrowserRouter([{ path: "/fresh", element: <Frame /> }]);
    function Frame(): ReactElement { return <><NewPageTop router={router} /><FreshPage onHeroSettled={lightCode} /></>; }
    leaveTheApp = () => { cleanup(); router.dispose(); window.history.replaceState({}, "", "/"); };
    renderAlone(<RouterProvider router={router} />);
  };
  const theyPressFor = (address: string): void => { window.history.replaceState({}, "", address); };
  /** What comes before the rooms' photographs. */
  const restComes = async (): Promise<void> => {
    await after(() => { codeComes(); });
    await after(() => { for (const picture of ahead) fireEvent.load(picture); });
  };

  beforeEach(() => {
    ahead.length = 0;
    lightCode.mockClear();
    codeComes = () => { throw new Error("The light code was never asked for"); };
    vi.stubGlobal("Image", function Asked() {
      const image = document.createElement("img");
      ahead.push(image);
      return image;
    });
    watched.clear();
    vi.stubGlobal("IntersectionObserver", Watcher);
    // Nothing is here yet.
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/140.0.0.0 Mobile Safari/537.36");
    vi.spyOn(performance, "now").mockReturnValue(LINE_QUICK_MS);
  });
  afterEach(() => {
    leaveTheApp?.();
    leaveTheApp = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(["load", "error"] as const)("brings the light code at its own photograph's %s, then the picture that the planner opens on, and only then the rooms' photographs, the first of them alone", async (outcome) => {
    render(<FreshPage onHeroSettled={lightCode} />);
    expect(rooms()).toHaveLength(FRESH_ROOMS.length);
    // They keep their place, and say nothing of a picture that is not there.
    expect(rooms().map((photo) => photo.alt)).toEqual(FRESH_ROOMS.map(() => ""));
    expect([askedFor(), ahead, lightCode.mock.calls]).toEqual([[], [], []]);
    await after(() => { fireEvent[outcome](hero()); });
    expect(lightCode).toHaveBeenCalledTimes(1);
    expect([askedFor(), ahead]).toEqual([[], []]);
    await after(() => { codeComes(); });
    expect(ahead.map((picture) => picture.getAttribute("src"))).toEqual(["/images/arrival/grand-hall-start-1280.webp"]);
    expect(askedFor()).toEqual([]);
    await after(() => { for (const picture of ahead) fireEvent.load(picture); });
    const inTurn = (many: number): readonly unknown[] => FRESH_ROOMS.map((room, index) => index < many ? [room.image, room.alt] : [null, ""]);
    expect(rooms().map((photo) => [photo.getAttribute("src"), photo.alt])).toEqual(inTurn(1));
    await after(() => { fireEvent[outcome](rooms()[0] ?? document.body); });
    expect(rooms().map((photo) => [photo.getAttribute("src"), photo.alt])).toEqual(inTurn(FRESH_ROOMS.length));
    expect(askedFor()).toEqual(rooms());
  });

  it("brings the rooms' photographs at once when somebody scrolls, whatever else is still to come", async () => {
    render(<FreshPage onHeroSettled={lightCode} />);
    await pageStandsAt(1);
    expect(askedFor()).toEqual(rooms());
    expect([ahead, lightCode.mock.calls]).toEqual([[], []]);
  });

  it("does not take it for theirs that a page is put to its top as it opens", async () => {
    render(<FreshPage onHeroSettled={lightCode} />);
    await pageStandsAt(0);
    expect(askedFor()).toEqual([]);
    await pageStandsAt(1);
    expect(askedFor()).toEqual(rooms());
  });

  it("holds none back once the first of them is on the screen, on a tall one or one that has been made taller", async () => {
    render(<FreshPage onHeroSettled={lightCode} />);
    const say = watched.get(theRooms());
    // The browser says so of everything that it begins to watch, on the screen or not.
    await after(() => { say?.(false); });
    expect(askedFor()).toEqual([]);
    await after(() => { say?.(true); });
    expect(askedFor()).toEqual(rooms());
    // Nothing is left to watch for.
    expect(watched.has(theRooms())).toBe(false);
  });

  it("does not ask where the rooms stand before the page is drawn: its letters would come in front of the photograph at the top", () => {
    const measured = vi.spyOn(Element.prototype, "getBoundingClientRect");
    render(<FreshPage onHeroSettled={lightCode} />);
    expect(measured.mock.contexts.filter((one) => one instanceof Element && one.matches(".fr-room-flow, .fr-room-flow *"))).toEqual([]);
  });

  it("does not hold them back for good once the photograph at the top was here before the page listened for it", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    render(<FreshPage onHeroSettled={lightCode} />);
    await after(() => { codeComes(); });
    await after(() => { for (const picture of ahead) fireEvent.load(picture); });
    expect(askedFor()).toEqual(rooms().slice(0, 1));
  });

  it("leaves the line to a page that somebody has pressed for meanwhile, and goes on once they are back before it was here", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    renderInTheApp();
    const [first] = rooms();
    await after(() => { fireEvent.load(hero()); });
    theyPressFor("/tour");
    await after(() => { codeComes(); });
    await after(() => { vi.advanceTimersByTime(ROOMS_LATE_MS); });
    // Nor does the picture that the planner opens on go in front of that page.
    expect([ahead, askedFor()]).toEqual([[], []]);
    theyPressFor("/fresh");
    await after(() => { vi.advanceTimersByTime(STILL_LEAVING_MS); });
    expect(askedFor()).toEqual([first]);
    theyPressFor("/login");
    await after(() => { fireEvent.load(first ?? document.body); });
    expect(askedFor()).toEqual([first]);
    theyPressFor("/fresh");
    await pageStandsAt(1);
    expect(askedFor()).toEqual(rooms());
  });

  it("asks for nothing more once the page that somebody has pressed for stands in its place, the light code still on its way", async () => {
    renderInTheApp();
    await after(() => { fireEvent.load(hero()); });
    leaveTheApp?.();
    await after(() => { codeComes(); });
    expect(ahead).toEqual([]);
  });

  // Safari and Firefox leave a photograph that is far down for whoever comes near it, and tell nobody that it is here.
  it("has the others wait five seconds for the first at the most, and then not in front of a page that somebody has pressed for", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    renderInTheApp();
    const secondsGoBy = (ms: number): Promise<void> => after(() => { vi.advanceTimersByTime(ms); });
    await secondsGoBy(2 * ROOMS_LATE_MS);
    expect(askedFor()).toEqual([]);
    await after(() => { fireEvent.load(hero()); });
    await restComes();
    await secondsGoBy(ROOMS_LATE_MS - 1);
    expect(askedFor()).toEqual(rooms().slice(0, 1));
    theyPressFor("/login");
    await secondsGoBy(1);
    expect(askedFor()).toEqual(rooms().slice(0, 1));
    // Back before it had come.
    theyPressFor("/fresh");
    await secondsGoBy(ROOMS_LATE_MS);
    expect(askedFor()).toEqual(rooms());
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("photography — newest set, never repeated", () => {
  it("uses each photograph exactly once across the page", () => {
    renderWhole();
    const sources = [...document.querySelectorAll("img")]
      .map((img) => img.getAttribute("src"))
      .filter((src): src is string => src !== null && src !== "");
    expect(new Set(sources).size).toBe(sources.length);
  });

  it("names only pictures that are there, in every size it offers", () => {
    renderWhole();
    const addresses = (sizes: string): string[] => sizes.split(",").map((size) => size.trim().split(" ")[0] ?? "");
    const named = [...document.querySelectorAll("img, source")].flatMap((picture) => [
      picture.getAttribute("src") ?? "",
      ...addresses(picture.getAttribute("srcset") ?? ""),
    ]).filter((address) => address !== "");
    // The rooms' own are among them: those have no address until somebody goes down the page, or their turn comes.
    expect(named).toEqual(expect.arrayContaining(
      FRESH_ROOMS.flatMap(({ image, ladder }) => [image, ...addresses(ladderSrcSet(image, ladder))]),
    ));
    expect(named.length).toBeGreaterThan(20);
    for (const address of named) expect(existsSync(`public${address}`), address).toBe(true);
  });

  it("carries the Grand Hall's published figures on the page", () => {
    render(<FreshPage />);
    const caps = document.querySelector('[data-room-caps="grand-hall"]');
    const truth = TRADES_HALL_ROOM_CAPACITIES["grand-hall"];
    for (const value of Object.values(truth)) {
      expect(caps?.textContent).toContain(String(value));
    }
  });
});

describe("rooms — photographs with the venue's own figures", () => {
  it("renders all four photographed rooms with full published capacities", () => {
    renderWhole();
    for (const room of FRESH_ROOMS) {
      const caps = document.querySelector(`[data-room-caps="${room.slug}"]`);
      expect(caps, `missing capacities for ${room.slug}`).toBeTruthy();
      const truth = TRADES_HALL_ROOM_CAPACITIES[room.slug];
      for (const value of Object.values(truth)) {
        expect(caps?.textContent).toContain(String(value));
      }
      expect(screen.getByAltText(room.alt)).toBeTruthy();
    }
  });
});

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

describe("rates — every published rate, formatted", () => {
  // Nobody can marry last year: its prices stood first on the page on New Year's Day.
  it("lets a season go with its year", () => {
    onTheDay(2027, 1, 1);
    render(<FreshPage />);
    const prices = within(screen.getByRole("region", { name: "Wedding hire" }));
    expect(wordsOf(prices.getAllByRole("heading", { level: 3 }))).toEqual(["2027/28"]);
  });

  it("renders one row per rate across both seasons", () => {
    onTheDay(2026, 12, 31);
    render(<FreshPage />);
    const rows = document.querySelectorAll("[data-rate-row]");
    const expected = TRADES_HALL_WEDDING_PRICING.seasons.reduce(
      (n, s) => n + s.rates.length,
      0,
    );
    expect(rows).toHaveLength(expected);
    expect(screen.getByText("£2,800")).toBeTruthy();
    expect(screen.getByText("£650")).toBeTruthy();
  });

  // Somebody who listens hears each term with what belongs to it. With the
  // season as the only term, no price belonged to a package.
  it("reads each package with its own price", () => {
    onTheDay(2026, 12, 31);
    render(<FreshPage />);
    for (const season of TRADES_HALL_WEDDING_PRICING.seasons) {
      const list = ratesNamedBy(seasonHeading(season.years));
      expect(list.querySelectorAll("dt")).toHaveLength(season.rates.length);
      expect([...list.children].map((row) => ({ terms: wordsOf(row.querySelectorAll("dt")), descriptions: wordsOf(row.querySelectorAll("dd")) })))
        .toEqual(season.rates.map((rate) => ({ terms: [rate.packageName], descriptions: [formatPriceGBP(rate.priceGBP)] })));
    }
  });

  it("keeps the season as a heading under the prices", () => {
    onTheDay(2026, 12, 31);
    render(<FreshPage />);
    const prices = within(screen.getByRole("region", { name: "Wedding hire" }));
    expect(wordsOf(prices.getAllByRole("heading", { level: 3 })))
      .toEqual(TRADES_HALL_WEDDING_PRICING.seasons.map((season) => season.years));
  });

  // The season became a heading and the packages became terms for whoever
  // listens. Whoever looks sees the same card: both pages wear this sheet.
  it("draws the season and its rows as one card, with nothing of the browser's own heading or list", () => {
    onTheDay(2026, 12, 31);
    const sheet = document.createElement("style");
    sheet.textContent = readFileSync("src/pages/fresh/fresh.css", "utf8");
    document.head.append(sheet);
    try {
      render(<FreshPage />);
      for (const { years } of TRADES_HALL_WEDDING_PRICING.seasons) {
        const season = seasonHeading(years);
        const list = ratesNamedBy(season);
        const card = season.parentElement as HTMLElement;
        // The card comes into sight whole: the season never stands without its prices.
        expect(card.contains(list)).toBe(true);
        expect(card.classList.contains("fr-will-reveal")).toBe(true);
        expect(getComputedStyle(card)).toMatchObject({ marginTop: "4px", marginBottom: "4px", borderTopWidth: "1px", outlineOffset: "3px" });
        expect(getComputedStyle(season)).toMatchObject({
          marginTop: "0px", marginBottom: "4px", paddingBottom: "12px", borderBottomWidth: "1px",
          fontSize: "27px", fontWeight: "500", lineHeight: "1.65",
        });
        expect(getComputedStyle(list)).toMatchObject({ marginTop: "0px", marginBottom: "0px" });
        for (const name of list.querySelectorAll("dt")) {
          const { marginTop, marginBottom, fontSize, fontWeight, borderBottomStyle } = getComputedStyle(name);
          expect({ marginTop, marginBottom, fontSize, fontWeight }).toEqual({ marginTop: "0px", marginBottom: "0px", fontSize: "16px", fontWeight: "normal" });
          expect(borderBottomStyle).not.toBe("solid");
        }
        // The last row, and it alone, has no rule under it.
        const underRows = [...list.children].map((row) => getComputedStyle(row).borderBottomWidth);
        expect(underRows.indexOf("0px")).toBe(underRows.length - 1);
      }
    } finally {
      sheet.remove();
    }
  });
});

describe("the word that is lit in the headline", () => {
  it("stands still once a link to another page is pressed", () => {
    const sheet = document.createElement("style");
    sheet.textContent = readFileSync("src/pages/fresh/fresh.css", "utf8");
    document.head.append(sheet);
    try {
      // happy-dom keeps what it has worked out for an element, so each look is at a page drawn anew.
      const playState = (): string[] => {
        const { container, unmount } = render(<FreshPage />);
        const states = [...container.querySelectorAll("h1 .fr-kinetic")].map((word) => getComputedStyle(word).getPropertyValue("animation-play-state"));
        unmount();
        return states;
      };
      expect(playState()).toEqual([""]);
      document.documentElement.dataset["pressed"] = "";
      expect(playState()).toEqual(["paused"]);
    } finally {
      delete document.documentElement.dataset["pressed"];
      sheet.remove();
    }
  });

  // The accessibility page says that motion here is functional rather than decorative. WCAG 2.2.2: what moves by itself for more than
  // five seconds needs a way to stop it. That it ends lit, in a real browser: e2e/enquiry-letter.spec.ts.
  it("is lit once, within five seconds, and nothing else in the page's own styles moves for good", () => {
    const styles = readFileSync("src/pages/fresh/fresh.css", "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
    const [seconds] = [.../\.fr-kinetic \{[^}]*animation: fr-lights-up ([\d.]+)s steps\(10\) both;/u.exec(styles)?.slice(1) ?? []].map(Number);
    expect(seconds).toBeGreaterThan(0);
    expect(seconds).toBeLessThan(5);
    expect(styles).not.toMatch(/animation[^;]*\binfinite\b/u);
    // For whoever asks for less motion it stands from the start as it ends for everybody else.
    const [end] = /@keyframes fr-lights-up \{[\s\S]*?100% \{([^}]*)\}/u.exec(styles)?.slice(1) ?? [];
    const [still] = /@media \(prefers-reduced-motion: reduce\) \{\s*\.fr-kinetic \{\s*animation: none;([^}]*)\}/u.exec(styles)?.slice(1) ?? [];
    expect(end?.trim()).toMatch(/font-weight: 580;$/u);
    expect(still?.replace(/\s+/gu, " ").trim()).toBe(end?.replace(/\s+/gu, " ").trim());
  });
});

describe("theme — respects the system, remembers the choice", () => {
  it("defaults to auto and persists a manual override", () => {
    render(<FreshPage />);
    const dark = screen.getByRole("button", { name: "Dark" });
    expect(screen.getByRole("button", { name: "Auto" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.click(dark);
    expect(dark.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector('[data-theme="dark"]')).toBeTruthy();
    expect(window.localStorage.getItem("fresh-theme.v1")).toBe("dark");
  });
});

describe("responsive delivery — nobody downloads the originals", () => {
  it("every content photograph carries a ladder srcset and sizes", () => {
    renderWhole();
    const content = [...document.querySelectorAll("img")].filter((img) => {
      const src = img.getAttribute("src") ?? "";
      return src.includes("/venue/") || src.includes("facade-art");
    });
    expect(content.length).toBeGreaterThanOrEqual(5);
    for (const img of content) {
      const srcset = img.getAttribute("srcset") ?? "";
      expect(srcset, `missing srcset on ${img.getAttribute("src") ?? ""}`).toMatch(
        / \d+w/,
      );
      expect(img.getAttribute("sizes")).toBeTruthy();
    }
  });

  it("art-directs the hero to the portrait crop on narrow screens", () => {
    render(<FreshPage />);
    const source = document.querySelector(".fr-hero-frame picture source");
    expect(source?.getAttribute("media")).toBe("(max-width: 760px)");
    expect(source?.getAttribute("srcset")).toContain("trades-hall-exterior-portrait-");
  });

  // Whoever measures the page as it comes to stand has the browser lay it out at once and ask for its three typefaces, 224 KB. They then go
  // ahead of its pictures: in Chrome on a phone these came 0.3 s later for it.
  it("is not measured before its first frame, and has the dome's edge drawn in that", () => {
    const measured: string[] = [];
    const inTheFirstFrame = new Map<Element, () => void>();
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly seen: () => void) {}
      observe(element: Element): void { inTheFirstFrame.set(element, this.seen); }
      unobserve(): void { /* nothing here is let go one by one */ }
      disconnect(): void { inTheFirstFrame.clear(); }
    });
    const sides = ([["clientWidth", 1352], ["clientHeight", 594]] as const).map(([side, long]) =>
      vi.spyOn(HTMLElement.prototype, side, "get").mockImplementation(function measure(this: HTMLElement) { measured.push(this.className); return long; }));
    try {
      render(<FreshPage />);
      expect(measured).toEqual([]);
      const frame = document.querySelector(".fr-hero-frame");
      if (frame === null) throw new Error("the page has no photograph's frame");
      inTheFirstFrame.get(frame)?.();
      expect(document.querySelector<HTMLImageElement>("img.fr-hero-photo")?.style.clipPath).toMatch(/^path\("M 0 /u);
      expect(document.querySelector("[data-fanlight]")?.getAttribute("d")).toMatch(/^M 0 /u);
    } finally {
      for (const side of sides) side.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

describe("the enquiry composer", () => {
  it("answers with the snuggest published room and updates as numbers change", () => {
    render(<FreshPage />);
    // A wedding for 100: only the Grand Hall's 180 covers it.
    fireEvent.click(screen.getByRole("button", { name: "Wedding" }));
    const guests = screen.getByLabelText("Guests (optional)");
    fireEvent.change(guests, { target: { value: "100" } });
    const fit = (): string | null | undefined => document.querySelector(".fr-enq-fit")?.textContent;
    expect(fit()).toContain("The Grand Hall is the right scale");
    fireEvent.change(guests, { target: { value: "40" } });
    expect(fit()).toContain("The North Gallery holds exactly");
  });

  it("composes the visible enquiry from the draft, and offers no way out by mail", () => {
    render(<FreshPage />);
    fireEvent.click(screen.getByRole("button", { name: "Wedding" }));
    fireEvent.change(screen.getByLabelText("Guests (optional)"), { target: { value: "100" } });
    expect(document.querySelector(".fr-enq-subject")?.textContent).toBe("Enquiry — Wedding for 100");
    fireEvent.click(screen.getByRole("button", { name: "Conference" }));
    expect(document.querySelector(".fr-enq-subject")?.textContent).toBe("Enquiry — Conference for 100");
    // T-616 gate line 4: the mailto is gone. It reached a person but wrote no
    // row in `enquiries`, so nothing could be chased and no acknowledgement
    // could be sent. The telephone number is the fallback when the POST fails,
    // and it stays on screen throughout.
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(document.querySelector('a[href^="tel:"]')).toBeTruthy();
  });

  it("makes sending the enquiry the primary action, with the phone beside it", () => {
    render(<FreshPage />);
    const send = screen.getByRole("button", { name: "Send enquiry" });
    expect(send).toBeInstanceOf(HTMLButtonElement);
    expect((send as HTMLButtonElement).type).toBe("submit");
    expect(document.querySelector('a[href^="tel:"]')).toBeTruthy();
  });

  it("asks for an email, and says why it wants one, at the point of collection", () => {
    render(<FreshPage />);
    // An enquiry the venue cannot reply to is worse than no enquiry.
    const email = screen.getByLabelText(/your email/i);
    expect((email as HTMLInputElement).required).toBe(true);
    // UK GDPR transparency: the privacy notice is reachable from the form.
    const privacy = document.querySelector('.fr-enq-privacy a[href="/privacy"]');
    expect(privacy).toBeTruthy();
    // And the note agrees with it: an enquiry is kept as a record (the
    // policy's "Keeping a record of enquiries and contacts"), so the note
    // must not say the details are used for nothing else.
    const note = document.querySelector(".fr-enq-privacy")?.textContent ?? "";
    expect(note).toContain("so they can answer this enquiry, and are kept as a record of it.");
    expect(note).not.toContain("not used for anything else");
  });

  it("links the legal pages from the footer", () => {
    render(<FreshPage />);
    for (const href of ["/privacy", "/terms", "/accessibility"]) {
      expect(document.querySelector(`.fr-legal a[href="${href}"]`)).toBeTruthy();
    }
  });

  it("sends the top CTAs to the composer, not to a phone link", () => {
    render(<FreshPage />);
    const ctas = screen.getAllByRole("link", { name: "Ask about a date" });
    expect(ctas.length).toBeGreaterThanOrEqual(2);
    for (const cta of ctas) {
      expect(cta.getAttribute("href")).toBe("#enquire");
    }
  });
});

describe("the composer's Craft, from the Discover Your Craft quiz", () => {
  it("reads the quiz's Craft and sets it as words", () => {
    expect(craftFromQuery("?craft=THE%20HAMMERMEN")).toBe("The Hammermen");
    expect(craftFromQuery("?craft=THE%20SKINNERS%20%26%20GLOVERS")).toBe("The Skinners & Glovers");
    expect(craftFromQuery("?craft=%20%20the%20%20maltmen%20")).toBe("The Maltmen");
    // One line, always: a line break cannot add structure to the message.
    expect(craftFromQuery("?craft=THE%20HAMMERMEN%0ADear%20team")).toBe("The Hammermen Dear Team");
  });

  it("drops anything that is not shaped like a Craft's name", () => {
    expect(craftFromQuery("")).toBeNull();
    expect(craftFromQuery("?craft=")).toBeNull();
    expect(craftFromQuery("?craft=Call%20me%20on%200141%20000%200000")).toBeNull();
    expect(craftFromQuery("?craft=https%3A%2F%2Fexample.com")).toBeNull();
    expect(craftFromQuery(`?craft=${"A".repeat(81)}`)).toBeNull();
  });
});

describe("the room dossiers", () => {
  it("opens a dossier whose drawn plan counts exactly the published number", () => {
    render(<FreshPage />);
    const openButtons = screen.getAllByRole("button", { name: "Open the room" });
    expect(openButtons).toHaveLength(FRESH_ROOMS.length);
    const first = openButtons[0];
    expect(first).toBeTruthy();
    if (first === undefined) return;
    fireEvent.click(first);
    const dialog = document.querySelector("dialog.fr-dossier");
    expect(dialog?.hasAttribute("open")).toBe(true);
    // Dinner is the default lens — the Grand Hall draws all 180 covers.
    expect(document.querySelectorAll(".fr-plan-dot")).toHaveLength(
      TRADES_HALL_ROOM_CAPACITIES["grand-hall"].dinner,
    );
    expect(document.querySelectorAll(".fr-plan-table")).toHaveLength(18);
    fireEvent.click(screen.getByRole("button", { name: "Theatre 250" }));
    expect(document.querySelectorAll(".fr-plan-dot")).toHaveLength(250);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(document.querySelector("dialog.fr-dossier")?.hasAttribute("open")).toBe(
      false,
    );
  });

  it("states the dimensions for rooms that have them, the Grand Hall's as measured", () => {
    render(<FreshPage />);
    const buttons = screen.getAllByRole("button", { name: "Open the room" });
    const first = buttons[0];
    if (first === undefined) throw new Error("no room to open");
    fireEvent.click(first);
    // The height says what it is measured to; the dome follows as a sentence of
    // its own and is never given as the room's height.
    expect(
      screen.getByText(
        "21.14 × 10.59 m · 6.7 m high (to the coffered ceiling). The dome rises above part of the hall.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/under the dome/)).toBeNull();
  });

  it("gives the Robert Adam Room as its two published sections, a line each", () => {
    render(<FreshPage />);
    const index = FRESH_ROOMS.findIndex((room) => room.slug === "robert-adam-room");
    const open = screen.getAllByRole("button", { name: "Open the room" })[index];
    if (open === undefined) throw new Error("the Robert Adam Room has no card to open");
    fireEvent.click(open);
    // The venue publishes a lower and an upper section. The upper figures alone
    // used to stand for the whole room.
    const lines = [...document.querySelectorAll(".fr-dossier-dims p")].map((line) => line.textContent);
    expect(lines).toEqual([
      "Lower section 11.2 × 7.6 m · 2.8 m high",
      "Upper section 9.7 × 5.6 m · 2.18 m high",
    ]);
  });

  it("shows the Reception Room with no dimensions at all", () => {
    render(<FreshPage />);
    const index = FRESH_ROOMS.findIndex((room) => room.slug === "reception-room");
    const open = screen.getAllByRole("button", { name: "Open the room" })[index];
    if (open === undefined) throw new Error("the Reception Room has no card to open");
    fireEvent.click(open);
    // Its published size is withheld until the venue confirms one, so the
    // card has no dimensions block, and the page states that size nowhere.
    expect(document.querySelector("dialog.fr-dossier")?.hasAttribute("open")).toBe(true);
    expect(document.querySelector(".fr-dossier-dims")).toBeNull();
    const [withheld] = TRADES_HALL_WITHHELD_ROOM_DIMENSIONS["reception-room"]?.extents ?? [];
    if (withheld === undefined) throw new Error("the Reception Room's size is no longer on record");
    expect(document.body.textContent).not.toContain(
      `${String(withheld.lengthM)} × ${String(withheld.widthM)}`,
    );
  });
});

// "Ask about this room" was a plain link to the form, which dropped the room:
// the enquiry never said which one the visitor had been looking at.
describe("Ask about this room", () => {
  const scrolled = vi.fn<(target: Element, options: unknown) => void>();
  let opener: Element | null = null;

  // happy-dom's dialog holds no focus. A browser's closing dialog gives the
  // focus back to the button that opened it, inside close() itself.
  beforeEach(() => {
    window.history.replaceState({ idx: 3 }, "", "/fresh");
    vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function showModal(this: HTMLDialogElement) {
      opener = document.activeElement;
      this.open = true;
    });
    vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(function close(this: HTMLDialogElement) {
      if (!this.open) return;
      this.open = false;
      if (opener instanceof HTMLElement) opener.focus();
      this.dispatchEvent(new Event("close"));
    });
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function scrollIntoView(this: Element, options?: unknown) {
      scrolled(this, options);
    });
  });
  afterEach(async () => {
    // A case that did not wait for its scroll leaves it behind for the next.
    await new Promise((passed) => { requestAnimationFrame(passed); });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    scrolled.mockReset();
    mocks.submitGuestEnquiry.mockReset();
    window.history.replaceState({}, "", "/");
  });

  /** Open a room's window from its card, as the keyboard does. */
  function openRoom(name: string): void {
    const card = screen.getByRole("heading", { level: 3, name }).closest("article");
    if (card === null) throw new Error(`${name} has no card`);
    const open = within(card).getByRole("button", { name: "Open the room" });
    open.focus();
    fireEvent.click(open);
  }
  function ask(name: string): void {
    openRoom(name);
    // The link's own jump, which knows no room, is held back.
    expect(fireEvent.click(screen.getByRole("link", { name: "Ask about this room" }))).toBe(false);
  }
  const pill = (name: string): HTMLElement =>
    within(screen.getByRole("group", { name: "The room" })).getByRole("button", { name });
  const letter = (): string => document.querySelector(".fr-enq-body")?.textContent ?? "no letter";
  function send(): void {
    fireEvent.change(screen.getByLabelText("Your email"), { target: { value: "couple@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Send enquiry" }));
  }

  it("closes the window, brings the form into view with the room in it, and sends the enquiry about that room", async () => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-saloon" });
    render(<FreshPage />);
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    const visited = window.history.length;
    ask("The Saloon");
    expect(document.querySelector("dialog.fr-dossier")?.hasAttribute("open")).toBe(false);
    expect(pill("The Saloon").getAttribute("aria-pressed")).toBe("true");
    // The keyboard is on the room, not back on the card nor at the top of the page.
    await waitFor(() => { expect(document.activeElement).toBe(pill("The Saloon")); });
    expect(focus.mock.calls[focus.mock.contexts.indexOf(pill("The Saloon"))]).toEqual([{ preventScroll: true }]);
    await waitFor(() => { expect(scrolled).toHaveBeenCalledTimes(1); });
    expect(scrolled).toHaveBeenCalledWith(document.getElementById("enquire"), { behavior: "smooth", block: "start" });
    // The address is what the link would have made of it, and the router's own state stays.
    expect([window.location.pathname, window.location.hash, window.history.state]).toEqual(["/fresh", "#enquire", { idx: 3 }]);
    // A step of its own, as the link's was: Back returns to the rooms, not to the page before.
    expect(window.history.length).toBe(visited + 1);
    expect(letter()).toContain("We'd like to ask about the Saloon.");
    expect(letter()).not.toContain("a plan of");
    const read = letter();
    send();
    await waitFor(() => { expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(1); });
    expect(mocks.submitGuestEnquiry.mock.calls[0]?.[0]).toMatchObject({ roomSlug: "saloon", message: read });
  });

  it("jumps to the form where the visitor asks for less motion", async () => {
    render(<FreshPage />);
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }));
    ask("The Saloon");
    await waitFor(() => { expect(scrolled).toHaveBeenCalledWith(document.getElementById("enquire"), { behavior: "auto", block: "start" }); });
  });

  it("brings a shared /fresh#enquire link to the form in the same way", async () => {
    window.history.replaceState({}, "", "/fresh#enquire");
    render(<FreshPage />);
    await waitFor(() => { expect(scrolled).toHaveBeenCalledWith(document.getElementById("enquire"), { behavior: "smooth", block: "start" }); });
  });

  it.each([
    ["taken off", 1, undefined],
    ["taken off and put back", 2, "saloon"],
  ] as const)("sends the room asked about only while it is kept: %s", async (_case, presses, roomSlug) => {
    mocks.submitGuestEnquiry.mockResolvedValueOnce({ enquiryId: "enq-kept" });
    render(<FreshPage />);
    ask("The Saloon");
    for (let press = 0; press < presses; press += 1) fireEvent.click(pill("The Saloon"));
    expect(letter().includes("We'd like to ask about the Saloon.")).toBe(roomSlug !== undefined);
    send();
    await waitFor(() => { expect(mocks.submitGuestEnquiry).toHaveBeenCalledTimes(1); });
    const sent = mocks.submitGuestEnquiry.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(sent.roomSlug).toBe(roomSlug);
    expect(sent.message).toBe(letter());
  });

  it("says that the room is published for fewer than 90 at a wedding, and calls no other room theirs", () => {
    render(<FreshPage />);
    ask("The Saloon");
    fireEvent.click(screen.getByRole("button", { name: "Wedding" }));
    fireEvent.change(screen.getByLabelText("Guests (optional)"), { target: { value: "90" } });
    const answer = document.querySelector(".fr-enq-answer");
    expect(answer?.querySelector(".fr-enq-fit")?.textContent).toBe("For 90 seated for the wedding breakfast, the Saloon is published for 60, fewer than your number.");
    expect(answer?.textContent).not.toMatch(/right scale|would also hold you/u);
    expect(letter()).toContain("We'd like to ask about the Saloon. We know we're beyond its published capacity and would value your advice.");
    expect(letter()).not.toMatch(/Grand Hall|right scale/u);
  });

  it("puts the room asked about in place of the one in the address, and of one asked about before", () => {
    window.history.replaceState({}, "", "/fresh?room=robert-adam-room");
    render(<FreshPage />);
    expect(pill("The Robert Adam Room").getAttribute("aria-pressed")).toBe("true");
    ask("The Saloon");
    expect(within(screen.getByRole("group", { name: "The room" })).getAllByRole("button").map((button) => button.textContent)).toEqual(["The Saloon"]);
    expect(letter()).toContain("We'd like to ask about the Saloon.");
    expect(letter()).not.toContain("Robert Adam Room");
    ask("The Grand Hall");
    expect(pill("The Grand Hall").getAttribute("aria-pressed")).toBe("true");
    expect(letter()).toContain("We'd like to ask about the Grand Hall.");
    expect(letter()).not.toContain("Saloon");
  });

  it("puts a room that was taken off back when it is asked about again, and gives it the keyboard again", async () => {
    render(<FreshPage />);
    ask("The Saloon");
    await waitFor(() => { expect(document.activeElement).toBe(pill("The Saloon")); });
    fireEvent.click(pill("The Saloon"));
    expect(pill("The Saloon").getAttribute("aria-pressed")).toBe("false");
    ask("The Saloon");
    expect(pill("The Saloon").getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => { expect(document.activeElement).toBe(pill("The Saloon")); });
    await waitFor(() => { expect(scrolled).toHaveBeenCalledTimes(2); });
  });

  it.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }])(
    "leaves a press that asks for a new tab or window to the browser: %o", (press) => {
      render(<FreshPage />);
      openRoom("The Saloon");
      const link = screen.getByRole("link", { name: "Ask about this room" });
      expect(link.getAttribute("href")).toBe("#enquire");
      // What the page left for the browser to do, seen after it has had the press.
      const taken: boolean[] = [];
      const watch = (event: Event): void => { taken.push(event.defaultPrevented); event.preventDefault(); };
      window.addEventListener("click", watch);
      try {
        fireEvent.click(link, press);
      } finally {
        window.removeEventListener("click", watch);
      }
      expect(taken).toEqual([false]);
      expect(document.querySelector("dialog.fr-dossier")?.hasAttribute("open")).toBe(true);
      expect(screen.queryByRole("group", { name: "The room" })).toBeNull();
    });
});

describe("the 3D room — held back, so not mentioned", () => {
  it("offers the panorama tour and the photographs, with no way to mount the captured-room viewer", () => {
    render(<FreshPage />);
    const region = screen.getByRole("region", { name: "Look around" });
    expect(within(region).getByText(/captured panoramas/u)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Step in" })).toBeNull();
    expect(region.querySelector("canvas")).toBeNull();
    expect(within(region).queryByRole("progressbar")).toBeNull();
    expect(region.querySelector("[data-activity-indicator]")).toBeNull();
    expect(document.querySelector("[data-walk-state]")).toBeNull();
    expect(document.querySelector('img[src*="walk-poster"]')).toBeNull();
  });

  it("never prints Work in progress, Gaussian or the 3D room while splats are held", () => {
    vi.stubEnv("DEV", false);
    render(<FreshPage />);
    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/work in progress/iu);
    expect(text).not.toMatch(/gaussian/iu);
    expect(text).not.toMatch(/3D room/iu);
    for (const line of allFreshCopy()) {
      expect(line, line).not.toMatch(/work in progress|gaussian|3D room/iu);
    }
    vi.unstubAllEnvs();
  });
});

describe("the walkthrough — wired from the front door", () => {
  it("offers the available panorama tour under its plain name", () => {
    render(<FreshPage />);
    const tourLinks = [...document.querySelectorAll('a[href="/tour"]')];
    if (FRESH_TOUR_ENABLED) {
      expect(tourLinks.length).toBeGreaterThanOrEqual(2);
      expect(screen.getByRole("link", { name: "Panorama tour" })).toBeTruthy();
      expect(screen.getByRole("heading", { name: "Panorama tour" })).toBeTruthy();
      expect(screen.getByRole("link", { name: "Open the panorama tour" })).toBeTruthy();
    } else {
      // No dead doors: nothing on the page may advertise an unreachable tour.
      expect(tourLinks).toHaveLength(0);
      expect(screen.queryByRole("link", { name: "Open the panorama tour" })).toBeNull();
      expect(screen.queryByRole("region", { name: "Look around" })).toBeNull();
    }
  });

  it("deep-links each validated room dossier to its framed viewpoint", () => {
    render(<FreshPage />);
    const openButtons = screen.getAllByRole("button", { name: "Open the room" });
    const expectHref = (index: number, marker: string): void => {
      fireEvent.click(openButtons[index] as HTMLElement);
      const link = screen.getByRole("link", {
        name: "See this room in the panorama tour",
      });
      expect(link.getAttribute("href")).toContain(marker);
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
    };
    expectHref(0, "scan_028");
    expectHref(1, "scan_058");
    expectHref(2, "scan_126");
    expectHref(3, "scan_105");
  });

  it("offers the Reception Room only the panorama tour, with no door to the held 3D room", () => {
    render(<FreshPage />);
    const openButtons = screen.getAllByRole("button", { name: "Open the room" });
    fireEvent.click(openButtons[2] as HTMLElement);
    expect(
      screen
        .getByRole("link", { name: "See this room in the panorama tour" })
        .getAttribute("href"),
    ).toContain("scan_126");
    expect(document.querySelector('.fr-dossier-actions a[href="#walk"]')).toBeNull();
    expect(screen.queryByRole("link", { name: /3D room/iu })).toBeNull();
  });
});

describe("contact — real destinations", () => {
  it("offers phone, the enquiry composer, and a map link under their labels", () => {
    render(<FreshPage />);
    expect(document.querySelector('a[href^="tel:"]')).toBeTruthy();
    // The address stays legible for anyone who prefers to write it themselves;
    // the link beside it goes to the composer rather than to a mail client.
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(screen.getByText("info@tradeshallglasgow.co.uk")).toBeTruthy();
    expect(document.querySelector('a[href*="maps.google.com"]')).toBeTruthy();
    expect(screen.getByText("Telephone")).toBeTruthy();
    expect(screen.getByText("Email")).toBeTruthy();
    expect(screen.getByText("Visit")).toBeTruthy();
  });
});

describe("theme — the compact cycle control", () => {
  it("cycles auto → light → dark → auto and persists accordingly", () => {
    render(<FreshPage />);
    fireEvent.click(screen.getByRole("button", { name: "Theme: Auto" }));
    expect(window.localStorage.getItem("fresh-theme.v1")).toBe("light");
    fireEvent.click(screen.getByRole("button", { name: "Theme: Light" }));
    expect(window.localStorage.getItem("fresh-theme.v1")).toBe("dark");
    fireEvent.click(screen.getByRole("button", { name: "Theme: Dark" }));
    expect(screen.getByRole("button", { name: "Theme: Auto" })).toBeTruthy();
    expect(window.localStorage.getItem("fresh-theme.v1")).toBeNull();
  });
});

describe("claim safety", () => {
  it("reads every sentence of the enquiry form in that sweep", async () => {
    const swept = allFreshCopy();
    const words = Object.entries(await import("../fresh-copy.js"))
      .filter(([name]) => name.startsWith("FRESH_ENQUIRY_") && !name.endsWith("_HREF"));
    expect(words.length).toBeGreaterThan(20);
    for (const [name, sentence] of words) expect(swept, name).toContain(sentence);
  });

  it("every string passes the proposal claim guard", () => {
    for (const s of allFreshCopy()) {
      expect(findUnsupportedProposalClaim(s), `claim guard tripped on: ${s}`).toBeNull();
    }
  });
});
