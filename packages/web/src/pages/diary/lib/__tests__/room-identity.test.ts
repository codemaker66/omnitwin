import { describe, expect, it } from "vitest";
import { TRADES_HALL_ROOM_CAPACITIES } from "@omnitwin/types";
import { roomIdentity } from "../room-identity.js";

describe("what the Diary shows of a room beside its name", () => {
  it.each(["trades-hall", "trades-hall-glasgow"])("is Trades Hall's own photograph and published figure at %s", (venue) => {
    const hall = roomIdentity(venue, "grand-hall");
    expect(hall.photo?.src).toBe("/images/venue/ladder/grand-hall-room-480.webp");
    expect(hall.reception).toBe(TRADES_HALL_ROOM_CAPACITIES["grand-hall"].reception);
  });

  it.each([["another venue", "merchants-house"], ["a venue whose name only holds Trades Hall's", "trades-hall-edinburgh"], ["a server that does not say whose rooms they are", undefined]])(
    "is nothing for %s, though its room is called the Grand Hall too", (_who, venue) => {
      expect(roomIdentity(venue, "grand-hall")).toEqual({ photo: null, reception: null });
    });

  it("is nothing for a room Trades Hall publishes no figure or photograph of", () => {
    expect(roomIdentity("trades-hall-glasgow", "cellar")).toEqual({ photo: null, reception: null });
    expect(roomIdentity("trades-hall-glasgow", "constructor")).toEqual({ photo: null, reception: null });
  });
});
