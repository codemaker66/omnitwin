import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ResolvedConfig } from "vite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouteArrival } from "../../components/shared/RouteArrival.js";
import { FRONT_DOOR_SCRIPT, frontDoorBlock, frontDoorBlockPlugin, injectFrontDoorBlock, ONLY_WITH } from "../../lib/front-door-block-plugin.js";
import { standingFirstScreen } from "../../lib/front-door-block.js";
import { ROUTE_DOCUMENTS, routeDocumentHtml } from "../../lib/route-documents.js";
import { RoomsHomePage } from "../RoomsHomePage.js";

// ---------------------------------------------------------------------------
// The front door's first screen stands in index.html before the app is there.
// These hold its words to the page's own, keep it off every other address, and
// play what a visitor may be doing as the page takes its place. How it looks as
// it does so is the browser's to show: e2e/front-door-first-screen.spec.ts.
// ---------------------------------------------------------------------------

const WORDS = "src/pages/front-door/first-screen.html";
const NOTE = "<!-- The first screen of the front door as the page draws it, for index.html (src/lib/front-door-block-plugin.ts).\n"
  + "     Written by src/pages/__tests__/front-door-first-screen.test.tsx, which fails when the page says anything else.\n"
  + "     To write it anew: pnpm --filter @omnitwin/web exec vitest run src/pages/__tests__/front-door-first-screen.test.tsx -u -->";
const page = <MemoryRouter initialEntries={["/"]}><RoomsHomePage /></MemoryRouter>;

type Offers = keyof typeof ONLY_WITH;

/** The page of one kind of build as somebody first meets it, line by line, less everything that comes after the hall. */
function firstScreenOfThePage(offers: Offers): string[] {
  // In development the page may draw the hall itself, as in a preview: it offers the walk. A visitor's build offers the tour.
  vi.stubEnv("DEV", offers === "walk");
  cleanup();
  const whole = render(page).container.querySelector(".rooms");
  const hall = whole?.querySelector(".rooms__hero");
  if (!(whole instanceof HTMLElement) || !(hall instanceof HTMLElement)) throw new Error("The page has no hall");
  for (let at: Element = hall; at !== whole; at = at.parentElement ?? whole) {
    while (at.nextSibling !== null) at.nextSibling.remove();
  }
  whole.removeAttribute("data-testid");
  whole.classList.add("rooms--resolved");
  // First of its attributes, where the build looks for it.
  return whole.outerHTML.replace("<div ", '<div id="vv-front-door" ').replace(/></gu, ">\n<").split("\n");
}

/** Both kinds in one: a line that only one of them has ends with whose it is. */
function together(walk: readonly string[], tour: readonly string[]): string {
  const lines: string[] = [];
  let next = 0;
  for (const line of walk) {
    const same = tour.indexOf(line, next);
    if (same === -1) lines.push(line + ONLY_WITH.walk);
    else {
      for (; next < same; next += 1) lines.push(`${tour[next] ?? ""}${ONLY_WITH.tour}`);
      lines.push(line);
      next = same + 1;
    }
  }
  return `${NOTE}\n${lines.join("\n")}\n`;
}

/** Opens index.html at an address, as far as its own script goes. */
function open(address: string): void {
  window.history.replaceState({}, "", address);
  document.body.innerHTML = `<div id="root"></div>${frontDoorBlock(readFileSync(WORDS, "utf8"), "", "tour")}`;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the document's own script, as the browser runs it
  const run = new Function(FRONT_DOOR_SCRIPT) as () => void;
  run();
}

/** What the browser's clock says of a file or a moment. */
function entry(said: Partial<PerformanceResourceTiming>): PerformanceEntry {
  return { name: "", entryType: "", startTime: 0, duration: 0, toJSON: () => said, ...said };
}

const link = (name: string): HTMLElement => screen.getByRole("link", { name });
const ownPage = (): HTMLElement | null => screen.queryByTestId("rooms-home");
const app = (): HTMLElement => document.getElementById("root") ?? document.body;
const mount = (): void => { render(page, { container: app() }); };

beforeEach(() => {
  // As a visitor's build.
  vi.stubEnv("DEV", false);
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  document.body.innerHTML = "";
  window.history.replaceState({}, "", "/");
});

describe("the front door's first screen in index.html", () => {
  it("says what the page says, word for word", async () => {
    await expect(together(firstScreenOfThePage("walk"), firstScreenOfThePage("tour"))).toMatchFileSnapshot("../front-door/first-screen.html");
  });

  it.each<Offers>(["tour", "walk"])("says in a build that offers the %s what the page of that build says", (offers) => {
    const written = frontDoorBlock(readFileSync(WORDS, "utf8"), "", offers).replace("<style></style>", "").replace(/ data-(src|srcset)=/gu, " $1=");
    expect(written).toContain(`>${firstScreenOfThePage(offers).join("")}<`);
  });

  it("has the page's own photograph at the front door, under its own names", () => {
    const words = readFileSync(WORDS, "utf8");
    open("/");
    /** Each file's element with everything it says, in whatever order. */
    const says = (picture: Element | null | undefined): unknown[] =>
      [...picture?.children ?? []].map((one) => [one.localName, ...[...one.attributes].map(({ name, value }) => `${name}=${value}`).sort()]);
    const written = says(new DOMParser().parseFromString(words, "text/html").querySelector("picture"));
    expect(written.map((one) => (one as string[])[0])).toEqual(["source", "source", "img"]);
    expect(says(document.querySelector("picture"))).toEqual(written);
  });

  // An <img> with an address of its own asks for that file as long as its <picture> has no other to offer.
  it("gives the photograph its own address last", () => {
    const given: string[] = [];
    const setAttribute = vi.spyOn(Element.prototype, "setAttribute").mockImplementation(function (this: Element, name: string) { given.push(`${this.localName} ${name}`); });
    open("/");
    setAttribute.mockRestore();
    expect(given.filter((one) => one.includes("src"))).toEqual(["source srcset", "source srcset", "img srcset", "img src"]);
  });

  it("is brought out at the front door, and at no other address that index.html is served for", () => {
    open("/");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Grand Hall");
    expect(document.querySelector("template")).toBeNull();
    expect(standingFirstScreen()?.nextElementSibling).toBe(app());
    for (const address of ["/login", "/fresh", "/dashboard", "/room/grand-hall", "/index.html", "/nowhere"]) {
      open(address);
      expect(standingFirstScreen(), address).toBeNull();
      expect(document.querySelector("template, img, h1"), address).toBeNull();
    }
  });

  it("goes when Back leads from it to another address", () => {
    open("/");
    window.history.replaceState({}, "", "/#enquire");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(standingFirstScreen()).not.toBeNull();
    window.history.replaceState({}, "", "/fresh");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(standingFirstScreen()).toBeNull();
  });

  it("starts in the site's own type only where this browser has it already", () => {
    // How many bytes of each came over the line: none for one that the browser had.
    const cameOver: Record<string, number> = { "http://localhost:3000/assets/shared-abc.css": 0, "http://localhost:3000/assets/index-abc.css": 9_000 };
    const sheets = Object.keys(cameOver).map((href) => {
      const sheet = document.head.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet" }));
      // The address alone: with an attribute, happy-dom would go and ask for the file.
      Object.defineProperty(sheet, "href", { value: href });
      return sheet;
    });
    vi.spyOn(performance, "getEntriesByName").mockImplementation((name) => [entry({ transferSize: cameOver[name] ?? 0, decodedBodySize: 40_000 })]);
    const ownType = (): boolean | undefined => { open("/"); return standingFirstScreen()?.classList.contains("has-faces"); };
    try {
      // One of two is new since the last visit, and it may be the one with the fonts.
      expect(ownType()).toBe(false);
      cameOver["http://localhost:3000/assets/index-abc.css"] = 0;
      expect(ownType()).toBe(true);
      // Google serves Firefox on Windows a build of its own, which only the app asks for.
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:161.0) Gecko/20100101 Firefox/161.0");
      expect(ownType()).toBe(false);
    } finally {
      for (const sheet of sheets) sheet.remove();
    }
  });
});

describe("the page takes the place of its first screen", () => {
  it("in one go, with no fade, and leaves nothing of it behind", () => {
    open("/");
    mount();
    expect(standingFirstScreen()).toBeNull();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(ownPage()?.classList.contains("rooms--resolved")).toBe(true);
  });

  // Not whenever the browser likes.
  it("asks for both photographs to be drawn in the same frame as the words", () => {
    open("/");
    const photographs = (): (string | null)[] => [...document.querySelectorAll(".rooms__hero img")].map((image) => image.getAttribute("decoding"));
    expect(photographs()).toEqual(["sync"]);
    mount();
    expect(photographs()).toEqual(["sync", "sync"]);
  });

  /** The page takes over while its own photograph is there (its width), or has none yet or never (0). */
  function takeOverWith(width: number, complete: boolean): { shown: Element | null | undefined; own: HTMLImageElement | undefined; comes: () => void } {
    vi.useFakeTimers();
    const wide = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(width);
    const whole = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(complete);
    open("/");
    const shown = standingFirstScreen()?.querySelector("img");
    mount();
    const pictures = [...ownPage()?.querySelectorAll<HTMLImageElement>(".rooms__hero > picture > img:only-of-type") ?? []];
    // Each in its own <picture>: taken out of it, either would ask for another file.
    expect(pictures).toHaveLength(2);
    expect(pictures[0]).toBe(shown);
    const own = pictures[1];
    // Said once.
    expect(screen.getAllByRole("img").filter((image) => image.classList.contains("rooms__heroPoster"))).toEqual([own]);
    const comes = (): void => {
      wide.mockReturnValue(1_535);
      whole.mockReturnValue(true);
      if (own !== undefined) fireEvent.load(own);
    };
    return { shown, own, comes };
  }

  it("lets the photograph on the screen go as soon as the page's own is drawn, where the browser has that already", async () => {
    const { shown, own } = takeOverWith(1_535, true);
    await vi.advanceTimersByTimeAsync(100);
    expect(shown?.isConnected).toBe(false);
    expect(own?.isConnected).toBe(true);
  });

  it.each([
    ["nothing of it is there yet", 0],
    ["its size is known, but not all of it is there", 1_535],
  ] as const)("keeps the photograph on the screen until the page's own has come: %s", async (_when, width) => {
    const { shown, own, comes } = takeOverWith(width, false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(shown?.isConnected).toBe(true);
    comes();
    await vi.advanceTimersByTimeAsync(100);
    expect(shown?.isConnected).toBe(false);
    expect(own?.isConnected).toBe(true);
  });

  it("keeps the photograph on the screen where the page's own has failed, and until another size of it comes", async () => {
    const { shown, own, comes } = takeOverWith(0, true);
    if (own !== undefined) fireEvent.error(own);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(shown?.isConnected).toBe(true);
    comes();
    await vi.advanceTimersByTimeAsync(100);
    expect(shown?.isConnected).toBe(false);
    expect(own?.isConnected).toBe(true);
  });

  // While a decoding that decode() asked for runs, Safari's engine draws the hall nowhere, though it is there.
  it.each([["there already", 1_535, true], ["still on its way", 0, false]] as const)("never calls decode() on a photograph that is %s", async (_when, width, complete) => {
    const decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue(undefined);
    const { shown, comes } = takeOverWith(width, complete);
    comes();
    await vi.advanceTimersByTimeAsync(100);
    expect(shown?.isConnected).toBe(false);
    expect(decode).not.toHaveBeenCalled();
  });

  describe("in the type that the screen has", () => {
    const TYPES = ["--fr-display", "--fr-body", "--fr-ui"] as const;
    const type = (): string[] => TYPES.map((name) => ownPage()?.style.getPropertyValue(name) ?? "no page");
    const BROWSERS_OWN = ["Georgia, serif", "Georgia, serif", "system-ui, sans-serif"];
    const SITES = ["", "", ""];

    const PLAIN = "U+0020-007E, U+00A0";
    /** The site's faces as a browser lists them. */
    const LISTED = [
      ["Fraunces", "italic", "300 700", PLAIN], ["Fraunces", "normal", "300 700", PLAIN],
      ["Geist", "normal", "400", "U+0100-02BA, U+2020"], ["Geist", "normal", "400", PLAIN], ["Geist", "normal", "600", PLAIN],
      ["Newsreader", "normal", "400", PLAIN], ["Newsreader", "normal", "600", PLAIN],
      // Firefox on Windows has a build of its own, whose rules come after the others.
      ["Geist", "normal", "400", PLAIN, "of Windows"], ["Geist", "normal", "600", PLAIN, "of Windows"],
    ] as const;

    /** The page takes over in a browser that fetches a face when it is asked to. Says how each one that was asked for ends. */
    function takeOverIn(has: "the browser's own type" | "the site's faces"): Map<string, { comes: () => void; fails: () => void }> {
      const asked = new Map<string, { comes: () => void; fails: () => void }>();
      Object.defineProperty(document, "fonts", { configurable: true, value: LISTED.map(([family, style, weight, unicodeRange, build = ""]) => ({
        family: `"${family}"`, style, weight, unicodeRange,
        load: () => new Promise<void>((resolve, reject) => {
          asked.set([family, style, weight, unicodeRange === PLAIN ? "" : "other letters", build].filter((word) => !["", "normal"].includes(word)).join(" "),
            { comes: resolve, fails: () => { reject(new Error("no such file")); } });
        }),
      })) });
      open("/");
      const standing = standingFirstScreen();
      // As its own sheet has them (standing.css).
      TYPES.forEach((name, at) => { standing?.style.setProperty(name, BROWSERS_OWN[at] ?? ""); });
      standing?.classList.toggle("has-faces", has === "the site's faces");
      mount();
      return asked;
    }
    const settled = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

    afterEach(() => { Reflect.deleteProperty(document, "fonts"); });

    it("until the site's faces have come, each type for itself", async () => {
      const asked = takeOverIn("the browser's own type");
      expect(type()).toEqual(BROWSERS_OWN);
      asked.get("Fraunces 300 700")?.comes();
      await settled();
      expect(type()).toEqual(["", "Georgia, serif", "system-ui, sans-serif"]);
      // One weight is not the whole of it.
      asked.get("Geist 400 of Windows")?.comes();
      await settled();
      expect(type()).toEqual(["", "Georgia, serif", "system-ui, sans-serif"]);
      for (const face of asked.values()) face.comes();
      await settled();
      expect(type()).toEqual(SITES);
    });

    it("and lets go of it where a face cannot be had, so that those that came are used", async () => {
      const asked = takeOverIn("the browser's own type");
      for (const [face, { comes, fails }] of asked) (face === "Geist 600 of Windows" ? fails : comes)();
      await settled();
      expect(type()).toEqual(SITES);
    });

    it("and fetches no file that its words do not use", () => {
      expect([...takeOverIn("the browser's own type").keys()]).toEqual(
        ["Fraunces 300 700", "Newsreader 400", "Newsreader 600", "Geist 400 of Windows", "Geist 600 of Windows"]);
    });

    it("which is the site's own for somebody who has been here: nothing to wait for", () => {
      const asked = takeOverIn("the site's faces");
      expect(type()).toEqual(SITES);
      expect(asked.size).toBe(0);
    });

    it("and somebody who has left meanwhile takes none of it along", () => {
      takeOverIn("the browser's own type");
      cleanup();
      expect(document.querySelector('[style*="--fr-"]')).toBeNull();
    });
  });

  it.each(["Plan an event", "Log in", "Take the panorama tour"])("keeps the keyboard on %s", (name) => {
    open("/");
    link(name).focus();
    mount();
    expect(ownPage()?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(link(name));
  });

  it("leaves the keyboard alone where it was not on that screen", () => {
    open("/");
    mount();
    expect(document.activeElement).toBe(document.body);
  });

  it("waits for a press to do its work", () => {
    vi.useFakeTimers();
    open("/");
    const pressed = vi.fn((event: Event) => { event.preventDefault(); });
    link("Log in").addEventListener("click", pressed);
    fireEvent.pointerDown(link("Log in"), { button: 0 });
    mount();
    expect(ownPage()).toBeNull();
    fireEvent.pointerUp(link("Log in"));
    fireEvent.click(link("Log in"));
    expect(pressed).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(100); });
    expect(ownPage()).not.toBeNull();
    expect(standingFirstScreen()).toBeNull();
  });

  it("does not wait for ever for a press whose end nobody tells", () => {
    vi.useFakeTimers();
    open("/");
    fireEvent.pointerDown(link("Log in"), { button: 0 });
    mount();
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(ownPage()).not.toBeNull();
  });

  it("does not take a second press for the first one's end", () => {
    vi.useFakeTimers();
    open("/");
    // A first press of which nobody told the end, and a second one two and a half seconds later.
    fireEvent.pointerDown(link("Log in"), { button: 0 });
    vi.advanceTimersByTime(2_500);
    fireEvent.pointerDown(link("Log in"), { button: 0 });
    mount();
    act(() => { vi.advanceTimersByTime(2_900); });
    expect(ownPage()).toBeNull();
    act(() => { vi.advanceTimersByTime(100); });
    expect(ownPage()).not.toBeNull();
  });

  it("listens to nothing more once it has gone", () => {
    const here = new Map<string, number>();
    const count = (step: number) => (type: string): void => { here.set(type, (here.get(type) ?? 0) + step); };
    const add = vi.spyOn(window, "addEventListener").mockImplementation(count(1));
    const remove = vi.spyOn(window, "removeEventListener").mockImplementation(count(-1));
    open("/");
    // Until somebody presses, only the way back is watched.
    expect([...here]).toEqual([["popstate", 1]]);
    const back = add.mock.calls[0]?.[1];
    standingFirstScreen()?.remove();
    if (typeof back === "function") back(new PopStateEvent("popstate"));
    expect(remove).toHaveBeenCalledTimes(1);
    expect(here.get("popstate")).toBe(0);
  });
});

describe("the wait below the first screen", () => {
  const wait = (): HTMLElement | null => document.querySelector("#root > .vv-activity-boot");

  it("is said at once to somebody who asked for the form", () => {
    open("/");
    expect(standingFirstScreen()?.classList.contains("is-asked")).toBe(false);
    fireEvent.click(link("Ask about a date"));
    expect(standingFirstScreen()?.classList.contains("is-asked")).toBe(true);
    open("/#enquire");
    expect(standingFirstScreen()?.classList.contains("is-asked")).toBe(true);
  });

  it("goes on in the same words once the app runs, and the route's own card stays away", () => {
    open("/");
    vi.spyOn(performance, "now").mockReturnValue(3_000);
    vi.spyOn(performance, "getEntriesByName").mockReturnValue([entry({ startTime: 1_300 })]);
    render(<MemoryRouter><RouteArrival /></MemoryRouter>, { container: app() });
    expect(wait()?.textContent).toBe("Opening Venviewer…");
    // Said since 2.5 seconds, so it does not go away and come back.
    expect(wait()?.style.animationDelay).toBe("-500ms");
    expect(screen.queryByTestId("route-arrival")).toBeNull();
  });
});

describe("the build", () => {
  const INDEX = readFileSync("index.html", "utf8");
  const words = (): string => readFileSync(WORDS, "utf8");
  /** Every class that a sheet has a rule for, and every class on the screen. */
  const namedIn = (sheet: string): string[] =>
    [...new Set([...readFileSync(sheet, "utf8").replace(/\/\*[\s\S]*?\*\//gu, "").matchAll(/\.([a-z][\w-]*)/giu)].map(([, name]) => name ?? ""))];
  const onTheScreen = (offers: Offers): string[] =>
    [...new Set([...frontDoorBlock(words(), "", offers).matchAll(/ class="([^"]*)"/gu)].flatMap(([, names]) => (names ?? "").split(" ")))];

  async function built(define: Record<string, string> = {}, DEV = false): Promise<string> {
    const plugin = frontDoorBlockPlugin();
    const { configResolved, transformIndexHtml } = plugin;
    if (typeof configResolved !== "function" || typeof transformIndexHtml !== "object" || !("handler" in transformIndexHtml)) throw new Error("The plugin has no such steps");
    const config: Pick<ResolvedConfig, "root" | "env" | "define"> = { root: process.cwd(), env: { DEV }, define };
    await configResolved.call({} as never, config as ResolvedConfig);
    const html = await transformIndexHtml.handler.call({} as never, INDEX, {} as never);
    if (typeof html !== "string") throw new Error("The plugin gave no page");
    return html;
  }

  // The opening screen first: the block's script waits for the style sheets and holds up what is below it, and the watch over
  // a dead line (T-1066) does nothing while there is no opening screen. The built page is held by public-copy-sweep.test.ts.
  it("writes the screen into index.html, behind the opening screen, and into no other page's document", async () => {
    const html = await built();
    const at = html.indexOf('<template id="vv-front-door-template"><div id="vv-front-door"');
    expect(at).toBeGreaterThan(html.indexOf('<div id="vv-bootstrap"'));
    expect(html.indexOf('<div id="vv-bootstrap"')).toBeGreaterThan(-1);
    expect(html).toContain("<h1 class=\"rooms__heroName\" id=\"rooms-hero-name\">Grand Hall</h1>");
    expect(html).toContain(".rooms__heroName{");
    // An older browser drops a whole rule for one selector it does not know, so :has() stands in a rule of its own. What went
    // wrong is said at once: the wait holds its own words back, and the message stands in the same box.
    expect(html).toMatch(/\}#root>:has\(\[role="?alert"?\]\)\{[^}]*animation:none/u);
    for (const document of ROUTE_DOCUMENTS) {
      const other = routeDocumentHtml(html, document);
      expect(other, document.name).not.toMatch(/vv-front-door|rooms__|Grand Hall<|<template/u);
      expect(other, document.name).toContain('<div id="root">');
    }
  });

  // Firefox reads ahead for pictures inside a <template> too: it fetched the hall for the tour, the sign-in and every staff page.
  it("names nothing in the document that a browser could fetch before the screen is brought out", async () => {
    for (const html of [await built(), await built({ "import.meta.env.VITE_DEPLOY_ENV": '"preview"' })]) {
      const written = /<template[\s\S]*<\/template>/u.exec(html)?.[0] ?? "";
      const lying = new DOMParser().parseFromString(written, "text/html").querySelector("template")?.content;
      if (lying === undefined) throw new Error("The built document has no such template");
      expect(lying.querySelector("h1")?.textContent).toBe("Grand Hall");
      const named = [...lying.querySelectorAll("*")].flatMap((element) => [...element.attributes]
        .filter(({ name, value }) => /^(?:src|srcset|imagesrcset|poster|background|data|action|xlink:href)$/u.test(name) || (name === "href" && element.localName !== "a") || /url\(/iu.test(value))
        .map(({ name, value }) => `${element.localName} ${name}=${value}`));
      expect(named).toEqual([]);
      expect([...lying.querySelectorAll("style")].map((style) => style.textContent).join("")).not.toMatch(/url\(|@import|image-set/iu);
    }
  });

  // index.html is the document of the tour, the sign-in and every staff page too: each byte of this is on their line.
  it("carries no rule for anything that is not on the screen", () => {
    for (const [sheet, offers] of [["first-screen.css", "tour"], ["walk.css", "walk"]] as const) {
      const named = namedIn(`src/pages/front-door/${sheet}`);
      expect(named.length, sheet).toBeGreaterThan(1);
      expect(named.filter((name) => !onTheScreen(offers).includes(name)), sheet).toEqual([]);
    }
  });

  // A rule for that screen in the rest of the page's sheet would come over it as the page takes its place. The fade is for
  // whoever comes to a page that has no first screen standing.
  it("leaves no rule of the screen in the rest of the page's sheet", () => {
    const rest = namedIn("src/pages/RoomsHomePage.css");
    expect(onTheScreen("walk").filter((name) => rest.includes(name)).sort()).toEqual(["rooms--resolved", "rooms__hero"]);
  });

  it("offers the tour or the walk as the page of that build does", async () => {
    for (const [html, offers] of [
      [await built(), "tour"], [await built({ "import.meta.env.VITE_DEPLOY_ENV": '"production"' }), "tour"],
      [await built({ "import.meta.env.VITE_DEPLOY_ENV": '"preview"' }), "walk"], [await built({}, true), "walk"],
    ] as const) {
      expect(html.includes('href="/tour"')).toBe(offers === "tour");
      expect(html.includes(".rooms__measure{") && html.includes('href="/room/grand-hall"')).toBe(offers === "walk");
      expect(html).not.toContain(ONLY_WITH[offers]);
    }
  });

  it("stops rather than publish a front door without it", () => {
    const block = frontDoorBlock(words(), "", "tour");
    expect(() => injectFrontDoorBlock(INDEX.replace("<!-- /front-door-block -->", ""), block)).toThrow(/front-door-block/u);
    expect(() => frontDoorBlock("", "", "tour")).toThrow(/no name for the hall/u);
    expect(() => frontDoorBlock(words().replace('id="vv-front-door"', ""), "", "tour")).toThrow(/screen/u);
    expect(() => frontDoorBlock(words().replace(/<img [^>]*>/u, ""), "", "tour")).toThrow(/photograph/u);
    expect(() => frontDoorBlock(words().replace(/<\/?picture>/gu, ""), "", "tour")).toThrow(/photograph/u);
    expect(() => frontDoorBlock(words().replace(/(<img [^>]*) srcset=/u, "$1 sources="), "", "tour")).toThrow(/photograph/u);
  });
});
