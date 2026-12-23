import type { DoorScheduleEntry } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// What each field of a list on the Event details sheet is called.
//
// The rows stand side by side with no words over them, and a screen reader, or
// somebody who speaks to the page, met "Remove door" eight times over, and date
// fields with no name at all. Each says which row it belongs to, in the same
// words on the field, on its row and on the button that takes the row off.
// ---------------------------------------------------------------------------

const one = (index: number): string => String(index + 1);

/** "Deadline 2". */
export const deadlineName = (index: number): string => `Deadline ${one(index)}`;

/** "Door 2, Side door", or "Door 2" until it has a label. Two doors may have the same label, so the number always stands. */
export function doorName(door: DoorScheduleEntry, index: number): string {
  const label = door.label.trim();
  return label === "" ? `Door ${one(index)}` : `Door ${one(index)}, ${label}`;
}

/** "Door 2, Side door, time 1". */
export const doorTimeName = (door: DoorScheduleEntry, doorIndex: number, index: number): string => `${doorName(door, doorIndex)}, time ${one(index)}`;
