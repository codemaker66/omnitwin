import { describe, expect, it } from "vitest";
import {
  ATELIER_PLATE,
  isPlannerArrivalPath,
  resolveArrivalMedia,
} from "../arrival-media.js";

describe("arrival media resolver", () => {
  it("pairs explicit Trades Hall rooms with their bespoke plates and confirmed eyebrow", () => {
    const grand = resolveArrivalMedia({ pathname: "/plan", search: "?space=grand-hall" });
    expect(grand.id).toBe("grand-hall");
    expect(grand.endSrc).toContain("grand-hall-end");
    expect(grand.videoDesktopSrc).toBe("/media/arrival/grand-hall-awaken-1080p.mp4");
    expect(grand.videoMobileSrc).toBe("/media/arrival/grand-hall-awaken-720p.mp4");
    expect(grand.identifiedRoom).toBe(true);
    expect(grand.venueEyebrow).toBe("TRADES HALL · GLASGOW");

    expect(resolveArrivalMedia({ pathname: "/plan", search: "?space=saloon" }).id).toBe("saloon");
    expect(resolveArrivalMedia({ pathname: "/plan", search: "?space=reception-room" }).id).toBe("reception-room");
    expect(resolveArrivalMedia({ pathname: "/plan", search: "?space=robert-adam-room" }).id).toBe("robert-adam-room");
  });

  it("shows the Grand Hall dusk-to-gold atmosphere on bare /plan without claiming confirmed identity", () => {
    const plate = resolveArrivalMedia({ pathname: "/plan", search: "" });
    expect(plate.id).toBe("grand-hall");
    expect(plate.identifiedRoom).toBe(false);
    expect(plate.venueEyebrow).toBeNull();
  });

  it("falls back to the neutral atelier plate for /plan/:code before space resolution", () => {
    const plate = resolveArrivalMedia({ pathname: "/plan/TH-4K2Q", search: "" });
    expect(plate).toEqual(ATELIER_PLATE);
  });

  it("never serves Trades Hall plates for another venue", () => {
    expect(resolveArrivalMedia({ pathname: "/v/city-rooms/plan", search: "?space=grand-hall" })).toEqual(ATELIER_PLATE);
    expect(resolveArrivalMedia({
      pathname: "/plan/cfg-1",
      search: "",
      resolvedSpaceSlug: "grand-hall",
      isTradesHall: false,
    })).toEqual(ATELIER_PLATE);
  });

  it("upgrades to the confirmed Trades Hall plate once API resolves the room", () => {
    const plate = resolveArrivalMedia({
      pathname: "/plan/cfg-1",
      search: "",
      resolvedSpaceSlug: "saloon",
      isTradesHall: true,
    });
    expect(plate.id).toBe("saloon");
    expect(plate.identifiedRoom).toBe(true);
    expect(plate.venueEyebrow).toBe("TRADES HALL · GLASGOW");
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
