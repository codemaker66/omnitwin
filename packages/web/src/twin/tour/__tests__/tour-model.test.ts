import type { TwinNavEdge } from "@omnitwin/types";
import { findUnsupportedProposalClaim } from "@omnitwin/types";
import { describe, expect, it } from "vitest";
import { ROOM_DISPLAY_NAMES, VERIFIED_ROOM_NODES } from "../../shell/twin-rooms.js";
import { MAX_USHER_HOPS } from "../../travel-route.js";
import type { TwinLook } from "../../twin-look.js";
import { HOP_SPRING } from "../../useTwinWalk.js";
import { TOUR_DEFAULT_TITLE, allTourCopy } from "../tour-copy.js";
import {
  DEFAULT_DWELL_MS,
  DEFAULT_TOUR_NODE_ORDER,
  advanceStop,
  buildDefaultTour,
  buildTour,
  resolveTourLeg,
  resolveTourRoute,
  retreatStop,
  tourDurationMs,
} from "../tour-model.js";

// -----------------------------------------------------------------------------
// tour-model — the sequencing, the routing, and the one thing that must never
// happen.
//
// The last of those is why this file leads with it. A guided tour is the surface
// most likely to name a room it has not earned: it is curated, curation implies
// knowledge, and 144 of the twin's 149 viewpoints have no validated room at all.
// So the first suite here is about identity, not about playback.
// -----------------------------------------------------------------------------

/**
 * A nav graph over the five validated viewpoints plus two corridor nodes.
 *
 *   scan_126 — hall_a — scan_058 — scan_028 — scan_046 — hall_b — scan_105
 *
 * Synthetic, like __fixtures__/twin-fixture.ts: real bundles are gitignored, and
 * the routing under test cares only about topology. Distances are metre-round.
 */
const EDGES: readonly TwinNavEdge[] = [
  { a: "scan_126", b: "hall_a", distanceM: 2 },
  { a: "hall_a", b: "scan_058", distanceM: 2 },
  { a: "scan_058", b: "scan_028", distanceM: 3 },
  { a: "scan_028", b: "scan_046", distanceM: 8 },
  { a: "scan_046", b: "hall_b", distanceM: 2 },
  { a: "hall_b", b: "scan_105", distanceM: 2 },
];

/** The same graph with nothing reaching scan_105 — the unreachable case, which
 *  must fall back to a teleport rather than stranding the tour. */
const EDGES_WITHOUT_LAST: readonly TwinNavEdge[] = EDGES.filter(
  (edge) => edge.a !== "scan_105" && edge.b !== "scan_105",
);

/** A corridor long enough that the Usher gives up on gliding it. Built from
 *  MAX_USHER_HOPS so it cannot drift away from the constant it is testing. */
function longCorridor(from: string, to: string): readonly TwinNavEdge[] {
  const edges: TwinNavEdge[] = [];
  let previous = from;
  for (let step = 1; step <= MAX_USHER_HOPS; step += 1) {
    const next = `corridor_${String(step)}`;
    edges.push({ a: previous, b: next, distanceM: 1 });
    previous = next;
  }
  edges.push({ a: previous, b: to, distanceM: 1 });
  return edges;
}

describe("the tour can only name rooms the twin has verified", () => {
  it("builds every default stop from a hand-validated viewpoint", () => {
    const tour = buildDefaultTour();

    expect(tour.stops).toHaveLength(DEFAULT_TOUR_NODE_ORDER.length);
    for (const stop of tour.stops) {
      // Not "is a known id" — is the SAME slug twin-rooms binds to that id. A
      // stop carrying grand-hall for scan_058 would pass a weaker assertion and
      // put "Grand Hall" over a photograph of the Saloon.
      expect(VERIFIED_ROOM_NODES[stop.nodeId]).toBe(stop.slug);
    }
  });

  it("drops viewpoints whose room nobody has confirmed", () => {
    // scan_003 is one of the 144 real ids with roomSlug: null. It must not
    // become a stop, and must not become a stop labelled "Unknown" either.
    const tour = buildTour(["scan_028", "scan_003", "scan_058"]);

    expect(tour.stops.map((stop) => stop.nodeId)).toEqual(["scan_028", "scan_058"]);
  });

  it("names no room outside twin-rooms' own display map", () => {
    for (const stop of buildDefaultTour().stops) {
      expect(stop.caption).toContain(ROOM_DISPLAY_NAMES[stop.slug]);
    }
  });
});

describe("the default tour's shape", () => {
  it("opens, moves on, repeats a room, and closes", () => {
    const tour = buildDefaultTour();

    // scan_028 and scan_046 are the same room; the fourth stop is therefore the
    // only "again", and it is DERIVED — no stop declares its own beat.
    expect(tour.stops.map((stop) => stop.beat)).toEqual([
      "open",
      "onward",
      "onward",
      "again",
      "last",
    ]);
  });

  it("gives every stop the same dwell unless asked otherwise", () => {
    expect(buildDefaultTour().stops.every((stop) => stop.dwellMs === DEFAULT_DWELL_MS)).toBe(true);
    expect(buildDefaultTour({ dwellMs: 3200 }).stops.every((stop) => stop.dwellMs === 3200)).toBe(
      true,
    );
  });

  it("carries the default title", () => {
    expect(buildDefaultTour().title).toBe(TOUR_DEFAULT_TITLE);
  });

  it("ships with no invented camera framing", () => {
    // Only the manifest's entryLook is an authored pose anywhere in this system.
    // A default yaw would be a claim about what is in frame that nobody has made.
    expect(buildDefaultTour().stops.every((stop) => stop.look === null)).toBe(true);
  });

  it("accepts an authored pose and refuses one measured elsewhere", () => {
    const mine: TwinLook = { nodeId: "scan_028", yawDeg: 42, pitchDeg: -3, fovDeg: 70 };
    const stolen: TwinLook = { nodeId: "scan_046", yawDeg: 42, pitchDeg: -3, fovDeg: 70 };

    const kept = buildTour(["scan_028"], { looks: { scan_028: mine } });
    expect(kept.stops[0]?.look).toEqual(mine);

    // Keyed to scan_028 but carrying scan_046's own id: the angles were measured
    // from a different standpoint, so applying them would aim at another room.
    const dropped = buildTour(["scan_028"], { looks: { scan_028: stolen } });
    expect(dropped.stops[0]?.look).toBeNull();
  });
});

describe("sequencing", () => {
  const tour = buildDefaultTour();
  const last = tour.stops.length - 1;

  it("advances and retreats through the middle", () => {
    expect(advanceStop(tour, 0)).toBe(1);
    expect(advanceStop(tour, 2)).toBe(3);
    expect(retreatStop(tour, 3)).toBe(2);
    expect(retreatStop(tour, 1)).toBe(0);
  });

  it("stops at the ends rather than wrapping by default", () => {
    expect(advanceStop(tour, last)).toBeNull();
    expect(retreatStop(tour, 0)).toBeNull();
  });

  it("wraps only when asked", () => {
    expect(advanceStop(tour, last, { loop: true })).toBe(0);
    expect(retreatStop(tour, 0, { loop: true })).toBe(last);
  });

  it("has nowhere to go in an empty tour, looping or not", () => {
    const empty = buildTour([]);
    expect(advanceStop(empty, 0)).toBeNull();
    expect(retreatStop(empty, 0)).toBeNull();
    expect(advanceStop(empty, 0, { loop: true })).toBeNull();
    expect(retreatStop(empty, 0, { loop: true })).toBeNull();
  });
});

describe("resolving a stop to a journey", () => {
  const tour = buildDefaultTour();
  const grandHall = tour.stops[2];
  const robertAdam = tour.stops[4];

  it("stays put when already standing there", () => {
    expect(grandHall).toBeDefined();
    if (grandHall === undefined) {
      return;
    }
    expect(resolveTourLeg("scan_028", grandHall, EDGES)).toEqual({
      nodeId: "scan_028",
      mode: "stay",
      hops: [],
      look: null,
    });
  });

  it("glides the real corridor, target included and origin excluded", () => {
    expect(grandHall).toBeDefined();
    if (grandHall === undefined) {
      return;
    }
    const leg = resolveTourLeg("scan_126", grandHall, EDGES);
    expect(leg.mode).toBe("glide");
    expect(leg.hops).toEqual(["hall_a", "scan_058", "scan_028"]);
  });

  it("teleports under reduced motion", () => {
    expect(grandHall).toBeDefined();
    if (grandHall === undefined) {
      return;
    }
    const leg = resolveTourLeg("scan_126", grandHall, EDGES, { instant: true });
    expect(leg.mode).toBe("jump");
    expect(leg.hops).toEqual([]);
  });

  it("teleports when the nav graph does not connect the two", () => {
    expect(robertAdam).toBeDefined();
    if (robertAdam === undefined) {
      return;
    }
    const leg = resolveTourLeg("scan_126", robertAdam, EDGES_WITHOUT_LAST);
    expect(leg.mode).toBe("jump");
  });

  it("teleports rather than walking a visitor down a marathon", () => {
    expect(grandHall).toBeDefined();
    if (grandHall === undefined) {
      return;
    }
    const leg = resolveTourLeg("scan_126", grandHall, longCorridor("scan_126", "scan_028"));
    expect(leg.mode).toBe("jump");
  });

  it("carries the stop's framing through onto the leg", () => {
    const look: TwinLook = { nodeId: "scan_028", yawDeg: 12, pitchDeg: -4, fovDeg: 68 };
    const framed = buildTour(["scan_028"], { looks: { scan_028: look } }).stops[0];
    expect(framed).toBeDefined();
    if (framed === undefined) {
      return;
    }
    expect(resolveTourLeg("scan_126", framed, EDGES).look).toEqual(look);
  });
});

describe("resolving the whole tour", () => {
  const tour = buildDefaultTour();

  it("chains each leg from the previous stop, not from the start", () => {
    const legs = resolveTourRoute(tour, "scan_126", EDGES);

    expect(legs.map((leg) => leg.nodeId)).toEqual(DEFAULT_TOUR_NODE_ORDER);
    // Standing on stop 1 already: nothing to travel.
    expect(legs[0]?.mode).toBe("stay");
    // The Saloon from the Reception Room, through the one corridor node.
    expect(legs[1]?.hops).toEqual(["hall_a", "scan_058"]);
    // The Grand Hall's far end is one hop from its near end — which is only true
    // if this leg departed from scan_028 rather than from scan_126.
    expect(legs[3]?.hops).toEqual(["scan_046"]);
  });

  it("adds every dwell and every hop", () => {
    const legs = resolveTourRoute(tour, "scan_126", EDGES);
    const hops = legs.reduce((total, leg) => total + leg.hops.length, 0);

    expect(tourDurationMs(tour, "scan_126", EDGES)).toBe(
      DEFAULT_DWELL_MS * tour.stops.length + hops * 686,
    );
  });

  it("charges a teleport one crossfade, not nothing", () => {
    const instant = tourDurationMs(tour, "scan_126", EDGES, { instant: true });
    // Four jumps (the first stop is a stay) plus five dwells.
    expect(instant).toBe(DEFAULT_DWELL_MS * tour.stops.length + 4 * 686);
  });

  it("estimates the shipped tour at under a minute of standing and walking", () => {
    const ms = tourDurationMs(tour, "scan_126", EDGES);
    // The dwell budget was chosen so five stops plus travel land inside the
    // patience an autoplaying thing gets. If a stop is added or the dwell grows,
    // this is where that decision is re-made rather than drifted past.
    expect(ms).toBeLessThan(60_000);
  });
});

describe("hop duration", () => {
  it("was worked out for the walk's own spring", () => {
    // 686 ms is this spring's time to 0.995. If the walk is retuned, this fails
    // and the number in tour-model.ts is worked out again.
    expect(HOP_SPRING).toEqual({ stiffness: 120, damping: 22 });
  });
});

describe("the copy passes the claim guard", () => {
  it("finds no unsupported certainty claim anywhere in the tour's script", () => {
    for (const line of allTourCopy()) {
      expect(findUnsupportedProposalClaim(line)).toBeNull();
    }
  });

  it("sweeps a caption for every room the tour could ever name", () => {
    // A sweep list that drifts from what the component renders is worse than no
    // sweep: it reports green over copy nobody checked. This pins the list to the
    // only thing that can vary — the room names — so a sixth room added to
    // twin-rooms cannot silently ship four unswept captions.
    const swept = allTourCopy();
    for (const name of Object.values(ROOM_DISPLAY_NAMES)) {
      expect(swept.some((line) => line.includes(name))).toBe(true);
    }
  });

  it("renders every shipped caption from that swept list", () => {
    const swept = allTourCopy();
    for (const stop of buildDefaultTour().stops) {
      expect(swept).toContain(stop.caption);
    }
  });
});
