import { nightStore, type NightRefusal, type NightRow } from "../lib/night-kept.js";
import { workOf, type FloorPerson } from "./floor-people.js";

// ---------------------------------------------------------------------------
// A press about a night as the page keeps it on the device, for tests of what
// other pages do with the ones that wait there. The outbox's own suite makes
// its rows by pressing.
// ---------------------------------------------------------------------------

/** The night these rows are of: 5 June 2027. */
export const KEPT_NIGHT = "2027-06-05";

/** `person` closed that night at 00:42 by the venue's clock. */
export function closeRow(person: FloorPerson, id: string, refused: NightRefusal | null = null): NightRow {
  return {
    ...workOf(person), id, venueId: person.venueId, day: KEPT_NIGHT, at: "2027-06-05T23:42:00.000Z", order: `2027-06-05T23:42:00.000Z ${id}`,
    sent: false, follows: null, refused, version: 0, kind: "close",
  };
}

/** The same, on this device. */
export async function keepClose(person: FloorPerson, id: string, refused: NightRefusal | null = null): Promise<void> {
  await nightStore().put(id, closeRow(person, id, refused));
}
