import type { Intersection, Mesh, Object3D, Raycaster } from "three";

// three's Raycaster calls `object.raycast()` on every object it visits and
// does not descend into an object whose `raycast` returns false (see
// Raycaster.js `intersect`). A plain Group's raycast hits nothing and lets the
// raycaster continue into its children.

/** Assign to a group's `raycast` to hide its whole subtree from raycasts. */
export function skipDescendantRaycast(): boolean {
  return false;
}

/** A group's default behaviour: no hit of its own, children still raycast. */
export function raycastDescendants(): void {
  return undefined;
}

/**
 * `userData` flag for a subtree no click can select or open, such as a drawn
 * room's architecture. Only the selection pick reads it: measuring tools
 * still raycast the room's real surfaces, so `raycast` itself stays as is.
 */
export const SELECTION_PICK_IGNORED = "selectionPickIgnored";

/**
 * `userData` flag for an object hidden only because something else draws it
 * in its place, while it stays what a click meets: the per-mesh group behind
 * SurfaceVisibilityGroup's opaque stand-in, and a placed piece's pick proxy
 * while InstancedFurnitureLayer (whose meshes take no raycast) draws the
 * piece. The measuring tools count it as drawn (lib/measure-pick.ts); a
 * hidden group above it still hides it.
 */
export const DRAWN_BY_STAND_IN = "drawnByStandIn";

/**
 * `userData` key on a round piece's pick proxy (a round table, a poseur). The
 * proxy is a box about the piece's circle, so its corners stand well clear of
 * the piece: the measuring tools meet it as the cylinder inside it, as far
 * round the circle as the box stands round its sides, from this height (in
 * the proxy's own frame) up to the box's top, where the model draws its side,
 * and pass on to what lies beyond (lib/measure-pick.ts).
 */
export const ROUND_FOOTPRINT = "roundFootprint";

/**
 * `userData` flag for a subtree drawn over the room that is no surface in it,
 * such as a piece's nameplate: the measuring tools pass through it.
 */
export const NOT_MEASURED = "notMeasured";

/**
 * Whether an object is a mesh, by three's own flag: as a type guard it keeps
 * the mesh's geometry typed, where `instanceof Mesh` widens it to `any`
 * (the same guard as InstancedFurnitureLayer's).
 */
export function isMesh(object: Object3D): object is Mesh {
  return (object as { readonly isMesh?: boolean }).isMesh === true;
}

/** `raycast` as three calls it: a gate may answer false, which three reads. */
interface GatedRaycastTarget {
  raycast(caster: Raycaster, intersects: Intersection[]): unknown;
}

/**
 * Three's `raycaster.intersectObjects(roots, true)` for the selection pick:
 * the same visit (layers, a `raycast` returning false keeps the raycaster out
 * of the subtree) and nearest hit first, without the subtrees flagged
 * `SELECTION_PICK_IGNORED`. The drawn Grand Hall is tens of thousands of
 * triangles three tests one by one; on a 4x-slowed phone CPU each press
 * spent about 60 ms on them for hits the pick then skips.
 */
export function intersectSelectable(raycaster: Raycaster, roots: readonly Object3D[]): Intersection[] {
  const hits: Intersection[] = [];
  const visit = (object: Object3D): void => {
    if (object.userData[SELECTION_PICK_IGNORED] === true) return;
    let descend = true;
    if (object.layers.test(raycaster.layers)) {
      const target: GatedRaycastTarget = object;
      descend = target.raycast(raycaster, hits) !== false;
    }
    if (descend) for (const child of object.children) visit(child);
  };
  for (const root of roots) visit(root);
  return hits.sort((a, b) => a.distance - b.distance);
}
