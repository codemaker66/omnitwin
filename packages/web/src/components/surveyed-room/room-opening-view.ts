// ---------------------------------------------------------------------------
// The planner's opening view of a surveyed room
//
// The planner opens every room on one composition (lib/camera-rig.ts): high
// over the room and a little off its centre, looking down at a point just
// above the floor, from a height worked out from the room's data. There the
// camera stands above a surveyed room and inside its outline, so it is in
// front of every wall and all of them are drawn, to their full height,
// splayed outwards by the perspective. From the planner's own height the
// Saloon's walls ran off every edge of the frame, and the corners of its
// floor with them (seen 15 November 2026). Its data is not what made it
// tight: the planner's Saloon is 13.1 m by 6.9 m, longer than the surveyed
// one, and its own opening does not hold that floor's corners either.
//
// So a surveyed room opens on the same composition from further back: the
// planner's own direction and target for the room's data, and the camera
// moved out along that line until the room as surveyed is in frame, from its
// floor to its walls' tops. Never nearer than the planner's own opening, and
// never further than the camera's own limit for the room, which is as far as
// a hand can zoom out.
//
// CameraRig takes a room's own opening pose on landscape screens only
// (`defaultPose`, as the Grand Hall's), so the frame is fitted at the
// narrowest of those and a wider screen only has more to either side. A
// portrait screen keeps the planner's interior angle. Nothing here is read by
// a room drawn any other way.
//
// A room's registry entry may instead name its own opening pose, a framing
// chosen on a render (room-registry.ts). That pose was chosen on a wide
// window, and on a narrower one the room would run off its sides, so the rig
// is handed a pose for each window's shape (width over height): the chosen
// pose itself wherever it holds the room as surveyed, and otherwise the same
// line of sight from as far back as does, up to the camera's limit for the
// room. Never nearer than the chosen pose.
//
// The frame, for both openings, is the canvas the rig draws in. A chrome that
// ends the canvas where its own furniture begins leaves that frame whole (the
// HUD's shelf is the picture's foot). One that lays panels over the canvas
// covers part of it: the planner's default cockpit
// (editor/cockpit/PlannerCockpit.tsx, the shell with the class
// `reference-viewer`, mounted by EditorPage.tsx wherever no other chrome is
// asked for, by the address or by an earlier `?chrome=` choice this device
// remembers: lib/planner-chrome-flag.ts) stands its two docks over the
// canvas's sides, and neither a chosen pose nor the fit knows of them, as the
// Grand Hall's own opening does not. Under that cockpit a room held in frame
// can have its ends behind a dock until the dock is folded away
// (docs/engineering/surveyed-rooms.md has the Saloon's numbers, worked out
// from the stylesheet: the Saloon has not been seen on a capture under the
// default cockpit). The chrome behind `?chrome=v2`
// (planner-chrome/ChromeShell) is another one, with panels of its own over
// the room that it can fold away.
//
// Plain numbers in the planner's frame; no renderer.
// ---------------------------------------------------------------------------

import type { SpaceDimensions } from "@omnitwin/types";
import { computeCameraTarget, computeDefaultCameraPosition, computeDistanceLimits } from "../../lib/camera-rig.js";
import type { Vec3 } from "./room-frame.js";
import { surfaceBounds, type RoomGeometry } from "./room-geometry.js";

/** The narrowest screen CameraRig gives a room its own opening pose on (width over height). */
export const OPENING_POSE_MIN_ASPECT = 1.2;
/** How much of the frame's half-width and half-height is kept clear around the room. */
export const OPENING_FRAME_MARGIN = 0.05;

/** A camera pose, as CameraRig's `defaultPose` takes one. */
export interface RoomOpeningPose {
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
}

/**
 * A surveyed room's opening as CameraRig takes it: one pose for every
 * landscape window, or the pose for a window of `aspect` (width over height),
 * asked for where the rig opens the camera.
 */
export type RoomOpening = RoomOpeningPose | ((aspect: number) => RoomOpeningPose);

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a: Vec3, by: number): Vec3 => [a[0] * by, a[1] * by, a[2] * by];

/** A pose's line of sight: its target, its distance and the camera's own axes. */
interface Sight {
  readonly target: readonly [number, number, number];
  readonly distance: number;
  readonly forward: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
}

/** The line of sight of `pose`, or null where it has none to move along: no length, or straight down. */
function sightOf(pose: RoomOpeningPose): Sight | null {
  const back = sub(pose.position, pose.target);
  const distance = Math.hypot(...back);
  if (!(distance > 0)) return null;
  const forward = scale(back, -1 / distance);
  // A line of sight straight down has no side to call right; the planner's own never is, for a room with a size.
  const sideways = cross(forward, [0, 1, 0]);
  const sidewaysLength = Math.hypot(...sideways);
  if (!(sidewaysLength > 1e-9)) return null;
  const right = scale(sideways, 1 / sidewaysLength);
  return { target: pose.target, distance, forward, right, up: cross(right, forward) };
}

/** The eight corners of the box that holds the room's drawn walls and floor. The ceiling is not drawn from above (room-visibility.ts). */
function drawnCorners(room: Pick<RoomGeometry, "walls" | "floor">): Vec3[] {
  const { min, max } = surfaceBounds(room.walls, room.floor);
  return [min[0], max[0]].flatMap((x) => [min[1], max[1]].flatMap((y) => [min[2], max[2]].map((z): Vec3 => [x, y, z])));
}

/**
 * How far back from its target along `sight` the camera must stand for every
 * corner to be in a frame of `aspect`, `fovDeg` high, with the margin kept clear.
 */
function distanceToHold(corners: readonly Vec3[], sight: Sight, aspect: number, fovDeg: number): number {
  const tanV = Math.tan((fovDeg * Math.PI) / 360) * (1 - OPENING_FRAME_MARGIN);
  const tanH = tanV * aspect;
  // With the camera `d` back from the target, a point `depth` beyond the target along the line of
  // sight is `depth + d` from the camera, and is in frame while its offsets across and up are within
  // that distance times the frame's half-angles' tangents.
  let needed = -Infinity;
  for (const corner of corners) {
    const fromTarget = sub(corner, sight.target);
    const depth = dot(fromTarget, sight.forward);
    needed = Math.max(needed, Math.abs(dot(fromTarget, sight.right)) / tanH - depth, Math.abs(dot(fromTarget, sight.up)) / tanV - depth);
  }
  return needed;
}

/**
 * The pose `distance` back along `sight`, or `from` itself where that would not
 * stand further back than it: an opening never comes nearer than the pose it
 * starts from.
 */
function backedAway(from: RoomOpeningPose, sight: Sight, distance: number): RoomOpeningPose {
  if (!(distance > sight.distance) || !Number.isFinite(distance)) return from;
  const offset = scale(sight.forward, -distance);
  const { target } = sight;
  return { position: [target[0] + offset[0], target[1] + offset[1], target[2] + offset[2]], target };
}

/**
 * The opening pose for a surveyed room: the planner's own for `dimensions`
 * (the room's data), from as far back along its line of sight as puts the
 * room's drawn walls and floor in frame for a camera of `fovDeg` (vertical).
 */
export function surveyedRoomOpeningPose(room: Pick<RoomGeometry, "walls" | "floor">, dimensions: SpaceDimensions, fovDeg: number): RoomOpeningPose {
  const plannersOwn: RoomOpeningPose = {
    position: computeDefaultCameraPosition(dimensions, OPENING_POSE_MIN_ASPECT),
    target: computeCameraTarget(dimensions, OPENING_POSE_MIN_ASPECT),
  };
  const sight = sightOf(plannersOwn);
  if (sight === null) return plannersOwn;
  const needed = distanceToHold(drawnCorners(room), sight, OPENING_POSE_MIN_ASPECT, fovDeg);
  // As far as the camera may go for this room (CameraRig holds it there), and never nearer than the planner's own.
  return backedAway(plannersOwn, sight, Math.min(needed, computeDistanceLimits(dimensions).maxDistance));
}

/**
 * A room's own opening pose (`chosen`, its registry entry's) for each
 * landscape window: `chosen` itself wherever it holds the room's drawn walls
 * and floor in frame, and otherwise its line of sight from as far back as
 * does, held at the camera's limit for `dimensions` (the room's data).
 */
export function surveyedRoomChosenOpening(
  room: Pick<RoomGeometry, "walls" | "floor">, chosen: RoomOpeningPose, dimensions: SpaceDimensions, fovDeg: number,
): (aspect: number) => RoomOpeningPose {
  const sight = sightOf(chosen);
  // The room's box is read once: the rig asks again on every change of the window's shape.
  const corners = drawnCorners(room);
  const limit = computeDistanceLimits(dimensions).maxDistance;
  return (aspect) => (sight === null ? chosen : backedAway(chosen, sight, Math.min(distanceToHold(corners, sight, aspect, fovDeg), limit)));
}

/**
 * The opening CameraRig is handed for a surveyed room: its entry's own pose
 * fitted to each window where the entry names one (`chosen`), and the
 * planner's own composition from further back where it does not.
 */
export function surveyedRoomOpening(
  room: Pick<RoomGeometry, "walls" | "floor">, chosen: RoomOpeningPose | null, dimensions: SpaceDimensions, fovDeg: number,
): RoomOpening {
  return chosen === null ? surveyedRoomOpeningPose(room, dimensions, fovDeg) : surveyedRoomChosenOpening(room, chosen, dimensions, fovDeg);
}
