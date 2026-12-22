import { afterEach, describe, expect, it } from "vitest";
import {
  arrivalSeed,
  clearRememberedArrivalRoomsForTests,
  isPlannerArrivalPath,
  rememberArrivalRoom,
  resolveArrivalMedia,
} from "../arrival-media.js";

afterEach(() => {
  clearRememberedArrivalRoomsForTests();
});

describe("arrival media resolver", () => {
  it("pairs explicit Trades Hall rooms with their bespoke plates and confirmed eyebrow", () => {
    const grand = resolveArrivalMedia({ pathname: "/plan", search: "?space=grand-hall" });
    expect(grand).not.toBeNull();
    expect(grand?.id).toBe("grand-hall");
    expect(grand?.startSrcSet).toContain("grand-hall-start-2560.webp 2560w");
    expect(grand?.endSrc).toContain("grand-hall-end");
    expect(grand?.endSrcSet).toContain("grand-hall-end-2560.webp 2560w");
    expect(grand?.videoUhdSrc).toBe("/media/arrival/grand-hall-awaken-4k.mp4");
    expect(grand?.videoDesktopSrc).toBe("/media/arrival/grand-hall-awaken-1080p.mp4");
    expect(grand?.videoMobileSrc).toBe("/media/arrival/grand-hall-awaken-720p.mp4");
    expect(grand?.identifiedRoom).toBe(true);
    expect(grand?.venueEyebrow).toBe("TRADES HALL · GLASGOW");

    const saloon = resolveArrivalMedia({ pathname: "/plan", search: "?space=saloon" });
    expect(saloon?.id).toBe("saloon");
    expect(saloon?.startSrcSet).toContain("plate-saloon-2560.webp 2560w");

    const reception = resolveArrivalMedia({ pathname: "/plan", search: "?space=reception-room" });
    expect(reception?.id).toBe("reception-room");
    expect(reception?.startSrcSet).toContain("plate-reception-2560.webp 2560w");

    const robertAdam = resolveArrivalMedia({ pathname: "/plan", search: "?space=robert-adam-room" });
    expect(robertAdam?.id).toBe("robert-adam-room");
    expect(robertAdam?.startSrcSet).toContain("plate-robert-adam-2560.webp 2560w");
  });

  it("shows the Grand Hall dusk atmosphere on bare /plan without claiming confirmed identity", () => {
    const plate = resolveArrivalMedia({ pathname: "/plan", search: "" });
    expect(plate?.id).toBe("grand-hall");
    expect(plate?.identifiedRoom).toBe(false);
    expect(plate?.venueEyebrow).toBeNull();
  });

  it("returns null (obsidian stillness, never a fabricated venue) for an uncached /plan/:code before API resolution", () => {
    const plate = resolveArrivalMedia({ pathname: "/plan/TH-4K2Q", search: "" });
    expect(plate).toBeNull();
  });

  it("resolves a remembered /plan/:code synchronously on reload without flashing another room", () => {
    rememberArrivalRoom("cfg-saloon-1", {
      roomSlug: "saloon",
      roomName: "Saloon",
      venueName: "Trades Hall of Glasgow",
      isTradesHall: true,
    });
    const plate = resolveArrivalMedia({ pathname: "/plan/cfg-saloon-1", search: "" });
    expect(plate?.id).toBe("saloon");
    expect(plate?.identifiedRoom).toBe(true);
    expect(plate?.venueEyebrow).toBe("TRADES HALL · GLASGOW");
  });

  it("never serves Trades Hall plates or a fabricated venue for another venue", () => {
    expect(resolveArrivalMedia({ pathname: "/v/buckingham-palace/plan", search: "?space=grand-hall" })).toBeNull();
    expect(resolveArrivalMedia({
      pathname: "/plan/cfg-1",
      search: "",
      resolvedSpaceSlug: "grand-hall",
      isTradesHall: false,
    })).toBeNull();
  });

  it("upgrades to the confirmed Trades Hall plate once API resolves the room", () => {
    const plate = resolveArrivalMedia({
      pathname: "/plan/cfg-1",
      search: "",
      resolvedSpaceSlug: "saloon",
      isTradesHall: true,
    });
    expect(plate?.id).toBe("saloon");
    expect(plate?.identifiedRoom).toBe(true);
    expect(plate?.venueEyebrow).toBe("TRADES HALL · GLASGOW");
  });

  it("recognises planner entry paths accurately", () => {
    expect(isPlannerArrivalPath("/plan")).toBe(true);
    expect(isPlannerArrivalPath("/plan/")).toBe(true);
    expect(isPlannerArrivalPath("/plan/abc-123")).toBe(true);
    expect(isPlannerArrivalPath("/v/trades-hall-glasgow/plan")).toBe(true);
    expect(isPlannerArrivalPath("/")).toBe(false);
    expect(isPlannerArrivalPath("/tour")).toBe(false);
    expect(isPlannerArrivalPath("/room/grand-hall")).toBe(false);
  });
});

describe("whose room the arrival shows (T-866)", () => {
  it("knows Trades Hall's venue addresses by their exact slugs, never by a slug that only contains ours", () => {
    expect(resolveArrivalMedia({ pathname: "/v/trades-hall/plan", search: "" })?.id).toBe("grand-hall");
    expect(resolveArrivalMedia({ pathname: "/v/trades-hall-glasgow/plan", search: "?space=saloon" })?.id).toBe("saloon");
    expect(resolveArrivalMedia({ pathname: "/v/trades-hall-annex/plan", search: "" })).toBeNull();
    expect(resolveArrivalMedia({ pathname: "/v/old-trades-hall/plan", search: "?space=grand-hall" })).toBeNull();
  });

  it("names no room for a venue it does not yet know: another venue's grand-hall is not Trades Hall's", () => {
    // The shell seeds ?space= before any venue is read: the address decides, not the room's name.
    expect(resolveArrivalMedia({
      pathname: "/v/city-rooms/plan", search: "?space=grand-hall", resolvedSpaceSlug: "grand-hall", isTradesHall: null,
    })).toBeNull();
    expect(resolveArrivalMedia({
      pathname: "/plan/cfg-1", search: "", resolvedSpaceSlug: "grand-hall", isTradesHall: null,
    })).toBeNull();
    expect(resolveArrivalMedia({
      pathname: "/plan/cfg-1", search: "", resolvedSpaceSlug: "grand-hall", isTradesHall: true,
    })?.identifiedRoom).toBe(true);
  });

  it("seeds a saved layout from this browser's memory, and the remembered name only for the same room", () => {
    rememberArrivalRoom("cfg-1", { roomSlug: "grand-hall", roomName: "Grand Hall", venueName: null, isTradesHall: true });
    expect(arrivalSeed("/plan/cfg-1", "")).toEqual({
      stage: "layout", roomSlug: "grand-hall", roomName: "Grand Hall", venueName: null, isTradesHall: true,
    });
    // The address names another room of the same layout's venue: its name is not the remembered room's.
    expect(arrivalSeed("/plan/cfg-1", "?space=saloon")).toEqual({
      stage: "layout", roomSlug: "saloon", roomName: null, venueName: null, isTradesHall: true,
    });
    expect(arrivalSeed("/plan", "?space=saloon")).toEqual({
      stage: "route", roomSlug: "saloon", roomName: null, venueName: null, isTradesHall: null,
    });
  });
});

describe("a saved layout's address names no venue's room (T-866)", () => {
  it("shows no Trades Hall plate for /plan/:code?space=<room> until its venue is known or remembered", () => {
    // EditorPage carries ?space= onto the layout's address; the layout may be another venue's.
    expect(resolveArrivalMedia({ pathname: "/plan/cfg-1", search: "?space=grand-hall" })).toBeNull();
    rememberArrivalRoom("cfg-1", { roomSlug: "grand-hall", roomName: "Grand Hall", venueName: null, isTradesHall: true });
    const seed = arrivalSeed("/plan/cfg-1", "?space=grand-hall");
    expect(resolveArrivalMedia({
      pathname: "/plan/cfg-1", search: "?space=grand-hall", resolvedSpaceSlug: seed.roomSlug, isTradesHall: seed.isTradesHall,
    })?.id).toBe("grand-hall");
    // Bare /plan is Trades Hall's own planner: its ?space= names a Trades Hall room.
    expect(resolveArrivalMedia({ pathname: "/plan", search: "?space=saloon" })?.identifiedRoom).toBe(true);
  });

  it("remembers only its own entries: a layout code that is an object's member is nothing remembered", () => {
    expect(arrivalSeed("/plan/constructor", "?space=saloon")).toMatchObject({ roomSlug: "saloon", roomName: null, isTradesHall: null });
    expect(arrivalSeed("/plan/__proto__", "")).toMatchObject({ roomSlug: null, isTradesHall: null });
  });
});
