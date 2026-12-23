import { describe, expect, it } from "vitest";
import { TRADES_HALL_PUBLISHED_ROOM_NAMES, type PublishedRoomSlug } from "@omnitwin/types";
import { enquiryHrefForRoom, roomFromQuery } from "../enquiry-room.js";

// The room of a view-only plan, carried to the front door's form. Only the
// room travels, and only as one of the rooms the venue publishes: the address
// is read back as untrusted text, and a plan's id or its link's token never
// goes into it.

const SLUGS = Object.keys(TRADES_HALL_PUBLISHED_ROOM_NAMES) as PublishedRoomSlug[];

describe("the form's address for a plan's room", () => {
  it.each([
    ["Grand Hall", "grand-hall"],
    ["The Grand Hall", "grand-hall"],
    ["  saloon ", "saloon"],
    ["Robert Adam Room", "robert-adam-room"],
    ["The North Gallery", "north-gallery"],
  ])("names %j by its published room", (roomName, slug) => {
    expect(enquiryHrefForRoom("Trades Hall Glasgow", roomName)).toBe(`/?room=${slug}#enquire`);
  });

  it("is the form alone for a room the hall does not publish, or a plan of another venue", () => {
    expect(enquiryHrefForRoom("Trades Hall Glasgow", "Kitchen")).toBe("/#enquire");
    expect(enquiryHrefForRoom("Trades Hall Glasgow", "Grand Hall annex")).toBe("/#enquire");
    expect(enquiryHrefForRoom("Merchants House", "Grand Hall")).toBe("/#enquire");
  });
});

describe("the room the form reads from its address", () => {
  it.each(SLUGS)("takes %s, a room the venue publishes", (slug) => {
    expect(roomFromQuery(`?room=${slug}`)).toBe(slug);
    expect(roomFromQuery(`?craft=THE%20MALTMEN&room=${slug}`)).toBe(slug);
  });

  it.each([
    "",
    "?room=",
    "?room=Grand%20Hall",
    "?room=GRAND-HALL",
    "?room=grand-hall%20",
    "?room=grand-hall%0ADear%20team",
    "?room=kitchen",
    "?room=11111111-2222-4333-8444-555555555555",
    "?room=Qm9va2luZ3NBcmVOb3RUb2tlbnNCdXRUaGlzSXNPbmV",
    "?config=11111111-2222-4333-8444-555555555555",
    "?room=__proto__",
    "?room=constructor",
  ])("takes no room from %j", (search) => {
    expect(roomFromQuery(search)).toBeNull();
  });
});
