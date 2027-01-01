import type { Night, NightItem, NightSummary, Nights } from "@omnitwin/types";
import { useAuthStore } from "../stores/auth-store.js";
import { dinner, SATURDAY } from "./night-board.js";
import { nightWith } from "./quiet-nights.js";

// ---------------------------------------------------------------------------
// The Saturday night at the hall as the office reads it on Sunday morning:
// closed at 00:42 by Elaine Kerr, with wine used, a chair damaged and a door
// noted. For the suites of the Nights desk.
// ---------------------------------------------------------------------------

export const OFFICE_VENUE = "00000000-0000-4000-8000-0000000000a1";
/** 09:20 on Sunday 6 June, on the venue's clock. */
export const SUNDAY_MORNING = Date.parse("2027-06-06T08:20:00.000Z");
export const FRIDAY = "2027-06-04";

export const WINE = "00000000-0000-4000-8000-0000000000f1";
export const CHAIR = "00000000-0000-4000-8000-0000000000f2";
export const DOOR = "00000000-0000-4000-8000-0000000000f3";

export function thingOf(id: string, more: Partial<NightItem> = {}): NightItem {
  return {
    id, kind: "used", words: "bottles of house red", quantity: 3, bookingId: null, spaceId: null, photos: [], photosGone: false,
    writtenAt: "2027-06-05T22:30:00.000Z", writtenByUserId: null, writtenByName: "Jamie Orr", revision: 1, afterClose: false, decided: false,
    chargeMinor: null, chargeNote: null, ...more,
  };
}

export const wine = (more: Partial<NightItem> = {}): NightItem => thingOf(WINE, more);
export const chair = (more: Partial<NightItem> = {}): NightItem => thingOf(CHAIR, { kind: "damage", words: "a gilt chair, back leg split", quantity: null, ...more });
export const door = (more: Partial<NightItem> = {}): NightItem => thingOf(DOOR, { kind: "building", words: "The rear door sticks", quantity: null, ...more });

export const CLOSE: NonNullable<Night["close"]> = {
  id: "00000000-0000-4000-8000-0000000000d1", closedAt: "2027-06-05T23:42:00.000Z", closedByUserId: null, closedByName: "Elaine Kerr",
};
export const LOOK: NonNullable<Night["review"]> = { at: "2027-06-06T08:12:00.000Z", byName: "Fiona Shaw", note: null, decisionTakenOff: false };

/** Closed and not looked through, with the wine, the chair and the door on it. */
export function officeNight(more: Partial<Night> = {}): Night {
  return nightWith(SATURDAY, {
    standing: "closed", figuresShown: true, close: CLOSE, items: [wine(), chair(), door()],
    rooms: [dinner({ doneAt: "2027-06-05T22:55:00.000Z", cleanedAt: "2027-06-05T23:20:00.000Z" })],
    lastGuest: { leftAt: "2027-06-05T22:50:00.000Z", saidByName: "Jamie Orr" }, ...more,
  });
}

export function summary(more: Partial<NightSummary> = {}): NightSummary {
  return {
    day: SATURDAY, standing: "closed", closedAt: CLOSE.closedAt, closedByName: CLOSE.closedByName, reviewedByName: null, used: 1, damage: 1, building: 1, chargeMinor: 0, ...more,
  };
}

export function nightsList(nights: readonly NightSummary[], more: Partial<Nights> = {}): Nights {
  return { nights: [...nights], more: false, toLookThrough: nights.filter((night) => night.standing === "closed").length, ...more };
}

/** Signs in somebody of the office, as the page's own sign-in does: a notice is kept only for a person who is signed in like that. */
export function signInOffice(more: { readonly id?: string; readonly name?: string; readonly role?: string; readonly venueId?: string | null; readonly platformRole?: "none" | "admin" } = {}): void {
  const id = more.id ?? "00000000-0000-4000-8000-0000000000e7";
  useAuthStore.getState().setUser({
    id, name: more.name ?? "Fiona Shaw", email: `${id}@hall.test`, role: more.role ?? "staff",
    venueId: more.venueId === undefined ? OFFICE_VENUE : more.venueId, platformRole: more.platformRole ?? "none",
  });
}
