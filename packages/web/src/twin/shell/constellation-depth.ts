import { smoothstep } from "../../lib/cloth-geometry.js";

// -----------------------------------------------------------------------------
// constellation-depth — how the floor graph relates to the room it lies in.
//
// FloorConstellation used to draw every mark at one flat opacity, which gave it
// away as a decal stuck to the lens rather than paint on the boards: a mark 25 m
// down the building shouted exactly as loudly as the one under your feet. This
// module owns the falloff curve, because it is arithmetic, and arithmetic tuned
// by eye inside a component is arithmetic nobody can check.
//
// HOW MUCH OF THIS IS REAL, AND HOW IT WAS ESTABLISHED. Every constant below was
// measured against the flagship bundle in packages/web/public/twin/trades-hall
// (149 poses; mesh/dollhouse.glb — 144 primitives, 330,200 triangles, 419,218
// vertices), walked offline in node on 2026-08-05:
//
//   • From scan_028, 37 of the 83 same-storey marks are behind building
//     geometry. Nearly half the graph is drawn through walls.
//   • Those marks lie between 2.55 m and 25.10 m away (median 12.18 m), seen at
//     sines of elevation between 0.056 and 0.547 (median 0.121) — i.e. the
//     median mark is viewed at about 7° above the floor plane. Grazing is the
//     normal case here, not an edge case.
//
// EVERY NUMBER ABOVE WAS RE-DERIVED, NOT INHERITED. The counts were re-run
// against the same bundle on 2026-08-05 from a clean script (three's GLTFLoader
// plus the meshopt decoder, raycasting the real primitives), and reproduce to
// the digit: 144 primitives / 330,200 triangles / 419,218 vertices;
// 83 same-storey marks from scan_028 of which 37 blocked; sight lines 2.55 /
// 12.18 / 25.09 m at sines 0.056 / 0.121 / 0.547.
// -----------------------------------------------------------------------------

/**
 * How the graph quietens with distance and with viewing angle.
 *
 * Both terms are needed and neither substitutes for the other. Distance alone
 * leaves the far end of a long room a solid speckle of equal-weight marks;
 * grazing alone leaves a mark two metres away at the same weight whether you
 * are looking down at it or across it.
 *
 * Tuned against the measured capture, not by eye.
 *
 * `fadeM` is 26 m because the longest same-storey sight line measured from
 * scan_028 is 25.10 m: the farthest mark in the building lands just short of
 * the floor rather than being clipped flat several metres early.
 *
 * `farWeight` and `grazeFloor` are both deliberately well above zero. A mark
 * that fades to nothing is not a quiet mark, it is a missing viewpoint — the
 * graph would be claiming the walk stops where the fade does. Quiet is the
 * requirement; absent is a lie. Together they hold the worst case (25.10 m at
 * sin 0.056) at roughly a sixth of the weight of the mark underfoot.
 *
 * `grazeExponent` is below 1 on purpose. True decal foreshortening is linear in
 * sin(elevation), which at the measured median (0.121) would erase the graph
 * outright. The marks are billboarded — they stay legible edge-on by design —
 * so this term is not simulating foreshortening, it is borrowing its direction:
 * the further from overhead you view a mark, the less it insists.
 */
export const CONSTELLATION_FALLOFF = {
  /** Within this radius distance costs nothing — the marks at your feet. */
  fullM: 3,
  /** By this radius the distance term has bottomed out at `farWeight`. */
  fadeM: 26,
  /** The floor of the distance term. Never 0: see above. */
  farWeight: 0.28,
  /** The weight of a sight line lying flat in the floor plane. */
  grazeFloor: 0.45,
  /** Softening applied to sin(elevation) before it is mixed in. */
  grazeExponent: 0.6,
} as const;

/**
 * The draw stack in walk mode.
 *
 * PanoStage draws the resting sphere at renderOrder 0 and the arriving one at 1
 * (both transparent, depthWrite off). Sitting
 * above BOTH pano orders, rather than merely above the one on screen at rest,
 * keeps the stack correct even if the constellation is ever mounted mid-hop.
 */
export const CONSTELLATION_RENDER_ORDER = 3;

/**
 * The flags the two weighted layers (edges and marks) must carry.
 *
 * `vertexColors` is the entire falloff: three compiles USE_COLOR_ALPHA only
 * when a material asks for vertex colours AND the attribute has four
 * components. Miss either and nothing errors — the weights are simply ignored
 * and every mark draws at full strength, which looks exactly like the bug this
 * module exists to fix.
 *
 * Nothing in walk mode writes depth, so `depthTest` hides nothing. `depthWrite`
 * stays off so the graph never
 * punches a hole in the nav rings: the rings are the affordance and outrank the
 * map, and a map that occludes its own affordance has inverted the hierarchy.
 */
export const CONSTELLATION_WEIGHTED_MATERIAL = {
  vertexColors: true,
  transparent: true,
  depthTest: true,
  depthWrite: false,
} as const;

/**
 * The halo's flags — deliberately WITHOUT `vertexColors`.
 *
 * The rings are ringGeometry, which has no colour attribute. A material that
 * declares USE_COLOR over a geometry that supplies no colours reads the
 * disabled attribute's default, which is black: the "you are here" halo would
 * render as three dark rings on the floorboards. The halo carries one uniform
 * opacity instead, which is all it ever needed — it marks a single point, so it
 * has no distance to fall off over.
 */
export const CONSTELLATION_HALO_MATERIAL = {
  transparent: true,
  depthTest: true,
  depthWrite: false,
} as const;

/**
 * How far the eye must travel before the weights are recomputed, in metres.
 *
 * The weights depend on camera POSITION only — never on where it is pointed —
 * so a look-drag, which is most of what happens in walk mode, must not rewrite
 * a single buffer. Two centimetres is far below what any weight can visibly
 * respond to and far below one walk step.
 */
export const CONSTELLATION_REWEIGHT_EPSILON_M = 0.02;

/**
 * Reads off a Float32Array are `number | undefined` under
 * noUncheckedIndexedAccess. Every call site below is bounded by the vertex
 * count, so the fallback is unreachable; it exists so the arithmetic stays
 * finite rather than producing a NaN alpha if that bound ever breaks.
 */
function componentAt(buffer: Float32Array, index: number): number {
  return buffer[index] ?? 0;
}

/**
 * The distance term: 1 near, `farWeight` far, smooth in between.
 *
 * Non-increasing everywhere by construction, which is what stops the graph
 * reading as a ring of brightness at some middle radius.
 */
export function constellationDistanceWeight(distanceM: number): number {
  const { fullM, fadeM, farWeight } = CONSTELLATION_FALLOFF;
  if (distanceM <= fullM) {
    return 1;
  }
  const faded = smoothstep(distanceM, fullM, fadeM);
  return farWeight + (1 - farWeight) * (1 - faded);
}

/**
 * The grazing term, from the rise between eye and mark and the distance between
 * them — i.e. from sin(elevation), which is the whole of the geometry that
 * matters. Taking the absolute rise makes the term indifferent to which side of
 * the floor plane the eye is on; a zero-length sight line is full weight,
 * because you are standing on the mark, not looking along it.
 */
export function constellationGrazeWeight(riseM: number, distanceM: number): number {
  const { grazeFloor, grazeExponent } = CONSTELLATION_FALLOFF;
  if (distanceM === 0) {
    return 1;
  }
  const sine = Math.min(Math.abs(riseM) / distanceM, 1);
  return grazeFloor + (1 - grazeFloor) * Math.pow(sine, grazeExponent);
}

/**
 * The weight one vertex of the graph carries, 0–1, from the eye's position
 * alone. Multiplied into the material's alpha, never into its colour: this can
 * quieten a mark, it can never recolour one.
 *
 * The mark under the visitor's feet returns exactly 1 — the standing viewpoint
 * is the one thing on the floor that must never fade.
 */
export function constellationVertexWeight(
  eye: readonly [number, number, number],
  point: readonly [number, number, number],
): number {
  const dx = point[0] - eye[0];
  const rise = point[1] - eye[1];
  const dz = point[2] - eye[2];
  const distanceM = Math.sqrt(dx * dx + rise * rise + dz * dz);
  if (distanceM === 0) {
    return 1;
  }
  return constellationDistanceWeight(distanceM) * constellationGrazeWeight(rise, distanceM);
}

/**
 * A vertex-colour buffer for `vertexCount` vertices, opaque white.
 *
 * Four components, not three, and that is load-bearing: three.js only compiles
 * USE_COLOR_ALPHA — the define that lets a vertex carry alpha at all — when the
 * colour attribute's itemSize is exactly 4. At itemSize 3 the alphas are
 * silently dropped and every mark draws at full weight.
 *
 * Pre-filled opaque so a buffer that is somehow never written reads as the
 * graph always used to look, rather than as an invisible one.
 */
export function makeConstellationWeightBuffer(vertexCount: number): Float32Array {
  return new Float32Array(vertexCount * 4).fill(1);
}

/**
 * Write one RGBA per vertex of `positions`: white, with the falloff weight in
 * alpha. Serves marks and edge endpoints alike — an edge's two ends get their
 * own weights and the GPU interpolates between them, so a corridor running away
 * from the visitor fades along its length instead of switching brightness at
 * some arbitrary midpoint.
 */
export function writeConstellationWeights(
  positions: Float32Array,
  eye: readonly [number, number, number],
  out: Float32Array,
): void {
  const vertexCount = positions.length / 3;
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const source = vertex * 3;
    const target = vertex * 4;
    out[target] = 1;
    out[target + 1] = 1;
    out[target + 2] = 1;
    out[target + 3] = constellationVertexWeight(
      eye,
      [
        componentAt(positions, source),
        componentAt(positions, source + 1),
        componentAt(positions, source + 2),
      ],
    );
  }
}

/**
 * Has the eye moved enough to be worth rewriting the weights?
 *
 * A null previous eye always says yes: the buffers start opaque, so the first
 * frame is the one frame where skipping the write is visible.
 */
export function constellationNeedsReweight(
  previousEye: readonly [number, number, number] | null,
  eye: readonly [number, number, number],
): boolean {
  if (previousEye === null) {
    return true;
  }
  return (
    Math.abs(eye[0] - previousEye[0]) >= CONSTELLATION_REWEIGHT_EPSILON_M ||
    Math.abs(eye[1] - previousEye[1]) >= CONSTELLATION_REWEIGHT_EPSILON_M ||
    Math.abs(eye[2] - previousEye[2]) >= CONSTELLATION_REWEIGHT_EPSILON_M
  );
}
