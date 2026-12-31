import { describe, expect, it } from "vitest";

// -----------------------------------------------------------------------------
// constellation-depth — the falloff maths and the depth policy, tested directly.
//
// This is the half of the constellation that decides how loudly each mark
// speaks. It is pure arithmetic on purpose: the alternative is a curve tuned by
// eye inside a component nobody can run in CI, which is exactly how a mark 25 m
// away across the hall ends up shouting as loudly as the one at your feet.
//
// The realistic inputs below are MEASURED, not invented. On 2026-08-05 the
// flagship bundle at packages/web/public/twin/trades-hall (149 poses,
// mesh/dollhouse.glb — 144 primitives, 330,200 triangles, 419,218 vertices) was
// walked offline in node: from scan_028 the 83 same-storey marks lie at 2.55 m
// (nearest), 12.18 m (median) and 25.10 m (farthest), seen at sines of
// elevation 0.547, 0.121 and 0.056 respectively. Those are the numbers the
// curve has to behave well across, so those are the numbers the tests use.
// -----------------------------------------------------------------------------

const {
  CONSTELLATION_FALLOFF,
  CONSTELLATION_HALO_MATERIAL,
  CONSTELLATION_RENDER_ORDER,
  CONSTELLATION_REWEIGHT_EPSILON_M,
  CONSTELLATION_WEIGHTED_MATERIAL,
  constellationDistanceWeight,
  constellationGrazeWeight,
  constellationNeedsReweight,
  constellationVertexWeight,
  makeConstellationWeightBuffer,
  writeConstellationWeights,
} = await import("../constellation-depth.js");

/** The walk's eye: the camera sits on the scan pose, 1.53 m up at scan_028. */
const EYE: readonly [number, number, number] = [0, 1.53, 0];
/** The tripod subtraction FloorConstellation applies (NavMarkers' datum + 15 mm). */
const MARK_DROP_M = 1.365;

/** A mark `horizontalM` away on the same floor plane as the standing node. */
function markAt(horizontalM: number): [number, number, number] {
  return [horizontalM, EYE[1] - MARK_DROP_M, 0];
}

describe("constellationDistanceWeight", () => {
  it("costs nothing inside the near band — the marks at your feet are full strength", () => {
    expect(constellationDistanceWeight(0)).toBe(1);
    expect(constellationDistanceWeight(1)).toBe(1);
    expect(constellationDistanceWeight(CONSTELLATION_FALLOFF.fullM)).toBe(1);
  });

  it("never climbs back up, anywhere on a 0–60 m sweep", () => {
    let previous = Number.POSITIVE_INFINITY;
    for (let d = 0; d <= 60; d += 0.25) {
      const weight = constellationDistanceWeight(d);
      expect(weight).toBeLessThanOrEqual(previous + 1e-12);
      expect(weight).toBeGreaterThanOrEqual(0);
      expect(weight).toBeLessThanOrEqual(1);
      previous = weight;
    }
  });

  it("falls strictly through the fade band", () => {
    const { fullM, fadeM } = CONSTELLATION_FALLOFF;
    const step = (fadeM - fullM) / 12;
    let previous = constellationDistanceWeight(fullM);
    for (let d = fullM + step; d < fadeM; d += step) {
      const weight = constellationDistanceWeight(d);
      expect(weight).toBeLessThan(previous);
      previous = weight;
    }
  });

  it("bottoms out at the far weight and stays there — a far mark is quiet, never absent", () => {
    const { fadeM, farWeight } = CONSTELLATION_FALLOFF;
    expect(farWeight).toBeGreaterThan(0);
    expect(constellationDistanceWeight(fadeM)).toBeCloseTo(farWeight, 12);
    expect(constellationDistanceWeight(fadeM + 40)).toBeCloseTo(farWeight, 12);
    // A mark dropped at the far end of the longest measured sight line (25.10 m
    // from scan_028) is still drawn — omitting it would be a lie about where
    // the walk can go.
    expect(constellationDistanceWeight(25.1)).toBeGreaterThan(0);
  });
});

describe("constellationGrazeWeight", () => {
  it("is full strength looking straight down at the mark underfoot", () => {
    expect(constellationGrazeWeight(1.365, 1.365)).toBe(1);
  });

  it("bottoms out at the graze floor when the sight line lies in the floor plane", () => {
    expect(constellationGrazeWeight(0, 12)).toBeCloseTo(CONSTELLATION_FALLOFF.grazeFloor, 12);
    expect(CONSTELLATION_FALLOFF.grazeFloor).toBeGreaterThan(0);
  });

  it("rises strictly as the sight line lifts out of the floor", () => {
    let previous = constellationGrazeWeight(0, 12);
    for (let rise = 0.5; rise <= 12; rise += 0.5) {
      const weight = constellationGrazeWeight(rise, 12);
      expect(weight).toBeGreaterThan(previous);
      previous = weight;
    }
  });

  it("does not care which side of the floor plane the eye is on", () => {
    expect(constellationGrazeWeight(-1.2, 6)).toBeCloseTo(constellationGrazeWeight(1.2, 6), 12);
  });

  it("stays inside 0–1 for impossible geometry rather than exploding", () => {
    // rise > distance cannot happen for a real sight line, but a degenerate
    // pose or a zero-length ray must not hand a NaN to a GPU buffer.
    expect(constellationGrazeWeight(50, 1)).toBe(1);
    expect(constellationGrazeWeight(0, 0)).toBe(1);
    expect(constellationGrazeWeight(-3, 0)).toBe(1);
  });
});

describe("constellationVertexWeight", () => {
  it("never fades the mark the visitor is standing on", () => {
    expect(constellationVertexWeight([0, 1.5, 10], [0, 0, 10])).toBe(1);
    expect(constellationVertexWeight(EYE, markAt(0))).toBe(1);
  });

  it("returns full strength when the eye is exactly on the mark — no divide by zero", () => {
    const weight = constellationVertexWeight(EYE, [EYE[0], EYE[1], EYE[2]]);
    expect(Number.isNaN(weight)).toBe(false);
    expect(weight).toBe(1);
  });

  it("goes by the height of the eye above the mark, wherever the floor lies", () => {
    // 12 and 4 across the floor, 3 down: 13 apart.
    expect(constellationVertexWeight([1, 4.5, 2], [13, 1.5, 6])).toBeCloseTo(constellationDistanceWeight(13) * constellationGrazeWeight(3, 13), 12);
  });

  it("quietens monotonically all the way across the building", () => {
    let previous = constellationVertexWeight(EYE, markAt(0));
    for (let horizontal = 0.5; horizontal <= 40; horizontal += 0.5) {
      const weight = constellationVertexWeight(EYE, markAt(horizontal));
      expect(weight).toBeLessThan(previous);
      previous = weight;
    }
  });

  it("stays inside 0–1 across a grid of real and pathological positions", () => {
    for (let horizontal = 0; horizontal <= 60; horizontal += 1.5) {
      for (let height = -8; height <= 8; height += 1) {
        const weight = constellationVertexWeight(EYE, [horizontal, height, -horizontal]);
        expect(weight).toBeGreaterThanOrEqual(0);
        expect(weight).toBeLessThanOrEqual(1);
      }
    }
  });

  it("makes the far end of the capture materially quieter than the mark underfoot", () => {
    // The brief's actual requirement, in numbers: at 25.10 m — the longest
    // same-storey sight line measured from scan_028 — the mark must not shout,
    // but it must still be there.
    const underfoot = constellationVertexWeight(EYE, markAt(0));
    const acrossTheRoom = constellationVertexWeight(EYE, markAt(25.1));
    expect(acrossTheRoom).toBeLessThan(underfoot / 4);
    expect(acrossTheRoom).toBeGreaterThan(0.05);
  });
});

describe("writeConstellationWeights", () => {
  it("writes one opaque-white RGBA per vertex, carrying the weight in alpha", () => {
    // None of them underfoot: a mark that is never written keeps the full weight its buffer was made with.
    const positions = new Float32Array([25.1, 2.55, 12.18, 6, 18.4].flatMap((horizontal) => markAt(horizontal)));
    const out = makeConstellationWeightBuffer(5);

    writeConstellationWeights(positions, EYE, out);

    expect(out).toHaveLength(20);
    for (let vertex = 0; vertex < 5; vertex += 1) {
      // RGB stays white: the tint is the material's, so the vertex buffer can
      // only ever quieten a mark, never recolour one.
      expect(out[vertex * 4]).toBe(1);
      expect(out[vertex * 4 + 1]).toBe(1);
      expect(out[vertex * 4 + 2]).toBe(1);
    }
    expect(out[3]).toBeCloseTo(constellationVertexWeight(EYE, markAt(25.1)), 6);
    expect(out[7]).toBeCloseTo(constellationVertexWeight(EYE, markAt(2.55)), 6);
    expect(out[11]).toBeCloseTo(constellationVertexWeight(EYE, markAt(12.18)), 6);
    expect(out[15]).toBeCloseTo(constellationVertexWeight(EYE, markAt(6)), 6);
    expect(out[19]).toBeCloseTo(constellationVertexWeight(EYE, markAt(18.4)), 6);
  });

  it("handles an empty plan without touching anything", () => {
    const out = makeConstellationWeightBuffer(0);
    writeConstellationWeights(new Float32Array(0), EYE, out);
    expect(out).toHaveLength(0);
  });

  it("allocates four components per vertex, pre-filled opaque", () => {
    const buffer = makeConstellationWeightBuffer(2);
    expect(buffer).toHaveLength(8);
    expect(Array.from(buffer)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
  });
});

describe("constellationNeedsReweight", () => {
  it("always writes on the first frame — an unwritten buffer is full brightness", () => {
    expect(constellationNeedsReweight(null, EYE)).toBe(true);
  });

  it("ignores sub-centimetre camera jitter", () => {
    expect(constellationNeedsReweight(EYE, [EYE[0], EYE[1], EYE[2]])).toBe(false);
    const nudge = CONSTELLATION_REWEIGHT_EPSILON_M / 4;
    expect(constellationNeedsReweight(EYE, [EYE[0] + nudge, EYE[1], EYE[2]])).toBe(false);
  });

  it("rewrites once the eye has actually travelled, on any axis", () => {
    const step = CONSTELLATION_REWEIGHT_EPSILON_M * 2;
    expect(constellationNeedsReweight(EYE, [EYE[0] + step, EYE[1], EYE[2]])).toBe(true);
    expect(constellationNeedsReweight(EYE, [EYE[0], EYE[1] + step, EYE[2]])).toBe(true);
    expect(constellationNeedsReweight(EYE, [EYE[0], EYE[1], EYE[2] + step])).toBe(true);
  });

  it("keeps the threshold well under a single walk step", () => {
    expect(CONSTELLATION_REWEIGHT_EPSILON_M).toBeGreaterThan(0);
    expect(CONSTELLATION_REWEIGHT_EPSILON_M).toBeLessThan(0.1);
  });
});

describe("the depth policy", () => {
  it("queues the graph after both of the panorama's spheres", () => {
    // PanoStage draws the resting sphere at renderOrder 0 and the arriving one
    // at 1, both transparent with depthWrite off: they paint over a graph drawn before.
    expect(CONSTELLATION_RENDER_ORDER).toBeGreaterThan(1);
  });
});

describe("the material flags", () => {
  it("turns vertex colours on for the weighted layers — the whole falloff hangs on it", () => {
    // three compiles USE_COLOR_ALPHA only when the material asks for vertex
    // colours AND the attribute has four components. Drop either and the
    // per-vertex weights vanish without an error: every mark draws full weight
    // and the fade silently does not exist.
    expect(CONSTELLATION_WEIGHTED_MATERIAL.vertexColors).toBe(true);
    expect(CONSTELLATION_WEIGHTED_MATERIAL.transparent).toBe(true);
  });

  it("depth-tests the graph but never lets it write depth", () => {
    // NOT writing is what keeps the graph from
    // punching a hole in the nav rings, which are the affordance and outrank it.
    expect(CONSTELLATION_WEIGHTED_MATERIAL.depthTest).toBe(true);
    expect(CONSTELLATION_WEIGHTED_MATERIAL.depthWrite).toBe(false);
    expect(CONSTELLATION_HALO_MATERIAL.depthTest).toBe(true);
    expect(CONSTELLATION_HALO_MATERIAL.depthWrite).toBe(false);
  });

  it("keeps vertex colours OFF the halo, which has no colour attribute", () => {
    // A material that declares USE_COLOR over a geometry with no colour
    // attribute reads the disabled attrib's default — black — and the halo
    // would render as three dark rings on the floor rather than gold ones.
    expect("vertexColors" in CONSTELLATION_HALO_MATERIAL).toBe(false);
  });
});
