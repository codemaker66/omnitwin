import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Venue } from "../../api/spaces.js";

// T-685: the router starts the planner bootstrap's two public reads from the
// address as the route matches; the bootstrap then joins them.

vi.mock("../../api/spaces.js", () => ({ listVenues: vi.fn(), listSpaces: vi.fn() }));

const spaces = vi.mocked(await import("../../api/spaces.js"));
const { plannerBootstrapAddress, startPlannerRoute } = await import("../planner-route-start.js");

const trades: Venue = { id: "venue-trades", name: "Trades Hall", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null };
const city: Venue = { id: "venue-city", name: "City Rooms", slug: "city-rooms", address: "1 George Square", logoUrl: null, brandColour: null };

/** Lets the started reads run their course. */
const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

beforeEach(() => {
  vi.clearAllMocks();
  spaces.listVenues.mockResolvedValue([trades, city]);
  spaces.listSpaces.mockResolvedValue([]);
});

describe("plannerBootstrapAddress", () => {
  it("is true for the planner's own addresses, with or without a room or a new-plan request", () => {
    for (const search of ["", "?space=grand-hall", "?new=1"]) {
      expect(plannerBootstrapAddress({ code: undefined, venueSlug: undefined, search })).toBe(true);
    }
    expect(plannerBootstrapAddress({ code: undefined, venueSlug: "city-rooms", search: "" })).toBe(true);
  });

  it("is false for a saved layout and for an event", () => {
    expect(plannerBootstrapAddress({ code: "k7m2q", venueSlug: undefined, search: "" })).toBe(false);
    expect(plannerBootstrapAddress({ code: undefined, venueSlug: undefined, search: "?eventId=event-1" })).toBe(false);
  });
});

describe("startPlannerRoute", () => {
  it("reads the venue list, then the first venue's rooms, both through the shared lists", async () => {
    startPlannerRoute({ code: undefined, venueSlug: undefined, search: "?space=grand-hall" });
    await settle();
    expect(spaces.listVenues).toHaveBeenCalledWith({ shared: true });
    expect(spaces.listSpaces).toHaveBeenCalledTimes(1);
    expect(spaces.listSpaces).toHaveBeenCalledWith(trades.id, { shared: true });
  });

  it("reads the rooms of the venue a /v/ address names", async () => {
    startPlannerRoute({ code: undefined, venueSlug: "city-rooms", search: "" });
    await settle();
    expect(spaces.listSpaces).toHaveBeenCalledWith(city.id, { shared: true });
  });

  it("reads no rooms when the named venue is not listed", async () => {
    startPlannerRoute({ code: undefined, venueSlug: "unknown-venue", search: "" });
    await settle();
    expect(spaces.listVenues).toHaveBeenCalledTimes(1);
    expect(spaces.listSpaces).not.toHaveBeenCalled();
  });

  it("starts nothing for a saved layout or an event", async () => {
    startPlannerRoute({ code: "k7m2q", venueSlug: undefined, search: "" });
    startPlannerRoute({ code: undefined, venueSlug: undefined, search: "?eventId=event-1" });
    await settle();
    expect(spaces.listVenues).not.toHaveBeenCalled();
  });

  it("keeps a failed venue read to itself and reads no rooms", async () => {
    spaces.listVenues.mockRejectedValue(new Error("offline"));
    expect(() => { startPlannerRoute({ code: undefined, venueSlug: undefined, search: "" }); }).not.toThrow();
    await settle();
    expect(spaces.listSpaces).not.toHaveBeenCalled();
  });

  it("keeps a failed room read to itself", async () => {
    spaces.listSpaces.mockRejectedValue(new Error("offline"));
    startPlannerRoute({ code: undefined, venueSlug: undefined, search: "" });
    await settle();
    expect(spaces.listSpaces).toHaveBeenCalledTimes(1);
  });
});
