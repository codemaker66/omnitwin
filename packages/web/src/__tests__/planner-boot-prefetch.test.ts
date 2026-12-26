import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ARRIVAL_ROOM_CACHE_KEY,
  arrivalSeed,
  clearRememberedArrivalRoomsForTests,
  rememberArrivalRoom,
  resolveArrivalMedia,
  type ArrivalMediaPlate,
} from "../components/shared/arrival-media.js";

// index.html's inline boot script runs before the app has loaded. On a planner route it preloads the plate the
// app's curtain shows first (resolveArrivalMedia over the shell's seed, arrivalSeed), so a cold planner entry never
// downloads a plate nobody sees. It starts none of the Grand Hall's survey files: the planner's route start does
// (lib/planner-route-start.ts), in the size the hall will choose, with the WebGPU and Data Saver rules a script that
// runs before the app cannot apply. This guard is T-875 PR1's contract too: its link verdict lives in the same block.
// Every script in index.html, by what it carries: the app's own module is fetched by its src; an inline one runs
// before the app, so this guard runs them all: the watch over the page's own files (first-file-fails.test.tsx), the
// boot script and the front door's photograph.
const SCRIPTS = [...readFileSync(path.resolve("index.html"), "utf8").matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gu)]
  .map((match) => ({ attributes: match[1] ?? "", body: match[2] ?? "" }));
const INLINE = SCRIPTS.filter((script) => !/(?:^|\s)src\s*=/u.test(script.attributes));
const BOOT = INLINE.map((script) => script.body).join("\n");

const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 15; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID_PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";

const originalWidth = window.innerWidth;

/** An Image that never loads and records every address it is given. */
function recordingImage(requested: string[]): unknown {
  return class RecordingImage {
    set src(value: string) { requested.push(value); }
    set srcset(value: string) { requested.push(value); }
    addEventListener(): void { /* it never loads */ }
    decode(): Promise<void> { return new Promise(() => undefined); }
  };
}

/**
 * Runs the boot script as the browser does, on a device and at an address, and returns every room file it asked for
 * by any means: a link (prefetch, preload or srcset), fetch, an Image, or any element left in the page. Its preloads
 * and then the window load, every pending timer runs and the microtask queue is flushed before anything is read, so
 * a download that waits for the poster, the page's load, a timer or a promise is caught as well as one started at once.
 */
async function bootRoomFiles(userAgent: string, width: number, address = "/plan", maxTouchPoints = 0): Promise<string[]> {
  vi.useFakeTimers();
  Object.defineProperty(window.navigator, "userAgent", { configurable: true, value: userAgent });
  Object.defineProperty(window.navigator, "maxTouchPoints", { configurable: true, value: maxTouchPoints });
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.history.replaceState({}, "", address);
  document.head.innerHTML = "";
  const requested: string[] = [];
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL): Promise<Response> => {
    requested.push(input instanceof Request ? input.url : String(input));
    return new Promise(() => undefined);
  }));
  vi.stubGlobal("Image", recordingImage(requested));
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the inline script, as index.html runs it
  new Function(BOOT)();
  for (const link of document.head.querySelectorAll('link[rel="preload"]')) link.dispatchEvent(new Event("load"));
  window.dispatchEvent(new Event("load"));
  await vi.runAllTimersAsync();
  await Promise.resolve();
  const inPage = [...document.querySelectorAll("link, img, source, script, iframe")]
    .flatMap((element) => ["href", "src", "srcset", "imagesrcset"].map((name) => element.getAttribute(name) ?? ""));
  return [...requested, ...inPage].filter((target) => target.includes("/rooms/"));
}

/** The arrival poster the boot script preloaded on its last run, by its srcset (null when it preloaded none). */
function preloadedPoster(): string | null {
  const link = [...document.head.querySelectorAll('link[rel="preload"][imagesrcset]')]
    .find((candidate) => (candidate.getAttribute("imagesrcset") ?? "").includes("/images/arrival/"));
  return link?.getAttribute("imagesrcset") ?? null;
}

/** The plate the app's curtain shows first at an address: the resolver over the shell's own seed. */
function curtainPlate(address: string): ArrivalMediaPlate | null {
  const url = new URL(address, "https://venviewer.com");
  const seed = arrivalSeed(url.pathname, url.search);
  return resolveArrivalMedia({
    pathname: url.pathname, search: url.search, resolvedSpaceSlug: seed.roomSlug, isTradesHall: seed.isTradesHall,
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window.navigator, "userAgent");
  Reflect.deleteProperty(window.navigator, "maxTouchPoints");
  Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
  window.history.replaceState({}, "", "/");
  document.head.innerHTML = "";
  Reflect.deleteProperty(document.documentElement.dataset, "routeBoot");
  clearRememberedArrivalRoomsForTests();
});

describe("the planner's boot script and the Grand Hall's survey files", () => {
  it("finds the boot script in index.html, one of its three inline scripts", () => {
    expect(SCRIPTS.length).toBeGreaterThan(INLINE.length);
    expect(INLINE).toHaveLength(3);
    expect(BOOT).toContain("venviewer.arrival.rooms.v1");
    expect(BOOT).toContain("imagesrcset");
  });

  it("holds no room file's address at all: the route start owns them", () => {
    expect(BOOT).not.toContain("/rooms/");
  });

  it.each([
    { label: "a desktop window", agent: DESKTOP, width: 1536, touch: 0 },
    { label: "a narrow desktop window", agent: DESKTOP, width: 700, touch: 0 },
    { label: "an Android tablet", agent: ANDROID_TABLET, width: 800, touch: 5 },
    { label: "an iPad that reports a Mac", agent: IPAD_AS_MAC, width: 1024, touch: 5 },
    { label: "an iPhone held upright", agent: IPHONE, width: 390, touch: 5 },
    { label: "an iPhone held sideways", agent: IPHONE, width: 844, touch: 5 },
    { label: "an Android phone held sideways", agent: ANDROID_PHONE, width: 915, touch: 5 },
  ])("leaves them to the route start on $label", async ({ agent, width, touch }) => {
    for (const address of ["/plan", "/plan?space=grand-hall", "/v/trades-hall-glasgow/plan"]) {
      expect(await bootRoomFiles(agent, width, address, touch)).toEqual([]);
      expect(preloadedPoster()).toBe(curtainPlate(address)?.startSrcSet ?? null);
    }
  });
});

// Every shape of planner address: bare, saved, with each room, rooms without a plate and an empty one, padded and
// in capitals, Trades Hall's own venue addresses (both slugs), another venue's, a slug that only contains ours, and
// an event's link, with and without a room.
const PLANNER_ROUTES = [
  "/plan", "/plan/",
  "/plan?space=grand-hall", "/plan?space=Saloon", "/plan?space=%20reception-room%20", "/plan?space=robert-adam-room",
  "/plan?space=north-gallery", "/plan?space=ballroom", "/plan?space=",
  "/plan/TH-4K2Q", "/plan/TH-4K2Q/", "/plan/TH-4K2Q?space=saloon", "/plan/TH-4K2Q?space=grand-hall", "/plan/TH-4K2Q?space=",
  "/v/trades-hall-glasgow/plan", "/v/trades-hall/plan/", "/v/Trades-Hall-Glasgow/plan?space=robert-adam-room",
  "/v/trades-hall-glasgow/plan?space=", "/v/trades-hall-glasgow/plan?space=north-gallery",
  "/v/city-rooms/plan", "/v/city-rooms/plan?space=grand-hall", "/v/trades-hall-annex/plan",
  "/plan?eventId=E1", "/plan?eventId=E1&space=grand-hall", "/plan?eventId=E1&space=saloon", "/plan?eventId=E1&space=north-gallery",
];

async function expectBootFollowsCurtain(address: string): Promise<void> {
  const plate = curtainPlate(address);
  expect(await bootRoomFiles(DESKTOP, 1536, address)).toEqual([]);
  expect(preloadedPoster()).toBe(plate?.startSrcSet ?? null);
  expect(document.documentElement.dataset.routeBoot).toBe("planner");
}

describe("the planner's boot preloads follow the app's curtain on every planner route", () => {
  it.each(PLANNER_ROUTES)("preloads the plate the curtain shows, and no room file: %s", async (address) => {
    await expectBootFollowsCurtain(address);
  });

  it("preloads nothing for a room without a plate of its own: not the Grand Hall's poster", async () => {
    expect(await bootRoomFiles(DESKTOP, 1536, "/plan?space=north-gallery")).toEqual([]);
    expect(preloadedPoster()).toBeNull();
  });

  it.each(["/", "/room/grand-hall", "/diary?space=grand-hall", "/plan/TH-4K2Q/extra", "/v/trades-hall-glasgow"])(
    "preloads no arrival plate and no room file off the planner: %s",
    async (address) => {
      expect(await bootRoomFiles(DESKTOP, 1536, address)).toEqual([]);
      expect(preloadedPoster()).toBeNull();
      // The front door has a mark of its own: its first screen comes straight after the opening one.
      expect(document.documentElement.dataset.routeBoot).toBe(address === "/" ? "front-door" : undefined);
    },
  );
});

describe("the planner's boot preloads follow this browser's memory of a saved layout's room", () => {
  it.each(["/plan/TH-4K2Q", "/plan/TH-4K2Q?space=grand-hall", "/plan/TH-4K2Q?space=north-gallery"])(
    "opens a remembered Trades Hall room as the curtain will: %s",
    async (address) => {
      rememberArrivalRoom("TH-4K2Q", { roomSlug: "saloon", roomName: "Saloon", venueName: null, isTradesHall: true });
      await expectBootFollowsCurtain(address);
    },
  );

  it("starts no room file for a remembered Grand Hall either: the hall asks for its own once it is drawn", async () => {
    rememberArrivalRoom("TH-4K2Q", { roomSlug: "grand-hall", roomName: "Grand Hall", venueName: null, isTradesHall: true });
    await expectBootFollowsCurtain("/plan/TH-4K2Q");
    expect(preloadedPoster()).toBe(curtainPlate("/plan/TH-4K2Q")?.startSrcSet ?? null);
    expect(preloadedPoster()).not.toBeNull();
  });

  it("preloads nothing for a remembered room of another venue, whatever room the address names", async () => {
    rememberArrivalRoom("TH-4K2Q", { roomSlug: "grand-hall", roomName: "Grand Hall", venueName: "City Rooms", isTradesHall: false });
    await expectBootFollowsCurtain("/plan/TH-4K2Q");
    expect(preloadedPoster()).toBeNull();
    await expectBootFollowsCurtain("/plan/TH-4K2Q?space=grand-hall");
    expect(preloadedPoster()).toBeNull();
  });

  it.each([
    { label: "an entry the order does not list", cache: { order: [], entries: { "TH-4K2Q": { roomSlug: "saloon", roomName: null, venueName: null, isTradesHall: true } } } },
    { label: "an entry with no venue answer", cache: { order: ["TH-4K2Q"], entries: { "TH-4K2Q": { roomSlug: "saloon", roomName: null, venueName: null } } } },
    { label: "an entry whose name is not text", cache: { order: ["TH-4K2Q"], entries: { "TH-4K2Q": { roomSlug: "saloon", roomName: 7, venueName: null, isTradesHall: true } } } },
    { label: "storage that is not JSON", cache: "{not json" },
  ])("remembers nothing from $label, as the app does", async ({ cache }) => {
    window.localStorage.setItem(ARRIVAL_ROOM_CACHE_KEY, typeof cache === "string" ? cache : JSON.stringify(cache));
    await expectBootFollowsCurtain("/plan/TH-4K2Q");
    expect(preloadedPoster()).toBeNull();
  });
});

/** A device that asks for reduced motion (Windows with animation effects off, a phone with Reduce Motion on). */
function asksForReducedMotion(): void {
  vi.stubGlobal("matchMedia", (query: string): MediaQueryList => ({
    matches: query.includes("reduce"), media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined,
    addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false,
  }));
}

describe("the planner's boot preload where the device asks for reduced motion", () => {
  it.each(["/plan", "/plan?space=grand-hall", "/v/trades-hall/plan", "/plan?space=saloon", "/plan?space=north-gallery"])(
    "preloads the still the curtain shows, the Grand Hall's lit end plate where it has one: %s",
    async (address) => {
      asksForReducedMotion();
      const plate = curtainPlate(address);
      expect(await bootRoomFiles(DESKTOP, 1536, address)).toEqual([]);
      // ArrivalArtwork's own rule: under reduced motion no clip plays, and a plate with a lit end shows that end.
      expect(preloadedPoster()).toBe(plate === null ? null : plate.endSrcSet ?? plate.startSrcSet);
    },
  );
});
