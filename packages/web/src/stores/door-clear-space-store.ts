import { create } from "zustand";
import { roomDoorClearSpaces, type DoorClearSpace } from "../lib/door-clear-spaces.js";

// ---------------------------------------------------------------------------
// The open room's door clear spaces (lib/door-clear-spaces), for whatever
// keeps them clear: set from the planner's room (use-planner-room-dimensions)
// as the room's size is. A room whose doors are not recorded has none and
// `recorded` false, so nothing claims its doors were kept clear.
//
// With them, the recorded room whose survey they are (`recordedRoom`): the
// planner's room sets it for the recorded Grand Hall alone (isRecordedGrandHall,
// the walls' own test), and the exits Lay out serves, the walls' names and the
// gangway review's doors are read by it, so all of them follow that one test.
//
// Also whether a hand is carrying furniture (SelectionSystem), so the floor
// shows the spaces only while placing or carrying, and the pieces just slid
// clear of a door, for the motion layer to carry from where they were set down.
// ---------------------------------------------------------------------------

interface DoorClearSpaceState {
  readonly spaces: readonly DoorClearSpace[];
  readonly recorded: boolean;
  /**
   * The recorded room whose survey the spaces are, by its key in
   * lib/door-clear-spaces (whose exits and walls' names lib/auto-fill keys the
   * same way), or null where they are no recorded room's.
   */
  readonly recordedRoom: string | null;
  readonly carrying: boolean;
  /** The open room's spaces, or null when its doors are not recorded; no recorded room goes with them. */
  readonly setRoomSpaces: (spaces: readonly DoorClearSpace[] | null) => void;
  /**
   * The open room as a recorded room's survey, by its key (roomDoorClearSpaces),
   * or null for a room whose doors are not recorded: its spaces with it.
   */
  readonly setRecordedRoom: (room: string | null) => void;
  readonly setCarrying: (carrying: boolean) => void;
}

const NONE: readonly DoorClearSpace[] = [];

export const useDoorClearSpaceStore = create<DoorClearSpaceState>()((set, get) => ({
  spaces: NONE,
  recorded: false,
  recordedRoom: null,
  carrying: false,
  setRoomSpaces: (spaces) => {
    const next = spaces ?? NONE;
    if (get().spaces === next && get().recorded === (spaces !== null) && get().recordedRoom === null) return;
    set({ spaces: next, recorded: spaces !== null, recordedRoom: null });
  },
  setRecordedRoom: (room) => {
    const spaces = roomDoorClearSpaces(room);
    const next = spaces ?? NONE;
    const recordedRoom = spaces === null ? null : room;
    if (get().spaces === next && get().recorded === (spaces !== null) && get().recordedRoom === recordedRoom) return;
    set({ spaces: next, recorded: spaces !== null, recordedRoom });
  },
  setCarrying: (carrying) => {
    if (get().carrying !== carrying) set({ carrying });
  },
}));

/** Pieces moved clear of a door by (dx, dz) render units: drawn from where they were set down, they slide out. */
export interface DoorSlideEvent {
  readonly ids: readonly string[];
  readonly dx: number;
  readonly dz: number;
}

type DoorSlideListener = (event: DoorSlideEvent) => void;

const slideListeners = new Set<DoorSlideListener>();

/** Hear each slide clear of a door. Returns the unsubscribe. */
export function subscribeDoorSlides(listener: DoorSlideListener): () => void {
  slideListeners.add(listener);
  return () => { slideListeners.delete(listener); };
}

/** Tell the motion layer pieces were just moved clear of a door. */
export function announceDoorSlide(event: DoorSlideEvent): void {
  if (event.ids.length === 0 || (event.dx === 0 && event.dz === 0)) return;
  for (const listener of slideListeners) listener(event);
}
