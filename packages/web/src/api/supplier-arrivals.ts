import { z } from "zod";
import {
  SupplierArrivalSchema,
  SupplierArrivalsOfBookingSchema,
  type CreateSupplierArrival,
  type SupplierArrival,
  type SupplierArrivalStep,
  type SupplierArrivalsOfBooking,
  type UpdateSupplierArrival,
} from "@omnitwin/types";
import { api } from "./client.js";

// ---------------------------------------------------------------------------
// Supplier arrivals (T-692): the office plans who comes to the building for
// a booking, and the floor marks each one at the door. Every change carries
// the revision it was made from, so a colleague's newer change is refused
// rather than overwritten.
// ---------------------------------------------------------------------------

function arrivalsPath(venueId: string): string {
  return `/venues/${encodeURIComponent(venueId)}/supplier-arrivals`;
}

/** The arrivals due between two instants, earliest first. */
export function listSupplierArrivals(venueId: string, fromMs: number, toMs: number, signal?: AbortSignal): Promise<SupplierArrival[]> {
  const from = encodeURIComponent(new Date(fromMs).toISOString());
  const to = encodeURIComponent(new Date(toMs).toISOString());
  return api.get(`${arrivalsPath(venueId)}?from=${from}&to=${to}`, z.array(SupplierArrivalSchema), signal);
}

/** One booking's arrivals, whatever day each is due, earliest first, with the
 *  booking's hours as the same read found them: its panel names those due on a
 *  day the booking does not cover. */
export function listBookingSupplierArrivals(venueId: string, bookingId: string, signal?: AbortSignal): Promise<SupplierArrivalsOfBooking> {
  return api.get(`${arrivalsPath(venueId)}?bookingId=${encodeURIComponent(bookingId)}`, SupplierArrivalsOfBookingSchema, signal);
}

/** The office adds a supplier. The key names this add: a Save sent again with
 *  it, after an answer was lost, gets the first add back instead of a second. */
export function createSupplierArrival(venueId: string, body: CreateSupplierArrival, idempotencyKey: string): Promise<SupplierArrival> {
  return api.post(arrivalsPath(venueId), body, undefined, SupplierArrivalSchema, { idempotencyKey });
}

export function updateSupplierArrival(venueId: string, id: string, body: UpdateSupplierArrival): Promise<SupplierArrival> {
  return api.patch(`${arrivalsPath(venueId)}/${encodeURIComponent(id)}`, body, SupplierArrivalSchema);
}

export function removeSupplierArrival(venueId: string, arrival: Pick<SupplierArrival, "id" | "revision">): Promise<void> {
  return api.delete(`${arrivalsPath(venueId)}/${encodeURIComponent(arrival.id)}?expectedRevision=${String(arrival.revision)}`);
}

/** The floor marks a supplier arrived or gone; a second tap reads the first back. */
export function recordSupplierArrivalStep(venueId: string, id: string, step: SupplierArrivalStep): Promise<SupplierArrival> {
  return api.post(`${arrivalsPath(venueId)}/${encodeURIComponent(id)}/${step}`, {}, undefined, SupplierArrivalSchema);
}

/** The floor takes a mistaken tap back. */
export function undoSupplierArrivalStep(venueId: string, id: string, step: SupplierArrivalStep): Promise<SupplierArrival> {
  return api.delete(`${arrivalsPath(venueId)}/${encodeURIComponent(id)}/${step}`, SupplierArrivalSchema);
}
