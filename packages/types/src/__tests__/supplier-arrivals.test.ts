import { describe, expect, it } from "vitest";
import {
  CreateSupplierArrivalSchema,
  SUPPLIER_ARRIVAL_RETENTION,
  SupplierArrivalBookingQuerySchema,
  SupplierArrivalListQuerySchema,
  SupplierArrivalSchema,
  SupplierArrivalsOfBookingSchema,
  UpdateSupplierArrivalSchema,
} from "../supplier-arrivals.js";

// ---------------------------------------------------------------------------
// Supplier arrivals (T-692): a read is lenient and a write is strict. The
// board's read of the day must survive one odd row and a newer server; the
// office's writes are held to the shapes PostgreSQL stores.
// ---------------------------------------------------------------------------

const ROW = {
  id: "00000000-0000-4000-8000-0000000005a1",
  venueId: "00000000-0000-4000-8000-000000000001",
  bookingId: "00000000-0000-4000-8000-0000000000b1",
  supplierName: "The Kelvin Reelers",
  category: "band",
  arrivesAt: "2026-11-14T20:30:00.000Z",
  leavesBy: null,
  entrance: "the Glassford Street door",
  contact: "Siobhan",
  note: "Five players",
  arrivedAt: null,
  arrivedByName: null,
  leftAt: null,
  leftByName: null,
  revision: 1,
  updatedAt: "2026-11-14T09:00:00.000Z",
};

const CREATE = {
  bookingId: "00000000-0000-4000-8000-0000000000b1",
  supplierName: "Thistle & Fern Flowers",
  category: "florist",
  arrivesAt: "2026-11-14T12:00:00.000Z",
  leavesBy: null,
  entrance: null,
  contact: "Morven",
  note: null,
};

describe("the supplier arrival read", () => {
  it("reads a blank or long field a later fix left in the database, rather than losing the day", () => {
    const parsed = SupplierArrivalSchema.safeParse({ ...ROW, note: "", supplierName: "x".repeat(400) });
    expect(parsed.success).toBe(true);
  });

  it("reads how far an Arrived taken back would move a supplier, and an arrival from a server that does not say", () => {
    expect(SupplierArrivalSchema.parse({ ...ROW, heldMoveMs: -86_400_000 }).heldMoveMs).toBe(-86_400_000);
    expect(SupplierArrivalSchema.parse(ROW).heldMoveMs).toBeUndefined();
  });

  it("drops a field a newer server adds, rather than refusing the arrival", () => {
    const parsed = SupplierArrivalSchema.parse({ ...ROW, passId: "00000000-0000-4000-8000-0000000000aa" });
    expect(parsed).toEqual(ROW);
  });
});

describe("the floor's reads", () => {
  const day = { from: "2026-11-14T00:00:00.000Z", to: "2026-11-15T04:00:00.000Z" };
  const booking = { bookingId: "00000000-0000-4000-8000-0000000000b1" };

  it("read a day, or one booking's suppliers by its id, never both at once", () => {
    expect(SupplierArrivalListQuerySchema.safeParse(day).success).toBe(true);
    expect(SupplierArrivalBookingQuerySchema.safeParse(booking).success).toBe(true);
    expect(SupplierArrivalBookingQuerySchema.safeParse({ bookingId: "b1" }).success).toBe(false);
    expect(SupplierArrivalBookingQuerySchema.safeParse({ ...booking, ...day }).success).toBe(false);
    expect(SupplierArrivalListQuerySchema.safeParse({ ...day, ...booking }).success).toBe(false);
  });

  it("answer a booking's read with its hours as the same read found them, or none for a booking the venue has not", () => {
    const hours = { startsAt: "2026-11-14T09:00:00.000Z", endsAt: "2026-11-14T23:30:00.000Z" };
    expect(SupplierArrivalsOfBookingSchema.parse({ booking: hours, arrivals: [ROW] })).toEqual({ booking: hours, arrivals: [ROW] });
    expect(SupplierArrivalsOfBookingSchema.parse({ booking: null, arrivals: [] })).toEqual({ booking: null, arrivals: [] });
    expect(SupplierArrivalsOfBookingSchema.safeParse({ booking: { startsAt: "Saturday", endsAt: hours.endsAt }, arrivals: [] }).success).toBe(false);
  });
});

describe("the office's writes", () => {
  it("refuse a NUL character in any text field with a 400, before PostgreSQL would refuse it", () => {
    for (const field of ["supplierName", "category", "entrance", "contact", "note"] as const) {
      expect(CreateSupplierArrivalSchema.safeParse({ ...CREATE, [field]: "A\u0000B" }).success, field).toBe(false);
      expect(UpdateSupplierArrivalSchema.safeParse({ expectedRevision: 1, [field]: "A\u0000B" }).success, field).toBe(false);
    }
    expect(CreateSupplierArrivalSchema.safeParse(CREATE).success).toBe(true);
  });

  it("still read a blank field as nothing and refuse an unknown one", () => {
    expect(CreateSupplierArrivalSchema.parse({ ...CREATE, note: "   " }).note).toBeNull();
    expect(CreateSupplierArrivalSchema.safeParse({ ...CREATE, passId: "x" }).success).toBe(false);
  });
});

describe("how long a supplier's contact and note are kept", () => {
  it("is a year after the booking ends (Blake, 12 November 2026)", () => {
    expect(SUPPLIER_ARRIVAL_RETENTION).toEqual({ daysAfterBooking: 365 });
  });
});
