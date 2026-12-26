import type { FloorPlanPoint } from "@omnitwin/types";
import type { Space } from "../../api/spaces.js";
import { fieldStanding, type FieldStanding } from "../../lib/saved-or-yours.js";

// ---------------------------------------------------------------------------
// The venue registry's rooms and venues, read again: whether a press whose
// answer never came was stored, and what has changed under an open form.
// Pure, so that each sentence below is said only of the state it is true of.
// ---------------------------------------------------------------------------

/** What the room form shows and changes. The height is kept to the centimetre. */
export interface RoomFormValues {
  readonly name: string;
  readonly heightM: number;
  readonly floorPlanOutline: readonly FloorPlanPoint[];
}
export type RoomField = keyof RoomFormValues;
export const ROOM_FIELDS = ["name", "heightM", "floorPlanOutline"] as const satisfies readonly RoomField[];

export function polygonsEqual(a: readonly FloorPlanPoint[], b: readonly FloorPlanPoint[]): boolean {
  return a.length === b.length && a.every((point, index) => point.x === b[index]?.x && point.y === b[index].y);
}

const sameHeight = (one: number, other: number): boolean => Math.abs(one - other) < 0.005;

export function sameRoomField(field: RoomField, one: RoomFormValues, other: RoomFormValues): boolean {
  if (field === "name") return one.name === other.name;
  if (field === "heightM") return sameHeight(one.heightM, other.heightM);
  return polygonsEqual(one.floorPlanOutline, other.floorPlanOutline);
}

export function storedRoom(space: Pick<Space, "name" | "heightM" | "floorPlanOutline">): RoomFormValues {
  return { name: space.name, heightM: Number.parseFloat(space.heightM), floorPlanOutline: space.floorPlanOutline };
}

/** The room's fields that the form says something else for. */
export function changedRoomFields(typed: RoomFormValues, stored: RoomFormValues): readonly RoomField[] {
  return ROOM_FIELDS.filter((field) => !sameRoomField(field, typed, stored));
}

export function roomStanding(shown: RoomFormValues, now: RoomFormValues, typed: RoomFormValues): FieldStanding<RoomField> {
  return fieldStanding(ROOM_FIELDS, sameRoomField, { shown, now, typed });
}

/** Only these fields of a room. */
export function pickRoomFields(values: RoomFormValues, fields: readonly RoomField[]): Partial<RoomFormValues> {
  return {
    ...(fields.includes("name") ? { name: values.name } : {}),
    ...(fields.includes("heightM") ? { heightM: values.heightM } : {}),
    ...(fields.includes("floorPlanOutline") ? { floorPlanOutline: values.floorPlanOutline } : {}),
  };
}

/** A corner's distance in metres, without a tail of noughts. */
function metres(value: number): string {
  return `${String(Number(value.toFixed(3)))} m`;
}

/** A floor plan in words, every corner of it: two plans that differ by one
 *  corner must not read the same. */
export function outlineWords(points: readonly FloorPlanPoint[]): string {
  if (points.length === 0) return "No corners";
  const corners = points.map((point, index) => `${String(index + 1)}: ${metres(point.x)} across, ${metres(point.y)} down`);
  return `${String(points.length)} corners\n${corners.join("\n")}`;
}

/** What the registry says when it could not be told whether a press was
 *  stored, once it has read again ("missing") or could not ("unread"). */
export const UNCONFIRMED = {
  createVenue: {
    missing: "We could not confirm that this venue was created. The registry, read again just now, does not list it, so you can press Create Venue again.",
    unread: "We cannot tell whether this venue was created: no answer came, and the registry could not be read again. Pressing Create Venue again is safe: two venues can never have the same slug.",
  },
  createSpace: {
    missing: "We could not confirm that this space was created. The venue, read again just now, does not have it, so you can press Create Space again.",
    unread: "We cannot tell whether this space was created: no answer came, and the venue could not be read again. Pressing Create Space again is safe: a venue can never have two spaces with the same slug.",
  },
  editSpace: {
    missing: "We could not confirm that save. The space, read again just now, does not have your changes. They are still here: press Save Changes again.",
    unread: "We cannot tell whether that was saved: no answer came, and the space could not be read again. Your changes are still here. Pressing Save Changes again is safe.",
    gone: "This space has been deleted since you opened it, so your changes were not saved.",
  },
  editRule: {
    missing: "We could not confirm that save. The rate, read again just now, does not have your changes. They are still here: press Save Changes again.",
    unread: "We cannot tell whether that was saved: no answer came, and the rates could not be read again. Your changes are still here. Pressing Save Changes again is safe.",
    gone: "This rate is no longer on the price list, so your changes are not on it.",
  },
  deleteVenue: {
    missing: "We could not confirm that this venue was deleted. Read again just now, it is still there. You can press Delete again.",
    unread: "We cannot tell whether this venue was deleted: no answer came, and it could not be read again. Pressing Delete again is safe.",
  },
  deleteSpace: {
    missing: "We could not confirm that this space was deleted. The venue, read again just now, still has it. You can press Delete again.",
    unread: "We cannot tell whether this space was deleted: no answer came, and the venue could not be read again. Pressing Delete again is safe.",
  },
  restoreSpace: {
    missing: "We could not confirm that the space came back. The venue, read again just now, does not have it, so you can bring it back again.",
    unread: "We cannot tell whether the space came back: no answer came, and the venue could not be read again. Bringing it back again is safe.",
  },
} as const;

/** What a press made here came to, for somebody who had left the registry by
 *  then: said in a notice, which names no button they can no longer press. */
export const LEFT_BEFORE_ANSWER = {
  createVenue: "We could not confirm whether your venue was created. Look for it in the registry before you create it again.",
  createSpace: "We could not confirm whether your space was created. Look for it under its venue before you create it again.",
  editSpace: "We could not confirm whether your changes to the space were saved. Open it again to see what it says now.",
  editRule: "We could not confirm whether your changes to the rate were saved. Open it again to see what it says now.",
  editRuleChanged: "Someone changed the rate while you had it open, so your changes were not saved. Open it again to see what it says now.",
  editSpaceChanged: "Someone changed the space while you had it open, so your changes were not saved. Open it again to see what it says now.",
  deleteVenue: "We could not confirm whether the venue was deleted. Look in the registry to see whether it is still there.",
  deleteSpace: "We could not confirm whether the space was deleted. Look under its venue to see whether it is still there.",
} as const;
