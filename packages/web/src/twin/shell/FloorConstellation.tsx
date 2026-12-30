import { useEffect, useMemo, useRef, type ReactElement } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
} from "three";
import type { TwinNavEdge, TwinScanNode } from "@omnitwin/types";
import { e57PointToThree } from "../twin-basis.js";
import { NAV_MARKER_FLOOR_DROP_M } from "../NavMarkers.js";
import {
  CONSTELLATION_HALO_MATERIAL,
  CONSTELLATION_RENDER_ORDER,
  CONSTELLATION_WEIGHTED_MATERIAL,
  constellationNeedsReweight,
  makeConstellationWeightBuffer,
  writeConstellationWeights,
} from "./constellation-depth.js";

// -----------------------------------------------------------------------------
// FloorConstellation — the nav graph, drawn on the ground the visitor is
// standing on.
//
// The design mockup asked for "glowing rings and a node graph lying on the
// floor". This is that, made honest: every line is a real edge of
// manifest.edges — a corridor the walk can actually traverse — and every mark
// is a real scan pose. Nothing here is decorative graph-shaped noise; if the
// forge drops an edge, the line disappears with it.
//
// THREE THINGS THAT ARE EASY TO GET WRONG, AND WHY THEY ARE DONE THIS WAY:
//
// 1. Height. Node poses are the SCANNER's position — a tripod head roughly
//    1.5 m above the boards. Drawing the graph at pose height would hang it at
//    eye level like a washing line. Every position therefore drops by
//    CONSTELLATION_FLOOR_DROP_M, which is derived from NavMarkers' floor datum
//    rather than re-guessed: NAV_MARKER_FLOOR_DROP_M is the only floor truth
//    the bundle has (there is no floor plane in the manifest and no mesh
//    raycast anywhere in the twin), so a second, disagreeing constant would
//    show up as two misaligned floors in the same frame. The drop is applied
//    PER NODE, so a multi-storey bundle needs no special case — and node.floor
//    is a storey BUCKET, never a height, so it is used for filtering only.
//
// 2. Basis. Positions go through e57PointToThree — the capture frame is Z-up
//    and three is Y-up ([x, z, −y]), and the sign flip on the E57 y axis is
//    what puts the graph on the floor with the correct handedness. Get it
//    wrong and the constellation is a mirror of the room the visitor is in.
//    The marks live in raw three space, deliberately OUTSIDE any group
//    carrying E57_TO_THREE_QUAT: pose-frame geometry never rides the mesh's
//    rotated group (the contract DollhouseStage pins).
//
// 3. Frames. The canvas is frameloop="demand". A continuously animating
//    overlay would either freeze (no invalidate) or pin the GPU at 60 fps for
//    the whole visit (unconditional invalidate), and neither is acceptable for
//    chrome that is on screen the entire walk. So the constellation still does
//    not animate: nothing here moves on its own. The per-vertex weights change
//    only when the EYE moves, which is the visitor moving, and they are
//    rewritten inside the frame that movement already caused — no invalidate of
//    its own, no timer, no spring. That is also why there is still no
//    prefers-reduced-motion branch: a view-dependent shade is not motion any
//    more than a specular highlight is, and there is nothing here to reduce.
//
// 4. Depth. In walk mode NOTHING writes depth (PanoStage's sphere has
//    depthWrite off; ParallaxStage's mesh is mounted only mid-hop, which is
//    exactly when this component is unmounted), so the `depthTest` this
//    component has always carried has nothing to lose to and every mark in the
//    building draws through every wall. Measured: from scan_028, 37 of the 83
//    same-storey marks are behind geometry. The falloff curve lives in
//    constellation-depth.
//
// Draw cost is a handful of calls regardless of node count: one lineSegments
// for every edge, one points for every mark, three rings for the halo.
// Geometry is built once per
// input change in useMemo and disposed on unmount — R3F only auto-disposes what
// it created from a JSX intrinsic, and these buffers are handed in as props.
// renderOrder is set on each drawn object and never on a group: three does not
// propagate it, so a group carrying one is a comment that looks like code.
// -----------------------------------------------------------------------------

/**
 * Metres below a scan pose the constellation lies — fifteen millimetres under
 * the nav rings' plane so the rings always read on top of the graph they sit
 * in. The rings are the affordance; the graph is the map behind them.
 */
export const CONSTELLATION_FLOOR_DROP_M = NAV_MARKER_FLOOR_DROP_M + 0.015;

/**
 * Edge and mark colour — deliberately NOT NAV_MARKER_COLOR.
 *
 * The constellation is a map; the nav rings are an affordance. A mark is drawn
 * for every node on the storey, while NavMarkers renders a clickable ring only
 * for the two or three immediate neighbours — so sharing the rings' flame gold
 * would scatter dozens of inert look-alikes across the floor of a 149-node
 * capture, none of them with a hit target or a cursor. That is a dead button
 * arrived at through colour rather than through markup, and it costs the real
 * rings their meaning. This is the same gold walked well down in value: still
 * unmistakably the house palette, never mistakable for something to press.
 */
export const CONSTELLATION_COLOR = "#8a7346";
/** Halo colour — the brighter --gold-2, so "you are here" outranks the graph. */
export const CONSTELLATION_HALO_COLOR = "#f0c66b";

/** Resting opacities. */
export const CONSTELLATION_EDGE_OPACITY = 0.3;
export const CONSTELLATION_MARK_OPACITY = 0.55;

/**
 * Mark size in metres. Points billboard toward the camera, which is a feature
 * here rather than a compromise: a flat 7 cm disc lying on the boards is
 * invisible at grazing eye-height angles, whereas a billboarded mark stays
 * legible all the way down a 21 m hall. Size attenuation keeps distance honest.
 */
export const CONSTELLATION_MARK_SIZE_M = 0.075;

/**
 * The "you are here" ground halo — concentric rings on the current node,
 * fading outward. The innermost sits clear of NAV_MARKER_OUTER_RADIUS (0.45 m)
 * so the halo never collides with the ring the visitor is standing in.
 */
export const CONSTELLATION_HALO_RINGS: readonly {
  readonly innerM: number;
  readonly outerM: number;
  readonly opacity: number;
}[] = [
  { innerM: 0.62, outerM: 0.655, opacity: 0.5 },
  { innerM: 1.18, outerM: 1.205, opacity: 0.3 },
  { innerM: 1.95, outerM: 1.97, opacity: 0.16 },
];

/** Ring tessellation — 96 segments stays smooth at a ~2 m radius. */
const HALO_RING_SEGMENTS = 96;

/*
 * The graph's renderOrder must be ABOVE the panorama's, not below it.
 *
 * The instinct is to sit at -1 so the graph reads as the layer underneath the
 * nav rings. That renders it invisible. PanoStage's sphere is BackSide,
 * `transparent: true` and `depthWrite: false` at renderOrder 0, and it wraps
 * the camera — so it covers the whole frame. three sorts the transparent pass
 * by renderOrder ASCENDING, so anything at -1 is drawn first and the pano then
 * paints straight over it; having set depthWrite:false, the graph leaves no
 * depth behind to defend itself. It was being drawn and erased every frame.
 *
 * The nav rings get away with renderOrder 0 only because they share the pano's
 * bucket and win on distance. The graph sits above the pano; the number is
 * in constellation-depth.ts. The cost: a mark coinciding with
 * a nav ring paints over it, which is fine, since a 7.5 cm dim mark inside a
 * 45 cm bright ring is not a legibility problem, whereas an invisible layer is.
 */

/** One scan pose, resolved to its position on the floor in three space. */
export interface ConstellationPoint {
  readonly id: string;
  readonly position: readonly [number, number, number];
}

/** One walkable edge, resolved to both of its floor endpoints. */
export interface ConstellationSegment {
  readonly a: string;
  readonly b: string;
  readonly from: readonly [number, number, number];
  readonly to: readonly [number, number, number];
}

/** Everything the constellation draws, computed without touching three. */
export interface FloorConstellationPlan {
  /** The storey being drawn; null when the current node is unknown. */
  readonly floor: number | null;
  readonly points: readonly ConstellationPoint[];
  readonly segments: readonly ConstellationSegment[];
  readonly current: ConstellationPoint | null;
}

const EMPTY_PLAN: FloorConstellationPlan = {
  floor: null,
  points: [],
  segments: [],
  current: null,
};

/**
 * A node's position on the floor beneath it, in three space. The pose is the
 * scanner's own height, so this is the only place the tripod is subtracted.
 */
export function nodeFloorPosition(node: TwinScanNode): [number, number, number] {
  const pose = e57PointToThree(node.pose.t);
  return [pose[0], pose[1] - CONSTELLATION_FLOOR_DROP_M, pose[2]];
}

/**
 * Resolve the manifest's nav graph into drawable floor geometry for the storey
 * the visitor is on.
 *
 * Deliberate omissions, each of which is a real condition in shipped bundles:
 * nodes on another storey are dropped (and their edges with them — a stair
 * edge would otherwise be drawn as a line straight through a floor slab), an
 * edge naming a node absent from `nodes` is skipped rather than throwing, a
 * self-edge is skipped, and a pair listed twice — or once in each direction —
 * is drawn once. An unknown `currentId` yields an empty plan: without a
 * current node there is no storey to choose, and guessing one is exactly the
 * kind of invention this viewer does not do.
 */
export function planFloorConstellation(
  nodes: readonly TwinScanNode[],
  edges: readonly TwinNavEdge[],
  currentId: string,
): FloorConstellationPlan {
  const currentNode = nodes.find((node) => node.id === currentId);
  if (currentNode === undefined) {
    return EMPTY_PLAN;
  }

  const floor = currentNode.floor;
  const onFloor = new Map<string, ConstellationPoint>();
  for (const node of nodes) {
    if (node.floor === floor) {
      onFloor.set(node.id, { id: node.id, position: nodeFloorPosition(node) });
    }
  }

  const segments: ConstellationSegment[] = [];
  const drawn = new Set<string>();
  for (const edge of edges) {
    const from = onFloor.get(edge.a);
    const to = onFloor.get(edge.b);
    if (from === undefined || to === undefined || from.id === to.id) {
      continue;
    }
    const key = from.id < to.id ? `${from.id}|${to.id}` : `${to.id}|${from.id}`;
    if (drawn.has(key)) {
      continue;
    }
    drawn.add(key);
    segments.push({ a: from.id, b: to.id, from: from.position, to: to.position });
  }

  return {
    floor,
    points: [...onFloor.values()],
    segments,
    current: onFloor.get(currentId) ?? null,
  };
}

/** Flat [x,y,z, x,y,z, …] pairs — two vertices per segment, for LineSegments. */
export function constellationLinePositions(
  segments: readonly ConstellationSegment[],
): Float32Array {
  const positions = new Float32Array(segments.length * 6);
  let cursor = 0;
  for (const segment of segments) {
    positions[cursor] = segment.from[0];
    positions[cursor + 1] = segment.from[1];
    positions[cursor + 2] = segment.from[2];
    positions[cursor + 3] = segment.to[0];
    positions[cursor + 4] = segment.to[1];
    positions[cursor + 5] = segment.to[2];
    cursor += 6;
  }
  return positions;
}

/** Flat [x,y,z, …] — one vertex per mark, for Points. */
export function constellationMarkPositions(
  points: readonly ConstellationPoint[],
): Float32Array {
  const positions = new Float32Array(points.length * 3);
  let cursor = 0;
  for (const point of points) {
    positions[cursor] = point.position[0];
    positions[cursor + 1] = point.position[1];
    positions[cursor + 2] = point.position[2];
    cursor += 3;
  }
  return positions;
}

/**
 * One layer's per-vertex falloff weights.
 *
 * The backing array is kept alongside its attribute deliberately. Reaching for
 * `attribute.array` instead means casting a TypedArray union back to
 * Float32Array on every frame — a cast that would be correct today and silently
 * wrong the day anyone switches the buffer's precision.
 */
export interface ConstellationWeights {
  readonly attribute: BufferAttribute;
  readonly data: Float32Array;
}

export interface ConstellationGeometries {
  readonly lines: BufferGeometry;
  readonly marks: BufferGeometry;
  /** Kept so the eye-moved rewrite never has to rebuild the plan to ask where
   *  a vertex is — the positions it needs are the ones already uploaded. */
  readonly linePositions: Float32Array;
  readonly markPositions: Float32Array;
  readonly lineWeights: ConstellationWeights;
  readonly markWeights: ConstellationWeights;
}

/**
 * A four-component vertex-colour attribute, opaque, ready to be rewritten.
 *
 * `new BufferAttribute(data, 4)` and NOT `new Float32BufferAttribute(data, 4)`,
 * which is not a spelling preference: the typed subclass runs
 * `new Float32Array(array)` on its argument, so it holds a COPY. Built that way
 * the weights would be written to an array the GPU never sees — the marks would
 * sit at their opaque starting values forever, and no error would be raised.
 * Caught by the test that asserts `attribute.array` IS `data`.
 */
function weightAttribute(vertexCount: number): ConstellationWeights {
  const data = makeConstellationWeightBuffer(vertexCount);
  const attribute = new BufferAttribute(data, 4);
  // Rewritten whenever the eye moves — rarely, but never once.
  attribute.setUsage(DynamicDrawUsage);
  return { attribute, data };
}

/**
 * Build both buffers for a plan. Imperatively constructed, therefore
 * imperatively disposed — see disposeConstellationGeometries.
 *
 * Each layer gets a position attribute and a four-component colour attribute.
 * The colours start opaque white and carry only alpha thereafter: the tint
 * belongs to the material, so a weight can quieten a mark but can never
 * recolour one into something that looks like a different kind of thing.
 */
export function buildConstellationGeometries(
  plan: FloorConstellationPlan,
): ConstellationGeometries {
  const linePositions = constellationLinePositions(plan.segments);
  const lineWeights = weightAttribute(plan.segments.length * 2);
  const lines = new BufferGeometry();
  lines.setAttribute("position", new BufferAttribute(linePositions, 3));
  lines.setAttribute("color", lineWeights.attribute);

  const markPositions = constellationMarkPositions(plan.points);
  const markWeights = weightAttribute(plan.points.length);
  const marks = new BufferGeometry();
  marks.setAttribute("position", new BufferAttribute(markPositions, 3));
  marks.setAttribute("color", markWeights.attribute);

  return { lines, marks, linePositions, markPositions, lineWeights, markWeights };
}

export function disposeConstellationGeometries(geometries: ConstellationGeometries): void {
  geometries.lines.dispose();
  geometries.marks.dispose();
}

export interface FloorConstellationProps {
  readonly nodes: readonly TwinScanNode[];
  readonly edges: readonly TwinNavEdge[];
  /** The node underfoot — picks the storey and carries the halo. */
  readonly currentId: string;
}

export function FloorConstellation({
  nodes,
  edges,
  currentId,
}: FloorConstellationProps): ReactElement | null {
  const invalidate = useThree((state) => state.invalidate);

  const plan = useMemo(
    () => planFloorConstellation(nodes, edges, currentId),
    [nodes, edges, currentId],
  );
  const geometries = useMemo(() => buildConstellationGeometries(plan), [plan]);
  useEffect(
    () => () => {
      disposeConstellationGeometries(geometries);
    },
    [geometries],
  );

  // The eye the weights were last written for, and a scratch tuple to test the
  // current one against. Separate on purpose: the scratch is mutated every
  // frame and allocates nothing, while the committed eye is only ever a fresh
  // copy — sharing one array would compare the camera against itself and the
  // weights would never be rewritten again.
  const writtenEyeRef = useRef<[number, number, number] | null>(null);
  const eyeRef = useRef<[number, number, number]>([0, 0, 0]);
  useEffect(() => {
    // A rebuilt buffer is opaque white; the next frame must rewrite it whether
    // or not the visitor has moved since.
    writtenEyeRef.current = null;
    invalidate();
  }, [invalidate, geometries]);

  useFrame(({ camera }) => {
    const eye = eyeRef.current;
    eye[0] = camera.position.x;
    eye[1] = camera.position.y;
    eye[2] = camera.position.z;
    if (!constellationNeedsReweight(writtenEyeRef.current, eye)) {
      return;
    }
    // No invalidate() here, and that is the point: this runs inside a frame the
    // camera's own movement already asked for, before the draw. Requesting
    // another would pin demand mode at 60 fps for the whole visit.
    writtenEyeRef.current = [eye[0], eye[1], eye[2]];
    writeConstellationWeights(geometries.markPositions, eye, geometries.markWeights.data);
    geometries.markWeights.attribute.needsUpdate = true;
    writeConstellationWeights(geometries.linePositions, eye, geometries.lineWeights.data);
    geometries.lineWeights.attribute.needsUpdate = true;
  });

  const current = plan.current;
  if (current === null) {
    return null;
  }

  return (
    <>
      {plan.segments.length > 0 && (
        <lineSegments
          name="twin-constellation-edges"
          geometry={geometries.lines}
          renderOrder={CONSTELLATION_RENDER_ORDER}
        >
          <lineBasicMaterial
            {...CONSTELLATION_WEIGHTED_MATERIAL}
            color={CONSTELLATION_COLOR}
            opacity={CONSTELLATION_EDGE_OPACITY}
          />
        </lineSegments>
      )}
      <points
        name="twin-constellation-marks"
        geometry={geometries.marks}
        renderOrder={CONSTELLATION_RENDER_ORDER}
      >
        <pointsMaterial
          {...CONSTELLATION_WEIGHTED_MATERIAL}
          color={CONSTELLATION_COLOR}
          size={CONSTELLATION_MARK_SIZE_M}
          sizeAttenuation
          opacity={CONSTELLATION_MARK_OPACITY}
        />
      </points>
      {/* "You are here" — concentric ground rings on the standing node. */}
      <group
        name="twin-constellation-halo"
        position={[current.position[0], current.position[1], current.position[2]]}
      >
        {CONSTELLATION_HALO_RINGS.map((ring) => (
          <mesh
            key={ring.innerM}
            rotation={[-Math.PI / 2, 0, 0]}
            renderOrder={CONSTELLATION_RENDER_ORDER}
          >
            <ringGeometry args={[ring.innerM, ring.outerM, HALO_RING_SEGMENTS]} />
            <meshBasicMaterial
              {...CONSTELLATION_HALO_MATERIAL}
              color={CONSTELLATION_HALO_COLOR}
              opacity={ring.opacity}
            />
          </mesh>
        ))}
      </group>
    </>
  );
}
