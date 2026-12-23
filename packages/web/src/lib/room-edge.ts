import { placementInFloor, placementsOutsideFloor, positionUnchanged, type FloorPlanPoint } from "@omnitwin/types";
import { toRealWorld, toRenderSpace } from "../constants/scale.js";
import { getCatalogueItem } from "./catalogue.js";
import { computeRotatedFootprint } from "./placement.js";
import { resolveRoomGeometry, type SpaceLike } from "../data/room-geometries.js";
import {
  NO_PIER_RUNS,
  floorCrossings,
  floorOfOutline,
  plannerRoomOf,
  rectWithinFloor,
  type PlannerRoomDimensions,
  type RoomFloor,
} from "./room-floor.js";
import { isTableDressingApplicatorSlug } from "./table-dressing.js";

// ---------------------------------------------------------------------------
// The room's edge: where a piece may be set down.
//
// One rule decides whether a save keeps a piece, and the planner asks it here:
// the API's own (placementInFloor in @omnitwin/types, which the API's save
// check calls), on the outline the API holds for the room (the space's stored
// outline, as the page loaded it), with the API's tolerance (a millimetre).
// A piece whose centre that rule refuses is never set down by the planner's
// own hand: a drag, a nudge, a typed position or a turn stops short of it.
//
// The hand keeps one more thing, for the eye: a piece whose footprint stands
// on the room's floor is stopped flush at the walls the planner draws and
// slides along them, rather than passing into them. The floor is the room
// store's (useRoomDimensionsStore): the centred rectangle of the room's size,
// or the floor the room carries (lib/room-floor). Whatever later stands in
// for that floor there (a floor less the fixtures standing on it) is the
// floor this keeps to, with nothing changed here. A piece already through a
// wall when a move begins may move along it or out of it, never deeper than it
// began, each piece by its own depth: a depth is kept per piece, not per wall,
// so a piece through one wall can be carried a little into another.
//
// The planner's floor stands inside the stored outline (the Grand Hall's
// walls are drawn at the scan's 21.135 m; its row stores 21.14 m), so a piece
// whose footprint stands on the floor always saves.
//
// Render space, as the placement store holds positions.
// ---------------------------------------------------------------------------

/** The room as the edge rule reads it. */
export interface RoomEdge {
  /** The room as the room store holds it: its size and, where its walls are not the centred rectangle, its floor. */
  readonly room: PlannerRoomDimensions;
  /** Its floor as an outline, render space: the room's own, or the centred rectangle of its size. */
  readonly floor: RoomFloor;
  /** The outline a save is judged on, metres ({x, y} with y as z); null where no room is loaded and nothing saves. */
  readonly saved: readonly FloorPlanPoint[] | null;
}

/** A piece as the edge rule reads it: a placed item, or a layout's object in the same terms. */
export interface EdgePiece {
  readonly catalogueItemId: string;
  readonly x: number;
  readonly z: number;
  readonly rotationY: number;
  readonly scale?: number;
}

/** The move a rule allows: where the pieces go, and whether that is short of where they were asked to go. */
export interface RoomMove {
  readonly dx: number;
  readonly dz: number;
  /** True when the edge stopped the move short of the delta asked for. */
  readonly held: boolean;
}

const rectangleFloors = new Map<string, RoomFloor>();

/** The floor of a room with no floor of its own: the rectangle of its size, centred on the origin. */
function rectangleFloor(width: number, length: number): RoomFloor {
  const key = `${String(width)}x${String(length)}`;
  const known = rectangleFloors.get(key);
  if (known !== undefined) return known;
  const halfW = width / 2;
  const halfL = length / 2;
  const floor = floorOfOutline([[-halfW, -halfL], [halfW, -halfL], [halfW, halfL], [-halfW, halfL]]);
  if (floor === undefined) throw new Error("A room with no floor area has no edge");
  rectangleFloors.set(key, floor);
  return floor;
}

/** The room's edge from its planner dimensions (render space) and the outline its save is judged on (metres). */
export function roomEdgeOf(room: PlannerRoomDimensions, saved: readonly FloorPlanPoint[] | null): RoomEdge {
  return { room, floor: room.floor ?? rectangleFloor(room.width, room.length), saved: saved !== null && saved.length >= 3 ? saved : null };
}

/**
 * Whether a footprint stands wholly on the room's floor, by the planner's own
 * test of it (lib/placement isWithinRoomBounds, the one PlacedFurniture's
 * sweep marks a piece by): its floor where it has one, else the centred
 * rectangle's arithmetic, to the same last bit. So a piece the hand stops at a
 * wall is never marked as through it.
 */
function footprintOnFloor(edge: RoomEdge, x: number, z: number, halfW: number, halfD: number): boolean {
  const { room } = edge;
  if (room.floor !== undefined) return rectWithinFloor(room.floor, x, z, halfW, halfD);
  const halfRoomW = room.width / 2;
  const halfRoomL = room.length / 2;
  return x - halfW >= -halfRoomW && x + halfW <= halfRoomW && z - halfD >= -halfRoomL && z + halfD <= halfRoomL;
}

/**
 * A loaded space's edge where the room store is not kept (the 2D plan, which
 * mounts no 3D room): the walls the planner draws for it (resolveRoomGeometry,
 * plannerRoomOf) and its stored outline. Null with no space or no outline.
 */
export function spaceRoomEdge(space: SpaceLike | null, tradesHallVenue: boolean | null): RoomEdge | null {
  if (space === null) return null;
  const geometry = resolveRoomGeometry(space, tradesHallVenue);
  if (geometry === null) return null;
  return roomEdgeOf(plannerRoomOf(geometry.wallPolygon, geometry.ceilingHeight, NO_PIER_RUNS), space.floorPlanOutline);
}

/** A layout's object (editor store) in the edge rule's terms. */
export function editorObjectAsEdgePiece(object: {
  readonly assetDefinitionId: string;
  readonly positionX: number;
  readonly positionZ: number;
  readonly rotationY: number;
  readonly scale: number;
}): EdgePiece {
  return { catalogueItemId: object.assetDefinitionId, x: object.positionX, z: object.positionZ, rotationY: object.rotationY, scale: object.scale };
}

/**
 * Whether a save keeps a piece centred at (x, z), render space: the API's
 * rule on the API's outline, to the API's millimetre. Always true where no
 * room is loaded.
 */
export function saveKeeps(edge: RoomEdge, x: number, z: number): boolean {
  return edge.saved === null || placementInFloor({ positionX: toRealWorld(x), positionZ: toRealWorld(z) }, edge.saved);
}

/** A piece's footprint half-extents, render space; none for a dressing row or a piece the catalogue does not know. */
export function edgeFootprint(piece: EdgePiece): { readonly halfW: number; readonly halfD: number } {
  const item = getCatalogueItem(piece.catalogueItemId);
  if (item === undefined || isTableDressingApplicatorSlug(item.slug)) return { halfW: 0, halfD: 0 };
  return computeRotatedFootprint(item, piece.rotationY, piece.scale);
}

/** How far a footprint reaches through the room's walls: 0 when it stands wholly on the floor. */
function throughWalls(edge: RoomEdge, x: number, z: number, halfW: number, halfD: number): number {
  if (footprintOnFloor(edge, x, z, halfW, halfD)) return 0;
  let deepest = Number.MIN_VALUE;
  for (const crossing of floorCrossings(edge.floor, x, z, halfW, halfD)) deepest = Math.max(deepest, crossing.depth);
  return deepest;
}

/**
 * How far inside the walls the hand stops a footprint, render space: a
 * millimetre. A save stores a position to the millimetre and the planner takes
 * the stored answer back, which can move a piece up to half a millimetre; one
 * stopped flush, turned so its footprint is no round number, came back that
 * far through the wall and was marked red (82 of 178 turns of a trestle at the
 * Grand Hall's end wall).
 */
export const HAND_CLEARANCE = 0.001;

/** A hair of float noise in a depth compared with itself after a move along a wall. */
const SAME_DEPTH = 1e-9;

/** One moving piece, judged from where its move begins. */
interface MovingPiece {
  readonly x: number;
  readonly z: number;
  readonly halfW: number;
  readonly halfD: number;
  /** How far it reached through the walls where the move began: it may never reach further. */
  readonly depth: number;
  /** Whether a save kept it where the move began. */
  readonly saved: boolean;
}

function movingPieces(edge: RoomEdge, pieces: readonly EdgePiece[]): readonly MovingPiece[] {
  return pieces.map((piece) => {
    // Judged a millimetre larger, so the hand stops it a millimetre inside (HAND_CLEARANCE).
    const footprint = edgeFootprint(piece);
    const halfW = footprint.halfW + HAND_CLEARANCE;
    const halfD = footprint.halfD + HAND_CLEARANCE;
    return {
      x: piece.x, z: piece.z, halfW, halfD,
      depth: throughWalls(edge, piece.x, piece.z, halfW, halfD),
      saved: saveKeeps(edge, piece.x, piece.z),
    };
  });
}

/** Whether every piece, moved by (dx, dz), is kept: a save keeps it, and its footprint reaches no deeper through a wall than where it began. */
function keptAt(edge: RoomEdge, moving: readonly MovingPiece[], dx: number, dz: number): boolean {
  for (const piece of moving) {
    const x = piece.x + dx;
    const z = piece.z + dz;
    if (!saveKeeps(edge, x, z)) return false;
    if (piece.depth === 0) {
      if (!footprintOnFloor(edge, x, z, piece.halfW, piece.halfD)) return false;
    } else if (throughWalls(edge, x, z, piece.halfW, piece.halfD) > piece.depth + SAME_DEPTH) {
      return false;
    }
  }
  return true;
}

/**
 * A hair beyond the floor's bounds, which a move is cut to (cutToBounds): a
 * footprint may stand a millionth of a metre past a bound and still be on the
 * floor (rectWithinFloor), so the cut never takes a place the rule keeps, and
 * the move it leaves is still one the rule refuses.
 */
const BOUND_SLACK = 1e-5;

/**
 * The move cut to what the floor's bounds leave the set, while every moving
 * piece stands wholly on the floor and a save keeps it. Such a set can go no
 * further than the floor's bounding box allows, whatever the hand does: no
 * place past it is kept. So a hand far past a wall (a pointer near the horizon
 * from the lowest orbit puts it tens of metres away) is a hand a hair past it.
 * The piece nearest each bound reaches it first, so the move is cut to the room
 * the set has to the bounds, a hair past.
 *
 * The bound on the work: the cut move (dx, dz) is no longer than that room, so
 * a move tries at most 3 (|dx| + |dz|) / STRIDE + 125 places (the strides of the
 * diagonal and of the four slides, and 24 halvings for each of the five), and
 * each try asks about at most every piece the move can bring near a wall. The
 * work of a move is at most the pieces times that, and it does not depend on
 * where the hand is. Before the cut, a far hand swept every piece's box past the
 * walls, so every piece was asked at every try (the prefilter, clearOfMove).
 *
 * A set with a piece through a wall, or one a save would refuse, is not cut: it
 * may go wherever the hand takes it, and the rule asks about it as before.
 */
function cutToBounds(edge: RoomEdge, moving: readonly MovingPiece[], dx: number, dz: number): readonly [number, number] {
  if (moving.length === 0 || moving.some((piece) => piece.depth !== 0 || !piece.saved)) return [dx, dz];
  const { minX, maxX, minZ, maxZ } = edge.floor;
  let lowX = Number.NEGATIVE_INFINITY;
  let highX = Number.POSITIVE_INFINITY;
  let lowZ = Number.NEGATIVE_INFINITY;
  let highZ = Number.POSITIVE_INFINITY;
  for (const piece of moving) {
    lowX = Math.max(lowX, minX - (piece.x - piece.halfW));
    highX = Math.min(highX, maxX - (piece.x + piece.halfW));
    lowZ = Math.max(lowZ, minZ - (piece.z - piece.halfD));
    highZ = Math.min(highZ, maxZ - (piece.z + piece.halfD));
  }
  return [
    Math.min(Math.max(dx, lowX - BOUND_SLACK), highX + BOUND_SLACK),
    Math.min(Math.max(dz, lowZ - BOUND_SLACK), highZ + BOUND_SLACK),
  ];
}

/**
 * Whether no place this move can bring the piece to is one the edge would
 * refuse, so the move need not ask about it. The move, and every slide of it
 * (which stays inside the move's box), takes the piece's centre across the box
 * from where it stands to where it is asked to go. The piece is clear of the
 * move when its footprint, swept across that box, stands wholly on the floor,
 * and the box its centre crosses stands wholly inside the saved outline: then
 * every place it can reach is kept. A move toward the west wall asks only about
 * the pieces it can bring to the west wall, and the north and south walls where
 * it drifts toward them; a piece of the set far from them, or in the east, is
 * not asked.
 *
 * `saved` is the saved outline as a floor, null where no room is loaded, and
 * undefined where its outline encloses nothing (no piece is then clear).
 */
function clearOfMove(edge: RoomEdge, saved: RoomFloor | null | undefined, piece: MovingPiece, dx: number, dz: number): boolean {
  if (piece.depth !== 0 || !piece.saved || saved === undefined) return false;
  const halfX = Math.abs(dx) / 2;
  const halfZ = Math.abs(dz) / 2;
  const midX = piece.x + dx / 2;
  const midZ = piece.z + dz / 2;
  if (!footprintOnFloor(edge, midX, midZ, piece.halfW + halfX, piece.halfD + halfZ)) return false;
  return saved === null || rectWithinFloor(saved, midX, midZ, halfX, halfZ);
}

/** The longest stride a move is checked in, render space, so a piece does not pass a pier between two checks. */
const STRIDE = 0.05;
/** Halvings that find where a stride meets the edge: 0.05 m / 2^24, well under a micrometre. */
const HALVINGS = 24;

/** From (ax, az), kept, toward (bx, bz): the furthest point reached before the edge stops it. */
function furthest(kept: (dx: number, dz: number) => boolean, ax: number, az: number, bx: number, bz: number): readonly [number, number] {
  const length = Math.hypot(bx - ax, bz - az);
  if (length === 0) return [ax, az];
  const strides = Math.max(1, Math.ceil(length / STRIDE));
  const at = (t: number): readonly [number, number] => [ax + (bx - ax) * t, az + (bz - az) * t];
  let low = 0;
  for (let stride = 1; stride <= strides; stride++) {
    const t = stride / strides;
    const [x, z] = at(t);
    if (kept(x, z)) {
      low = t;
      continue;
    }
    let high = t;
    for (let halving = 0; halving < HALVINGS; halving++) {
      const middle = (low + high) / 2;
      const [mx, mz] = at(middle);
      if (kept(mx, mz)) low = middle;
      else high = middle;
    }
    return at(low);
  }
  return [bx, bz];
}

/**
 * The move nearest (dx, dz) that keeps every piece in the room: exactly
 * (dx, dz) where that keeps them, else as far as the edge lets the pieces go
 * toward it and then along the edge (x first or z first, whichever ends
 * nearer). Null when a piece already stands where a save would refuse it and
 * (dx, dz) does not bring every piece back: there is no move from there that
 * the rule can follow, and the caller decides (a drag follows the hand until
 * the pieces are back in the room; a nudge stays where it is).
 */
export function keepInRoom(edge: RoomEdge, pieces: readonly EdgePiece[], dx: number, dz: number): RoomMove | null {
  // A move that is no number goes nowhere.
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return { dx: 0, dz: 0, held: true };
  const everyone = movingPieces(edge, pieces);
  // A hand far past the floor's bounds is cut to them (cutToBounds), which bounds the work of the move and the box
  // the prefilter below sweeps: where the hand is no longer decides which pieces are asked about.
  const [toX, toZ] = cutToBounds(edge, everyone, dx, dz);
  const cut = toX !== dx || toZ !== dz;
  // The pieces the move cannot bring near a wall are not asked about (clearOfMove): each is asked once, whether a save
  // keeps it where it stands, and no more. The rest are asked at each place the move and its slides try, once.
  const saved = edge.saved === null ? null : floorOfOutline(edge.saved.map(({ x, y }) => [toRenderSpace(x), toRenderSpace(y)] as const));
  const moving = everyone.filter((piece) => !clearOfMove(edge, saved, piece, toX, toZ));
  const tried = new Map<string, boolean>();
  const kept = (x: number, z: number): boolean => {
    const key = `${String(x)},${String(z)}`;
    const known = tried.get(key);
    if (known !== undefined) return known;
    const verdict = keptAt(edge, moving, x, z);
    tried.set(key, verdict);
    return verdict;
  };
  if (kept(toX, toZ)) return { dx: toX, dz: toZ, held: cut };
  if (moving.some((piece) => !piece.saved)) return null;
  const [sx, sz] = furthest(kept, 0, 0, toX, toZ);
  const xFirst = furthest(kept, sx, sz, toX, sz);
  const xThenZ = furthest(kept, xFirst[0], xFirst[1], xFirst[0], toZ);
  const zFirst = furthest(kept, sx, sz, sx, toZ);
  const zThenX = furthest(kept, zFirst[0], zFirst[1], toX, zFirst[1]);
  const miss = ([x, z]: readonly [number, number]): number => Math.hypot(toX - x, toZ - z);
  const [bestX, bestZ] = miss(xThenZ) <= miss(zThenX) ? xThenZ : zThenX;
  return { dx: bestX, dz: bestZ, held: true };
}

/** Whether a save keeps every piece where it stands. */
export function saveKeepsAll(edge: RoomEdge, pieces: readonly EdgePiece[]): boolean {
  return pieces.every((piece) => saveKeeps(edge, piece.x, piece.z));
}

/** A layout's object as the save sends it: render-space position and its id. */
export interface SavedObject {
  readonly id: string;
  readonly positionX: number;
  readonly positionZ: number;
}

/**
 * The objects a save of `objects` would have refused for standing outside the
 * room, as the API judges them (placement-validation placementsToRefuse): a
 * new object, or one moved from where `stored` holds it, whose centre is off
 * the outline. One re-sent where it is stored is never refused.
 */
export function refusedBySave<T extends SavedObject>(
  objects: readonly T[],
  stored: readonly SavedObject[],
  saved: readonly FloorPlanPoint[],
): readonly T[] {
  const storedById = new Map(stored.map((object) => [object.id, object]));
  const placements = objects.map((object) => ({ positionX: toRealWorld(object.positionX), positionZ: toRealWorld(object.positionZ) }));
  const refused = placementsOutsideFloor(placements, saved, (index) => {
    const object = objects[index];
    const standing = object === undefined ? undefined : storedById.get(object.id);
    const sent = placements[index];
    return standing !== undefined && sent !== undefined
      && positionUnchanged(sent, { positionX: toRealWorld(standing.positionX), positionZ: toRealWorld(standing.positionZ) });
  });
  return refused.flatMap(({ index }) => {
    const object = objects[index];
    return object === undefined ? [] : [object];
  });
}
