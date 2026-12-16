import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearRememberedArrivalRoomsForTests, rememberArrivalRoom } from "../components/shared/arrival-media.js";
import { ARRIVAL_LINK_EVENT, readArrivalLink } from "../lib/arrival-link.js";
import { injectHomeRoutePreload } from "../lib/home-route-preload-plugin.js";
import { ROUTE_DOCUMENTS, routeDocumentHtml } from "../lib/route-documents.js";

// ---------------------------------------------------------------------------
// The planner's link verdict (T-875), run as the browser runs it: the inline
// boot script is taken from index.html as it ships and run on a fake clock,
// with the page's resource timing, PerformanceObserver, network information
// and session storage stood in for. Each entry appears in resource timing
// when its last byte arrives, as in the browser. Byte counts and times are
// in the shape the lab recorded on its slow-phone profile (1.6 Mbps / 150 ms,
// CPU 4x), on 4G at 20 Mbps, and on the LAN. The verdict only reads: that the
// boot script asks for no room file by any means is planner-boot-prefetch's.
// ---------------------------------------------------------------------------

const INDEX_HTML = readFileSync(join(import.meta.dirname, "..", "..", "index.html"), "utf8");

/** Every classic inline script in a document, in order. */
function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/gu)].map((match) => match[1] ?? "");
}

/** The boot script: the one that marks planner routes and preloads their plate. */
function bootScript(html: string): string {
  const script = inlineScripts(html).find((text) => text.includes("dataset.routeBoot"));
  if (script === undefined) throw new Error("index.html has no planner boot script");
  return script;
}

const BOOT = bootScript(INDEX_HTML);
const NAVIGATION_START = 1_800_000_000_000;
const STORE = "venviewer.arrival.light.v1";
const POSTER = "/images/arrival/grand-hall-start-1280.webp";
const END_PLATE = "/images/arrival/grand-hall-end-1280.webp";

interface FakeEntry {
  readonly name: string;
  readonly transferSize?: number;
  readonly encodedBodySize?: number;
  readonly responseStart: number;
  readonly responseEnd: number;
}

/** A same-origin download from the network: `bytes` of body, first byte to last. */
function net(path: string, bytes: number, start: number, end: number): FakeEntry {
  return { name: `${location.origin}${path}`, transferSize: bytes + 300, encodedBodySize: bytes, responseStart: start, responseEnd: end };
}

/** A same-origin file from the HTTP cache, in at `at`. */
function cached(path: string, bytes: number, at: number): FakeEntry {
  return { name: `${location.origin}${path}`, transferSize: 0, encodedBodySize: bytes, responseStart: at - 1, responseEnd: at };
}

class FakeObserver {
  static made: FakeObserver[] = [];
  observing: unknown = null;
  disconnected = false;
  constructor(readonly callback: () => void) {
    FakeObserver.made.push(this);
  }
  observe(options: unknown): void {
    this.observing = options;
  }
  disconnect(): void {
    this.disconnected = true;
  }
}

const page = {
  entries: [] as FakeEntry[],
  marks: [] as { readonly name: string; readonly detail: unknown }[],
  events: 0,
  fetched: [] as string[],
  getEntriesByType: (type: string): FakeEntry[] => (type === "resource" ? page.entries.filter((entry) => entry.responseEnd <= now()) : []),
};

function now(): number {
  return Date.now() - NAVIGATION_START;
}

function countEvent(): void {
  page.events += 1;
}

/** Chromium's network information on a line it has no reason to doubt. */
const UNREMARKABLE = { saveData: false, effectiveType: "4g", downlink: 10 } as const;

interface Boot {
  readonly path?: string;
  /** When the inline script runs, ms after navigation start. */
  readonly at?: number;
  readonly entries?: readonly FakeEntry[];
  /** navigator.connection; null for none, as in Safari and Firefox (and happy-dom). */
  readonly connection?: Readonly<Record<string, unknown>> | null;
  readonly observer?: boolean;
  readonly resourceTiming?: boolean;
  readonly reducedMotion?: boolean;
  /**
   * The scripts and stylesheets the page asked for, as the build's <script> and module preloads name them; by
   * default the /assets/ files in `entries`, as the lab's timelines have them.
   */
  readonly code?: readonly string[];
}

/** Runs the boot script at `path` (the Grand Hall's planner by default), `at` ms after navigation started. */
function boot({
  path = "/plan?space=grand-hall", at = 50, entries = [], connection = UNREMARKABLE, observer = true, resourceTiming = true, reducedMotion = false,
  code = entries.map((entry) => entry.name).filter((name) => name.startsWith(`${location.origin}/assets/`)),
}: Boot = {}): void {
  window.history.replaceState({}, "", path);
  page.entries = [...entries];
  for (const href of code) {
    const preload = document.createElement("link");
    preload.rel = "modulepreload";
    preload.href = href;
    document.head.appendChild(preload);
  }
  if (connection === null) Reflect.deleteProperty(navigator, "connection");
  else Object.defineProperty(navigator, "connection", { value: connection, configurable: true });
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: reducedMotion && query === "(prefers-reduced-motion: reduce)",
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
  vi.stubGlobal("performance", {
    now,
    mark: (name: string, options?: { readonly detail?: unknown }) => { page.marks.push({ name, detail: options?.detail }); },
    ...(resourceTiming ? { getEntriesByType: page.getEntriesByType } : {}),
  });
  vi.stubGlobal("PerformanceObserver", observer ? FakeObserver : undefined);
  vi.stubGlobal("fetch", (input: string) => { page.fetched.push(input); return new Promise<Response>(() => undefined); });
  if (at > now()) vi.advanceTimersByTime(at - now());
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the inline script, as index.html runs it
  new Function(BOOT)();
}

/** Advances to `ms` after navigation start, calling the observer as each entry completes. */
function advanceTo(ms: number): void {
  const ends = [...new Set(page.entries.map((entry) => entry.responseEnd))]
    .filter((end) => end > now() && end <= ms)
    .sort((a, b) => a - b);
  for (const end of ends) {
    vi.advanceTimersByTime(end - now());
    for (const observer of FakeObserver.made) if (observer.observing !== null && !observer.disconnected) observer.callback();
  }
  if (ms > now()) vi.advanceTimersByTime(ms - now());
}

function poster(): HTMLLinkElement {
  const link = document.head.querySelector<HTMLLinkElement>('link[rel="preload"][imagesrcset]');
  if (link === null) throw new Error("no plate preload");
  return link;
}

function posterLoads(): void {
  poster().dispatchEvent(new Event("load"));
}

/** What the page asked for beyond its plate's preload and the code it stands in for: other links, and fetches. */
function askedForMore(): string[] {
  const links = [...document.head.querySelectorAll("link")].filter((link) => link !== poster() && link.rel !== "modulepreload");
  return [...links.map((link) => link.outerHTML), ...page.fetched];
}

function verdict(): { readonly link: string | undefined; readonly reason: string | undefined; readonly rate: string | undefined } {
  const data = document.documentElement.dataset;
  return { link: data.arrivalLink, reason: data.arrivalLinkReason, rate: data.arrivalLinkRate };
}

// Every engine the planner supports preloads a plate by its srcset (Safari from 17.2); happy-dom has no imageSrcset.
beforeAll(() => {
  Object.defineProperty(HTMLLinkElement.prototype, "imageSrcset", {
    configurable: true,
    get(this: HTMLLinkElement): string { return this.getAttribute("imagesrcset") ?? ""; },
  });
});

afterAll(() => {
  Reflect.deleteProperty(HTMLLinkElement.prototype, "imageSrcset");
});

beforeEach(() => {
  vi.useFakeTimers({ now: NAVIGATION_START });
  window.addEventListener(ARRIVAL_LINK_EVENT, countEvent);
});

afterEach(() => {
  window.removeEventListener(ARRIVAL_LINK_EVENT, countEvent);
  // Unstub first: the fake timers also stand in for performance, and restore the page's own as they go.
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "connection");
  window.sessionStorage.clear();
  clearRememberedArrivalRoomsForTests();
  window.history.replaceState({}, "", "/");
  document.head.innerHTML = "";
  const data = document.documentElement.dataset;
  for (const key of ["routeBoot", "arrivalLink", "arrivalLinkReason", "arrivalLinkRate"]) Reflect.deleteProperty(data, key);
  FakeObserver.made = [];
  page.entries = [];
  page.marks = [];
  page.events = 0;
  page.fetched = [];
});

// The lab's slow-phone arrival: the entry chunk, then react-vendor, then the
// 1280w plate, one after another on a line moving 200 B/ms. 149 KB are in by
// 1,146 ms, too few to judge; the plate brings 345 KB at 2,127 ms.
const SLOW = [
  net("/assets/index-a.js", 66_085, 400, 730),
  net("/assets/react-vendor-b.js", 82_969, 731, 1_146),
  net(POSTER, 196_000, 1_147, 2_127),
];

// The planner's code from the cache: after the front door's prefetch, or on a repeat visit.
const CACHED_CODE = [
  cached("/assets/index-a.js", 66_085, 340),
  cached("/assets/react-vendor-b.js", 82_969, 342),
  cached("/assets/EditorPage-c.js", 459_799, 345),
];
const PLATE_768 = "/images/arrival/grand-hall-start-768.webp";

describe("the link verdict on a fresh visit", () => {
  it("judges a LAN arrival full at its first 40 KB, before the plate is in, asking for nothing", () => {
    boot({ at: 40, entries: [net("/assets/index-a.js", 66_085, 60, 65), net("/assets/react-vendor-b.js", 82_969, 62, 70), net(POSTER, 196_000, 70, 84)] });
    expect(verdict().link).toBe("pending");
    advanceTo(65);
    expect(verdict()).toEqual({ link: "full", reason: "rate-fast", rate: "13217" });
    advanceTo(5_000);
    expect(askedForMore()).toEqual([]);
  });

  it("judges a 4 Mbps line full once 256 KB have been read at 500 B/ms", () => {
    boot({ entries: [net("/assets/index-a.js", 66_000, 450, 582), net("/assets/react-vendor-b.js", 82_969, 582, 748), net(POSTER, 196_000, 748, 1_140)] });
    advanceTo(1_139);
    expect(verdict().link).toBe("pending");
    advanceTo(1_140);
    expect(verdict()).toEqual({ link: "full", reason: "rate", rate: "500" });
  });

  it("does not take a slow line's over-read first file for a fast line", () => {
    // A lab slow-phone run (14 Dec): the entry chunk read 306 B/ms from its first byte to its last.
    boot({
      entries: [
        net("/assets/index-a.js", 66_948, 905, 1_124),
        net("/assets/react-vendor-b.js", 82_781, 1_234, 1_613),
        net("/assets/index-c.css", 10_467, 1_596, 1_613),
        net(POSTER, 193_415, 1_707, 2_587),
      ],
    });
    advanceTo(1_612);
    expect(verdict().link).toBe("pending");
    advanceTo(1_613);
    expect(verdict()).toEqual({ link: "light", reason: "rate", rate: "268" });
  });

  it("judges the lab's slow line light at the plate's last byte, asking for nothing", () => {
    boot({ entries: SLOW });
    advanceTo(1_146);
    expect(verdict().link).toBe("pending");
    advanceTo(2_127);
    expect(verdict()).toEqual({ link: "light", reason: "rate", rate: "200" });
    posterLoads();
    advanceTo(5_000);
    expect(askedForMore()).toEqual([]);
  });

  it("runs under reduced motion, where the curtain preloads the lit end plate, and reads its bytes like any other", () => {
    boot({ reducedMotion: true, entries: [...SLOW.slice(0, 2), net(END_PLATE, 196_000, 1_147, 2_127)] });
    expect(poster().getAttribute("imagesrcset")).toContain("/images/arrival/grand-hall-end-768.webp 768w");
    advanceTo(2_127);
    expect(verdict()).toEqual({ link: "light", reason: "rate", rate: "200" });
  });

  it("never judges light from a 74 KB plate alone, however slow, when the code came from the cache", () => {
    boot({ entries: [...CACHED_CODE, net("/images/arrival/grand-hall-start-768.webp", 74_000, 400, 770)] });
    advanceTo(769);
    expect(verdict().link).toBe("pending");
    advanceTo(770);
    expect(verdict()).toEqual({ link: "full", reason: "no-reading", rate: undefined });
  });

  it("says full early from 45 KB at 2,500 B/ms", () => {
    boot({ entries: [net("/assets/index-a.js", 45_000, 100, 118)] });
    advanceTo(118);
    expect(verdict()).toEqual({ link: "full", reason: "rate-fast", rate: "2500" });
  });

  it("says full early from 60 KB read over 100 ms at twice the line", () => {
    boot({ entries: [net("/assets/index-a.js", 60_000, 100, 200)] });
    advanceTo(200);
    expect(verdict()).toEqual({ link: "full", reason: "rate-early", rate: "600" });
  });

  it("waits for more than 60 KB read under twice the line", () => {
    boot({ entries: [net("/assets/index-a.js", 60_000, 100, 260)] });
    advanceTo(3_999);
    expect(verdict().link).toBe("pending");
  });

  it("waits past 150 KB read between the line and twice it, and says full at 256 KB", () => {
    boot({ entries: [net("/assets/index-a.js", 160_000, 100, 600), net("/assets/react-vendor-b.js", 110_000, 600, 900)] });
    advanceTo(899);
    expect(verdict().link).toBe("pending");
    advanceTo(900);
    expect(verdict()).toEqual({ link: "full", reason: "rate", rate: "338" });
  });

  it("measures concurrent downloads by the union of their transfer times", () => {
    // Four 70 KB files at once over 500 ms: 560 B/ms. Summed per file it would read 140.
    boot({ entries: [0, 1, 2, 3].map((index) => net(`/assets/chunk-${String(index)}.js`, 70_000, 500, 1_000)) });
    advanceTo(1_000);
    expect(verdict()).toEqual({ link: "full", reason: "rate", rate: "560" });
  });

  it("does not count the idle time between downloads", () => {
    // 270 KB moved in 700 ms, 1.8 s apart: 386 B/ms while moving, 108 counting the gap.
    boot({ entries: [net("/assets/index-a.js", 30_000, 100, 200), net("/assets/react-vendor-b.js", 240_000, 2_000, 2_600)] });
    advanceTo(2_599);
    expect(verdict().link).toBe("pending");
    advanceTo(2_600);
    expect(verdict()).toEqual({ link: "full", reason: "rate", rate: "386" });
  });

  it("ignores cross-origin answers, revalidated (304) responses and cache hits", () => {
    boot({
      entries: [
        { name: "https://api.example.test/venues", transferSize: 400_300, encodedBodySize: 400_000, responseStart: 50, responseEnd: 2_050 },
        { name: `${location.origin}/assets/index-a.js`, transferSize: 350, encodedBodySize: 300_000, responseStart: 60, responseEnd: 2_060 },
        cached("/assets/react-vendor-b.js", 200_000, 2_070),
        net(POSTER, 193_000, 2_100, 2_197),
      ],
    });
    advanceTo(2_099);
    expect(verdict().link).toBe("pending");
    advanceTo(2_197);
    expect(verdict()).toEqual({ link: "full", reason: "rate-fast", rate: "1990" });
  });
});

// With the code from the cache the plate is the only download to read, and nothing more will come: the verdict is
// given at the plate, not at the deadline.
describe("the link verdict when the code came from the cache", () => {
  it.each([875, 1_000, 1_199])("gives a 768w plate read at %i B/ms its verdict at the plate", (rate) => {
    const end = 400 + Math.round(73_812 / rate);
    boot({ entries: [...CACHED_CODE, net(PLATE_768, 73_812, 400, end)] });
    advanceTo(end - 1);
    expect(verdict().link).toBe("pending");
    advanceTo(end);
    expect(verdict()).toEqual({ link: "full", reason: "no-reading", rate: undefined });
  });

  it.each([350, 500, 599])("gives a 1280w plate read at %i B/ms its verdict at the plate", (rate) => {
    const end = 400 + Math.round(193_158 / rate);
    boot({ entries: [...CACHED_CODE, net(POSTER, 193_158, 400, end)] });
    advanceTo(end);
    expect(verdict()).toEqual({ link: "full", reason: "no-reading", rate: undefined });
  });

  it("reads a 1280w plate under the line as light, at the plate", () => {
    boot({ entries: [...CACHED_CODE, net(POSTER, 193_158, 400, 1_366)] });
    advanceTo(1_366);
    expect(verdict()).toEqual({ link: "light", reason: "rate", rate: "200" });
  });

  it("takes Chromium's estimate under 2 Mbps at the plate", () => {
    boot({ entries: [...CACHED_CODE, net(PLATE_768, 73_812, 200, 569)], connection: { saveData: false, effectiveType: "4g", downlink: 1.5 } });
    advanceTo(569);
    expect(verdict()).toEqual({ link: "light", reason: "hint", rate: undefined });
  });

  it("keeps reading while the planner's code is still on its way, and judges the slow line light", () => {
    // Tapped before the front door's prefetch ran: the entry and react-vendor are cached, the planner's chunk is not.
    boot({
      entries: [
        cached("/assets/index-a.js", 66_085, 340),
        cached("/assets/react-vendor-b.js", 82_969, 342),
        net(PLATE_768, 73_812, 200, 569),
        net("/assets/EditorPage-c.js", 459_799, 579, 2_878),
      ],
    });
    advanceTo(2_877);
    expect(verdict().link).toBe("pending");
    advanceTo(2_878);
    expect(verdict()).toEqual({ link: "light", reason: "rate", rate: "200" });
  });
});

describe("the link verdict with nothing to measure", () => {
  // A repeat visit: the plate and the code all come from the cache.
  const REPEAT = [cached(POSTER, 193_000, 380), cached("/assets/index-a.js", 66_085, 385), cached("/assets/react-vendor-b.js", 82_969, 390)];

  it("decides at once, light when this tab measured light 5 minutes ago", () => {
    window.sessionStorage.setItem(STORE, String(NAVIGATION_START - 5 * 60_000));
    boot({ entries: REPEAT });
    advanceTo(385);
    expect(verdict().link).toBe("pending");
    advanceTo(390);
    expect(verdict()).toEqual({ link: "light", reason: "stored", rate: undefined });
    // A stored light is not stored again: its 15 minutes run from the light that was measured.
    expect(window.sessionStorage.getItem(STORE)).toBe(String(NAVIGATION_START - 5 * 60_000));
  });

  it("lets a stored verdict older than 15 minutes fall to Chromium's downlink estimate", () => {
    window.sessionStorage.setItem(STORE, String(NAVIGATION_START - 16 * 60_000));
    boot({ entries: REPEAT, connection: { effectiveType: "4g", downlink: 1.5 } });
    advanceTo(390);
    expect(verdict()).toEqual({ link: "light", reason: "hint", rate: undefined });
  });

  it("is full with no stored verdict and no estimate under 2 Mbps", () => {
    boot({ entries: REPEAT });
    advanceTo(390);
    expect(verdict()).toEqual({ link: "full", reason: "no-reading", rate: undefined });
  });

  it("is full with no stored verdict where the browser gives no estimate, as Safari and Firefox", () => {
    boot({ entries: REPEAT, connection: null });
    advanceTo(390);
    expect(verdict()).toEqual({ link: "full", reason: "no-reading", rate: undefined });
  });

  it("takes the lit end plate for the plate too, as the curtain preloads it under reduced motion", () => {
    window.sessionStorage.setItem(STORE, String(NAVIGATION_START - 5 * 60_000));
    boot({ reducedMotion: true, entries: [cached(END_PLATE, 249_018, 380), ...REPEAT.slice(1)] });
    advanceTo(390);
    expect(verdict()).toEqual({ link: "light", reason: "stored", rate: undefined });
  });

  it("is full with a plate revalidated with a 304 and all the page's code from the cache", () => {
    const revalidated: FakeEntry = { name: `${location.origin}${POSTER}`, transferSize: 350, encodedBodySize: 193_000, responseStart: 370, responseEnd: 380 };
    boot({ entries: [revalidated, ...REPEAT.slice(1)] });
    advanceTo(390);
    expect(verdict()).toEqual({ link: "full", reason: "no-reading", rate: undefined });
  });

  it("decides at a plate revalidated with a 304 as at a cached one, with the planner's chunk still on its way", () => {
    // A returning visitor: the plate revalidated (its 304 sends headers, not its 193 KB), the entry and react-vendor
    // from the cache, and the planner's chunk, not yet in the cache, still coming at 200 B/ms. The repeat visit is
    // decided at the plate, not held for that chunk's reading or the deadline, as a plate from the cache is.
    // Full is the verdict with nothing measured, not a judgement of this line: a download still on its way has no
    // timing entry yet, and the verdict is in before the chunk's 200 B/ms could be read.
    const revalidated: FakeEntry = { name: `${location.origin}${POSTER}`, transferSize: 350, encodedBodySize: 193_000, responseStart: 370, responseEnd: 380 };
    boot({ entries: [revalidated, ...REPEAT.slice(1), net("/assets/EditorPage-c.js", 459_799, 400, 2_699)] });
    advanceTo(385);
    expect(verdict().link).toBe("pending");
    advanceTo(390);
    expect(verdict()).toEqual({ link: "full", reason: "no-reading", rate: undefined });
    // The event the film and the early hall downloads wait on goes out at the plate, and only once.
    expect(page.events).toBe(1);
    advanceTo(5_000);
    expect(page.events).toBe(1);
  });

  it("decides full at the plate where the engine reports no sizes, rather than waiting for the deadline", () => {
    const unsized = (path: string, start: number, end: number): FakeEntry => ({ name: `${location.origin}${path}`, responseStart: start, responseEnd: end });
    boot({ entries: [unsized("/assets/index-a.js", 100, 400), unsized(POSTER, 300, 600)] });
    advanceTo(400);
    expect(verdict().link).toBe("pending");
    advanceTo(600);
    expect(verdict()).toEqual({ link: "full", reason: "no-reading", rate: undefined });
  });

  it("decides at the plate's load where the browser has no resource timing", () => {
    boot({ observer: false, resourceTiming: false, connection: null });
    advanceTo(900);
    expect(verdict().link).toBe("pending");
    posterLoads();
    expect(verdict()).toEqual({ link: "full", reason: "no-reading", rate: undefined });
  });

  it("calls the plate late at 4 s where the browser has no resource timing and the plate never loaded", () => {
    boot({ observer: false, resourceTiming: false, connection: null });
    advanceTo(3_999);
    expect(verdict().link).toBe("pending");
    advanceTo(4_000);
    expect(verdict()).toEqual({ link: "light", reason: "poster-late", rate: undefined });
  });
});

describe("the link verdict at its deadline", () => {
  it("takes the lit end plate a reduced-motion curtain preloads for the plate, so it is not late at 4 s", () => {
    boot({ reducedMotion: true, entries: [net(END_PLATE, 30_000, 900, 1_000)] });
    advanceTo(4_000);
    expect(verdict()).toEqual({ link: "full", reason: "no-reading", rate: undefined });
  });

  it("is not late when the lit end plate is in, even with the first plate still loading", () => {
    boot({ entries: [net(END_PLATE, 30_000, 900, 1_000)] });
    advanceTo(4_000);
    expect(verdict()).toEqual({ link: "full", reason: "no-reading", rate: undefined });
  });

  it("is light when the plate is still loading 4 s after navigation", () => {
    boot();
    advanceTo(3_999);
    expect(verdict().link).toBe("pending");
    advanceTo(4_000);
    expect(verdict()).toEqual({ link: "light", reason: "poster-late", rate: undefined });
  });

  it("has no plate to call late where the engine cannot preload one by its srcset (Safari before 17.2)", () => {
    const imageSrcset = Object.getOwnPropertyDescriptor(HTMLLinkElement.prototype, "imageSrcset");
    Reflect.deleteProperty(HTMLLinkElement.prototype, "imageSrcset");
    try {
      boot();
      advanceTo(4_000);
      expect(verdict()).toEqual({ link: "full", reason: "no-reading", rate: undefined });
    } finally {
      if (imageSrcset !== undefined) Object.defineProperty(HTMLLinkElement.prototype, "imageSrcset", imageSrcset);
    }
  });

  it("reads resource timing at the deadline, so a plate whose load event is late is judged by its rate", () => {
    // No observer and no load event: the main thread is too busy to deliver either.
    boot({
      observer: false,
      entries: [net("/assets/index-a.js", 66_085, 450, 560), net("/assets/react-vendor-b.js", 82_969, 560, 698), net(POSTER, 196_000, 2_673, 3_000)],
    });
    advanceTo(3_999);
    expect(verdict().link).toBe("pending");
    advanceTo(4_000);
    expect(verdict()).toEqual({ link: "full", reason: "rate", rate: "600" });
  });

  it("judges by rate, not lateness, when the plate's entry is in but its load event has not fired", () => {
    boot({ observer: false, entries: SLOW });
    advanceTo(4_000);
    expect(verdict()).toEqual({ link: "light", reason: "rate", rate: "200" });
  });
});

describe("what decides the verdict before any reading", () => {
  it("is light with Save-Data on, and measures nothing", () => {
    boot({ entries: SLOW, connection: { saveData: true, effectiveType: "4g", downlink: 10 } });
    expect(verdict()).toEqual({ link: "light", reason: "save-data", rate: undefined });
    expect(FakeObserver.made).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["slow-2g", "2g", "3g"])("is light on an effective type of %s", (effectiveType) => {
    boot({ connection: { saveData: false, effectiveType, downlink: 10 } });
    expect(verdict()).toEqual({ link: "light", reason: "ect", rate: undefined });
  });

  it("measures on 4g, which the lab's slow line also reads as", () => {
    boot({ entries: SLOW });
    expect(verdict().link).toBe("pending");
    advanceTo(2_127);
    expect(verdict()).toEqual({ link: "light", reason: "rate", rate: "200" });
  });

  it.each([
    ["light", "/plan?space=grand-hall&arrival=light", UNREMARKABLE],
    ["full", "/plan?space=grand-hall&arrival=full", { saveData: true }],
  ] as const)("takes ?arrival=%s over every reading", (forced, path, connection) => {
    boot({ path, entries: SLOW, connection });
    expect(verdict()).toEqual({ link: forced, reason: "override", rate: undefined });
    advanceTo(5_000);
    expect(verdict().link).toBe(forced);
  });

  it("ignores an ?arrival= it does not know", () => {
    boot({ path: "/plan?space=grand-hall&arrival=fast", entries: SLOW });
    expect(verdict().link).toBe("pending");
    advanceTo(2_127);
    expect(verdict().reason).toBe("rate");
  });

  it("is full on a plate that fails to load, the arrival as it was", () => {
    boot({ entries: SLOW });
    advanceTo(200);
    poster().dispatchEvent(new Event("error"));
    expect(verdict()).toEqual({ link: "full", reason: "poster-error", rate: undefined });
  });

  it("counts a failure inside the verdict as full", () => {
    boot({ entries: SLOW });
    vi.stubGlobal("performance", { now, mark: () => undefined, getEntriesByType: () => { throw new Error("broken timing"); } });
    advanceTo(600);
    posterLoads();
    expect(verdict()).toEqual({ link: "full", reason: "error", rate: undefined });
  });
});

describe("what the verdict writes", () => {
  it("writes its mark, its attributes and its event once, and stops observing and timing", () => {
    boot({ entries: SLOW });
    const observer = FakeObserver.made[0];
    expect(observer?.observing).toEqual({ type: "resource", buffered: true });
    advanceTo(2_127);
    posterLoads();
    observer?.callback();
    advanceTo(6_000);
    expect(page.marks).toEqual([{ name: "grand-hall:arrival-light", detail: { reason: "rate", rate: 200 } }]);
    expect(page.events).toBe(1);
    expect(readArrivalLink()).toBe("light");
    expect(observer?.disconnected).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stores a measured light for this tab, but not a forced one", () => {
    boot({ entries: SLOW });
    advanceTo(2_127);
    expect(window.sessionStorage.getItem(STORE)).toBe(String(NAVIGATION_START + 2_127));
    window.sessionStorage.clear();
    document.head.innerHTML = "";
    boot({ path: "/plan?space=grand-hall&arrival=light" });
    expect(window.sessionStorage.getItem(STORE)).toBeNull();
  });

  it("stores a plate still loading at 4 s, which it measured too", () => {
    boot();
    advanceTo(4_000);
    expect(verdict().reason).toBe("poster-late");
    expect(window.sessionStorage.getItem(STORE)).toBe(String(NAVIGATION_START + 4_000));
  });

  it.each([
    ["Save-Data", { saveData: true, effectiveType: "4g", downlink: 10 }],
    ["an effective type of 3g", { saveData: false, effectiveType: "3g", downlink: 10 }],
  ] as const)("does not keep a light it did not measure: %s", (_case, connection) => {
    boot({ entries: SLOW, connection });
    expect(verdict().link).toBe("light");
    expect(window.sessionStorage.getItem(STORE)).toBeNull();
  });

  it("does not keep a light from Chromium's estimate", () => {
    boot({ entries: [...CACHED_CODE, net(PLATE_768, 73_812, 200, 569)], connection: { saveData: false, effectiveType: "4g", downlink: 1.5 } });
    advanceTo(569);
    expect(verdict()).toEqual({ link: "light", reason: "hint", rate: undefined });
    expect(window.sessionStorage.getItem(STORE)).toBeNull();
  });

  it("forgets a stored light once a reading says full", () => {
    window.sessionStorage.setItem(STORE, String(NAVIGATION_START - 60_000));
    boot({ entries: [net("/assets/index-a.js", 45_000, 100, 118)] });
    advanceTo(118);
    expect(verdict().link).toBe("full");
    expect(window.sessionStorage.getItem(STORE)).toBeNull();
  });

  it.each(["/plan?space=saloon", "/", "/diary?space=grand-hall", "/plan/unknown-layout", "/v/another-venue/plan"])(
    "leaves %s without a verdict or an observer",
    (path) => {
      boot({ path, entries: SLOW });
      advanceTo(5_000);
      expect(document.documentElement.dataset.arrivalLink).toBeUndefined();
      expect(FakeObserver.made).toHaveLength(0);
      expect(page.events).toBe(0);
      expect(readArrivalLink()).toBe("full");
    },
  );

  it("judges a saved layout's link when this browser remembers it opens in the Grand Hall", () => {
    rememberArrivalRoom("TH-4K2Q", { roomSlug: "grand-hall", roomName: "Grand Hall", venueName: "Trades Hall", isTradesHall: true });
    boot({ path: "/plan/TH-4K2Q", entries: SLOW });
    advanceTo(2_127);
    expect(verdict()).toEqual({ link: "light", reason: "rate", rate: "200" });
  });
});

describe("the verdict, once", () => {
  const AFTER_A_VERDICT: readonly (readonly [string, Boot, number, ReturnType<typeof verdict>])[] = [
    ["a light read by rate", { entries: SLOW }, 2_127, { link: "light", reason: "rate", rate: "200" }],
    ["a plate late at 4 s", {}, 4_000, { link: "light", reason: "poster-late", rate: undefined }],
    ["Save-Data's light", { connection: { saveData: true, effectiveType: "4g", downlink: 10 } }, 60, { link: "light", reason: "save-data", rate: undefined }],
  ];

  it.each(AFTER_A_VERDICT)("keeps %s when the plate then fails to load: one verdict, one mark, one event", (_case, options, at, expected) => {
    boot(options);
    advanceTo(at);
    poster().dispatchEvent(new Event("error"));
    expect(verdict()).toEqual(expected);
    expect(page.marks).toHaveLength(1);
    expect(page.events).toBe(1);
  });
});

describe("the verdict where the browser refuses session storage", () => {
  beforeEach(() => {
    const refuse = (): never => { throw new DOMException("The operation is insecure.", "SecurityError"); };
    vi.stubGlobal("sessionStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
  });

  it.each([
    ["a light read by rate", SLOW, 2_127, { link: "light", reason: "rate", rate: "200" }],
    ["a full read fast", [net("/assets/index-a.js", 45_000, 100, 118)], 118, { link: "full", reason: "rate-fast", rate: "2500" }],
    ["no reading", [cached(POSTER, 193_000, 380), cached("/assets/index-a.js", 66_085, 385), cached("/assets/react-vendor-b.js", 82_969, 390)], 390,
      { link: "full", reason: "no-reading", rate: undefined }],
  ] as const)("still gives %s its mark and its event", (_case, entries, at, expected) => {
    boot({ entries });
    advanceTo(at);
    expect(verdict()).toEqual(expected);
    expect(page.marks).toHaveLength(1);
    expect(page.events).toBe(1);
  });
});

describe("the planner's own documents", () => {
  // The build writes #601's planner preload into index.html at its marker, then
  // copies the result for /plan and /plan/:code (route-documents.ts).
  const built = injectHomeRoutePreload(
    INDEX_HTML,
    { modules: ["assets/RoomsHomePage-e.js"], styles: [] },
    "/",
    { modules: ["assets/EditorPage-g.js"], styles: [] },
  );

  it("keeps the boot script first and whole beside the two scripts the build writes", () => {
    const scripts = inlineScripts(built);
    expect(scripts).toHaveLength(3);
    expect(scripts[0]).toBe(BOOT);
  });

  it.each([["planner", "/plan"], ["layout", "/plan/TH-4K2Q"]] as const)(
    "carry the verdict and #601's planner prefetch in %s.html, and both run there",
    (name, path) => {
      rememberArrivalRoom("TH-4K2Q", { roomSlug: "grand-hall", roomName: "Grand Hall", venueName: "Trades Hall", isTradesHall: true });
      const routeDocument = ROUTE_DOCUMENTS.find((candidate) => candidate.name === name);
      if (routeDocument === undefined) throw new Error(`no ${name} document`);
      const scripts = inlineScripts(routeDocumentHtml(built, routeDocument));
      expect(scripts[0]).toBe(BOOT);
      expect(scripts.filter((text) => text.includes("window.__vvPlannerPrefetch = function"))).toHaveLength(1);
      boot({ path, entries: SLOW });
      for (const script of scripts.slice(1)) {
        // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the document's inline scripts, as the browser runs them
        new Function(script)();
      }
      expect(typeof Reflect.get(window, "__vvPlannerPrefetch")).toBe("function");
      expect(document.head.querySelector('link[href="/assets/EditorPage-g.js"]')).not.toBeNull();
      expect(verdict().link).toBe("pending");
      advanceTo(2_127);
      expect(verdict()).toEqual({ link: "light", reason: "rate", rate: "200" });
      Reflect.deleteProperty(window, "__vvPlannerPrefetch");
    },
  );
});
