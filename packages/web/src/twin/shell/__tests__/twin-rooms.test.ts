import { describe, expect, it } from "vitest";
import { findUnsupportedProposalClaim } from "@omnitwin/types";
import {
  TRADES_HALL_ROOM_CAPACITIES,
  TRADES_HALL_ROOM_DIMENSIONS,
  type PublishedRoomSlug,
} from "@omnitwin/types";
import {
  ROOM_DISPLAY_NAMES,
  VERIFIED_ROOM_NODES,
  lookUpRoom,
  metres,
} from "../twin-rooms.js";

// -----------------------------------------------------------------------------
// twin-rooms — the room-identity oracle.
//
// Two things are on trial here. First, silence: every viewpoint outside the
// five validated ones must return null, because the manifest carries
// `roomSlug: null` and a guessed label is worse than no label. Second, the
// join: capacities and dimensions must come back BY REFERENCE from
// trades-hall-venue-truth.ts. So no figure is written literally below — a test
// that hard-coded 250 would agree with a stale module and defeat the very drift
// gate it exists to guard.
// -----------------------------------------------------------------------------

/** The five ids another lane validated against ground-truth photography. */
const VERIFIED_IDS = ["scan_028", "scan_046", "scan_058", "scan_105", "scan_126"] as const;

/** Every published room slug, read off the truth module rather than restated. */
function publishedSlugs(): PublishedRoomSlug[] {
  return Object.keys(TRADES_HALL_ROOM_CAPACITIES) as PublishedRoomSlug[];
}

describe("VERIFIED_ROOM_NODES — the short map, and why it stays short", () => {
  it("carries exactly the five validated viewpoints and no sixth", () => {
    expect(Object.keys(VERIFIED_ROOM_NODES).sort()).toEqual([...VERIFIED_IDS]);
  });

  it("binds each viewpoint to the room the venue photography confirms", () => {
    expect(VERIFIED_ROOM_NODES["scan_028"]).toBe("grand-hall");
    // The Grand Hall's south end, captured and validated as its own viewpoint.
    expect(VERIFIED_ROOM_NODES["scan_046"]).toBe("grand-hall");
    expect(VERIFIED_ROOM_NODES["scan_058"]).toBe("saloon");
    expect(VERIFIED_ROOM_NODES["scan_105"]).toBe("robert-adam-room");
    expect(VERIFIED_ROOM_NODES["scan_126"]).toBe("reception-room");
  });

  it("cannot be mutated at runtime — a truth boundary, not a suggestion", () => {
    expect(Object.isFrozen(VERIFIED_ROOM_NODES)).toBe(true);
    expect(Object.isFrozen(ROOM_DISPLAY_NAMES)).toBe(true);
  });
});

describe("lookUpRoom", () => {
  it("resolves every validated viewpoint", () => {
    for (const nodeId of VERIFIED_IDS) {
      const room = lookUpRoom(nodeId);
      expect(room, `no room for validated viewpoint ${nodeId}`).not.toBeNull();
      if (room === null) {
        continue;
      }
      expect(room.slug).toBe(VERIFIED_ROOM_NODES[nodeId]);
      expect(room.name).toBe(ROOM_DISPLAY_NAMES[room.slug]);
    }
  });

  it("says nothing at an unverified viewpoint", () => {
    // scan_000 is the entry node and scan_047 sits beside a validated one —
    // neighbourhood is not evidence, so both must stay silent.
    expect(lookUpRoom("scan_000")).toBeNull();
    expect(lookUpRoom("scan_047")).toBeNull();
    expect(lookUpRoom("scan_148")).toBeNull();
  });

  it("says nothing for ids that are not viewpoints at all", () => {
    expect(lookUpRoom("")).toBeNull();
    expect(lookUpRoom("grand-hall")).toBeNull();
    expect(lookUpRoom("scan_28")).toBeNull();
    // Prototype keys must not leak a room through the map lookup.
    expect(lookUpRoom("toString")).toBeNull();
    expect(lookUpRoom("constructor")).toBeNull();
    expect(lookUpRoom("__proto__")).toBeNull();
  });

  it("returns the venue truth's own capacity object, not a copy of it", () => {
    for (const nodeId of VERIFIED_IDS) {
      const room = lookUpRoom(nodeId);
      expect(room).not.toBeNull();
      if (room === null) {
        continue;
      }
      // Identity, not equality: there is exactly one set of capacity figures in
      // this codebase, and it lives in trades-hall-venue-truth.ts.
      expect(room.capacities).toBe(TRADES_HALL_ROOM_CAPACITIES[room.slug]);
      expect(room.dimensions).toBe(TRADES_HALL_ROOM_DIMENSIONS[room.slug] ?? null);
    }
  });
});

describe("metres", () => {
  // Literal outputs, not a second formatter: the tour's text checks rebuild
  // every figure line through metres() (e2e/support/twin-hud-text.ts), so a
  // change to its rounding has to fail here rather than agree everywhere.
  it("keeps a published figure as the venue prints it", () => {
    expect(metres(21)).toBe("21");
    expect(metres(5.4)).toBe("5.4");
    expect(metres(2.18)).toBe("2.18");
    expect(metres(10.59)).toBe("10.59");
    expect(metres(6.7)).toBe("6.7");
  });

  it("rounds a finer figure to two decimals, with no trailing zero", () => {
    expect(metres(21.135)).toBe("21.14");
    expect(metres(7.6049)).toBe("7.6");
  });
});

describe("ROOM_DISPLAY_NAMES", () => {
  it("names every published room, title case, no slug leaking through", () => {
    for (const slug of publishedSlugs()) {
      const name = ROOM_DISPLAY_NAMES[slug];
      expect(name.length, `no display name for ${slug}`).toBeGreaterThan(0);
      expect(name).not.toContain("-");
      expect(name).not.toMatch(/^scan_/);
      expect(name.slice(0, 1)).toBe(name.slice(0, 1).toUpperCase());
    }
  });

  it("passes the proposal claim guard, every name", () => {
    for (const value of Object.values(ROOM_DISPLAY_NAMES)) {
      expect(findUnsupportedProposalClaim(value), `claim guard tripped on: ${value}`).toBeNull();
    }
  });
});
