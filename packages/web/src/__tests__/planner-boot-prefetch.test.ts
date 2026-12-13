import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hallFinish } from "../components/grand-hall/hall-finish.js";
import { hallPhotoFiles } from "../components/grand-hall/hall-photos.js";
import { WALL_RELIEF_URL } from "../components/grand-hall/hall-relief.js";
import {
  ARRIVAL_ROOM_CACHE_KEY,
  arrivalSeed,
  clearRememberedArrivalRoomsForTests,
  rememberArrivalRoom,
  resolveArrivalMedia,
  type ArrivalMediaPlate,
} from "../components/shared/arrival-media.js";
import { deviceFormFactor } from "../lib/device-tier.js";

// index.html's inline boot script runs before the app has loaded. On a planner route it preloads the plate the
// app's curtain shows first (resolveArrivalMedia over the shell's seed, arrivalSeed), and where that plate is the
// Grand Hall's it prefetches the hall's survey files. Both must be the app's own choice, or a cold planner entry
// downloads files nobody uses: the same plate for every address and remembered layout, and the survey files the
// hall then asks for (hallPhotoFiles at the photo quality hall-finish.ts gives the device, and the relief).
const BOOT = /<script>([\s\S]*?)<\/script>/u.exec(readFileSync(path.resolve("index.html"), "utf8"))?.[1] ?? "";

const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 15; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID_PHONE = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";

const originalWidth = window.innerWidth;

/** The hall's own requests on a device, at the photo quality its own rule gives that device (no software renderer). */
function hallFiles(userAgent: string, maxTouchPoints: number): string[] {
  const photos = hallPhotoFiles(hallFinish(deviceFormFactor({ userAgent, maxTouchPoints }), false).photoQuality);
  return [photos.walls, photos.ceiling, photos.dome, WALL_RELIEF_URL];
}

/** Runs the boot script as the browser does, on a device and at an address, and returns what it prefetched. */
function prefetched(userAgent: string, width: number, address = "/plan", maxTouchPoints = 0): string[] {
  vi.useFakeTimers();
  Object.defineProperty(window.navigator, "userAgent", { configurable: true, value: userAgent });
  Object.defineProperty(window.navigator, "maxTouchPoints", { configurable: true, value: maxTouchPoints });
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.history.replaceState({}, "", address);
  document.head.innerHTML = "";
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the inline script, as index.html runs it
  new Function(BOOT)();
  vi.advanceTimersByTime(350);
  return [...document.head.querySelectorAll('link[rel="prefetch"]')].map((link) => link.getAttribute("href") ?? "");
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

describe("the planner's boot prefetch of the Grand Hall's survey", () => {
  it("finds the boot script in index.html", () => {
    expect(BOOT).toContain("queueSurveyPrefetch");
  });

  it.each([
    { label: "a desktop window", agent: DESKTOP, width: 1536, touch: 0 },
    { label: "a narrow desktop window", agent: DESKTOP, width: 700, touch: 0 },
    { label: "an Android tablet", agent: ANDROID_TABLET, width: 800, touch: 5 },
    { label: "an iPad that reports a Mac", agent: IPAD_AS_MAC, width: 1024, touch: 5 },
    { label: "an iPhone held upright", agent: IPHONE, width: 390, touch: 5 },
    { label: "an iPhone held sideways", agent: IPHONE, width: 844, touch: 5 },
    { label: "an Android phone held sideways", agent: ANDROID_PHONE, width: 915, touch: 5 },
  ])("fetches the files the hall itself asks for on $label", ({ agent, width, touch }) => {
    expect(prefetched(agent, width, "/plan", touch)).toEqual(hallFiles(agent, touch));
  });

  it("keeps the half set to phones, as the hall does: a phone held sideways is still a phone", () => {
    expect(prefetched(IPHONE, 844, "/plan", 5)).not.toEqual(prefetched(DESKTOP, 844, "/plan", 0));
  });
});

// Every shape of planner address: bare, saved, with each room, rooms without a plate and an empty one, padded and
// in capitals, Trades Hall's own venue addresses (both slugs), another venue's, and a slug that only contains ours.
const PLANNER_ROUTES = [
  "/plan", "/plan/",
  "/plan?space=grand-hall", "/plan?space=Saloon", "/plan?space=%20reception-room%20", "/plan?space=robert-adam-room",
  "/plan?space=north-gallery", "/plan?space=ballroom", "/plan?space=",
  "/plan/TH-4K2Q", "/plan/TH-4K2Q/", "/plan/TH-4K2Q?space=saloon", "/plan/TH-4K2Q?space=grand-hall", "/plan/TH-4K2Q?space=",
  "/v/trades-hall-glasgow/plan", "/v/trades-hall/plan/", "/v/Trades-Hall-Glasgow/plan?space=robert-adam-room",
  "/v/trades-hall-glasgow/plan?space=", "/v/trades-hall-glasgow/plan?space=north-gallery",
  "/v/city-rooms/plan", "/v/city-rooms/plan?space=grand-hall", "/v/trades-hall-annex/plan",
];

function expectBootFollowsCurtain(address: string): void {
  const plate = curtainPlate(address);
  const survey = prefetched(DESKTOP, 1536, address);
  expect(preloadedPoster()).toBe(plate?.startSrcSet ?? null);
  expect(survey).toEqual(plate?.id === "grand-hall" ? hallFiles(DESKTOP, 0) : []);
  expect(document.documentElement.dataset.routeBoot).toBe("planner");
}

describe("the planner's boot preloads follow the app's curtain on every planner route", () => {
  it.each(PLANNER_ROUTES)("preloads the plate the curtain shows, and the hall's survey only for the Grand Hall: %s", (address) => {
    expectBootFollowsCurtain(address);
  });

  it("preloads nothing for a room without a plate of its own: not the Grand Hall's poster, nor its survey", () => {
    expect(prefetched(DESKTOP, 1536, "/plan?space=north-gallery")).toEqual([]);
    expect(preloadedPoster()).toBeNull();
  });

  it.each(["/", "/room/grand-hall", "/diary?space=grand-hall", "/plan/TH-4K2Q/extra", "/v/trades-hall-glasgow"])(
    "preloads no arrival plate and no survey off the planner: %s",
    (address) => {
      expect(prefetched(DESKTOP, 1536, address)).toEqual([]);
      expect(preloadedPoster()).toBeNull();
      expect(document.documentElement.dataset.routeBoot).toBeUndefined();
    },
  );
});

describe("the planner's boot preloads follow this browser's memory of a saved layout's room", () => {
  it.each(["/plan/TH-4K2Q", "/plan/TH-4K2Q?space=grand-hall", "/plan/TH-4K2Q?space=north-gallery"])(
    "opens a remembered Trades Hall room as the curtain will: %s",
    (address) => {
      rememberArrivalRoom("TH-4K2Q", { roomSlug: "saloon", roomName: "Saloon", venueName: null, isTradesHall: true });
      expectBootFollowsCurtain(address);
    },
  );

  it("preloads nothing for a remembered room of another venue, whatever room the address names", () => {
    rememberArrivalRoom("TH-4K2Q", { roomSlug: "grand-hall", roomName: "Grand Hall", venueName: "City Rooms", isTradesHall: false });
    expectBootFollowsCurtain("/plan/TH-4K2Q");
    expect(preloadedPoster()).toBeNull();
    expectBootFollowsCurtain("/plan/TH-4K2Q?space=grand-hall");
    expect(preloadedPoster()).toBeNull();
  });

  it.each([
    { label: "an entry the order does not list", cache: { order: [], entries: { "TH-4K2Q": { roomSlug: "saloon", roomName: null, venueName: null, isTradesHall: true } } } },
    { label: "an entry with no venue answer", cache: { order: ["TH-4K2Q"], entries: { "TH-4K2Q": { roomSlug: "saloon", roomName: null, venueName: null } } } },
    { label: "an entry whose name is not text", cache: { order: ["TH-4K2Q"], entries: { "TH-4K2Q": { roomSlug: "saloon", roomName: 7, venueName: null, isTradesHall: true } } } },
    { label: "storage that is not JSON", cache: "{not json" },
  ])("remembers nothing from $label, as the app does", ({ cache }) => {
    window.localStorage.setItem(ARRIVAL_ROOM_CACHE_KEY, typeof cache === "string" ? cache : JSON.stringify(cache));
    expectBootFollowsCurtain("/plan/TH-4K2Q");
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
    (address) => {
      asksForReducedMotion();
      const plate = curtainPlate(address);
      const survey = prefetched(DESKTOP, 1536, address);
      // ArrivalArtwork's own rule: under reduced motion no clip plays, and a plate with a lit end shows that end.
      expect(preloadedPoster()).toBe(plate === null ? null : plate.endSrcSet ?? plate.startSrcSet);
      expect(survey).toEqual(plate?.id === "grand-hall" ? hallFiles(DESKTOP, 0) : []);
    },
  );
});
