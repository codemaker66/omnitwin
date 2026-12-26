import type { Night, NightRoom } from "@omnitwin/types";
import { wallInputToMs } from "../pages/diary/lib/board-time.js";

// ---------------------------------------------------------------------------
// night-rooms: each room of a night once, and how far it has come
//
// A room can be used twice in one night. What counts when the building is
// shut is its later booking: the account, the board's one line about the
// night and the time offered for the last guest all ask here. Pure.
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 3_600_000;

/** "runs-on": booked past the morning after, and nobody has said that it is done. */
export type RoomState = "cleaned" | "done" | "open" | "runs-on";

export interface RoomOfNight {
  /** Its later booking that night, with what is recorded of it. */
  readonly use: NightRoom;
  readonly state: RoomState;
}

/** Midday of a night's own date, on the venue's clock. */
export function nightNoonMs(day: string, timeZone: string): number {
  return wallInputToMs(`${day}T12:00`, timeZone) ?? Date.parse(`${day}T12:00:00.000Z`);
}

/** Each room once, with its later booking's facts, in the order the rooms were first used. */
export function roomsOfNight(night: Pick<Night, "day" | "rooms">, timeZone: string): readonly RoomOfNight[] {
  const latest = new Map<string, NightRoom>();
  for (const use of night.rooms) {
    const known = latest.get(use.spaceId);
    const later = known === undefined || Date.parse(use.startsAt) > Date.parse(known.startsAt)
      || (Date.parse(use.startsAt) === Date.parse(known.startsAt) && Date.parse(use.endsAt) >= Date.parse(known.endsAt));
    if (later) latest.set(use.spaceId, use);
  }
  const morningAfterMs = nightNoonMs(night.day, timeZone) + DAY_MS;
  return [...latest.values()].map((use): RoomOfNight => ({
    use,
    state: use.cleanedAt !== null ? "cleaned" : use.doneAt !== null ? "done" : Date.parse(use.endsAt) > morningAfterMs ? "runs-on" : "open",
  }));
}
