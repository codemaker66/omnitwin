import type { RoomCardMeasures } from "../data/room-card-facts.js";

// The cards read the small facts module, not the splat manifest: importing the
// manifest here put its 215 KB of tile digests on the front door's first load.
// A full bundle satisfies RoomCardMeasures, so the walk's callers are unaffected.

// ---------------------------------------------------------------------------
// What a room card on the front door is allowed to say.
//
// Two facts about a capture are independent: whether the mesh frame can be
// trusted (`alignmentConfidence`) and whether the walk box can hold a visitor
// (the decision in data/room-walk-exposure.ts). A crop can make a frame
// confident while the room stays closed, so dimensions are
// printed only when both hold: the page asks both. Copy is data: it lives here so
// each combination can be pinned by a test rather than by today's manifest.
// ---------------------------------------------------------------------------

/** Width by depth by height in metres, from the room's derived frame. */
export function footprint(bundle: RoomCardMeasures): string {
  const [width, height, depth] = bundle.extentM;
  return `${width.toFixed(1)} × ${depth.toFixed(1)} × ${height.toFixed(1)} m`;
}

/**
 * What a card says under its name when the room is not simply ready.
 *
 * T-616 / gate line 3: this used to print a "not yet walkable, alignment in
 * review" and a dimensions-under-review line to every visitor on the front
 * door. Both were true and both were OUR vocabulary — a couple looking for a
 * wedding venue does not know what an alignment is, and it read as a building
 * site rather than as a room they cannot open yet.
 *
 * The honesty is unchanged, because it never lived in the jargon: a closed
 * room still offers no door, and a room whose scan did not measure cleanly
 * still prints no dimensions (the card withholds them).
 * Only the words a visitor reads have changed.
 */
export function stateLine(_bundle: RoomCardMeasures, walkable: boolean): string | null {
  if (!walkable) return "Photographs only for now";
  return null;
}
