import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ENQUIRY_EVENT_TYPES, ENQUIRY_ROOM_NAMES, fitReport, type EnquiryEventKey } from "../enquiry-fit.js";
import { ENQUIRY_WAITING_PHOTO, enquiryPhoto, type EnquiryPhoto } from "../enquiry-photos.js";
import type { PublishedRoomSlug } from "@omnitwin/types";

const EVENTS: readonly (EnquiryEventKey | null)[] = [...ENQUIRY_EVENT_TYPES.map((type) => type.key), null];
const ROOMS = [...Object.keys(ENQUIRY_ROOM_NAMES), null] as readonly (PublishedRoomSlug | null)[];
const COUNTS = [null, 2, 40, 41, 60, 61, 80, 81, 150, 180, 181, 250, 251, 999] as const;

function everyPhoto(): readonly { eventKey: EnquiryEventKey | null; guests: number | null; room: PublishedRoomSlug | null; photo: EnquiryPhoto }[] {
  return EVENTS.flatMap((eventKey) => COUNTS.flatMap((guests) => ROOMS.map((room) => (
    { eventKey, guests, room, photo: enquiryPhoto({ eventKey, guests, room }) }
  ))));
}

describe("the picture behind the letter", () => {
  it("shows the room the answer speaks of, whatever is asked", () => {
    for (const { eventKey, guests, room, photo } of everyPhoto()) {
      const asked = `${String(eventKey)}, ${String(guests)}, ${String(room)}`;
      if (room !== null) expect(photo.room, asked).toBe(room);
      else if (eventKey === null || guests === null) expect(photo.room, asked).toBe("grand-hall");
      else {
        const report = fitReport(eventKey, guests);
        expect(photo.room, asked).toBe((report.suggestion ?? report.largest).slug);
      }
    }
  });

  it("never shows a room dressed for a wedding to somebody who asked for something else", () => {
    // The four rooms photographed with wedding flowers; the Grand Hall's is laid for dinner too.
    const dressed = /\/ladder\/(?:grand-hall-room|saloon-room|reception-room|robert-adam-room)-\d/u;
    const seen = new Set<string>();
    for (const { eventKey, room, guests, photo } of everyPhoto()) {
      if (!dressed.test(photo.src)) continue;
      seen.add(photo.room);
      const allowed = photo.room === "grand-hall" ? ["wedding", "dinner"] : ["wedding"];
      expect(allowed, `${String(eventKey)}, ${String(guests)}, ${String(room)}: ${photo.src}`).toContain(eventKey);
    }
    expect([...seen].sort(), "each dressed room was really looked at").toEqual(["grand-hall", "reception-room", "robert-adam-room", "saloon"]);
  });

  it("waits with the lights low until something is given, and then raises them on the same view", () => {
    expect(enquiryPhoto({ eventKey: null, guests: null, room: null })).toBe(ENQUIRY_WAITING_PHOTO);
    for (const { eventKey, guests, room, photo } of everyPhoto()) {
      if (eventKey !== null || guests !== null || room !== null) expect(photo).not.toBe(ENQUIRY_WAITING_PHOTO);
    }
    const lit = enquiryPhoto({ eventKey: "conference", guests: null, room: null });
    expect([lit.wide, lit.narrow], "the same crop, so only the light changes").toEqual([ENQUIRY_WAITING_PHOTO.wide, ENQUIRY_WAITING_PHOTO.narrow]);
  });

  it("names only files that are there, each with a set of sizes", () => {
    const photos = new Set(everyPhoto().map(({ photo }) => photo));
    expect(photos.size).toBeGreaterThanOrEqual(11);
    for (const photo of photos) {
      const files = [photo.src, ...(photo.srcSet ?? "").split(", ").map((rung) => rung.split(" ")[0] ?? "")];
      expect(files.length, photo.id).toBeGreaterThan(2);
      for (const file of files) expect(existsSync(`public${file}`), file).toBe(true);
    }
  });
});
