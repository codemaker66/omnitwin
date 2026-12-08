import { roomGeometries } from "../../data/room-geometries.js";
import { pierRunsFor } from "../room-floor.js";

// The pier runs the planner gives a Trades Hall room stored at its drawn floor
// (lib/room-floor pierRunsFor): what the room hook hands the room store for the
// room as production stores it, by its slug and its record's outline. A room
// with no record, or no runs in it, has none.

/** A Trades Hall room's slug from its name ("Reception Room" is reception-room). */
export function slugOfRoom(name: string): string {
  return name.toLowerCase().replaceAll(" ", "-");
}

/** The pier runs of the named Trades Hall room at its drawn floor, as the planner opens it. */
export function drawnPierRuns(name: string): readonly number[] {
  const geometry = roomGeometries[name];
  return geometry === undefined ? [] : pierRunsFor(slugOfRoom(name), geometry.wallPolygon, true);
}
