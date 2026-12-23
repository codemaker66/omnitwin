import type { LayoutSnapshotPlacedObject } from "./canonical-layout-snapshot.js";
import type { FloorPlanPoint } from "./space.js";

// ---------------------------------------------------------------------------
// Where the corners of a turned piece stand on the floor.
//
// The room, the setup sheet and the PDFs turn a piece as three.js does: a
// positive rotationY takes the piece's own +X towards -Z. Seen from above,
// with x to the right and z down the page, a point u across the piece and v
// down it stands at
//
//   x + c*u + s*v,   z - s*u + c*v      (c and s: cos and sin of rotationY)
//
// The other sign gives the piece's mirror image. For a rectangle at 0, 90, 180
// or 270 degrees the two look the same, so a wrong sign shows only once
// somebody slants a piece. Take the corners from here and not from a formula
// of your own. A drawing that turns a shape itself (an SVG's rotate(), a
// canvas) turns the other way: give it MINUS rotationY.
// ---------------------------------------------------------------------------

/** A point on the floor, in metres: x across the room, z down it. */
export interface FloorCorner {
  readonly x: number;
  readonly z: number;
}

/** A piece as it stands: its middle, its turn in radians, and its size before its scale. */
export interface TurnedPiece {
  readonly x: number;
  readonly z: number;
  readonly rotationY: number;
  readonly widthM: number;
  readonly depthM: number;
  readonly scale: number;
}

/** The piece's four corners on the floor, in order round it. */
export function turnedCorners(piece: TurnedPiece): readonly FloorCorner[] {
  const halfW = piece.widthM * piece.scale / 2;
  const halfD = piece.depthM * piece.scale / 2;
  const c = Math.cos(piece.rotationY);
  const s = Math.sin(piece.rotationY);
  const corner = (u: number, v: number): FloorCorner => ({ x: piece.x + c * u + s * v, z: piece.z - s * u + c * v });
  return [corner(-halfW, -halfD), corner(halfW, -halfD), corner(halfW, halfD), corner(-halfW, halfD)];
}

/** The corners of a layout's object as points of its room's outline, whose y is the room's z. */
export function layoutObjectCorners(object: LayoutSnapshotPlacedObject): readonly FloorPlanPoint[] {
  return turnedCorners({
    x: object.position.x,
    z: object.position.z,
    rotationY: object.rotation.y,
    widthM: object.assetDefinition.widthM,
    depthM: object.assetDefinition.depthM,
    scale: object.scale,
  }).map((corner) => ({ x: corner.x, y: corner.z }));
}
