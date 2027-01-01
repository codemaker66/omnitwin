import { describe, it, expect } from "vitest";
import {
  EnquiryIdSchema,
  ENQUIRY_STATUSES,
  EnquiryStatusSchema,
  VALID_ENQUIRY_TRANSITIONS,
  isValidEnquiryTransition,
  EnquirySchema,
  CreateEnquirySchema,
  GuestEnquirySchema,
  GUEST_ENQUIRY_LIMITS,
  GUEST_ENQUIRY_LATEST_EVENT_DATE,
  GUEST_ENQUIRY_SOURCES,
  ENQUIRY_SOURCES,
  occasionLabel,
  occasionPhrase,
} from "../enquiry.js";
import {
  isBookingEnquiry,
  NON_BOOKING_ENQUIRY_TYPES,
  VENUE_ACCESS_ENQUIRY_TYPE,
  VENVIEWER_PRICING_ENQUIRY_TYPE,
} from "../enquiry.js";
import type { EnquiryStatus } from "../enquiry.js";

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const VALID_UUID = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const VALID_VENUE_UUID = "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e";
const VALID_SPACE_UUID = "c3d4e5f6-a7b8-4c9d-8e1f-2a3b4c5d6e7f";
const VALID_CONFIG_UUID = "d4e5f6a7-b8c9-4d0e-9f2a-3b4c5d6e7f80";
const VALID_USER_UUID = "e5f6a7b8-c9d0-4e1f-aa3b-4c5d6e7f8091";
const VALID_DATETIME = "2025-01-15T10:30:00.000Z";

// New schema shape: state (not status), guestPhone (not phone),
// preferredDate date-only string, estimatedGuests (not guestCount).
const validEnquiry = {
  id: VALID_UUID,
  venueId: VALID_VENUE_UUID,
  spaceId: VALID_SPACE_UUID,
  configurationId: VALID_CONFIG_UUID,
  userId: VALID_USER_UUID,
  name: "John Doe",
  email: "john@example.com",
  guestPhone: "+44 7911 123456",
  guestEmail: "john.guest@example.com",
  guestName: "John Doe",
  eventType: "wedding",
  message: "We would like to book the Grand Hall for a wedding.",
  preferredDate: "2025-06-15",
  estimatedGuests: 150,
  state: "submitted" as const,
  source: "planner" as const,
  roomChosen: true,
  createdAt: VALID_DATETIME,
  updatedAt: VALID_DATETIME,
};

const validCreateEnquiry = {
  venueId: VALID_VENUE_UUID,
  spaceId: VALID_SPACE_UUID,
  configurationId: VALID_CONFIG_UUID,
  name: "John Doe",
  email: "john@example.com",
  message: "We would like to book the Grand Hall.",
  preferredDate: "2025-06-15",
  estimatedGuests: 150,
};

// ---------------------------------------------------------------------------
// EnquiryIdSchema
// ---------------------------------------------------------------------------

describe("EnquiryIdSchema", () => {
  it("accepts a valid UUID", () => {
    expect(EnquiryIdSchema.safeParse(VALID_UUID).success).toBe(true);
  });

  it("rejects a non-UUID string", () => {
    expect(EnquiryIdSchema.safeParse("not-a-uuid").success).toBe(false);
  });

  it("rejects an empty string", () => {
    expect(EnquiryIdSchema.safeParse("").success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// EnquiryStatusSchema
// ---------------------------------------------------------------------------

describe("EnquiryStatusSchema", () => {
  it.each(ENQUIRY_STATUSES)("accepts '%s'", (status) => {
    expect(EnquiryStatusSchema.safeParse(status).success).toBe(true);
  });

  it("has exactly 7 statuses", () => {
    expect(ENQUIRY_STATUSES).toHaveLength(7);
  });

  it("contains the expected statuses in order", () => {
    expect(ENQUIRY_STATUSES).toEqual([
      "draft",
      "submitted",
      "under_review",
      "approved",
      "rejected",
      "withdrawn",
      "archived",
    ]);
  });

  it("rejects 'Submitted' (case sensitive)", () => {
    expect(EnquiryStatusSchema.safeParse("Submitted").success).toBe(false);
  });

  it("rejects 'pending' (not a valid status)", () => {
    expect(EnquiryStatusSchema.safeParse("pending").success).toBe(false);
  });

  it("rejects 'viewed' (old status, removed)", () => {
    expect(EnquiryStatusSchema.safeParse("viewed").success).toBe(false);
  });

  it("rejects 'converted' (old status, removed)", () => {
    expect(EnquiryStatusSchema.safeParse("converted").success).toBe(false);
  });

  it("rejects 'lost' (old status, removed)", () => {
    expect(EnquiryStatusSchema.safeParse("lost").success).toBe(false);
  });

  it("rejects empty string", () => {
    expect(EnquiryStatusSchema.safeParse("").success).toBe(false);
  });

  it("rejects null", () => {
    expect(EnquiryStatusSchema.safeParse(null).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// VALID_ENQUIRY_TRANSITIONS — state machine
// ---------------------------------------------------------------------------

describe("VALID_ENQUIRY_TRANSITIONS", () => {
  it("defines transitions for all 7 statuses", () => {
    expect(Object.keys(VALID_ENQUIRY_TRANSITIONS)).toHaveLength(7);
  });

  it("draft can only transition to submitted", () => {
    expect(VALID_ENQUIRY_TRANSITIONS.draft).toEqual(["submitted"]);
  });

  it("submitted can transition to under_review or withdrawn", () => {
    expect(VALID_ENQUIRY_TRANSITIONS.submitted).toEqual(["under_review", "withdrawn"]);
  });

  it("under_review can transition to approved, rejected, or withdrawn", () => {
    expect(VALID_ENQUIRY_TRANSITIONS.under_review).toEqual(["approved", "rejected", "withdrawn"]);
  });

  it("approved can transition to archived", () => {
    expect(VALID_ENQUIRY_TRANSITIONS.approved).toEqual(["archived"]);
  });

  it("rejected can transition to archived", () => {
    expect(VALID_ENQUIRY_TRANSITIONS.rejected).toEqual(["archived"]);
  });

  it("withdrawn is terminal (no transitions)", () => {
    expect(VALID_ENQUIRY_TRANSITIONS.withdrawn).toEqual([]);
  });

  it("archived is terminal (no transitions)", () => {
    expect(VALID_ENQUIRY_TRANSITIONS.archived).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// isValidEnquiryTransition
// ---------------------------------------------------------------------------

describe("isValidEnquiryTransition", () => {
  // --- Legal transitions ---
  it("draft → submitted is valid", () => {
    expect(isValidEnquiryTransition("draft", "submitted")).toBe(true);
  });

  it("submitted → under_review is valid", () => {
    expect(isValidEnquiryTransition("submitted", "under_review")).toBe(true);
  });

  it("submitted → withdrawn is valid", () => {
    expect(isValidEnquiryTransition("submitted", "withdrawn")).toBe(true);
  });

  it("under_review → approved is valid", () => {
    expect(isValidEnquiryTransition("under_review", "approved")).toBe(true);
  });

  it("under_review → rejected is valid", () => {
    expect(isValidEnquiryTransition("under_review", "rejected")).toBe(true);
  });

  it("under_review → withdrawn is valid", () => {
    expect(isValidEnquiryTransition("under_review", "withdrawn")).toBe(true);
  });

  it("approved → archived is valid", () => {
    expect(isValidEnquiryTransition("approved", "archived")).toBe(true);
  });

  it("rejected → archived is valid", () => {
    expect(isValidEnquiryTransition("rejected", "archived")).toBe(true);
  });

  // --- Illegal transitions ---
  it("draft → approved is invalid (skips steps)", () => {
    expect(isValidEnquiryTransition("draft", "approved")).toBe(false);
  });

  it("submitted → approved is invalid (must go through under_review)", () => {
    expect(isValidEnquiryTransition("submitted", "approved")).toBe(false);
  });

  it("submitted → submitted is invalid (self-transition)", () => {
    expect(isValidEnquiryTransition("submitted", "submitted")).toBe(false);
  });

  it("under_review → under_review is invalid (self-transition)", () => {
    expect(isValidEnquiryTransition("under_review", "under_review")).toBe(false);
  });

  it("approved → submitted is invalid (backward)", () => {
    expect(isValidEnquiryTransition("approved", "submitted")).toBe(false);
  });

  it("withdrawn → anything is invalid (terminal)", () => {
    const allStatuses: EnquiryStatus[] = [
      "draft", "submitted", "under_review", "approved", "rejected", "withdrawn", "archived",
    ];
    for (const status of allStatuses) {
      expect(isValidEnquiryTransition("withdrawn", status)).toBe(false);
    }
  });

  it("archived → anything is invalid (terminal)", () => {
    const allStatuses: EnquiryStatus[] = [
      "draft", "submitted", "under_review", "approved", "rejected", "withdrawn", "archived",
    ];
    for (const status of allStatuses) {
      expect(isValidEnquiryTransition("archived", status)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// EnquirySchema — full entity
// ---------------------------------------------------------------------------

describe("EnquirySchema", () => {
  it("accepts a fully valid enquiry", () => {
    const result = EnquirySchema.safeParse(validEnquiry);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("John Doe");
      expect(result.data.state).toBe("submitted");
      expect(result.data.estimatedGuests).toBe(150);
    }
  });

  it("accepts null configurationId", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, configurationId: null }).success).toBe(true);
  });

  it("accepts null userId", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, userId: null }).success).toBe(true);
  });

  it("accepts null guestPhone", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, guestPhone: null }).success).toBe(true);
  });

  it("accepts null guestEmail", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, guestEmail: null }).success).toBe(true);
  });

  it("accepts null guestName", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, guestName: null }).success).toBe(true);
  });

  it("accepts null eventType", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, eventType: null }).success).toBe(true);
  });

  it("accepts null preferredDate", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, preferredDate: null }).success).toBe(true);
  });

  it("accepts null estimatedGuests", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, estimatedGuests: null }).success).toBe(true);
  });

  it("accepts null message", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, message: null }).success).toBe(true);
  });

  it("accepts an enquiry whose source is not known, and every source the venue records", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, source: null }).success).toBe(true);
    for (const source of ENQUIRY_SOURCES) {
      expect(EnquirySchema.safeParse({ ...validEnquiry, source }).success, source).toBe(true);
    }
  });

  it("rejects a source it does not know, and an enquiry that does not say whether its room was chosen", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, source: "fax" }).success).toBe(false);
    const { roomChosen: _, ...noRoomChosen } = validEnquiry;
    expect(EnquirySchema.safeParse(noRoomChosen).success).toBe(false);
  });

  it("trims whitespace from name", () => {
    const result = EnquirySchema.safeParse({ ...validEnquiry, name: "  John Doe  " });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("John Doe");
    }
  });

  // --- Missing required fields ---

  it("rejects missing id", () => {
    const { id: _, ...noId } = validEnquiry;
    expect(EnquirySchema.safeParse(noId).success).toBe(false);
  });

  it("rejects missing venueId", () => {
    const { venueId: _, ...noVenueId } = validEnquiry;
    expect(EnquirySchema.safeParse(noVenueId).success).toBe(false);
  });

  it("rejects missing spaceId", () => {
    const { spaceId: _, ...noSpaceId } = validEnquiry;
    expect(EnquirySchema.safeParse(noSpaceId).success).toBe(false);
  });

  it("rejects missing name", () => {
    const { name: _, ...noName } = validEnquiry;
    expect(EnquirySchema.safeParse(noName).success).toBe(false);
  });

  it("rejects missing email", () => {
    const { email: _, ...noEmail } = validEnquiry;
    expect(EnquirySchema.safeParse(noEmail).success).toBe(false);
  });

  it("rejects missing state", () => {
    const { state: _, ...noState } = validEnquiry;
    expect(EnquirySchema.safeParse(noState).success).toBe(false);
  });

  it("rejects missing createdAt", () => {
    const { createdAt: _, ...noCreatedAt } = validEnquiry;
    expect(EnquirySchema.safeParse(noCreatedAt).success).toBe(false);
  });

  it("rejects missing updatedAt", () => {
    const { updatedAt: _, ...noUpdatedAt } = validEnquiry;
    expect(EnquirySchema.safeParse(noUpdatedAt).success).toBe(false);
  });

  // --- Invalid field values ---

  it("holds a caller who gave only a phone number: no email at all, never a blank one", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, email: null, guestEmail: null, guestPhone: "07700 900123" }).success).toBe(true);
    expect(EnquirySchema.safeParse({ ...validEnquiry, email: "" }).success).toBe(false);
  });

  it("rejects invalid email", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, email: "not-email" }).success).toBe(false);
  });

  it("rejects invalid state", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, state: "pending" }).success).toBe(false);
  });

  it("rejects empty name", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, name: "" }).success).toBe(false);
  });

  it("rejects whitespace-only name", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, name: "   " }).success).toBe(false);
  });

  it("rejects message exceeding 2000 characters", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, message: "A".repeat(2001) }).success).toBe(false);
  });

  it("accepts message of exactly 2000 characters", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, message: "A".repeat(2000) }).success).toBe(true);
  });

  it("rejects guestPhone exceeding 30 characters", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, guestPhone: "1".repeat(31) }).success).toBe(false);
  });

  it("rejects negative estimatedGuests", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, estimatedGuests: -5 }).success).toBe(false);
  });

  it("rejects float estimatedGuests", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, estimatedGuests: 10.5 }).success).toBe(false);
  });

  it("accepts estimatedGuests of 0", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, estimatedGuests: 0 }).success).toBe(true);
  });

  it("accepts estimatedGuests of 10000 (maximum)", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, estimatedGuests: 10000 }).success).toBe(true);
  });

  it("rejects estimatedGuests exceeding 10000", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, estimatedGuests: 10001 }).success).toBe(false);
  });

  it("rejects preferredDate that is not YYYY-MM-DD format", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, preferredDate: "15/06/2025" }).success).toBe(false);
  });

  it("rejects preferredDate that is a datetime string", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, preferredDate: "2025-06-15T14:00:00.000Z" }).success).toBe(false);
  });

  it("accepts preferredDate in YYYY-MM-DD format", () => {
    expect(EnquirySchema.safeParse({ ...validEnquiry, preferredDate: "2026-12-31" }).success).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// CreateEnquirySchema — creation payload
// ---------------------------------------------------------------------------

describe("CreateEnquirySchema", () => {
  it("accepts a valid create enquiry payload", () => {
    expect(CreateEnquirySchema.safeParse(validCreateEnquiry).success).toBe(true);
  });

  it("accepts optional fields omitted", () => {
    const minimal = {
      venueId: VALID_VENUE_UUID,
      spaceId: VALID_SPACE_UUID,
      configurationId: VALID_CONFIG_UUID,
      name: "Jane Doe",
      email: "jane@example.com",
    };
    expect(CreateEnquirySchema.safeParse(minimal).success).toBe(true);
  });

  it("rejects missing venueId", () => {
    const { venueId: _, ...noVenueId } = validCreateEnquiry;
    expect(CreateEnquirySchema.safeParse(noVenueId).success).toBe(false);
  });

  it("rejects missing name", () => {
    const { name: _, ...noName } = validCreateEnquiry;
    expect(CreateEnquirySchema.safeParse(noName).success).toBe(false);
  });

  it("rejects missing email", () => {
    const { email: _, ...noEmail } = validCreateEnquiry;
    expect(CreateEnquirySchema.safeParse(noEmail).success).toBe(false);
  });

  it("does not accept id field (strips extra keys)", () => {
    const result = CreateEnquirySchema.safeParse({ ...validCreateEnquiry, id: VALID_UUID });
    expect(result.success).toBe(true);
    if (result.success) {
      expect("id" in result.data).toBe(false);
    }
  });

  it("does not accept state field (strips extra keys)", () => {
    const result = CreateEnquirySchema.safeParse({ ...validCreateEnquiry, state: "submitted" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect("state" in result.data).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// GuestEnquirySchema — public guest submission path (F31)
//
// Matches the /public/enquiries endpoint schema which differs from
// CreateEnquirySchema: guests identify by configurationId (not venueId/spaceId),
// contact details are optional, and field names use eventDate/guestCount.
// ---------------------------------------------------------------------------

describe("GuestEnquirySchema", () => {
  const validGuest = {
    configurationId: VALID_CONFIG_UUID,
    email: "guest@example.com",
  };

  it("accepts minimal payload (only configurationId + email)", () => {
    expect(GuestEnquirySchema.safeParse(validGuest).success).toBe(true);
  });

  it("accepts full optional payload", () => {
    expect(GuestEnquirySchema.safeParse({
      ...validGuest,
      phone: "+44 141 555 1234",
      name: "Jane Smith",
      eventDate: "2026-09-15",
      eventType: "Wedding Reception",
      guestCount: 200,
      message: "Looking for a venue for a large wedding reception.",
    }).success).toBe(true);
  });

  it("accepts venueSlug instead of configurationId", () => {
    const { configurationId: _, ...noConfig } = validGuest;
    expect(GuestEnquirySchema.safeParse({ ...noConfig, venueSlug: "trades-hall" }).success).toBe(true);
  });

  it("rejects a missing enquiry anchor", () => {
    const { configurationId: _, ...noConfig } = validGuest;
    expect(GuestEnquirySchema.safeParse(noConfig).success).toBe(false);
  });

  it("rejects both enquiry anchors", () => {
    expect(GuestEnquirySchema.safeParse({
      ...validGuest,
      venueSlug: "trades-hall",
    }).success).toBe(false);
  });

  it("takes the version of the plan on screen beside the plan, and only a whole one", () => {
    const plan = { revision: 4, digest: "a".repeat(64), removals: 1 };
    expect(GuestEnquirySchema.parse({ ...validGuest, plan }).plan).toEqual(plan);
    expect(GuestEnquirySchema.parse({ ...validGuest, plan: { ...plan, name: " Autumn supper " } }).plan?.name).toBe("Autumn supper");
    expect(GuestEnquirySchema.parse(validGuest)).not.toHaveProperty("plan");
    for (const wrong of [null, {}, { ...plan, revision: 0 }, { ...plan, digest: "a" }, { revision: 4, digest: plan.digest }, { ...plan, note: "For the venue" }]) {
      expect(GuestEnquirySchema.safeParse({ ...validGuest, plan: wrong }).success, JSON.stringify(wrong)).toBe(false);
    }
    // A version of no plan: the venue would be told of a layout that nobody can find.
    const { configurationId: _, ...noConfig } = validGuest;
    expect(GuestEnquirySchema.safeParse({ ...noConfig, venueSlug: "trades-hall", plan }).error?.issues.map(({ path }) => path)).toEqual([["plan"]]);
  });

  it("rejects missing email, and a guest's form that says it has none", () => {
    expect(GuestEnquirySchema.safeParse({ ...validGuest, email: null, phone: "07700 900123" }).success).toBe(false);
    const { email: _, ...noEmail } = validGuest;
    expect(GuestEnquirySchema.safeParse(noEmail).success).toBe(false);
  });

  it("rejects invalid email format", () => {
    expect(GuestEnquirySchema.safeParse({ ...validGuest, email: "not-an-email" }).success).toBe(false);
  });

  it("rejects non-UUID configurationId", () => {
    expect(GuestEnquirySchema.safeParse({ ...validGuest, configurationId: "not-uuid" }).success).toBe(false);
  });

  it("rejects eventDate in wrong format (datetime, not date)", () => {
    expect(GuestEnquirySchema.safeParse({
      ...validGuest, eventDate: "2026-09-15T14:00:00Z",
    }).success).toBe(false);
  });

  it("accepts eventDate in YYYY-MM-DD format", () => {
    expect(GuestEnquirySchema.safeParse({ ...validGuest, eventDate: "2026-09-15" }).success).toBe(true);
  });

  // Review of #404, P1. The route keeps every date the date column stores,
  // and that column takes years 0001 to 0099: a two-digit year typed in a
  // desktop date input posts "0027-06-12". Date.UTC reads such a year as
  // 1927, so a check built on it refused the lot and the enquiry was lost.
  it("accepts every date a calendar has from year 0001, and refuses the rest", () => {
    const takes = (eventDate: string): boolean => GuestEnquirySchema.safeParse({ ...validGuest, eventDate }).success;
    const real = ["0001-01-01", "0027-06-12", "0099-12-31", "0004-02-29", "2028-02-29", "2000-02-29"];
    const none = ["0000-01-01", "2027-02-29", "2027-02-30", "1900-02-29", "2027-13-01", "2027-00-10"];
    expect(Object.fromEntries([...real, ...none].map((date) => [date, takes(date)])))
      .toEqual(Object.fromEntries([...real.map((date) => [date, true]), ...none.map((date) => [date, false])]));
  });

  // Review of #405, F2. A date input with no max takes a year of five or six
  // digits ("20277-05-01"), which this schema refuses, so all three forms set
  // this bound as their date field's max. It is the schema's own last date.
  it("takes GUEST_ENQUIRY_LATEST_EVENT_DATE, the forms' last date, and no date after it", () => {
    const takes = (eventDate: string): boolean => GuestEnquirySchema.safeParse({ ...validGuest, eventDate }).success;
    expect(GUEST_ENQUIRY_LATEST_EVENT_DATE).toBe("9999-12-31");
    expect({
      [GUEST_ENQUIRY_LATEST_EVENT_DATE]: takes(GUEST_ENQUIRY_LATEST_EVENT_DATE),
      "10000-01-01": takes("10000-01-01"),
      "20277-05-01": takes("20277-05-01"),
    }).toEqual({ "9999-12-31": true, "10000-01-01": false, "20277-05-01": false });
  });

  it("rejects negative guestCount", () => {
    expect(GuestEnquirySchema.safeParse({ ...validGuest, guestCount: -1 }).success).toBe(false);
  });

  it("accepts guestCount of 0", () => {
    expect(GuestEnquirySchema.safeParse({ ...validGuest, guestCount: 0 }).success).toBe(true);
  });

  it("treats a blank or whitespace-only name as no name", () => {
    for (const name of ["", "   ", "\t\n "]) {
      const result = GuestEnquirySchema.safeParse({ ...validGuest, name });
      expect(result.success, JSON.stringify(name)).toBe(true);
      if (result.success) expect(result.data.name, JSON.stringify(name)).toBeUndefined();
    }
  });

  it("leaves a missing name undefined", () => {
    const result = GuestEnquirySchema.safeParse(validGuest);
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.name).toBeUndefined();
  });

  it("trims a real name and keeps it", () => {
    const result = GuestEnquirySchema.safeParse({ ...validGuest, name: "  Ada Lovelace  " });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.name).toBe("Ada Lovelace");
  });

  it("accepts a 200-character name and refuses a 201-character one", () => {
    expect(GuestEnquirySchema.safeParse({ ...validGuest, name: "a".repeat(200) }).success).toBe(true);
    expect(GuestEnquirySchema.safeParse({ ...validGuest, name: "a".repeat(201) }).success).toBe(false);
  });

  it("rejects phone exceeding 30 characters", () => {
    expect(GuestEnquirySchema.safeParse({ ...validGuest, phone: "1".repeat(31) }).success).toBe(false);
  });

  // The public forms set these limits on their fields (enquiries-crm-2), so
  // the schema must refuse exactly one past each of them and take the limit.
  it("holds each field the forms limit to GUEST_ENQUIRY_LIMITS, no more and no less", () => {
    const { nameLength, phoneLength, messageLength, guestCount } = GUEST_ENQUIRY_LIMITS;
    const cases: readonly [string, Record<string, unknown>, Record<string, unknown>][] = [
      ["name", { name: "a".repeat(nameLength) }, { name: "a".repeat(nameLength + 1) }],
      ["phone", { phone: "1".repeat(phoneLength) }, { phone: "1".repeat(phoneLength + 1) }],
      ["message", { message: "m".repeat(messageLength) }, { message: "m".repeat(messageLength + 1) }],
      ["guestCount", { guestCount }, { guestCount: guestCount + 1 }],
    ];
    for (const [field, atLimit, pastLimit] of cases) {
      expect(GuestEnquirySchema.safeParse({ ...validGuest, ...atLimit }).success, `${field} at the limit`).toBe(true);
      expect(GuestEnquirySchema.safeParse({ ...validGuest, ...pastLimit }).success, `${field} past the limit`).toBe(false);
    }
  });

  it("accepts where the enquiry was written: the website composer or the walkthrough", () => {
    for (const source of GUEST_ENQUIRY_SOURCES) {
      const result = GuestEnquirySchema.safeParse({ ...validGuest, source });
      expect(result.success, source).toBe(true);
      if (result.success) expect(result.data.source).toBe(source);
    }
    // Absent stays absent: an enquiry that names no source is the walkthrough's.
    const legacy = GuestEnquirySchema.safeParse(validGuest);
    expect(legacy.success && legacy.data.source).toBeUndefined();
  });

  it("rejects a source it does not know", () => {
    expect(GuestEnquirySchema.safeParse({ ...validGuest, source: "twin" }).success).toBe(false);
    expect(GuestEnquirySchema.safeParse({ ...validGuest, source: "" }).success).toBe(false);
  });

  it("takes a room named on the venue path, and refuses one beside a configuration", () => {
    const { configurationId: _, ...noConfig } = validGuest;
    const named = GuestEnquirySchema.safeParse({ ...noConfig, venueSlug: "trades-hall-glasgow", roomSlug: " saloon " });
    expect(named.success && named.data.roomSlug).toBe("saloon");
    const beside = GuestEnquirySchema.safeParse({ ...validGuest, roomSlug: "saloon" });
    expect(beside.success).toBe(false);
    if (!beside.success) expect(beside.error.issues.map((issue) => issue.path)).toEqual([["roomSlug"]]);
    expect(GuestEnquirySchema.safeParse({ ...noConfig, venueSlug: "trades-hall-glasgow", roomSlug: "  " }).success).toBe(false);
  });

  it("does not include venueId or spaceId (guest schema uses configurationId)", () => {
    // Passing venueId should be silently stripped (Zod default behavior)
    const result = GuestEnquirySchema.safeParse({ ...validGuest, venueId: VALID_VENUE_UUID });
    expect(result.success).toBe(true);
    if (result.success) {
      expect("venueId" in result.data).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// isBookingEnquiry — which enquiries may take a booking decision
// ---------------------------------------------------------------------------

describe("isBookingEnquiry", () => {
  it("treats an access request and a Venviewer enquiry as requests, not bookings", () => {
    expect([...NON_BOOKING_ENQUIRY_TYPES]).toEqual([VENUE_ACCESS_ENQUIRY_TYPE, VENVIEWER_PRICING_ENQUIRY_TYPE]);
    expect(isBookingEnquiry(VENUE_ACCESS_ENQUIRY_TYPE)).toBe(false);
    expect(isBookingEnquiry(` ${VENVIEWER_PRICING_ENQUIRY_TYPE} `)).toBe(false);
  });

  it("treats any other type, or none, as a booking", () => {
    expect(isBookingEnquiry("Wedding")).toBe(true);
    expect(isBookingEnquiry("")).toBe(true);
    expect(isBookingEnquiry(null)).toBe(true);
    expect(isBookingEnquiry(undefined)).toBe(true);
  });
});

describe("occasions in words", () => {
  it("reads every slug the venue's forms send as words, on its own and in a sentence", () => {
    const slugs = ["wedding", "dinner", "conference", "reception", "corporate", "ceremony", "concert", "private", "other"];
    expect(slugs.map((slug) => occasionLabel(slug))).toEqual([
      "Wedding", "Dinner", "Conference", "Drinks reception", "Corporate event", "Ceremony",
      "Concert or performance", "Private celebration", "Other occasion",
    ]);
    expect(slugs.map((slug) => occasionPhrase(slug))).toEqual([
      "a wedding", "a dinner", "a conference", "a drinks reception", "a corporate event", "a ceremony",
      "a concert or performance", "a private celebration", "another occasion",
    ]);
  });

  it("reads a slug in any case, keeps a free-typed occasion as typed, and says nothing for none", () => {
    expect(occasionLabel(" Wedding ")).toBe("Wedding");
    expect(occasionLabel("Wedding Reception")).toBe("Wedding Reception");
    expect(occasionPhrase("Wedding Reception")).toBe("Wedding Reception");
    expect(occasionLabel("constructor")).toBe("constructor");
    for (const none of [null, undefined, "", "   "]) {
      expect(occasionLabel(none)).toBeNull();
      expect(occasionPhrase(none)).toBeNull();
    }
  });
});
