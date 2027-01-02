import type { BuildingCheck, BuildingChecksDay, NightRoom, SlotObservation, SupplierArrival } from "@omnitwin/types";
import { vi } from "vitest";
import type { BuildingChecksApi, CheckOutcome } from "../pages/hallkeeper/lib/use-building-checks.js";
import type { SlotObservationsApi } from "../pages/hallkeeper/lib/use-slot-observations.js";
import type { SupplierArrivalsApi } from "../pages/hallkeeper/lib/use-supplier-arrivals.js";

// ---------------------------------------------------------------------------
// A Saturday night at the hall, and what the Day Board knows of it by itself:
// its rooms, its lock-up and who of the suppliers is in. In June, so that the
// venue's clock is an hour ahead of the times that are stored.
// ---------------------------------------------------------------------------

export const SATURDAY = "2027-06-05";
export const HALL_CLOCK = { timeZone: "Europe/London", dayBoundaryHour: 4 } as const;
/** 00:40 on the venue's clock. */
export const TWENTY_TO_ONE = Date.parse("2027-06-05T23:40:00.000Z");

export const DINNER = "00000000-0000-4000-8000-0000000000b1";
export const DRINKS = "00000000-0000-4000-8000-0000000000b2";
export const GRAND_HALL = "00000000-0000-4000-8000-0000000000c1";
export const SALOON = "00000000-0000-4000-8000-0000000000c2";

/** The dinner in the Grand Hall, booked from 18:00 to midnight. */
export function dinner(more: Partial<NightRoom> = {}): NightRoom {
  return {
    bookingId: DINNER, spaceId: GRAND_HALL, spaceName: "Grand Hall", title: "Hammermen dinner", startsAt: "2027-06-05T17:00:00.000Z", endsAt: "2027-06-05T23:00:00.000Z",
    doneAt: null, cleanedAt: null, eventEndedAt: null, ...more,
  };
}

/** The drinks in the Saloon, booked from 17:00 to 20:00. */
export function drinks(more: Partial<NightRoom> = {}): NightRoom {
  return {
    bookingId: DRINKS, spaceId: SALOON, spaceName: "Saloon", title: "Drinks", startsAt: "2027-06-05T16:00:00.000Z", endsAt: "2027-06-05T19:00:00.000Z",
    doneAt: null, cleanedAt: null, eventEndedAt: null, ...more,
  };
}

/** What was seen of a booking's room, as the board's own read lists it. */
export function seenIn(bookingId: string, kind: SlotObservation["kind"], observedAt: string, more: Partial<SlotObservation> = {}): SlotObservation {
  return {
    id: `seen:${bookingId}:${kind}`, venueId: "00000000-0000-4000-8000-0000000000a1", bookingId, spaceId: null, kind, observedAt, recordedAt: observedAt,
    actorUserId: null, actorName: "Graham", actorRole: "hallkeeper", idempotencyKey: "00000000-0000-4000-8000-0000000000d1", ...more,
  };
}

export function lockupCheck(id: string, label: string, more: Partial<BuildingCheck> = {}): BuildingCheck {
  return { id, kind: "lockup", label, mark: null, retired: false, ...more };
}

export function checksOf(lockup: readonly BuildingCheck[], day = SATURDAY): BuildingChecksDay {
  return { day, opening: [], lockup: [...lockup] };
}

export function supplierIn(id: string, supplierName: string, more: Partial<SupplierArrival> = {}): SupplierArrival {
  return {
    id, venueId: "00000000-0000-4000-8000-0000000000a1", bookingId: DINNER, supplierName, category: null, arrivesAt: "2027-06-05T15:00:00.000Z", leavesBy: null,
    entrance: null, contact: null, note: null, arrivedAt: "2027-06-05T15:10:00.000Z", arrivedByName: "Graham", leftAt: null, leftByName: null, revision: 2,
    updatedAt: "2027-06-05T15:10:00.000Z", ...more,
  };
}

const nothing = (): Promise<never> => Promise.reject(new Error("not in this case"));

export function observationsApi(observations: readonly SlotObservation[] = [], record: SlotObservationsApi["record"] = nothing): SlotObservationsApi {
  return {
    observations, status: "ready", asReadAtMs: null, pendingCount: 0, pendingByBooking: new Map(), waiting: [], refused: [], discardRefused: () => undefined,
    sendUnderMyName: nothing, removeWaiting: nothing, record: vi.fn(record), refresh: () => Promise.resolve(),
  };
}

export function checksApi(day: BuildingChecksDay | null, tick: (check: BuildingCheck, done: boolean) => Promise<CheckOutcome> = nothing, more: Partial<BuildingChecksApi> = {}): BuildingChecksApi {
  return {
    status: "ready", readAtMs: null, reading: false, day, busy: new Set(), failures: new Map(), rereading: new Map(), refresh: () => undefined, tick: vi.fn(tick), replace: nothing, ...more,
  };
}

export function suppliersApi(arrivals: readonly SupplierArrival[], step: SupplierArrivalsApi["step"] = nothing, more: Partial<SupplierArrivalsApi> = {}): SupplierArrivalsApi {
  return {
    status: "ready", readAtMs: null, reading: false, arrivals, earlier: [], byBooking: new Map(), ofBooking: null, busy: new Set(), failures: new Map(), answered: new Map(),
    refresh: () => undefined, step: vi.fn(step), undo: nothing, add: nothing, change: nothing, remove: nothing, failedAbout: new Map(),
    sayAgainstBooking: () => undefined, noteUnsaved: () => undefined, forgetRefusal: () => undefined, ...more,
  };
}
