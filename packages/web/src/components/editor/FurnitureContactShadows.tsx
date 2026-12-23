// ---------------------------------------------------------------------------
// FurnitureContactShadows — every piece of furniture sits on the floor
//
// A soft shadow under each placed piece, the shape of its footprint: darkest
// where it meets the floor, fading over a hand's width outside it, and a
// gentle shade beneath it where the floor shows between legs. A piece that
// stands tall also leaves a wider, softer shade round it, out to SHADE_SPREAD
// (the room's own light, partly kept off the floor by its height): full from
// AMBIENT_FULL, none under AMBIENT_FROM, so a dance floor's 5 cm panels or a
// microphone on a table cast only their contact line. Real rooms are lit from
// many directions at once, so this soft occlusion — not a crisp cast shadow —
// is what grounds furniture; the screen-space occlusion adds the small
// creases. All pieces draw in one instanced call with the shape computed per
// pixel (a rounded rectangle's distance field), so it costs the same on a
// phone for ten chairs or a thousand.
// ---------------------------------------------------------------------------

import { useEffect, useMemo, useRef, type ReactElement } from "react";
import { useThree } from "@react-three/fiber";
import {
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  NormalBlending,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from "three";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { exp, float, instancedBufferAttribute, max, mix, smoothstep, uv, vec2, vec3 } from "three/tsl";
import { usePlacementStore } from "../../stores/placement-store.js";
import { getCatalogueItem, type CatalogueItem } from "../../lib/catalogue.js";
import { normalizeFurnitureScale } from "../../lib/furniture-scale.js";
import { floorLightOutput } from "./floor-light-output.js";
import { toRenderSpace } from "../../constants/scale.js";
import type { PlacedItem } from "../../lib/placement.js";
import { furnitureMotionPose, subscribeFurnitureSettleFrames, type FurnitureMotionPose } from "../../lib/furniture-motion.js";
import {
  HIDDEN_MATRIX,
  currentFurniturePresentation,
  presentedPiece,
  subscribeFurniturePresentation,
  type PresentationFrame,
} from "../../floor/presentation-channel.js";

/**
 * How far a standing piece's shade reaches beyond its footprint, metres: far
 * enough for the soft shade the room's own light leaves round it
 * (AMBIENT_SHADE), not only the dark line where it meets the floor. The
 * founder chose the wider, softer shade with the floor's light on 29 November
 * 2026 (T-776).
 */
export const SHADE_SPREAD = 0.62;
/** How far a low piece's shadow reaches: its contact line alone, as every piece's did before T-776. */
export const CONTACT_SPREAD = 0.28;
/** The soft shade round a piece against its contact shadow's darkness (it falls off over a few tenths of a metre). */
const AMBIENT_SHADE = 0.5;
/** A piece's height, metres, under which it leaves no soft shade round it, and from which it leaves all of it. */
export const AMBIENT_FROM = 0.3;
export const AMBIENT_FULL = 0.7;

const smooth = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** How much of the soft shade a piece `height` metres tall leaves round it: 0 under AMBIENT_FROM, 1 from AMBIENT_FULL. */
export function ambientShade(height: number): number {
  return smooth(AMBIENT_FROM, AMBIENT_FULL, height);
}
/** Height above the floor the shadows lie at, metres (with a depth bias). */
const LIFT = 0.002;
/**
 * The highest a piece may stand above the floor, metres, and keep the soft shade round it. A piece on the 5 cm dance
 * floor keeps it: past the floor's edge the shade lies no more than that over the boards below, too little to show. On a
 * 0.4 m staging deck or a table top the shade would hang in the air past the edge (a top table's chairs along the back
 * of its staging), so a piece standing there keeps its contact line alone. The founder chose this on 3 December 2026
 * (T-790), from the review's stills of both.
 */
export const SOFT_SHADE_UP_TO = 0.1;
/** At this height and above, a piece in motion casts its lightest, widest shadow, metres. */
const RAISED = 0.05;
/** That shadow against one on the floor: lighter, and spread wider. */
const RAISED_DARKNESS = 0.45;
const RAISED_SPREAD = 1.25;

/** The shadow of a piece in motion, against the shadow where it is placed. */
export interface MovingShadow {
  /** Offset from the placed position, metres. */
  readonly dx: number;
  readonly dz: number;
  /** Darkness against the shadow on the floor, 0 to 1. */
  readonly darkness: number;
  /** Footprint scale. */
  readonly spread: number;
}

/**
 * Where and how a piece in motion (lib/furniture-motion.ts) casts its shadow:
 * under where it is drawn, and the higher it is, the lighter and wider, as a
 * real shadow softens once its object leaves the floor. A squash widens it
 * with the base, as composeFurnitureMotion widens the piece.
 */
export function shadowUnderMotion(pose: FurnitureMotionPose): MovingShadow {
  const raised = Math.min(1, Math.max(0, pose.lift / RAISED));
  return {
    dx: pose.x,
    dz: pose.z,
    darkness: 1 - (1 - RAISED_DARKNESS) * raised,
    spread: (1 + (RAISED_SPREAD - 1) * raised) * (1 - pose.squash * 0.5),
  };
}

export interface ContactShadowShape {
  /** Half extents of the footprint, metres. */
  readonly halfWidth: number;
  readonly halfDepth: number;
  /** Corner radius, metres (a circle when equal to both halves). */
  readonly corner: number;
  /** Darkness at the contact line, 0 to 1. */
  readonly strength: number;
  /** Darkness beneath the piece, where the floor shows through. */
  readonly under: number;
  /** How much of the soft shade round it the piece leaves, by its height (ambientShade). */
  readonly ambient: number;
}

/**
 * The shadow a catalogue piece casts, or null for pieces that cast none. A
 * piece standing on a raised piece (a deck, a platform, a table: its y over
 * the floor past SOFT_SHADE_UP_TO) leaves no soft shade round it, only its
 * contact line: its shadow lies at the support's height, and its soft shade
 * would hang in the air past the support's edge (a top table's chairs along
 * the back of its staging). On the dance floor it keeps the shade it has on
 * the floor.
 */
export function contactShadowShape(item: CatalogueItem, placed: Pick<PlacedItem, "scale" | "clothed" | "y">): ContactShadowShape | null {
  const scale = normalizeFurnitureScale(placed.scale);
  const halfWidth = (toRenderSpace(item.width) * scale) / 2;
  const halfDepth = (toRenderSpace(item.depth) * scale) / 2;
  if (!(halfWidth > 0.01 && halfDepth > 0.01)) return null;
  const round = item.tableShape === "round";
  const corner = round ? Math.min(halfWidth, halfDepth) : Math.min(0.06, halfWidth, halfDepth);
  // Heights are metres as they are (render space scales only across the floor: constants/scale.ts).
  const ambient = placed.y > SOFT_SHADE_UP_TO ? 0 : ambientShade(item.height * scale);
  switch (item.category) {
    case "chair":
      return { halfWidth: halfWidth * 0.92, halfDepth: halfDepth * 0.92, corner: Math.min(0.08, halfWidth), strength: 0.5, under: 0.38, ambient };
    case "table":
      // A cloth to the floor hides the floor beneath; bare tables show it.
      return { halfWidth, halfDepth, corner, strength: placed.clothed ? 0.7 : 0.55, under: placed.clothed ? 0.7 : 0.32, ambient };
    case "stage":
      return { halfWidth, halfDepth, corner: 0.02, strength: 0.75, under: 0.75, ambient };
    case "lighting":
    case "av":
    case "lectern":
      return { halfWidth, halfDepth, corner, strength: 0.45, under: 0.35, ambient };
    default:
      return { halfWidth, halfDepth, corner, strength: 0.5, under: 0.4, ambient };
  }
}

/**
 * The shadow's opacity `distance` metres outside a piece's footprint (negative
 * inside it), as createContactShadowMesh's shader draws it, at full darkness:
 * the contact line, the shade beneath, and the soft shade round a standing
 * piece, all faded out at its reach.
 */
export function contactShadowAlpha(shape: Pick<ContactShadowShape, "strength" | "under" | "ambient">, distance: number): number {
  const contact = Math.exp(Math.max(distance, 0) * -11) * shape.strength;
  const beneath = (1 - smooth(-0.18, 0, distance)) * shape.under;
  const ambient = Math.exp(Math.max(distance, 0) * -3.4) * shape.strength * AMBIENT_SHADE * shape.ambient;
  const reach = shadowReach(shape);
  return Math.max(contact, beneath, ambient) * (1 - smooth(reach * 0.75, reach, distance));
}

/** How far a piece's shadow reaches past its footprint: the contact line's 0.28 m, out to 0.62 m with all of the soft shade. */
export function shadowReach(shape: Pick<ContactShadowShape, "ambient">): number {
  return CONTACT_SPREAD * (1 - shape.ambient) + SHADE_SPREAD * shape.ambient;
}

const PLANE = (() => {
  const geometry = new PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
})();

/** The shadows' instanced mesh and the per-piece buffers its shader reads. */
export interface ShadowBuffers {
  readonly mesh: InstancedMesh;
  readonly shape: InstancedBufferAttribute;
  readonly look: InstancedBufferAttribute;
}

/** The shadows' mesh, its material and the buffers it is drawn from, for `capacity` pieces (one instance each). */
export function createContactShadowMesh(capacity: number): ShadowBuffers {
  const shape = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  shape.setUsage(DynamicDrawUsage);
  const look = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
  look.setUsage(DynamicDrawUsage);
  const shapeNode = instancedBufferAttribute<"vec4">(shape, "vec4");
  const lookNode = instancedBufferAttribute<"vec2">(look, "vec2");
  const half = shapeNode.xy;
  const corner = shapeNode.z;
  // How much of the soft shade round it the piece leaves (by its height), and so how far its shadow reaches. The plane
  // spans the footprint plus that reach on each side (fillContactShadows sizes it so); recover metres from its texture
  // coordinates (an instanced mesh's local position already carries the instance's transform).
  const share = shapeNode.w;
  const reach = mix(float(CONTACT_SPREAD), float(SHADE_SPREAD), share);
  const extent = half.add(reach);
  const p = uv().sub(0.5).mul(extent.mul(2));
  // Signed distance to the rounded rectangle.
  const q = p.abs().sub(half).add(corner);
  const outside = vec2(max(q.x, 0), max(q.y, 0)).length();
  const distance = outside.add(q.x.max(q.y).min(0)).sub(corner);
  const strength = lookNode.x;
  const under = lookNode.y;
  const contact = exp(distance.max(0).mul(-11)).mul(strength);
  const beneath = float(1).sub(smoothstep(-0.18, 0.0, distance)).mul(under);
  const ambient = exp(distance.max(0).mul(-3.4)).mul(strength).mul(AMBIENT_SHADE).mul(share);
  const alpha = contact.max(beneath).max(ambient).mul(float(1).sub(smoothstep(reach.mul(0.75), reach, distance)));
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: NormalBlending });
  material.colorNode = vec3(0.02, 0.015, 0.01);
  material.opacityNode = alpha;
  material.polygonOffset = true;
  material.polygonOffsetFactor = -2;
  material.polygonOffsetUnits = -4;
  material.fog = false;
  // A shade, not a surface: what lies behind keeps its own normal and motion in the pipeline's targets
  // (floor-light-output.ts). The shade writes no depth. Written into the normal target at full weight, a plane reaching
  // past a table's or a deck's edge handed the occlusion its own upward normal at the depth of what lay behind it (the
  // cloth), a mismatch the occlusion read as cover: the cloth darkened evenly to the plane's edge, wherever the shade's
  // alpha was nothing.
  material.mrtNode = floorLightOutput();
  material.name = "furniture-contact-shadows";
  const geometry = PLANE.clone();
  geometry.setAttribute("shape", shape);
  geometry.setAttribute("look", look);
  const mesh = new InstancedMesh(geometry, material, capacity);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  mesh.name = "furniture-contact-shadows";
  return { mesh, shape, look };
}

const matrix = new Matrix4();
const position = new Vector3();
const rotation = new Quaternion();
const size = new Vector3();
const UP = new Vector3(0, 1, 0);

/**
 * Writes every placed piece's shadow into the buffers; returns how many.
 * While a reveal plays (floor/presentation-channel.ts) a piece's shadow lies
 * where the reveal draws it, as dark and as wide as it says; the store is
 * never written, and the frame after release writes every shadow as placed.
 * Otherwise a piece in motion (lib/furniture-motion.ts) casts its shadow
 * where the motion draws it (shadowUnderMotion).
 */
export function fillContactShadows(buffers: ShadowBuffers, items: readonly PlacedItem[], frame: PresentationFrame | null): number {
  let count = 0;
  for (const placed of items) {
    if (count >= buffers.mesh.instanceMatrix.count) break;
    const item = getCatalogueItem(placed.catalogueItemId);
    if (item === undefined) continue;
    const shape = contactShadowShape(item, placed);
    if (shape === null) continue;
    const shown = frame === null ? null : presentedPiece(frame, placed.id);
    const presented = shown === null || shown === "hidden" ? null : shown;
    const pose = shown === null ? furnitureMotionPose(placed.id) : null;
    const moving = pose === null ? null : shadowUnderMotion(pose);
    const spread = presented?.shadowSpread ?? moving?.spread ?? 1;
    if (shown === "hidden" || (presented !== null && presented.shadow <= 0)) {
      buffers.mesh.setMatrixAt(count, HIDDEN_MATRIX);
      buffers.look.setXY(count, 0, 0);
    } else {
      const darkness = Math.min(1, presented?.shadow ?? moving?.darkness ?? 1);
      position.set(presented?.shadowX ?? placed.x + (moving?.dx ?? 0), placed.y + LIFT, presented?.shadowZ ?? placed.z + (moving?.dz ?? 0));
      rotation.setFromAxisAngle(UP, presented?.shadowYaw ?? placed.rotationY);
      // The plane spans the footprint and the shadow's own reach on each side (the shader reads the same reach).
      const reach = shadowReach(shape);
      size.set((shape.halfWidth * spread + reach) * 2, 1, (shape.halfDepth * spread + reach) * 2);
      matrix.compose(position, rotation, size);
      buffers.mesh.setMatrixAt(count, matrix);
      buffers.look.setXY(count, shape.strength * darkness, shape.under * darkness);
    }
    buffers.shape.setXYZW(count, shape.halfWidth * spread, shape.halfDepth * spread, shape.corner, shape.ambient);
    count += 1;
  }
  buffers.mesh.count = count;
  buffers.mesh.instanceMatrix.needsUpdate = true;
  buffers.shape.needsUpdate = true;
  buffers.look.needsUpdate = true;
  return count;
}

/** Soft contact shadows under every placed piece, one draw call. */
export function FurnitureContactShadows(): ReactElement | null {
  const items = usePlacementStore((state) => state.placedItems);
  const invalidate = useThree((state) => state.invalidate);
  const capacity = Math.max(64, 2 ** Math.ceil(Math.log2(Math.max(1, items.length))));
  const buffers = useMemo(() => createContactShadowMesh(capacity), [capacity]);
  const previous = useRef<ShadowBuffers | null>(null);

  useEffect(() => {
    const replaced = previous.current;
    previous.current = buffers;
    if (replaced !== null && replaced !== buffers) {
      replaced.mesh.geometry.dispose();
      if (replaced.mesh.material instanceof MeshBasicNodeMaterial) replaced.mesh.material.dispose();
    }
  }, [buffers]);

  useEffect(() => () => {
    const current = previous.current;
    if (current === null) return;
    current.mesh.geometry.dispose();
    if (current.mesh.material instanceof MeshBasicNodeMaterial) current.mesh.material.dispose();
    previous.current = null;
  }, []);

  const latest = useRef(items);
  latest.current = items;
  useEffect(() => {
    fillContactShadows(buffers, items, currentFurniturePresentation());
    invalidate();
  }, [buffers, invalidate, items]);

  // A reveal's frames, published before the frame renders (the publisher invalidates).
  useEffect(() => subscribeFurniturePresentation((frame) => {
    fillContactShadows(buffers, latest.current, frame);
  }), [buffers]);

  // Motion frames, likewise: a shadow follows its piece as it glides, lifts
  // and lands, and the frame after the last motion writes every shadow as placed.
  useEffect(() => subscribeFurnitureSettleFrames(() => {
    fillContactShadows(buffers, latest.current, currentFurniturePresentation());
  }), [buffers]);

  return <primitive object={buffers.mesh} />;
}
