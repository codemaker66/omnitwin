import { toRealWorld, toRenderSpace } from "../constants/scale.js";
import { GRID_SPACING_M } from "./placement.js";
import { asOneUndoStep } from "./planner-keymap.js";
import { doorNameList, keptClearLine, type DoorClearSpace } from "./door-clear-spaces.js";
import { doorBlockers, doorSlideForPieces, doorsBlockedByAny, type DoorRoom } from "./keep-doors-clear.js";
import { currentRoomEdge, usePlacementStore } from "../stores/placement-store.js";
import { keepInRoom } from "./room-edge.js";
import { useRoomDimensionsStore } from "../stores/room-dimensions-store.js";
import { postPlacementNotice } from "../stores/placement-notice-store.js";
import { announceDoorSlide, useDoorClearSpaceStore } from "../stores/door-clear-space-store.js";

// ---------------------------------------------------------------------------
// The door rule's one hand-driven move. Blake, 28 Oct 2026: "let people place
// tables within the red zone but have a warning on it (an aesthetic warning of
// some kind, not something annoying or makes it look bad)". A piece placed or
// let go in front of a door stays where it was put; the floor and
// DoorClearNotice say so quietly, and the notice's "Move it clear" moves each
// table with its chairs to free floor, as one undo step.
// ---------------------------------------------------------------------------

/**
 * Said when the room's walls stop a piece short of clearing a door (its slide
 * was planned in the room's rectangle, and the room's own floor or its stored
 * outline is less): "The room's walls stop a piece short of clearing the end door."
 */
export function heldShortLine(doors: readonly DoorClearSpace[]): string {
  return `The room's walls stop a piece short of clearing ${doorNameList(doors)}.`;
}

/** How far "Move it clear" may carry a piece to free floor, metres. */
export const MOVE_CLEAR_REACH_M = 4;

function openRoom(spaces: readonly DoorClearSpace[]): DoorRoom {
  const dims = useRoomDimensionsStore.getState().dimensions;
  return { spaces, roomWidthM: toRealWorld(dims.width), roomLengthM: toRealWorld(dims.length) };
}

/**
 * Every table with its chairs (or lone piece) in front of a door moves to the
 * nearest spot clear of the doors and of every other piece, at most
 * MOVE_CLEAR_REACH_M away, one after another, as one undo step. One with no
 * such spot stays where it is, and the notice goes on naming it. Returns how
 * many moved.
 */
export function moveDoorBlockersClear(): number {
  const spaces = useDoorClearSpaceStore.getState().spaces;
  if (spaces.length === 0) return 0;
  const kept = new Set<DoorClearSpace>();
  const heldShort = new Set<DoorClearSpace>();
  let moved = 0;
  asOneUndoStep(() => {
    for (const blocker of doorBlockers(usePlacementStore.getState().placedItems, spaces)) {
      const placement = usePlacementStore.getState();
      const ids = new Set(blocker.ids);
      const pieces = placement.placedItems.filter((piece) => ids.has(piece.id));
      const slide = doorSlideForPieces(pieces, placement.placedItems, openRoom(spaces), placement.snapEnabled ? GRID_SPACING_M : null, {
        avoidOthers: "require",
        maxDistanceM: MOVE_CLEAR_REACH_M,
      });
      if (slide.kind !== "slide") continue;
      // Held to the room's edge as a person's own move is (lib/room-edge): the slide is planned in the room's
      // rectangle, and a room with a floor of its own may end short of it. Judged first, and made only if it
      // clears a door: a slide not made leaves the pieces exactly as they stood, with nothing written.
      const move = keepInRoom(currentRoomEdge(), pieces, toRenderSpace(slide.dx), toRenderSpace(slide.dz));
      if (move === null || (move.dx === 0 && move.dz === 0)) {
        if (move !== null && move.held) for (const door of slide.doors) heldShort.add(door);
        continue;
      }
      // A door is kept clear only where its own check no longer finds the piece in it, where the move leaves it.
      const landed = pieces.map((piece) => ({ ...piece, x: piece.x + move.dx, z: piece.z + move.dz }));
      const stillIn = new Set(doorsBlockedByAny(landed, slide.doors));
      const cleared = slide.doors.filter((door) => !stillIn.has(door));
      if (cleared.length === 0) {
        // Held short of every door it was to clear: the piece stays where it stood, and the line says why.
        for (const door of slide.doors) heldShort.add(door);
        continue;
      }
      const { dx, dz } = move;
      placement.moveItemsByDelta(ids, dx, dz);
      announceDoorSlide({ ids: blocker.ids, dx, dz });
      for (const door of cleared) kept.add(door);
      for (const door of stillIn) heldShort.add(door);
      moved += 1;
    }
  });
  const stopped = spaces.filter((space) => heldShort.has(space) && !kept.has(space));
  const lines = [
    ...(kept.size > 0 ? [keptClearLine(spaces.filter((space) => kept.has(space)))] : []),
    ...(stopped.length > 0 ? [heldShortLine(stopped)] : []),
  ];
  if (lines.length > 0) postPlacementNotice(lines.join(" "));
  return moved;
}
