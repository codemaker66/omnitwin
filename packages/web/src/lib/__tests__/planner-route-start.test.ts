import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TRADES_HALL_ROOMS } from "@omnitwin/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Space, Venue, VenueDetail } from "../../api/spaces.js";
import type { GpuReading } from "../gpu-class.js";
import { usePlannerArrivalStore } from "../../stores/planner-arrival-store.js";

// T-685: the router starts the planner bootstrap's two public reads from the
// address as the route matches and, when the room it will open is Trades
// Hall's drawn Grand Hall, that hall's first files; the bootstrap and the
// hall then take them.

vi.mock("../../api/spaces.js", () => ({ listVenues: vi.fn(), listSpaces: vi.fn(), getVenue: vi.fn() }));
vi.mock("../gpu-class.js", () => ({ probeGpu: vi.fn() }));
vi.mock("../device-tier.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../device-tier.js")>(),
  currentDeviceContext: vi.fn(),
}));
vi.mock("../../components/grand-hall/hall-survey-early.js", () => ({ startHallSurveyFiles: vi.fn(() => Promise.resolve(true)) }));

const spaces = vi.mocked(await import("../../api/spaces.js"));
const { probeGpu } = vi.mocked(await import("../gpu-class.js"));
const { currentDeviceContext } = vi.mocked(await import("../device-tier.js"));
const { startHallSurveyFiles } = vi.mocked(await import("../../components/grand-hall/hall-survey-early.js"));
const { hallSurveyStartFiles } = await import("../../components/grand-hall/hall-survey-files.js");
const { openingPicture, resolveArrivalMedia } = await import("../../components/shared/arrival-media.js");
const { readTradesHall, resetTradesHallVenueReads } = await import("../../hooks/use-trades-hall-venue.js");
const { choosePlannerRoom } = await import("../planner-default-room.js");
const { plannerBootstrapAddress, startHallOf, startPlannerRoute: startRoute } = await import("../planner-route-start.js");

const trades: Venue = { id: "venue-trades", name: "Trades Hall", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null };
const city: Venue = { id: "venue-city", name: "City Rooms", slug: "city-rooms", address: "1 George Square", logoUrl: null, brandColour: null };

function room(venue: Venue, slug: string, name: string, floorPlanOutline: Space["floorPlanOutline"] = []): Space {
  return { id: `${venue.id}-${slug}`, venueId: venue.id, name, slug, widthM: "30", lengthM: "15", heightM: "12", floorPlanOutline };
}
// The hall's recorded row, the only one drawn as the modelled hall (T-773 R3).
const recordedOutline = TRADES_HALL_ROOMS[0].floorPlanOutline;
const grandHall = room(trades, "grand-hall", "Grand Hall", [...recordedOutline]);
const reception = room(trades, "reception-room", "Reception Room");
// Another venue's hall, stored with the same outline: only its venue tells it from Trades Hall's.
const cityGrandHall = room(city, "grand-hall", "Grand Hall", [...recordedOutline]);

const PHONE = { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36", maxTouchPoints: 5 };
const DESKTOP = { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36", maxTouchPoints: 0 };
const WEBGPU: GpuReading = { api: "webgpu", adapter: { vendor: "nvidia", architecture: "ada", description: "", fallback: false } };

/** The planner's own address, /plan or /v/:venueSlug/plan, with a query. */
function plan(search = "", venueSlug?: string): { code: undefined; venueSlug: string | undefined; search: string } {
  return { code: undefined, venueSlug, search };
}

/** As the router calls it. The planner's own code is here already, unless a test says otherwise. */
function startPlannerRoute(address: Parameters<typeof startRoute>[0], codeHere: () => Promise<void> = () => Promise.resolve()): void {
  startRoute(address, codeHere);
}

/** Lets the started reads run their course. */
const settle = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });

beforeEach(() => {
  vi.clearAllMocks();
  usePlannerArrivalStore.getState().reset();
  spaces.listVenues.mockResolvedValue([trades, city]);
  spaces.listSpaces.mockImplementation((venueId) => Promise.resolve(venueId === city.id ? [cityGrandHall] : [grandHall, reception]));
  probeGpu.mockResolvedValue({ api: "unknown" });
  currentDeviceContext.mockReturnValue(PHONE);
});

describe("plannerBootstrapAddress", () => {
  it("is true for the planner's own addresses, with or without a room or a new-plan request", () => {
    for (const search of ["", "?space=grand-hall", "?new=1"]) expect(plannerBootstrapAddress(plan(search))).toBe(true);
    expect(plannerBootstrapAddress(plan("", "city-rooms"))).toBe(true);
  });

  it("is false for a saved layout and for an event", () => {
    expect(plannerBootstrapAddress({ code: "k7m2q", venueSlug: undefined, search: "" })).toBe(false);
    expect(plannerBootstrapAddress(plan("?eventId=event-1"))).toBe(false);
  });
});

describe("choosePlannerRoom", () => {
  it("opens the named room, else the Grand Hall, else the Reception Room, else the first", () => {
    const saloon = room(trades, "saloon", "Saloon");
    expect(choosePlannerRoom([reception, grandHall], "reception-room")).toBe(reception);
    expect(choosePlannerRoom([saloon, reception, grandHall], "no-such-room")).toBe(grandHall);
    expect(choosePlannerRoom([saloon, reception], "no-such-room")).toBe(reception);
    expect(choosePlannerRoom([saloon], "no-such-room")).toBe(saloon);
    expect(choosePlannerRoom<typeof saloon>([], "grand-hall")).toBeUndefined();
  });
});

describe("startPlannerRoute's reads", () => {
  it("reads the venue list, then the first venue's rooms, both through the shared lists", async () => {
    startPlannerRoute(plan("?space=grand-hall"));
    await settle();
    expect(spaces.listVenues).toHaveBeenCalledWith({ shared: true });
    expect(spaces.listSpaces).toHaveBeenCalledTimes(1);
    expect(spaces.listSpaces).toHaveBeenCalledWith(trades.id, { shared: true });
  });

  it("reads the rooms of the venue a /v/ address names", async () => {
    startPlannerRoute(plan("", "city-rooms"));
    await settle();
    expect(spaces.listSpaces).toHaveBeenCalledWith(city.id, { shared: true });
  });

  it("reads no rooms when the named venue is not listed", async () => {
    startPlannerRoute(plan("", "unknown-venue"));
    await settle();
    expect(spaces.listVenues).toHaveBeenCalledTimes(1);
    expect(spaces.listSpaces).not.toHaveBeenCalled();
  });

  it.each([
    ["a saved layout", { code: "k7m2q", venueSlug: undefined, search: "" }],
    ["an event", plan("?eventId=event-1")],
  ] as const)("reads nothing for %s, and asks only which graphics adapter will draw its room", async (_case, address) => {
    startPlannerRoute(address);
    await settle();
    expect(spaces.listVenues).not.toHaveBeenCalled();
    expect(probeGpu).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed venue read to itself and reads no rooms", async () => {
    spaces.listVenues.mockRejectedValue(new Error("offline"));
    expect(() => { startPlannerRoute(plan()); }).not.toThrow();
    await settle();
    expect(spaces.listSpaces).not.toHaveBeenCalled();
  });

  it("keeps a failed room read to itself", async () => {
    spaces.listSpaces.mockRejectedValue(new Error("offline"));
    startPlannerRoute(plan());
    await settle();
    expect(spaces.listSpaces).toHaveBeenCalledTimes(1);
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
  });
});

describe("the Grand Hall's first files", () => {
  it("start in the half-size set on a phone when the address names the hall, and the curtain is told once they are here", async () => {
    let arrive: (all: boolean) => void = () => undefined;
    startHallSurveyFiles.mockReturnValueOnce(new Promise((resolve) => { arrive = resolve; }));
    startPlannerRoute(plan("?space=grand-hall"));
    await settle();
    expect(startHallSurveyFiles).toHaveBeenCalledWith(hallSurveyStartFiles(0.5));
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(false);
    arrive(true);
    await settle();
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(true);
  });

  it("leave it to the hall to tell the curtain, where it has had to fetch one of them itself", async () => {
    startHallSurveyFiles.mockResolvedValueOnce(false);
    startPlannerRoute(plan("?space=grand-hall"));
    await settle();
    expect(startHallSurveyFiles).toHaveBeenCalledTimes(1);
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(false);
  });

  it("are left to the hall when Data Saver is on, as the front door's background fetch is", async () => {
    Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true } });
    try {
      startPlannerRoute(plan("?space=grand-hall"));
      await settle();
      // The shared reads still start; only the speculative downloads wait for the hall.
      expect(spaces.listSpaces).toHaveBeenCalled();
      expect(startHallSurveyFiles).not.toHaveBeenCalled();
    } finally {
      delete (navigator as { connection?: unknown }).connection;
    }
  });

  // The site's host mixes what is on its way together, so they kept back the code that draws the hall they light.
  it("wait until the planner's own code is here or cannot be had", async () => {
    let here: () => void = () => undefined;
    const code = new Promise<void>((resolve) => { here = resolve; });
    startPlannerRoute(plan("?space=grand-hall"), () => code);
    await settle();
    expect(spaces.listSpaces).toHaveBeenCalled();
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(false);
    here();
    await settle();
    expect(startHallSurveyFiles).toHaveBeenCalledWith(hallSurveyStartFiles(0.5));
  });

  it("start for plain /plan, which opens the Grand Hall by default", async () => {
    startPlannerRoute(plan());
    await settle();
    expect(startHallSurveyFiles).toHaveBeenCalledWith(hallSurveyStartFiles(0.5));
  });

  it("start for Trades Hall's own /v/ address", async () => {
    startPlannerRoute(plan("?space=grand-hall", "trades-hall-glasgow"));
    await settle();
    expect(startHallSurveyFiles).toHaveBeenCalledWith(hallSurveyStartFiles(0.5));
  });

  it("start in the full set on a computer whose browser draws through WebGPU", async () => {
    currentDeviceContext.mockReturnValue(DESKTOP);
    probeGpu.mockResolvedValue(WEBGPU);
    startPlannerRoute(plan("?space=grand-hall"));
    await settle();
    expect(startHallSurveyFiles).toHaveBeenCalledWith(hallSurveyStartFiles(1));
  });

  it("are left to the hall on a computer drawing through WebGL2, whose size only its canvas can tell", async () => {
    currentDeviceContext.mockReturnValue(DESKTOP);
    probeGpu.mockResolvedValue({ api: "webgl2" });
    startPlannerRoute(plan("?space=grand-hall"));
    await settle();
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(false);
  });

  it.each([
    ["another room", plan("?space=reception-room")],
    ["another venue's room of that name", plan("?space=grand-hall", "city-rooms")],
    ["a saved layout", { code: "k7m2q", venueSlug: undefined, search: "" }],
    ["an event", plan("?eventId=event-1&space=grand-hall")],
  ] as const)("do not start for %s", async (_case, address) => {
    startPlannerRoute(address);
    await settle();
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(false);
  });

  it.each([
    ["with one corner moved 1 cm", recordedOutline.map((point, i) => (i === 0 ? { x: point.x + 0.01, y: point.y } : point))],
    ["stored from the corner", recordedOutline.map((point) => ({ x: point.x + 10.57, y: point.y + 5.295 }))],
    ["with no outline", []],
  ] as const)("do not start for a Grand Hall row %s: it is drawn as stored, without the hall's photographs", async (_case, outline) => {
    spaces.listSpaces.mockResolvedValue([room(trades, "grand-hall", "Grand Hall", [...outline]), reception]);
    startPlannerRoute(plan("?space=grand-hall"));
    await settle();
    expect(spaces.listSpaces).toHaveBeenCalledTimes(1);
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
  });
});

/** Nobody leaves meanwhile. */
const staying = new AbortController().signal;

// T-1080: a saved plan's address does not name its room. The hall asked for its photographs only once its 3D scene had
// been built, and on a hall's shared Wi-Fi the curtain waited five seconds longer for them than a new plan's does.
describe("the files of the hall that a saved plan turns out to be in", () => {
  it("start in the half-size set on a phone as the plan's room is read, and the curtain is told", async () => {
    startHallOf(grandHall, staying);
    await settle();
    expect(startHallSurveyFiles).toHaveBeenCalledWith(hallSurveyStartFiles(0.5));
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(true);
    expect(spaces.listVenues).not.toHaveBeenCalled();
  });

  it("start in the full set on a computer whose browser draws through WebGPU, once its adapter is known", async () => {
    currentDeviceContext.mockReturnValue(DESKTOP);
    let answer: (reading: GpuReading) => void = () => undefined;
    probeGpu.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    startHallOf(grandHall, staying);
    await settle();
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
    answer(WEBGPU);
    await settle();
    expect(startHallSurveyFiles).toHaveBeenCalledWith(hallSurveyStartFiles(1));
  });

  it.each([
    ["no room yet", null],
    ["another room", reception],
    ["a Grand Hall stored otherwise", room(trades, "grand-hall", "Grand Hall", recordedOutline.map((point) => ({ x: point.x + 1, y: point.y })))],
  ] as const)("do not start for %s", async (_case, read) => {
    startHallOf(read, staying);
    await settle();
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(false);
  });

  it("are left to the hall when Data Saver is on", async () => {
    Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true } });
    try {
      startHallOf(grandHall, staying);
      await settle();
      expect(startHallSurveyFiles).not.toHaveBeenCalled();
    } finally {
      delete (navigator as { connection?: unknown }).connection;
    }
  });
});

// T-1080: the photographs, 2.8 MB on a computer, went down the line in front of the venue's answer and of the curtain's
// own picture, which waits for that answer. On slow shared Wi-Fi a saved plan's curtain stood dark until it lifted.
describe("what a saved plan's curtain shows of the hall", () => {
  /** A picture that somebody has asked for, which comes or fails when the test says so. */
  class AskedFor {
    static readonly all: AskedFor[] = [];
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    srcset = "";
    sizes = "";
    readonly attributes = new Map<string, string>();
    constructor() { AskedFor.all.push(this); }
    setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  }
  let venueAnswers: (venue: Venue) => void = () => undefined;
  let venueFails: (error: Error) => void = () => undefined;

  function asked(): AskedFor {
    const [picture] = AskedFor.all;
    if (picture === undefined) throw new Error("no picture has been asked for");
    return picture;
  }

  beforeEach(() => {
    AskedFor.all.length = 0;
    vi.stubGlobal("Image", AskedFor);
    resetTradesHallVenueReads();
    spaces.getVenue.mockReturnValue(new Promise<VenueDetail>((yes, no) => { venueAnswers = (venue) => { yes({ ...venue, spaces: [] }); }; venueFails = no; }));
    usePlannerArrivalStore.getState().beginArrival({ stage: "layout" });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("is on the line before the photographs: the venue's answer and the picture, at once, and they once both are there", async () => {
    startHallOf(grandHall, staying);
    const plate = resolveArrivalMedia({ pathname: "/room/grand-hall", search: "" });
    expect(plate?.id).toBe("grand-hall");
    if (plate === null) return;
    expect(AskedFor.all).toHaveLength(1);
    expect(asked()).toMatchObject({ srcset: openingPicture(plate, { reducedMotion: false, upright: false }).srcSet, sizes: "100vw" });
    expect(asked().srcset).toContain("grand-hall-start-1280.webp");
    expect(asked().attributes.get("fetchpriority")).toBe("high");
    expect(spaces.getVenue).toHaveBeenCalledWith(trades.id);
    await settle();
    expect(startHallSurveyFiles).not.toHaveBeenCalled();

    venueAnswers(trades);
    await settle();
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
    // The film follows the photographs, so it is not told yet either.
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(false);

    asked().onload?.();
    await settle();
    expect(startHallSurveyFiles).toHaveBeenCalledWith(hallSurveyStartFiles(0.5));
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(true);
    // The curtain and the hall go by the same answer: the venue is not asked for them again.
    expect(await readTradesHall(trades.id)).toBe(true);
    expect(spaces.getVenue).toHaveBeenCalledTimes(1);
  });

  it("waits for the venue's answer too, when the browser has the picture already", async () => {
    startHallOf(grandHall, staying);
    asked().onload?.();
    await settle();
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
    venueAnswers(trades);
    await settle();
    expect(startHallSurveyFiles).toHaveBeenCalledTimes(1);
  });

  it("is the lit hall under reduced motion, as the curtain's own picture is", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), addEventListener: () => undefined, removeEventListener: () => undefined }));
    startHallOf(grandHall, staying);
    expect(asked().srcset).toContain("grand-hall-end-1280.webp");
  });

  it("holds nothing up when neither comes: the hall is drawn all the same", async () => {
    startHallOf(grandHall, staying);
    asked().onerror?.();
    venueFails(new Error("offline"));
    await settle();
    expect(startHallSurveyFiles).toHaveBeenCalledWith(hallSurveyStartFiles(0.5));
  });

  it("fetches no photograph for another venue's room, once its venue is known", async () => {
    startHallOf(cityGrandHall, staying);
    asked().onload?.();
    venueAnswers(city);
    await settle();
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(false);
  });

  it("fetches no photograph for somebody who has left meanwhile", async () => {
    const left = new AbortController();
    startHallOf(grandHall, left.signal);
    left.abort();
    asked().onload?.();
    venueAnswers(trades);
    await settle();
    expect(startHallSurveyFiles).not.toHaveBeenCalled();
    expect(usePlannerArrivalStore.getState().photographsHere).toBe(false);
  });

  it("is not asked for once the curtain has gone: a room that is read only then starts its photographs at once", async () => {
    usePlannerArrivalStore.getState().reset();
    startHallOf(grandHall, staying);
    await settle();
    expect(AskedFor.all).toHaveLength(0);
    expect(startHallSurveyFiles).toHaveBeenCalledTimes(1);
  });

  it("is left to the curtain with Data Saver on, as the photographs are to the hall", async () => {
    Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true } });
    try {
      startHallOf(grandHall, staying);
      await settle();
      expect(AskedFor.all).toHaveLength(0);
    } finally {
      delete (navigator as { connection?: unknown }).connection;
    }
  });
});

const here = dirname(fileURLToPath(import.meta.url));

/** The modules a file loads at run time, followed through relative imports; type-only imports are erased, so skipped. */
function importClosure(entry: string): { readonly files: ReadonlySet<string>; readonly packages: ReadonlySet<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (files.has(file)) continue;
    files.add(file);
    const source = readFileSync(file, "utf8");
    const specifiers = [
      ...source.matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s+"([^"]+)"/gmu),
      ...source.matchAll(/^import\s+"([^"]+)"/gmu),
    ].map((match) => match[1] ?? "");
    for (const specifier of specifiers) {
      if (!specifier.startsWith(".")) { packages.add(specifier); continue; }
      const base = resolve(dirname(file), specifier).replace(/\.js$/u, "");
      const next = [`${base}.ts`, `${base}.tsx`].find((candidate) => existsSync(candidate));
      if (next !== undefined) queue.push(next);
    }
  }
  return { files, packages };
}

describe("the route start's code", () => {
  it("never reaches three.js, so the route's first chunk stays small", () => {
    const { files, packages } = importClosure(resolve(here, "../planner-route-start.ts"));
    expect([...files].some((file) => file.endsWith("hall-survey-early.ts"))).toBe(true);
    expect([...files].some((file) => file.endsWith("spaces.ts"))).toBe(true);
    expect([...packages].filter((name) => name === "three" || name.startsWith("three/") || name.startsWith("@react-three/"))).toEqual([]);
  });
});
