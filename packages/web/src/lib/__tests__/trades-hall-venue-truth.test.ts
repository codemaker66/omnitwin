import { describe, expect, it } from "vitest";
import { TRADES_HALL_PUBLISHED_ROOM_NAMES } from "@omnitwin/types";
import { ENQUIRY_ROOM_NAMES } from "../../pages/fresh/enquiry-fit.js";

// ---------------------------------------------------------------------------
// The venue truth lives in @omnitwin/types (trades-hall-venue-truth.ts), where
// its own tests pin the figures to the client's 2026-07-09 message. These pin
// the web's surfaces to it, so no page can drift from the shared figures.
// ---------------------------------------------------------------------------

describe("web surfaces read the shared venue truth", () => {
  it("names rooms in the enquiry composer exactly as the shared truth does", () => {
    expect(ENQUIRY_ROOM_NAMES).toBe(TRADES_HALL_PUBLISHED_ROOM_NAMES);
  });
});
