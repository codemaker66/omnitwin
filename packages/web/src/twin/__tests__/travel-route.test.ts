import { describe, expect, it } from "vitest";
import type { TwinNavEdge } from "@omnitwin/types";
import { MAX_USHER_HOPS, planUsherRide, shortestRoute, type UsherPick } from "../travel-route.js";

// -----------------------------------------------------------------------------
// travel-route — the Usher's pathfinding (SS++ phase 1), pure Dijkstra over
// the manifest's undirected, distance-weighted nav edges.
// -----------------------------------------------------------------------------

const edge = (a: string, b: string, distanceM: number): TwinNavEdge => ({
  a,
  b,
  distanceM,
});

/**
 * A small hall:  000 — 001 — 002 — 003   (corridor, 2 m steps)
 *                 \________ 004 ________/ (a 5 m + 5 m shortcut via one node)
 * 005 is an island (unreachable). The corridor 000→003 costs 6; the shortcut
 * costs 10 — Dijkstra must prefer the corridor even though it has more hops.
 */
const edges: readonly TwinNavEdge[] = [
  edge("scan_000", "scan_001", 2),
  edge("scan_001", "scan_002", 2),
  edge("scan_002", "scan_003", 2),
  edge("scan_000", "scan_004", 5),
  edge("scan_004", "scan_003", 5),
];

describe("shortestRoute", () => {
  it("walks the cheapest path, not the fewest hops", () => {
    expect(shortestRoute("scan_000", "scan_003", edges)).toEqual([
      "scan_001",
      "scan_002",
      "scan_003",
    ]);
  });

  it("takes the shortcut when it is genuinely cheaper", () => {
    const cheap = [...edges.slice(0, 3), edge("scan_000", "scan_004", 1), edge("scan_004", "scan_003", 1)];
    expect(shortestRoute("scan_000", "scan_003", cheap)).toEqual(["scan_004", "scan_003"]);
  });

  it("routes symmetrically over undirected edges", () => {
    expect(shortestRoute("scan_003", "scan_000", edges)).toEqual([
      "scan_002",
      "scan_001",
      "scan_000",
    ]);
  });

  it("returns [] when already standing on the target", () => {
    expect(shortestRoute("scan_001", "scan_001", edges)).toEqual([]);
  });

  it("returns null for unreachable or unknown nodes", () => {
    expect(shortestRoute("scan_000", "scan_005", edges)).toBeNull(); // island
    expect(shortestRoute("scan_000", "ghost", edges)).toBeNull();
    expect(shortestRoute("ghost", "scan_000", edges)).toBeNull();
  });

  it("survives degenerate zero-length edges without looping", () => {
    const degenerate = [...edges, edge("scan_001", "scan_002", 0)];
    expect(shortestRoute("scan_000", "scan_003", degenerate)).toEqual([
      "scan_001",
      "scan_002",
      "scan_003",
    ]);
  });

  it("exposes a sane usher cap", () => {
    expect(MAX_USHER_HOPS).toBeGreaterThanOrEqual(6);
    expect(MAX_USHER_HOPS).toBeLessThanOrEqual(20);
  });
});

// The Usher's decision when a room is picked in the Rooms panel. Its steps are
// fed to the hop machine one at a time once the walk is at rest, and the hop
// machine refuses a step that does not neighbour where the visitor stands, so
// every plan is checked by walking it the way the hop machine would.

const AT_REST: Omit<UsherPick, "fromId" | "toId"> = {
  landingId: null,
  ridePending: false,
  reducedMotion: false,
};

function neighbours(a: string, b: string): boolean {
  return edges.some((each) => (each.a === a && each.b === b) || (each.a === b && each.b === a));
}

/**
 * Where the visitor ends up: the glide in flight lands, then each step is
 * taken if it neighbours where they stand and refused if not, as useTwinWalk's
 * hopTo does; a teleport arrives at the pick.
 */
function arrival(pick: UsherPick): string {
  const plan = planUsherRide(pick, edges);
  if (plan.kind === "teleport") return pick.toId;
  let at = pick.landingId ?? pick.fromId;
  for (const step of plan.steps) {
    if (step !== at && neighbours(at, step)) at = step;
  }
  return at;
}

describe("planUsherRide", () => {
  it("glides the corridor from where the visitor stands, at rest", () => {
    const pick: UsherPick = { ...AT_REST, fromId: "scan_000", toId: "scan_003" };
    expect(planUsherRide(pick, edges)).toEqual({
      kind: "glide",
      steps: ["scan_001", "scan_002", "scan_003"],
    });
    expect(arrival(pick)).toBe("scan_003");
  });

  it("takes the visitor to a room picked while a glide is in flight, riding on from where it lands", () => {
    // Gliding from 001 to 002; the room picked is back at 000. Worked out from
    // the viewpoint being left, the ride was the single step 001 → 000, which
    // the hop machine refused once the glide had landed at 002.
    const pick: UsherPick = { ...AT_REST, fromId: "scan_001", landingId: "scan_002", toId: "scan_000" };
    expect(planUsherRide(pick, edges)).toEqual({ kind: "glide", steps: ["scan_001", "scan_000"] });
    expect(arrival(pick)).toBe("scan_000");
  });

  it("arrives wherever a pick made mid-glide is, across the whole hall", () => {
    const ids = ["scan_000", "scan_001", "scan_002", "scan_003", "scan_004"];
    for (const fromId of ids) {
      for (const landingId of ids) {
        if (landingId === fromId || !neighbours(fromId, landingId)) continue;
        for (const toId of ids) {
          const pick: UsherPick = { ...AT_REST, fromId, landingId, toId };
          expect([fromId, landingId, toId, arrival(pick)]).toEqual([fromId, landingId, toId, toId]);
        }
      }
    }
  });

  it("adds nothing when the room picked is where the glide in flight is going", () => {
    const pick: UsherPick = { ...AT_REST, fromId: "scan_001", landingId: "scan_002", toId: "scan_002" };
    expect(planUsherRide(pick, edges)).toEqual({ kind: "glide", steps: [] });
  });

  it("arrives at once on a second pick mid-ride, as before", () => {
    const pick: UsherPick = { ...AT_REST, fromId: "scan_000", landingId: "scan_001", ridePending: true, toId: "scan_003" };
    expect(planUsherRide(pick, edges)).toEqual({ kind: "teleport" });
  });

  it("arrives at once for a visitor who asks for reduced motion, as before", () => {
    const pick: UsherPick = { ...AT_REST, fromId: "scan_000", toId: "scan_003", reducedMotion: true };
    expect(planUsherRide(pick, edges)).toEqual({ kind: "teleport" });
  });

  it("arrives at once where no route reaches, or the route is longer than the Usher's cap, as before", () => {
    expect(planUsherRide({ ...AT_REST, fromId: "scan_000", toId: "scan_005" }, edges)).toEqual({ kind: "teleport" });
    const long: TwinNavEdge[] = Array.from({ length: MAX_USHER_HOPS + 1 }, (_, index) =>
      edge(`scan_${String(100 + index)}`, `scan_${String(101 + index)}`, 1),
    );
    expect(
      planUsherRide({ ...AT_REST, fromId: "scan_100", toId: `scan_${String(101 + MAX_USHER_HOPS)}` }, long),
    ).toEqual({ kind: "teleport" });
  });
});
